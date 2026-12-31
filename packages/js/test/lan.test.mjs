import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {startRelay} from '../dist/relay.js';
import {createReceiverOffer,sendLan} from '../dist/lan.js';
import {createHandoff} from '../dist/index.js';
if(!globalThis.crypto)globalThis.crypto=webcrypto;
function adapter(box){return {stateId:'draft',schemaVersion:1,allowedPaths:['/text','/cursor'],capture:()=>({state:box.state,revision:box.rev,subject:null}),current:()=>({exists:!!box.state,revision:box.rev,subject:null}),validate(s){if(!s||Object.keys(s).sort().join(',')!=='cursor,text'||typeof s.text!=='string'||!Number.isInteger(s.cursor))throw Error('schema');},authorize:()=>true,summarize:()=>({label:'Draft',fields:['Text','Cursor']}),async apply(state,ctx){if(box.rev!==ctx.expectedRevision)return {status:'not_applied'};box.state=state;box.rev='1';box.receipt={status:'applied',receiptRef:ctx.transferId,revision:'1'};return box.receipt;},async lookup(){return box.receipt??{status:'not_applied'};}};}
test('real local LAN receiver offer to committed ACK',async()=>{
  const relay=await startRelay({port:0});
  try{
    const senderBox={state:{text:'LAN text',cursor:3},rev:'1'},receiverBox={state:null,rev:null};
    const records=new Map();const journal={async reserve(r){const prior=records.get(r.transferId);if(!prior)records.set(r.transferId,r);return prior??null;},async complete(id,digest,scope,receipt){records.set(id,{...records.get(id),status:'APPLIED',receiptRef:receipt.receiptRef,revision:receipt.revision});},async get(id){return records.get(id)??null;}};
    const sender=createHandoff({appId:'org.example.notes'}),receiver=createHandoff({appId:'org.example.notes',journal});
    sender.register(adapter(senderBox));receiver.register(adapter(receiverBox));
    const session=await createReceiverOffer(relay.address,60);
    const captured=await sender.capture('draft');
    assert.equal(await sendLan(sender,captured.handle,session.offerText(),relay.address,true),'uploaded');
    const preview=await session.inspect(receiver,'draft');assert.equal(preview.targetExists,false);
    const result=await session.applyAndAck(receiver,preview.handle,'create',true);
    assert.equal(result.receipt.status,'applied');assert.equal(result.acknowledged,true);
    assert.equal(receiverBox.state.text,'LAN text');assert.equal(senderBox.state.text,'LAN text');
    assert.equal(await session.fetchCapsule().catch(e=>e.code),'SLOT_GONE');
  }finally{await relay.close();}
});
