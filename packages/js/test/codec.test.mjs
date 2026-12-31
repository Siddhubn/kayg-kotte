import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {dirname,resolve} from 'node:path';
import {openAt,sealAt,openCapsule,sealEnvelope,makeEnvelope,strictJson,keyBytes,capsuleDigest,HandoffError} from '../dist/codec.js';
if (!globalThis.crypto) globalThis.crypto=webcrypto;
const fixture=JSON.parse(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)),'../../../protocol/fixtures/known-answer-v1.json')));
const enc=new TextEncoder();
function hex(s){return Uint8Array.from(s.match(/../g), h=>parseInt(h,16));}
test('known answer and negative vectors', async()=>{
  for(const v of fixture.vectors){
    if(v.expected==='VALID'){
      const actual=await openAt(v.capsule,v.key,fixture.test_now_epoch,fixture.expected_app_id,fixture.expected_state_id,v.expected_slot_id);
      assert.deepEqual(JSON.parse(JSON.stringify(actual)),v.envelope,v.id);
      assert.equal(await capsuleDigest(v.capsule),v.capsule_sha256);
      assert.equal(await sealAt(v.envelope,keyBytes(v.key),hex(v.iv_hex),fixture.test_now_epoch),v.capsule,v.id);
    }else await assert.rejects(()=>openAt(v.capsule,v.key,fixture.test_now_epoch,fixture.expected_app_id,fixture.expected_state_id),e=>e.code===v.expected,v.id);
  }
  for(const v of fixture.format_or_auth_negative) await assert.rejects(()=>openAt(v.capsule,v.key,fixture.test_now_epoch,fixture.expected_app_id,fixture.expected_state_id),e=>e.code===v.expected,v.id);
});
test('strict parser rejects adversarial JSON',()=>{
  for(const s of ['{"a":1,"\\u0061":2}','{"constructor":1}','{"x":-0}','{"x":1e-999}','{"x":9007199254740992}','{"x":"\\uD800"}','[] garbage','['.repeat(33)+']'.repeat(33)]) assert.throws(()=>strictJson(enc.encode(s)),HandoffError,s);
});
test('fresh random capsules',async()=>{
  const env=makeEnvelope({appId:'org.example.notes',stateId:'draft',schemaVersion:1,revision:'r1',subject:null,state:{text:'hello'}});
  const a=await sealEnvelope(env),b=await sealEnvelope(env);
  assert.notEqual(a.capsule,b.capsule);assert.notEqual(a.key,b.key);
  assert.deepEqual(JSON.parse(JSON.stringify(await openCapsule(a.capsule,a.key,'org.example.notes','draft'))),env);
});
