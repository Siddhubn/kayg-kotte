import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname,resolve} from 'node:path';
import {startRelay} from '../dist/relay.js';
const fixture=JSON.parse(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)),'../../../protocol/fixtures/known-answer-v1.json')));
test('loopback relay capability split, retry and ACK',async()=>{
  const relay=await startRelay({port:0});
  try{
    const create=await fetch(relay.address+'/ah/v1/slots',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ttl_seconds:60})});
    assert.equal(create.status,201);const slot=await create.json();
    const url=relay.address+'/ah/v1/slots/'+slot.slot_id+'/capsule';
    const capsule=fixture.vectors[0].capsule;
    const headers={'Authorization':'Bearer '+slot.upload_token,'Content-Type':'application/vnd.apphandoff+jwe'};
    assert.equal((await fetch(url,{method:'PUT',headers,body:capsule})).status,201);
    assert.equal((await fetch(url,{method:'PUT',headers,body:capsule})).status,200);
    assert.equal((await fetch(url,{method:'PUT',headers,body:capsule+'x'})).status,400);
    assert.equal((await fetch(url,{headers:{Authorization:'Bearer '+slot.upload_token}})).status,404);
    const received=await fetch(url,{headers:{Authorization:'Bearer '+slot.read_token}});
    assert.equal(received.status,200);assert.equal(await received.text(),capsule);
    assert.equal((await fetch(relay.address+'/ah/v1/slots/'+slot.slot_id+'/ack',{method:'POST',headers:{Authorization:'Bearer '+slot.read_token}})).status,204);
    assert.equal((await fetch(relay.address+'/ah/v1/slots/'+slot.slot_id+'/ack',{method:'POST',headers:{Authorization:'Bearer '+slot.read_token}})).status,204);
    assert.equal((await fetch(url,{headers:{Authorization:'Bearer '+slot.read_token}})).status,410);
  }finally{await relay.close();}
});
test('non-loopback requires TLS',async()=>{await assert.rejects(()=>startRelay({host:'192.168.1.12',port:0}));});
