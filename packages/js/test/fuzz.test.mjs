import test from 'node:test';
import assert from 'node:assert/strict';
import {strictJson,HandoffError} from '../dist/codec.js';
const enc=new TextEncoder();
function generator(seed){let x=seed>>>0;return ()=>{x=(Math.imul(x,1664525)+1013904223)>>>0;return x;};}
test('10000 seeded valid JSON and hostile byte inputs',()=>{
  const next=generator(20261228),atoms=[null,true,false,0,1,-1,1.25,'ನಮಸ್ಕಾರ 👋','résumé','x'.repeat(20)];
  const value=(depth=0)=>{
    if(depth<4&&next()%5===0)return Array.from({length:next()%4},()=>value(depth+1));
    if(depth<4&&next()%5===0)return Object.fromEntries(Array.from({length:next()%4},(_,i)=>['k'+i,value(depth+1)]));
    return atoms[next()%atoms.length];
  };
  for(let i=0;i<10000;i++){
    const original=value();
    assert.deepEqual(JSON.parse(JSON.stringify(strictJson(enc.encode(JSON.stringify(original))))),original);
    const hostile=Uint8Array.from({length:next()%64},()=>next()%256);
    try{strictJson(hostile);}catch(e){assert.ok(e instanceof HandoffError);}
  }
});
