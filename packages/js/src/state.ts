import {HandoffError, makeEnvelope, sealEnvelope, sealAt, keyBytes, openCapsule, capsuleDigest, strictJson} from './codec.js';
import type {Envelope, Json} from './codec.js';

export type Snapshot = {state: Envelope['state']; revision: string; subject: string|null};
export type Current = {exists: boolean; revision: string|null; subject: string|null};
export type Receipt = {status:'applied'; receiptRef:string; revision:string};
export type Lookup = Receipt | {status:'not_applied'|'unknown'};
export interface Adapter {
  stateId: string; schemaVersion: number; allowedPaths: readonly string[];
  capture(): Promise<Snapshot> | Snapshot;
  current(): Promise<Current> | Current;
  validate(state: Envelope['state'],version:number): Promise<void>|void;
  authorize(operation:'capture'|'inspect'|'apply',subject:string|null):Promise<boolean>|boolean;
  summarize(state:Envelope['state']):Promise<{label:string;fields:readonly string[]}>|{label:string;fields:readonly string[]};
  migrations?: Readonly<Record<number,(old:Envelope['state'])=>Envelope['state']>>;
  apply(state:Envelope['state'],ctx:{transferId:string;expectedRevision:string|null;subject:string|null;policy:'create'|'replace'}):Promise<Receipt|{status:'not_applied'}>;
  lookup(transferId:string,subject:string|null):Promise<Lookup>;
}
export type JournalRecord = {transferId:string;digest:string;scope:string;status:'PENDING'|'APPLIED';expiresAt:number;receiptRef?:string;revision?:string};
/** Implementations must atomically reserve a globally unique transfer ID in durable storage. */
export interface Journal {
  reserve(record:JournalRecord):Promise<JournalRecord|null>;
  complete(transferId:string,digest:string,scope:string,receipt:Receipt):Promise<void>;
  get(transferId:string):Promise<JournalRecord|null>;
}
export type Preview = {handle:string;label:string;fields:readonly string[];expiresAt:number;targetExists:boolean;targetRevision:string|null;migrated:boolean};
function fail(code:string):never {throw new HandoffError(code);}
const sensitive=new Set(['password','accesstoken','refreshtoken','authorization','cookie','session','privatekey','apikey','cvv','cardnumber','paymentcard']);
const encoder=new TextEncoder();
function clone(value:unknown):Envelope['state'] {
  const seen=new Set<object>();let nodes=0;
  const walk=(item:unknown,depth:number):Json=>{
    if(++nodes>100000||depth>32)fail('LIMIT_EXCEEDED');
    if(item===null||typeof item==='boolean'||typeof item==='string')return item as Json;
    if(typeof item==='number') {if(!Number.isFinite(item)||Object.is(item,-0)||(Number.isInteger(item)&&!Number.isSafeInteger(item)))fail('INVALID_INPUT');return item;}
    if(item===null||typeof item!=='object'||seen.has(item))fail('INVALID_INPUT');
    seen.add(item);
    if(Array.isArray(item)) {
      if(item.length>10000)fail('LIMIT_EXCEEDED');
      const descriptors=Object.getOwnPropertyDescriptors(item);
      if(Object.keys(descriptors).length!==item.length+1)fail('INVALID_INPUT');
      const result:Json[]=[];
      for(let i=0;i<item.length;i++){
        const d=descriptors[String(i)];if(!d||!('value'in d)||!d.enumerable)fail('INVALID_INPUT');
        result.push(walk(d.value,depth+1));
      }
      return result;
    }
    if(Object.getPrototypeOf(item)!==Object.prototype&&Object.getPrototypeOf(item)!==null)fail('INVALID_INPUT');
    const descriptors=Object.getOwnPropertyDescriptors(item), keys=Object.keys(descriptors);
    if(keys.length>4096)fail('LIMIT_EXCEEDED');
    const result:{[key:string]:Json}=Object.create(null) as {[key:string]:Json};
    for(const key of keys){
      if(encoder.encode(key).length>256||['__proto__','prototype','constructor'].includes(key))fail('INVALID_INPUT');
      const d=descriptors[key]!;if(!('value'in d)||!d.enumerable)fail('INVALID_INPUT');
      result[key]=walk(d.value,depth+1);
    }
    return result;
  };
  const copy=walk(value,1);if(!copy||typeof copy!=='object')fail('INVALID_INPUT');
  return strictJson(encoder.encode(JSON.stringify(copy))) as Envelope['state'];
}
function paths(value:Json,path=''):Set<string>{
  if(value&&typeof value==='object'){
    const entries=Array.isArray(value)?value.map((x,i)=>[String(i),x] as const):Object.entries(value);
    if(entries.length){const found=new Set<string>();for(const [key,child] of entries){if(sensitive.has(key.toLowerCase().replace(/[^a-z0-9]/g,'')))fail('SENSITIVE_FIELD');for(const p of paths(child,path+'/'+key.replace(/~/g,'~0').replace(/\//g,'~1')))found.add(p);}return found;}
  }
  return new Set([path]);
}
function checkAllowed(value:Envelope['state'],allowed:readonly string[]):void {for(const p of paths(value))if(!allowed.includes(p))fail('VALIDATION_FAILED');}
const now=()=>Math.floor(Date.now()/1000);
const nonce=()=>{if(!crypto?.getRandomValues)fail('CRYPTO_UNAVAILABLE');return Array.from(crypto.getRandomValues(new Uint8Array(24)),v=>v.toString(16).padStart(2,'0')).join('');};
async function scope(appId:string,stateId:string,subject:string|null):Promise<string>{
  if(!crypto?.subtle)fail('CRYPTO_UNAVAILABLE');
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(JSON.stringify([appId,stateId,subject]))));
  return Array.from(bytes,v=>v.toString(16).padStart(2,'0')).join('');
}
export class Handoff {
  private adapters=new Map<string,Adapter>();
  private captured=new Map<string,{adapter:Adapter;env:Envelope;deadline:number}>();
  private prepared=new Map<string,{adapter:Adapter;env:Envelope;state:Envelope['state'];current:Current;digest:string;deadline:number}>();
  constructor(readonly appId:string,readonly journal?:Journal) {if(typeof appId!=='string'||appId.length>128||!/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/.test(appId))fail('INVALID_INPUT');}
  register(adapter:Adapter):void{
    if(!adapter||typeof adapter!=='object')fail('INVALID_INPUT');
    if(this.adapters.has(adapter.stateId)||!Array.isArray(adapter.allowedPaths)||!adapter.allowedPaths.length||new Set(adapter.allowedPaths).size!==adapter.allowedPaths.length||adapter.allowedPaths.some(p=>typeof p!=='string'||!p.startsWith('/')||p.includes('*')))fail('INVALID_INPUT');
    if(!/^[a-z][a-z0-9_-]{0,63}$/.test(adapter.stateId)||!Number.isInteger(adapter.schemaVersion)||adapter.schemaVersion<1||adapter.schemaVersion>2147483647)fail('INVALID_INPUT');
    for(const method of ['capture','current','validate','authorize','summarize','apply','lookup'] as const)if(typeof adapter[method]!=='function')fail('INVALID_INPUT');
    this.adapters.set(adapter.stateId,adapter);
  }
  unregister(stateId:string):void{this.adapters.delete(stateId);this.captured.clear();this.prepared.clear();}
  dispose():void{this.adapters.clear();this.captured.clear();this.prepared.clear();}
  async capture(stateId:string,ttlSeconds=900):Promise<Preview>{
    const adapter=this.adapters.get(stateId);if(!adapter)fail('STATE_MISMATCH');
    const snap=await adapter.capture();if(!snap||Object.keys(snap).sort().join(',')!=='revision,state,subject')fail('INVALID_INPUT');
    if(!await adapter.authorize('capture',snap.subject))fail('DENIED');
    const state=clone(snap.state);checkAllowed(state,adapter.allowedPaths);await adapter.validate(state,adapter.schemaVersion);
    const env=makeEnvelope({appId:this.appId,stateId,schemaVersion:adapter.schemaVersion,revision:snap.revision,subject:snap.subject,state,ttlSeconds});
    const summary=await adapter.summarize(state),handle=nonce();
    this.captured.set(handle,{adapter,env,deadline:Math.min(env.expires_at,now()+300)});
    return {handle,label:summary.label,fields:summary.fields,expiresAt:env.expires_at,targetExists:false,targetRevision:null,migrated:false};
  }
  async seal(handle:string,approved:boolean,offer?:{slotId:string;key:string;expiresAt:number}):Promise<{capsule:string;key?:string}>{
    const item=this.captured.get(handle);this.captured.delete(handle);if(!item||!approved)fail(approved?'INVALID_INPUT':'CANCELLED');
    if(now()>item.deadline)fail('EXPIRED');
    if(!offer)return sealEnvelope(item.env);
    if(offer.expiresAt<now()-120||offer.expiresAt>now()+1020)fail('EXPIRED');
    const env:Envelope={...item.env,expires_at:Math.min(item.env.expires_at,offer.expiresAt),delivery:{kind:'lan',slot_id:offer.slotId}};
    const iv=crypto.getRandomValues(new Uint8Array(12));
    return {capsule:await sealAt(env,keyBytes(offer.key),iv,now())};
  }
  async inspect(capsule:string|Uint8Array,key:string,expectedStateId:string,expectedSlotId?:string):Promise<Preview>{
    const adapter=this.adapters.get(expectedStateId);if(!adapter)fail('STATE_MISMATCH');
    const env=await openCapsule(capsule,key,this.appId,expectedStateId,expectedSlotId);
    if(!await adapter.authorize('inspect',env.subject))fail('DENIED');
    let state=clone(env.state),version=env.schema_version,migrated=false;
    if(version>adapter.schemaVersion)fail('SCHEMA_MISMATCH');await adapter.validate(state,version);
    while(version<adapter.schemaVersion){const migrate=adapter.migrations?.[version];if(!migrate||adapter.schemaVersion-version>16)fail('SCHEMA_MISMATCH');state=clone(migrate(state));version++;await adapter.validate(state,version);migrated=true;}
    checkAllowed(state,adapter.allowedPaths);
    const current=await adapter.current();if(current.subject!==env.subject)fail('SUBJECT_MISMATCH');
    const summary=await adapter.summarize(state),handle=nonce();if(this.prepared.size>=8)fail('QUOTA_EXCEEDED');
    this.prepared.set(handle,{adapter,env,state,current,digest:await capsuleDigest(capsule),deadline:Math.min(env.expires_at,now()+300)});
    return {handle,label:summary.label,fields:summary.fields,expiresAt:env.expires_at,targetExists:current.exists,targetRevision:current.revision,migrated};
  }
  cancel(handle:string):void{this.captured.delete(handle);this.prepared.delete(handle);}
  async apply(handle:string,confirmed:boolean,policy:'keep'|'create'|'replace'='keep'):Promise<Receipt|{status:'already_applied';receiptRef:string;revision:string}>{
    const item=this.prepared.get(handle);this.prepared.delete(handle);if(!item||!confirmed)fail(confirmed?'INVALID_INPUT':'CANCELLED');
    if(!this.journal)fail('STORAGE_UNAVAILABLE');
    const {adapter,env,state,current,digest,deadline}=item;
    if(now()>deadline||env.expires_at<now()-120)fail('EXPIRED');
    if(!await adapter.authorize('apply',env.subject))fail('DENIED');
    if(policy==='keep'||current.exists!==(policy==='replace'))fail('CONFLICT');
    const fresh=await adapter.current();if(JSON.stringify(fresh)!==JSON.stringify(current))fail('CONFLICT');
    const bind=await scope(this.appId,adapter.stateId,env.subject);
    const record:JournalRecord={transferId:env.transfer_id,digest,scope:bind,status:'PENDING',expiresAt:env.expires_at};
    const prior=await this.journal.reserve(record);
    if(prior){if(prior.digest!==digest||prior.scope!==bind)fail('REPLAY_CONFLICT');if(prior.status==='APPLIED')return {status:'already_applied',receiptRef:prior.receiptRef!,revision:prior.revision!};fail('PENDING_RECONCILIATION');}
    let result:Lookup;
    try{result=await adapter.apply(clone(state),{transferId:env.transfer_id,expectedRevision:current.revision,subject:env.subject,policy:policy as 'create'|'replace'});}catch{result=await adapter.lookup(env.transfer_id,env.subject);}
    if(result.status!=='applied'||!result.receiptRef||!result.revision)fail('COMMIT_UNCERTAIN');
    try{await this.journal.complete(env.transfer_id,digest,bind,result);}catch{fail('COMMIT_UNCERTAIN');}
    return result;
  }
  async reconcile(transferId:string,stateId:string,subject:string|null):Promise<Lookup>{
    const adapter=this.adapters.get(stateId);if(!adapter||!this.journal||!await adapter.authorize('apply',subject))fail('DENIED');
    const record=await this.journal.get(transferId),bind=await scope(this.appId,stateId,subject);
    if(!record||record.scope!==bind)fail('DENIED');
    if(record.status==='APPLIED')return {status:'applied',receiptRef:record.receiptRef!,revision:record.revision!};
    const result=await adapter.lookup(transferId,subject);
    if(result.status==='applied')await this.journal.complete(transferId,record.digest,bind,result);
    return result;
  }
}
export function createHandoff(opts:{appId:string;journal?:Journal}):Handoff{return new Handoff(opts.appId,opts.journal);}
