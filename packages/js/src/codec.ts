/** Strict AppHandoff v1 codec. Import performs no I/O. */
export type Json = null | boolean | number | string | Json[] | {[key: string]: Json};
export type Envelope = {v: 1; transfer_id: string; app_id: string; state_id: string; schema_version: number; created_at: number; expires_at: number; source_revision: string; subject: string | null; delivery: {kind: 'portable'} | {kind: 'lan'; slot_id: string}; state: Json[] | {[key: string]: Json}};
export const DEFAULT_PLAIN = 1048576;
export const MAX_PLAIN = 8388608;
export const MAX_CAPSULE = 11185024;
export const HEADER = '{"alg":"dir","enc":"A256GCM","typ":"apphandoff+jwe"}';
const utf8 = new TextEncoder();
const decoder = new TextDecoder('utf-8', {fatal: true});
export const PROTECTED = b64e(utf8.encode(HEADER));
const AAD = utf8.encode(PROTECTED);
const APP = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/;
const STATE = /^[a-z][a-z0-9_-]{0,63}$/;
const B64 = /^[A-Za-z0-9_-]+$/;
const KEYS = ['v','transfer_id','app_id','state_id','schema_version','created_at','expires_at','source_revision','subject','delivery','state'].sort().join(',');
const banned = new Set(['__proto__','prototype','constructor']);
export class HandoffError extends Error {
  readonly code: string;
  constructor(code: string) {super(code); this.name='HandoffError'; this.code=code;}
}
function fail(code='INVALID_INPUT'): never {throw new HandoffError(code);}
function eqKeys(obj: Record<string,unknown>, names: string): boolean {return Object.keys(obj).sort().join(',')===names;}
export function b64e(bytes: Uint8Array): string {
  let binary=''; for (let i=0;i<bytes.length;i+=8192) binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(binary).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
}
export function b64d(value: string, expected?: number): Uint8Array {
  if (typeof value!=='string' || !value || !B64.test(value) || value.length%4===1) fail();
  let raw: string;
  try {raw=atob(value.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-value.length%4)%4));} catch {return fail();}
  const bytes=Uint8Array.from(raw, c=>c.charCodeAt(0));
  if (b64e(bytes)!==value || (expected!==undefined && bytes.length!==expected)) fail();
  return bytes;
}
export function keyBytes(key: string): Uint8Array {
  if (typeof key!=='string' || !key.startsWith('ahk1:') || key.length!==48) fail();
  return b64d(key.slice(5),32);
}
function safeText(value: unknown, limit: number): value is string {
  return typeof value==='string' && value.length>0 && utf8.encode(value).length<=limit && !/[\u0000-\u001f\u007f]/.test(value) && !/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/u.test(value);
}
function validId(value: unknown, size: number): boolean {return typeof value==='string' && value.length===(size===16?22:43) && b64d(value).length===size;}

