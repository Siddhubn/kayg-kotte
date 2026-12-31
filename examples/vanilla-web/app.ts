import {createHandoff,createIndexedDBJournal,HandoffError} from '../../packages/js/src/index.js';
import {qrText,renderQr,decodeQr} from '../../packages/js/src/qr.js';
import {createReceiverOffer,sendLan,ReceiverSession} from '../../packages/js/src/lan.js';
import type {Journal,Preview,Receipt} from '../../packages/js/src/index.js';
const byId=<T extends HTMLElement>(id:string)=>document.getElementById(id) as T;
const status=byId<HTMLElement>('status');
const say=(message:string)=>{status.textContent=message;};
const input=(id:string)=>byId<HTMLInputElement>(id);
const area=(id:string)=>byId<HTMLTextAreaElement>(id);
const button=(id:string)=>byId<HTMLButtonElement>(id);
let dbPromise:Promise<IDBDatabase>|undefined;
function db():Promise<IDBDatabase>{
  if(!dbPromise)dbPromise=new Promise((resolve,reject)=>{
    const request=indexedDB.open('kayg-kotte-demo-v1',1);
    request.onupgradeneeded=()=>{request.result.createObjectStore('draft');request.result.createObjectStore('receipts');};
    request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(new Error('STORAGE_UNAVAILABLE'));
  });
  return dbPromise;
}
type Draft={text:string;cursor:number;revision:number};
async function readDraft():Promise<Draft|null>{
  const database=await db();return new Promise((resolve,reject)=>{const tx=database.transaction('draft','readonly'),request=tx.objectStore('draft').get(1);request.onsuccess=()=>resolve((request.result as Draft|undefined)??null);request.onerror=()=>reject(new Error('STORAGE_UNAVAILABLE'));});
}
async function saveDraft(text:string,cursor:number):Promise<void>{
  const database=await db();const old=await readDraft();return new Promise((resolve,reject)=>{const tx=database.transaction('draft','readwrite');tx.objectStore('draft').put({text,cursor,revision:(old?.revision??0)+1},1);tx.oncomplete=()=>resolve();tx.onerror=()=>reject(new Error('STORAGE_UNAVAILABLE'));});
}
const adapter={
  stateId:'draft',schemaVersion:1,allowedPaths:['/text','/cursor'],
  async capture(){const draft=await readDraft();if(!draft)throw new HandoffError('VALIDATION_FAILED');return {state:{text:draft.text,cursor:draft.cursor},revision:String(draft.revision),subject:null};},
  async current(){const draft=await readDraft();return {exists:!!draft,revision:draft?String(draft.revision):null,subject:null};},
  validate(state:unknown,version:number){const s=state as Record<string,unknown>;if(version!==1||!s||typeof s!=='object'||Object.keys(s).sort().join(',')!=='cursor,text'||typeof s.text!=='string'||s.text.length>10000||!Number.isInteger(s.cursor)||Number(s.cursor)<0||Number(s.cursor)>(s.text as string).length)throw new HandoffError('VALIDATION_FAILED');},
  authorize(_operation:string,subject:string|null){return subject===null;},
  summarize(state:unknown){const s=state as {text:string};return {label:'Document draft',fields:['Text length '+s.text.length,'Cursor position']};},
  async apply(state:unknown,ctx:{transferId:string;expectedRevision:string|null;subject:string|null;policy:string}){
    if(ctx.subject!==null)throw new HandoffError('DENIED');this.validate(state,1);
    const database=await db();return new Promise<{status:'applied';receiptRef:string;revision:string}|{status:'not_applied'}>((resolve,reject)=>{
      const tx=database.transaction(['draft','receipts'],'readwrite'),drafts=tx.objectStore('draft'),receipts=tx.objectStore('receipts');
      let result:{status:'applied';receiptRef:string;revision:string}|{status:'not_applied'}={status:'not_applied'};
      const prior=receipts.get(ctx.transferId);
      prior.onsuccess=()=>{
        if(prior.result){result=prior.result as typeof result;return;}
        const get=drafts.get(1);
        get.onsuccess=()=>{
          const current=get.result as Draft|undefined;
          if((ctx.policy==='create'&&current)||(ctx.policy==='replace'&&!current)||String(current?.revision??'')!==(ctx.expectedRevision??''))return;
          const newRevision=(current?.revision??0)+1,s=state as {text:string;cursor:number};
          drafts.put({text:s.text,cursor:s.cursor,revision:newRevision},1);
          result={status:'applied',receiptRef:ctx.transferId,revision:String(newRevision)};
          receipts.add(result,ctx.transferId);
        };
      };
      tx.oncomplete=()=>resolve(result);tx.onerror=()=>reject(new Error('STORAGE_UNAVAILABLE'));tx.onabort=()=>reject(new Error('STORAGE_UNAVAILABLE'));
    });
  },
  async lookup(id:string,subject:string|null){if(subject!==null)throw new HandoffError('DENIED');const database=await db();return new Promise<{status:'applied';receiptRef:string;revision:string}|{status:'not_applied'}>((resolve,reject)=>{const req=database.transaction('receipts','readonly').objectStore('receipts').get(id);req.onsuccess=()=>resolve(req.result??{status:'not_applied'});req.onerror=()=>reject(new Error('STORAGE_UNAVAILABLE'));});}
};
const handoff=createHandoff({appId:'org.example.notes',journal:createIndexedDBJournal() as Journal});
handoff.register(adapter);
let captureHandle:string|null=null,prepared:Preview|null=null,preparedLan=false,session:ReceiverSession|null=null;
let sealed:{capsule:string;key?:string}|null=null;
function failure(error:unknown):void{say('Action failed: '+(error instanceof HandoffError?error.code:'STORAGE_UNAVAILABLE')+'. Your existing draft was retained.');}
function run(task:()=>Promise<void>):void{task().catch(failure);}
button('save').onclick=()=>run(async()=>{const field=area('draft');await saveDraft(field.value,field.selectionStart);say('Local app draft saved.');});
button('load').onclick=()=>run(async()=>{const draft=await readDraft();area('draft').value=draft?.text??'';say(draft?'Local app draft loaded.':'No local draft yet.');});
button('capture').onclick=()=>run(async()=>{const result=await handoff.capture('draft');captureHandle=result.handle;byId('source-preview').textContent=result.label+': '+result.fields.join(', ')+'. Expires '+new Date(result.expiresAt*1000).toLocaleString();button('approve-export').disabled=false;button('cancel-export').disabled=false;say('Capture ready. Review and approve export.');});
button('cancel-export').onclick=()=>{if(captureHandle)handoff.cancel(captureHandle);captureHandle=null;button('approve-export').disabled=true;button('cancel-export').disabled=true;say('Export cancelled. Local draft retained.');};
button('approve-export').onclick=()=>run(async()=>{if(!captureHandle)throw new HandoffError('INVALID_INPUT');sealed=await handoff.seal(captureHandle,true);captureHandle=null;area('out-capsule').value=sealed.capsule;area('out-capsule').hidden=false;byId('key-output').textContent='';button('show-data').disabled=false;button('download').disabled=false;button('data-qr').disabled=false;button('key-qr').disabled=false;button('show-key').disabled=false;button('approve-export').disabled=true;say('Encrypted transfer ready. Share key separately.');});
button('show-data').onclick=()=>{byId('key-output').textContent='';byId<HTMLCanvasElement>('qr').hidden=true;area('out-capsule').hidden=false;say('Encrypted text shown. Show key separately.');};
button('show-key').onclick=()=>{byId<HTMLCanvasElement>('qr').hidden=true;area('out-capsule').hidden=true;byId('key-output').textContent=sealed?.key??'';say('Key shown. Keep it separate from ciphertext.');};
button('download').onclick=()=>{if(!sealed)return;const blob=new Blob([sealed.capsule+'\n'],{type:'application/vnd.apphandoff+jwe'}),url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download='checkpoint.ahandoff';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);say('Encrypted file download started.');};
button('data-qr').onclick=()=>run(async()=>{if(!sealed)throw new HandoffError('INVALID_INPUT');byId('key-output').textContent='';area('out-capsule').hidden=false;const canvas=byId<HTMLCanvasElement>('qr');await renderQr(canvas,qrText(sealed.capsule));canvas.hidden=false;say('Data QR shown. Show key separately.');});
button('key-qr').onclick=()=>run(async()=>{if(!sealed?.key)throw new HandoffError('INVALID_INPUT');byId('key-output').textContent='';area('out-capsule').hidden=true;const canvas=byId<HTMLCanvasElement>('qr');const QRCode=await import('qrcode');await QRCode.toCanvas(canvas,sealed.key,{errorCorrectionLevel:'M',margin:4});canvas.hidden=false;say('Key QR shown. Do not photograph it together with data QR.');});
input('in-file').onchange=()=>run(async()=>{const file=input('in-file').files?.[0];if(!file)return;if(file.size>1_398_200)throw new HandoffError('LIMIT_EXCEEDED');area('in-capsule').value=await file.text();say('Encrypted file loaded. Inspect to preview; nothing has been applied.');});
input('in-image').onchange=()=>run(async()=>{const file=input('in-image').files?.[0];if(!file)return;if(file.size>4*1024*1024)throw new HandoffError('LIMIT_EXCEEDED');const bitmap=await createImageBitmap(file);if(bitmap.width*bitmap.height>4_000_000){bitmap.close();throw new HandoffError('LIMIT_EXCEEDED');}const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;const context=canvas.getContext('2d');if(!context)throw new HandoffError('QR_UNAVAILABLE');context.drawImage(bitmap,0,0);bitmap.close();area('in-capsule').value=await decodeQr(context.getImageData(0,0,canvas.width,canvas.height).data,canvas.width,canvas.height);say('QR image decoded locally. Inspect to preview.');});
function showPreview(result:Preview,lan=false):void{prepared=result;preparedLan=lan;byId('target-preview').textContent=result.label+': '+result.fields.join(', ')+'. Current target exists: '+result.targetExists+'. Choose create or explicit replace. Expires '+new Date(result.expiresAt*1000).toLocaleString();button('confirm').disabled=false;button('cancel-receive').disabled=false;input('policy').focus();say('Validated preview. No mutation yet.');}
button('inspect').onclick=()=>run(async()=>showPreview(await handoff.inspect(area('in-capsule').value,input('in-key').value,'draft')));
button('confirm').onclick=()=>run(async()=>{if(!prepared)throw new HandoffError('INVALID_INPUT');const policy=input('policy').value as 'keep'|'create'|'replace';const result=preparedLan&&session?await session.applyAndAck(handoff,prepared.handle,policy as 'create'|'replace',true):{receipt:await handoff.apply(prepared.handle,true,policy),acknowledged:false};prepared=null;button('confirm').disabled=true;say('Commit status: '+result.receipt.status+(preparedLan?'; relay ACK '+(result.acknowledged?'sent':'unconfirmed'):'')+'.');});
button('cancel-receive').onclick=()=>{if(prepared)handoff.cancel(prepared.handle);prepared=null;preparedLan=false;button('confirm').disabled=true;button('cancel-receive').disabled=true;button('inspect').focus();say('Preview cancelled. Local draft retained.');};
button('offer-create').onclick=()=>run(async()=>{session=await createReceiverOffer(input('relay').value,900);area('offer-out').value=session.offerText();say('One-time offer ready. Share it deliberately; it contains a decryption key.');});
button('lan-send').onclick=()=>run(async()=>{const source=await handoff.capture('draft');const approved=window.confirm('Upload encrypted registered draft to the configured local relay?');if(!approved){handoff.cancel(source.handle);say('Upload cancelled.');return;}await sendLan(handoff,source.handle,area('offer-in').value,input('relay').value,true);say('Ciphertext uploaded. Await receiver confirmation.');});
button('lan-fetch').onclick=()=>run(async()=>{if(!session)throw new HandoffError('INVALID_INPUT');const result=await session.inspect(handoff,'draft');if(result)showPreview(result,true);else say('No encrypted upload yet.');});
button('lan-cancel').onclick=()=>run(async()=>{if(!session)return;await session.cancel();session=null;say('Relay slot cancelled. Existing local draft retained.');});
