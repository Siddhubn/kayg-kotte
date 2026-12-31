/** Optional ephemeral user-owned relay. It never sees the transfer key or plaintext. */
import http from 'node:http';
import https from 'node:https';
import {isIP} from 'node:net';
import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {strictJson,PROTECTED,b64d} from './codec.js';

const MAX_CAPSULE=1_398_200;
const LIMIT_BYTES=32*1024*1024;
const TYPE='application/vnd.apphandoff+jwe';
const SLOT=/^\/ah\/v1\/slots\/([A-Za-z0-9_-]{22})(?:\/(capsule|ack))?$/;
type Status='OPEN'|'UPLOADED'|'ACKED'|'CANCELLED';
type Slot={id:string;uploadHash:Buffer;readHash:Buffer;owner:string;expiresAt:number;deadline:number;status:Status;bytes?:Buffer;digest?:string;uploading:boolean};
export type RelayOptions={host?:string;port?:number;tls?:{cert:Buffer;key:Buffer};allowedOrigins?:readonly string[]};
const random=(n:number)=>randomBytes(n).toString('base64url');
const hash=(token:string)=>createHash('sha256').update(token,'ascii').digest();
const eq=(a:Buffer,b:Buffer)=>a.length===b.length&&timingSafeEqual(a,b);
function isPrivate(host:string):boolean{
  if(host==='localhost'||host==='127.0.0.1'||host==='::1')return true;
  if(isIP(host)===4){const p=host.split('.').map(Number);return p[0]===10||p[0]===172&&p[1]!>=16&&p[1]!<=31||p[0]===192&&p[1]===168;}
  return isIP(host)===6&&/^f[cd]/i.test(host);
}
function isLoopback(host:string):boolean{return host==='localhost'||host==='127.0.0.1'||host==='::1';}
function send(res:ServerResponse,status:number,body?:object|Buffer,type='application/json'):void{
  res.statusCode=status;res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
  if(body===undefined){res.end();return;}
  const bytes=Buffer.isBuffer(body)?body:Buffer.from(JSON.stringify(body));
  res.setHeader('Content-Type',type);res.setHeader('Content-Length',String(bytes.length));res.end(bytes);
}
function error(res:ServerResponse,status:number,code:string):void{send(res,status,{code});}
async function body(req:IncomingMessage,max:number):Promise<Buffer>{
  const length=req.headers['content-length'];
  if(typeof length!=='string'||!/^(?:0|[1-9][0-9]*)$/.test(length)||Number(length)>max||req.headers['transfer-encoding']||req.headers['content-encoding'])throw new Error('body');
  const pieces:Buffer[]=[];let count=0;
  for await(const chunk of req){const bytes=Buffer.from(chunk as Buffer);count+=bytes.length;if(count>max)throw new Error('body');pieces.push(bytes);}
  if(count!==Number(length))throw new Error('body');
  return Buffer.concat(pieces,count);
}
function token(req:IncomingMessage):string|null{
  const header=req.headers.authorization;
  if(typeof header!=='string'||!/^Bearer [A-Za-z0-9_-]{43}$/.test(header))return null;
  return header.slice(7);
}
function validCapsule(bytes:Buffer):boolean{
  if(bytes.some(byte=>byte<33||byte>126))return false;
  const parts=bytes.toString('ascii').split('.');
  if(parts.length!==5||parts[0]!==`ah1:${PROTECTED}`||parts[1]!==''||parts[2]?.length!==16||parts[4]?.length!==22)return false;
  try{return b64d(parts[2]!,12).length===12&&b64d(parts[3]!).length>0&&b64d(parts[4]!,16).length===16;}
  catch{return false;}
}
export async function startRelay(options:RelayOptions={}):Promise<{close:()=>Promise<void>;address:string}>{
  const host=options.host??'127.0.0.1',port=options.port??8765;
  if(!isPrivate(host)||!Number.isInteger(port)||port<0||port>65535||(!isLoopback(host)&&!options.tls))throw new Error('INVALID_INPUT');
  const origins=new Set(options.allowedOrigins??[]);
  for(const origin of origins)if(!/^https:\/\/[^/?#@]+$/.test(origin)&&!/^http:\/\/(localhost|127\.0\.0\.1)(?::[0-9]+)?$/.test(origin))throw new Error('INVALID_INPUT');
  const slots=new Map<string,Slot>();let used=0,inflight=0,requests=0;
  const rates=new Map<string,{minute:number;creates:number;requests:number}>();
  const cleanup=()=>{const now=performance.now();for(const [id,slot] of slots){if(slot.deadline<=now&&slot.status!=='ACKED'&&slot.status!=='CANCELLED'){if(slot.bytes){used-=slot.bytes.length;slot.bytes=undefined;}slot.status='CANCELLED';}if(slot.deadline+120000<=now)slots.delete(id);}};
  const handler=async(req:IncomingMessage,res:ServerResponse)=>{
    requests++;res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
    try{
      if(requests>100){error(res,503,'RELAY_FULL');return;}
      const raw=req.rawHeaders;for(const name of ['host','authorization','content-length','transfer-encoding','origin'])if(raw.filter((_,i)=>i%2===0&&raw[i]!.toLowerCase()===name).length>1){error(res,400,'INVALID_INPUT');return;}
      const expectedHost=host.includes(':')?'['+host+']':host;
      const addressHost=expectedHost+':'+(server.address() as {port:number}).port;
      if(req.headers.host!==addressHost){error(res,400,'INVALID_INPUT');return;}
      const origin=req.headers.origin;if(typeof origin==='string'&&!origins.has(origin)){error(res,403,'DENIED');return;}
      if(typeof origin==='string'){res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');}
      if(req.method==='OPTIONS'&&origin&&(SLOT.test(req.url??'')||req.url==='/ah/v1/slots')){
        res.setHeader('Access-Control-Allow-Methods','GET,PUT,POST,DELETE,OPTIONS');
        res.setHeader('Access-Control-Allow-Headers','Authorization,Content-Type');send(res,204);return;
      }
      const ip=req.socket.remoteAddress??'unknown';
      const minute=Math.floor(Date.now()/60000),rate=rates.get(ip)??{minute,creates:0,requests:0};
      if(rate.minute!==minute){rate.minute=minute;rate.creates=0;rate.requests=0;}
      if(!rates.has(ip)&&rates.size>=2048){error(res,429,'RELAY_FULL');return;}
      rates.set(ip,rate);rate.requests++;
      if(rate.requests>120){error(res,429,'RELAY_FULL');return;}
      if(req.url==='/ah/v1/health'&&req.method==='GET'){send(res,200,{status:'ok',protocol:1});return;}
      if(req.url==='/ah/v1/slots'&&req.method==='POST'){
        if(req.headers['content-type']!=='application/json'){error(res,415,'INVALID_INPUT');return;}
        if(++rate.creates>10||slots.size>=256||Array.from(slots.values()).filter(s=>s.owner===ip&&s.status!=='ACKED'&&s.status!=='CANCELLED').length>=16){error(res,429,'RELAY_FULL');return;}
        let requested:unknown;try{const bytes=await body(req,4096);requested=strictJson(bytes,4096);}catch{error(res,400,'INVALID_INPUT');return;}
        if(!requested||typeof requested!=='object'||Array.isArray(requested)||Object.keys(requested).join(',')!=='ttl_seconds'||!Number.isInteger((requested as {ttl_seconds:number}).ttl_seconds)|| (requested as {ttl_seconds:number}).ttl_seconds<1||(requested as {ttl_seconds:number}).ttl_seconds>900){error(res,400,'INVALID_INPUT');return;}
        const ttl=(requested as {ttl_seconds:number}).ttl_seconds;
        let id=random(16);while(slots.has(id))id=random(16);
        const upload=random(32),read=random(32),expiresAt=Math.floor(Date.now()/1000)+ttl;
        slots.set(id,{id,uploadHash:hash(upload),readHash:hash(read),owner:ip,expiresAt,deadline:performance.now()+ttl*1000,status:'OPEN',uploading:false});
        send(res,201,{slot_id:id,upload_token:upload,read_token:read,expires_at:expiresAt});return;
      }
      const match=SLOT.exec(req.url??'');if(!match){error(res,404,'SLOT_GONE');return;}
      const slot=slots.get(match[1]!),bearer=token(req);
      if(!slot||!bearer){error(res,404,'SLOT_GONE');return;}
      const suffix=match[2],upload=req.method==='PUT'&&suffix==='capsule';
      const allowed=upload?eq(hash(bearer),slot.uploadHash):eq(hash(bearer),slot.readHash);
      if(!allowed){error(res,404,'SLOT_GONE');return;}
      if(slot.deadline<=performance.now()){error(res,410,'SLOT_GONE');return;}
      if(upload){
        if(req.headers['content-type']!==TYPE){error(res,415,'INVALID_INPUT');return;}
        const length=Number(req.headers['content-length']);
        if(!Number.isSafeInteger(length)||length<1||length>MAX_CAPSULE){error(res,413,'LIMIT_EXCEEDED');return;}
        if(slot.uploading){error(res,409,'CONFLICT');return;}
        if(slot.status!=='OPEN'&&slot.status!=='UPLOADED'){error(res,410,'SLOT_GONE');return;}
        if(slot.status==='OPEN'&&used+inflight+length>LIMIT_BYTES){error(res,503,'RELAY_FULL');return;}
        const initialStatus=slot.status;
        slot.uploading=true;inflight+=length;
        let bytes:Buffer;
        try{bytes=await body(req,MAX_CAPSULE);}catch{slot.uploading=false;inflight-=length;error(res,400,'INVALID_INPUT');return;}
        slot.uploading=false;inflight-=length;
        if(slot.deadline<=performance.now()||slot.status!==initialStatus){error(res,410,'SLOT_GONE');return;}
        if(!validCapsule(bytes)){error(res,400,'INVALID_INPUT');return;}
        const digest=createHash('sha256').update(bytes).digest('hex');
        if(slot.status==='UPLOADED'){if(slot.digest===digest&&slot.bytes?.equals(bytes)){send(res,200);return;}error(res,409,'CONFLICT');return;}
        used+=bytes.length;slot.bytes=bytes;slot.digest=digest;slot.status='UPLOADED';send(res,201);return;
      }
      if(req.method==='GET'&&suffix==='capsule'){if(slot.status==='OPEN'){send(res,204);return;}if(slot.status==='UPLOADED'&&slot.bytes){send(res,200,slot.bytes,TYPE);return;}error(res,410,'SLOT_GONE');return;}
      if(req.method==='POST'&&suffix==='ack'){
        if(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'){error(res,400,'INVALID_INPUT');return;}
        if(slot.status==='ACKED'){send(res,204);return;}if(slot.status==='OPEN'){error(res,409,'CONFLICT');return;}
        if(slot.status!=='UPLOADED'){error(res,410,'SLOT_GONE');return;}
        used-=slot.bytes?.length??0;slot.bytes=undefined;slot.status='ACKED';send(res,204);return;
      }
      if(req.method==='DELETE'&&suffix===undefined){if(slot.status==='ACKED'){error(res,409,'CONFLICT');return;}if(slot.status==='CANCELLED'){send(res,204);return;}used-=slot.bytes?.length??0;slot.bytes=undefined;slot.status='CANCELLED';send(res,204);return;}
      error(res,405,'INVALID_INPUT');
    }catch{error(res,503,'TRANSPORT_UNAVAILABLE');}
    finally{requests--;}
  };
  const server=options.tls?https.createServer({...options.tls,maxHeaderSize:8192},handler):http.createServer({maxHeaderSize:8192},handler);
  server.maxHeadersCount=40;server.headersTimeout=15000;server.requestTimeout=15000;server.timeout=10000;
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(port,host,()=>{server.off('error',reject);resolve();});});
  const timer=setInterval(cleanup,5000);timer.unref();
  const bound=(server.address() as {port:number}).port;
  return {address:(options.tls?'https':'http')+'://'+(host.includes(':')?'['+host+']':host)+':'+bound,
    close:async()=>{clearInterval(timer);await new Promise<void>((resolve,reject)=>server.close(err=>err?reject(err):resolve()));slots.clear();}};
}