/** Duplicate aware bounded parser for untrusted authenticated JSON. */
export function strictJson(data: Uint8Array, maxBytes=DEFAULT_PLAIN): Json {
  if (!(data instanceof Uint8Array) || data.length===0 || data.length>Math.min(maxBytes,MAX_PLAIN)) fail('LIMIT_EXCEEDED');
  let source: string;
  try {source=decoder.decode(data);} catch {return fail();}
  if (source.charCodeAt(0)===0xfeff) fail();
  let pos=0, nodes=0;
  const numberPattern=/-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
  const ws=()=>{while (pos<source.length && /[\x20\t\r\n]/.test(source[pos]!)) pos++;};
  const str=(): string=>{
    const start=pos;
    if (source[pos++]!=='"') fail();
    let escaped=false;
    while (pos<source.length) {
      const c=source[pos++]!;
      if (escaped) {escaped=false; continue;}
      if (c==='\\') {escaped=true;continue;}
      if (c==='"') {
        let result: string;
        try {result=JSON.parse(source.slice(start,pos)) as string;} catch {return fail();}
        if (/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/u.test(result)) fail();
        return result;
      }
      if (c.charCodeAt(0)<32) fail();
    }
    return fail();
  };
  const parse=(depth: number): Json=>{
    nodes++; if (nodes>100000) fail('LIMIT_EXCEEDED');
    ws(); const c=source[pos];
    if ((c==='{'||c==='[')&&depth>32) fail('LIMIT_EXCEEDED');
    if (c==='"') {const value=str(); if (utf8.encode(value).length>262144) fail('LIMIT_EXCEEDED'); return value;}
    if (c==='{' || c==='[') {
      const object=c==='{';pos++;ws();
      if (object) {
        const result: {[key:string]:Json}=Object.create(null) as {[key:string]:Json};
        let members=0;
        if (source[pos]==='}') {pos++;return result;}
        while (true) {
          if (source[pos]!=='"') fail();
          const key=str();
          if (utf8.encode(key).length>256 || ++members>4096) fail('LIMIT_EXCEEDED');
          if (banned.has(key) || Object.hasOwn(result,key)) fail();
          ws();if (source[pos++]!==':') fail();
          result[key]=parse(depth+1);ws();
          const sep=source[pos++];if (sep==='}') return result;if (sep!==',') fail();ws();
        }
      } else {
        const result: Json[]=[];
        if (source[pos]===']') {pos++;return result;}
        while (true) {if (result.length>=10000) fail('LIMIT_EXCEEDED');result.push(parse(depth+1));ws();const sep=source[pos++];if(sep===']')return result;if(sep!==',')fail();}
      }
    }
    for (const [literal,value] of [['true',true],['false',false],['null',null]] as const) {
      if (source.startsWith(literal,pos)) {pos+=literal.length;return value;}
    }
    numberPattern.lastIndex=pos;
    const match=numberPattern.exec(source);
    if (!match) fail();
    const token=match[0], value=Number(token);pos+=token.length;
    if (!Number.isFinite(value) || Object.is(value,-0) || (value===0 && /[1-9]/.test(token)) || (Number.isInteger(value) && !Number.isSafeInteger(value))) fail();
    return value;
  };
  const value=parse(1);ws();if(pos!==source.length)fail();return value;
}
function plainObject(value: unknown): value is Record<string,unknown> {return value!==null && typeof value==='object' && !Array.isArray(value);}
export function validateEnvelope(value: unknown, opts: {now: number; expectedApp?: string; expectedState?: string; expectedSlot?: string}): Envelope {
  if (!plainObject(value) || !eqKeys(value,KEYS)) fail();
  if (value.v!==1 || typeof value.v!=='number') fail('UNSUPPORTED_VERSION');
  if (!validId(value.transfer_id,16)) fail();
  if (typeof value.app_id!=='string' || value.app_id.length<3 || value.app_id.length>128 || !APP.test(value.app_id)) fail();
  if (typeof value.state_id!=='string' || !STATE.test(value.state_id)) fail();
  if (!Number.isInteger(value.schema_version) || (value.schema_version as number)<1 || (value.schema_version as number)>2147483647) fail();
  const created=value.created_at as number, expires=value.expires_at as number;
  if (!Number.isSafeInteger(created) || !Number.isSafeInteger(expires) || created<0 || expires<0 || expires-created<1 || expires-created>604800) fail();
  if (!safeText(value.source_revision,128) || (value.subject!==null && !safeText(value.subject,128))) fail();
  if (!plainObject(value.delivery) || !(eqKeys(value.delivery,'kind') && value.delivery.kind==='portable') && !(eqKeys(value.delivery,'kind,slot_id') && value.delivery.kind==='lan' && validId(value.delivery.slot_id,16))) fail();
  if (!plainObject(value.state) && !Array.isArray(value.state)) fail();
  if (created>opts.now+120 || expires<opts.now-120) fail('EXPIRED');
  if (opts.expectedApp!==undefined && value.app_id!==opts.expectedApp) fail('APP_MISMATCH');
  if (opts.expectedState!==undefined && value.state_id!==opts.expectedState) fail('STATE_MISMATCH');
  if ((opts.expectedSlot===undefined && value.delivery.kind!=='portable') || (opts.expectedSlot!==undefined && value.delivery.slot_id!==opts.expectedSlot)) fail('STATE_MISMATCH');
  return value as Envelope;
}
function normalCapsule(input: string | Uint8Array): string {
  let capsule: string;
  if (input instanceof Uint8Array) {if(input.length>MAX_CAPSULE)fail('LIMIT_EXCEEDED');try{capsule=decoder.decode(input);}catch{return fail();}}else capsule=input;
  if (typeof capsule!=='string' || capsule.length>MAX_CAPSULE) fail('LIMIT_EXCEEDED');
  if (capsule.endsWith('\r\n')) capsule=capsule.slice(0,-2);else if(capsule.endsWith('\n'))capsule=capsule.slice(0,-1);
  if(!capsule.startsWith('ah1:'))fail(capsule.startsWith('ah')?'UNSUPPORTED_VERSION':'INVALID_INPUT');
  if(!/^[!-~]+$/.test(capsule))fail();
  return capsule;
}
async function cryptoKey(raw: Uint8Array): Promise<CryptoKey> {if(!globalThis.crypto?.subtle)fail('CRYPTO_UNAVAILABLE');return crypto.subtle.importKey('raw',raw as BufferSource,{name:'AES-GCM'},false,['encrypt','decrypt']);}
export async function openCapsule(capsule: string | Uint8Array, key: string, expectedApp: string, expectedState: string, expectedSlot?: string): Promise<Envelope> {
  return openAt(capsule,key,Math.floor(Date.now()/1000),expectedApp,expectedState,expectedSlot);
}
/** Internal clock seam used only by fixture tests. */
export async function openAt(capsuleInput: string | Uint8Array, key: string, now: number, expectedApp?: string, expectedState?: string, expectedSlot?: string, maxPlain=DEFAULT_PLAIN): Promise<Envelope> {
  const capsule=normalCapsule(capsuleInput), parts=capsule.slice(4).split('.');
  if(parts.length!==5 || parts[0]!==PROTECTED || parts[1]!=='' || parts[2]?.length!==16 || parts[4]?.length!==22)fail();
  if(!parts[3] || parts[3].length>(maxPlain*4+2)/3+4)fail('LIMIT_EXCEEDED');
  const iv=b64d(parts[2],12), cipher=b64d(parts[3]), tag=b64d(parts[4],16);
  if(cipher.length===0 || cipher.length>Math.min(maxPlain,MAX_PLAIN))fail('LIMIT_EXCEEDED');
  const raw=keyBytes(key), imported=await cryptoKey(raw);
  const combined=new Uint8Array(cipher.length+16);combined.set(cipher);combined.set(tag,cipher.length);
  let plain: ArrayBuffer;
  try{plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:iv as BufferSource,additionalData:AAD as BufferSource,tagLength:128},imported,combined as BufferSource);}catch{return fail('AUTH_FAILED');}
  return validateEnvelope(strictJson(new Uint8Array(plain),maxPlain),{now,expectedApp,expectedState,expectedSlot});
}
/** Internal fixed-key seam used only by fixture tests. */
export async function sealAt(env: Envelope, raw: Uint8Array, iv: Uint8Array, now: number, maxPlain=DEFAULT_PLAIN): Promise<string> {
  validateEnvelope(env,{now,expectedSlot:env.delivery.kind==='lan'?env.delivery.slot_id:undefined});if(raw.length!==32 || iv.length!==12)fail();
  const plain=utf8.encode(JSON.stringify(env));strictJson(plain,maxPlain);
  const imported=await cryptoKey(raw);
  const encrypted=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv:iv as BufferSource,additionalData:AAD as BufferSource,tagLength:128},imported,plain as BufferSource));
  return 'ah1:'+PROTECTED+'..'+b64e(iv)+'.'+b64e(encrypted.slice(0,-16))+'.'+b64e(encrypted.slice(-16));
}
export async function sealEnvelope(env: Envelope, maxPlain=DEFAULT_PLAIN): Promise<{capsule: string; key: string}> {
  if(!globalThis.crypto?.getRandomValues)fail('CRYPTO_UNAVAILABLE');
  const raw=crypto.getRandomValues(new Uint8Array(32)),iv=crypto.getRandomValues(new Uint8Array(12));
  return {capsule:await sealAt(env,raw,iv,Math.floor(Date.now()/1000),maxPlain),key:'ahk1:'+b64e(raw)};
}
export function makeEnvelope(opts: {appId: string; stateId: string; schemaVersion: number; revision: string; subject: string|null; state: Envelope['state']; ttlSeconds?: number}): Envelope {
  if(!globalThis.crypto?.getRandomValues)fail('CRYPTO_UNAVAILABLE');
  const ttl=opts.ttlSeconds??900;if(!Number.isInteger(ttl)||ttl<1||ttl>604800)fail();
  const now=Math.floor(Date.now()/1000);
  return validateEnvelope({v:1,transfer_id:b64e(crypto.getRandomValues(new Uint8Array(16))),app_id:opts.appId,state_id:opts.stateId,schema_version:opts.schemaVersion,created_at:now,expires_at:now+ttl,source_revision:opts.revision,subject:opts.subject,delivery:{kind:'portable'},state:opts.state},{now});
}
export async function capsuleDigest(capsule: string|Uint8Array): Promise<string> {
  if(!crypto?.subtle)fail('CRYPTO_UNAVAILABLE');
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',utf8.encode(normalCapsule(capsule))));
  return Array.from(digest, x=>x.toString(16).padStart(2,'0')).join('');
}
