/** Explicit LAN client. No connection occurs until a method is invoked. */
import {HandoffError,b64d,b64e,keyBytes,strictJson,MAX_CAPSULE} from './codec.js';
import type {Handoff,Receipt} from './state.js';
const enc=new TextEncoder();
const dec=new TextDecoder('utf-8',{fatal:true});
function fail(code:string):never {throw new HandoffError(code);}
type Offer={v:1;slot_id:string;upload_token:string;key:string;expires_at:number};
function endpoint(input:string):string{
  let url:URL;try{url=new URL(input);}catch{return fail('INVALID_INPUT');}
  if(url.username||url.password||url.pathname!=='/'||url.search||url.hash||!url.port)fail('INVALID_INPUT');
  const loopback=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if(url.protocol!=='https:'&&!(loopback&&url.protocol==='http:'))fail('TRANSPORT_UNAVAILABLE');
  return url.origin;
}
function exact(value:Record<string,unknown>,keys:string):boolean{return Object.keys(value).sort().join(',')===keys;}
function validOffer(value:unknown):Offer{
  if(!value||typeof value!=='object'||Array.isArray(value)||!exact(value as Record<string,unknown>,'expires_at,key,slot_id,upload_token,v'))fail('INVALID_INPUT');
  const v=value as Record<string,unknown>;
  if(v.v!==1)fail('UNSUPPORTED_VERSION');
  if(typeof v.slot_id!=='string'||v.slot_id.length!==22||b64d(v.slot_id,16).length!==16||typeof v.upload_token!=='string'||v.upload_token.length!==43||b64d(v.upload_token,32).length!==32)fail('INVALID_INPUT');
  keyBytes(v.key as string);
  const now=Math.floor(Date.now()/1000);
  if(!Number.isSafeInteger(v.expires_at)|| (v.expires_at as number)<now-120 || (v.expires_at as number)>now+1020)fail('EXPIRED');
  return v as Offer;
}
export function parseOffer(text:string):Offer{
  if(typeof text!=='string'||text.length>4096||!text.startsWith('aho1:')||!/^[!-~]+$/.test(text))fail('INVALID_INPUT');
  const bytes=b64d(text.slice(5));if(bytes.length>4096)fail('LIMIT_EXCEEDED');
  return validOffer(strictJson(bytes,4096));
}
async function bounded(response:Response,limit:number):Promise<Uint8Array>{
  const length=response.headers.get('content-length');if(length!==null&&Number(length)>limit)fail('LIMIT_EXCEEDED');
  const reader=response.body?.getReader();if(!reader)fail('TRANSPORT_UNAVAILABLE');
  const chunks:Uint8Array[]=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>limit){await reader.cancel();fail('LIMIT_EXCEEDED');}chunks.push(value);}}
  finally{reader.releaseLock();}
  const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}return bytes;
}
async function request(url:string,method:string,token?:string,body?:string,contentType?:string):Promise<Response>{
  const headers:Record<string,string>={};if(token)headers.Authorization='Bearer '+token;
  if(contentType)headers['Content-Type']=contentType;
  try{return await fetch(url,{method,headers,body,redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(15000)});}
  catch{throw new HandoffError('TRANSPORT_UNAVAILABLE');}
}
async function retryDelay(attempt:number):Promise<void>{await new Promise(resolve=>setTimeout(resolve,[250,500,1000][attempt]!+Math.floor(Math.random()*100)));}
export class ReceiverSession{
  #base:string;#key:string;#read:string;#offer:Offer;
  constructor(base:string,offer:Offer,read:string){this.#base=base;this.#offer=offer;this.#key=offer.key;this.#read=read;}
  get slotId():string{return this.#offer.slot_id;}
  offerText():string{return 'aho1:'+b64e(enc.encode(JSON.stringify(this.#offer)));}
  async fetchCapsule():Promise<string|null>{
    const response=await request(this.#base+'/ah/v1/slots/'+this.slotId+'/capsule','GET',this.#read);
    if(response.status===204)return null;if(response.status===410)fail('SLOT_GONE');if(response.status!==200)fail('RELAY_REJECTED');
    const bytes=await bounded(response,MAX_CAPSULE);
    try{return dec.decode(bytes);}catch{return fail('INVALID_INPUT');}
  }
  async inspect(handoff:Handoff,stateId:string){const capsule=await this.fetchCapsule();if(capsule===null)return null;return handoff.inspect(capsule,this.#key,stateId,this.slotId);}
  async applyAndAck(handoff:Handoff,handle:string,policy:'create'|'replace',confirmed:boolean):Promise<{receipt:Receipt|{status:'already_applied';receiptRef:string;revision:string};acknowledged:boolean}>{
    const receipt=await handoff.apply(handle,confirmed,policy);
    for(let attempt=0;attempt<4;attempt++){
      try{const response=await request(this.#base+'/ah/v1/slots/'+this.slotId+'/ack','POST',this.#read);if(response.status===204)return {receipt,acknowledged:true};if(response.status!==408&&response.status!==503)break;}
      catch{if(attempt===3)break;}
      if(attempt<3)await retryDelay(attempt);
    }
    return {receipt,acknowledged:false};
  }
  async cancel():Promise<void>{const response=await request(this.#base+'/ah/v1/slots/'+this.slotId,'DELETE',this.#read);if(response.status!==204)fail('RELAY_REJECTED');}
}
export async function createReceiverOffer(baseUrl:string,ttlSeconds=900):Promise<ReceiverSession>{
  const base=endpoint(baseUrl);if(!Number.isInteger(ttlSeconds)||ttlSeconds<1||ttlSeconds>900)fail('INVALID_INPUT');
  if(!crypto?.getRandomValues)fail('CRYPTO_UNAVAILABLE');
  const key='ahk1:'+b64e(crypto.getRandomValues(new Uint8Array(32)));
  const response=await request(base+'/ah/v1/slots','POST',undefined,JSON.stringify({ttl_seconds:ttlSeconds}),'application/json');
  if(response.status!==201)fail('RELAY_REJECTED');
  const value=strictJson(await bounded(response,4096),4096);
  if(!value||typeof value!=='object'||Array.isArray(value)||!exact(value as Record<string,unknown>,'expires_at,read_token,slot_id,upload_token'))fail('INVALID_INPUT');
  const raw=value as Record<string,unknown>;
  if(typeof raw.read_token!=='string'||raw.read_token.length!==43||b64d(raw.read_token,32).length!==32)fail('INVALID_INPUT');
  const offer=validOffer({v:1,slot_id:raw.slot_id,upload_token:raw.upload_token,key,expires_at:raw.expires_at});
  return new ReceiverSession(base,offer,raw.read_token);
}
export async function sendLan(handoff:Handoff,capturedHandle:string,offerText:string,baseUrl:string,approved:boolean):Promise<'uploaded'>{
  const offer=parseOffer(offerText),base=endpoint(baseUrl);
  const {capsule}=await handoff.seal(capturedHandle,approved,{slotId:offer.slot_id,key:offer.key,expiresAt:offer.expires_at});
  for(let attempt=0;attempt<4;attempt++){
    if(offer.expires_at<Math.floor(Date.now()/1000)-120)fail('EXPIRED');
    try{
      const response=await request(base+'/ah/v1/slots/'+offer.slot_id+'/capsule','PUT',offer.upload_token,capsule,'application/vnd.apphandoff+jwe');
      if(response.status===201||response.status===200)return 'uploaded';
      if(response.status!==408&&response.status!==503)fail('RELAY_REJECTED');
    }catch(error){if(!(error instanceof HandoffError)||error.code!=='TRANSPORT_UNAVAILABLE')throw error;}
    if(attempt<3)await retryDelay(attempt);
  }
  fail('TRANSPORT_UNAVAILABLE');
}
