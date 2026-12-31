import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {createHandoff,HandoffError} from '../dist/index.js';
if(!globalThis.crypto)globalThis.crypto=webcrypto;
function setup(){
  const db={state:null,revision:null,receipts:new Map()};
  const journalRecords=new Map();
  const journal={async reserve(r){const prior=journalRecords.get(r.transferId);if(!prior)journalRecords.set(r.transferId,r);return prior??null;},async complete(id,digest,scope,receipt){const old=journalRecords.get(id);if(!old||old.digest!==digest||old.scope!==scope)throw Error('bad journal');journalRecords.set(id,{...old,status:'APPLIED',receiptRef:receipt.receiptRef,revision:receipt.revision});},async get(id){return journalRecords.get(id)??null;}};
  const adapter={stateId:'draft',schemaVersion:1,allowedPaths:['/text','/cursor'],capture(){return {state:db.state,revision:db.revision,subject:null};},current(){return {exists:db.state!==null,revision:db.revision,subject:null};},validate(s){if(!s||Object.keys(s).sort().join(',')!=='cursor,text'||typeof s.text!=='string'||!Number.isInteger(s.cursor)||s.cursor<0||s.cursor>s.text.length)throw Error('bad state');},authorize(){return true;},summarize(s){return {label:'Draft',fields:['Text length '+s.text.length]};},async apply(state,ctx){const prior=db.receipts.get(ctx.transferId);if(prior)return prior;if(db.revision!==ctx.expectedRevision)return {status:'not_applied'};db.state=state;db.revision=String(Number(db.revision??0)+1);const receipt={status:'applied',receiptRef:ctx.transferId,revision:db.revision};db.receipts.set(ctx.transferId,receipt);return receipt;},async lookup(id){return db.receipts.get(id)??{status:'not_applied'};}};
  return {db,journal,adapter};
}
test('JS guarded capture, cancel, CAS and replay',async()=>{
  const source=setup(),target=setup();source.db.state={text:'hello',cursor:3};source.db.revision='1';
  const sender=createHandoff({appId:'org.example.notes'}),receiver=createHandoff({appId:'org.example.notes',journal:target.journal});
  sender.register(source.adapter);receiver.register(target.adapter);
  const capture=await sender.capture('draft');const {capsule,key}=await sender.seal(capture.handle,true);
  let preview=await receiver.inspect(capsule,key,'draft');receiver.cancel(preview.handle);assert.equal(target.db.state,null);
  await assert.rejects(()=>receiver.inspect(capsule,'ahk1:'+'_'.repeat(42)+'8','draft'),e=>e.code==='AUTH_FAILED');
  preview=await receiver.inspect(capsule,key,'draft');
  assert.equal((await receiver.apply(preview.handle,true,'create')).status,'applied');
  assert.equal(target.db.state.text,'hello');
  assert.equal(source.db.state.text,'hello');
  preview=await receiver.inspect(capsule,key,'draft');
  assert.equal((await receiver.apply(preview.handle,true,'replace')).status,'already_applied');
  assert.equal(target.db.revision,'1');
});
test('JS rejects accessor capture without invocation',async()=>{
  const x=setup();let invoked=0;
  x.db.state={get text(){invoked++;return 'secret';},cursor:0};x.db.revision='1';
  const handoff=createHandoff({appId:'org.example.notes'});handoff.register(x.adapter);
  await assert.rejects(()=>handoff.capture('draft'),e=>e.code==='INVALID_INPUT');assert.equal(invoked,0);
});
