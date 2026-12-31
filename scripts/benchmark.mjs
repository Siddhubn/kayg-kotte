import {performance} from 'node:perf_hooks';
import {cpus,totalmem,platform,release} from 'node:os';
import {gzipSync} from 'node:zlib';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
import {makeEnvelope,sealEnvelope,openCapsule} from '../packages/js/dist/codec.js';
const result=await build({entryPoints:['packages/js/src/index.ts'],bundle:true,platform:'browser',format:'esm',target:'es2022',minify:true,write:false});
const bundle=result.outputFiles[0].contents;
const state={a:'x'.repeat(250000),b:'y'.repeat(250000),c:'z'.repeat(250000),d:'w'.repeat(250000)};
const samples=[];
for(let i=0;i<35;i++){
  const env=makeEnvelope({appId:'org.example.notes',stateId:'draft',schemaVersion:1,revision:'r1',subject:null,state});
  const begin=performance.now();const sealed=await sealEnvelope(env);await openCapsule(sealed.capsule,sealed.key,'org.example.notes','draft');
  if(i>=5)samples.push(performance.now()-begin);
}
samples.sort((a,b)=>a-b);
const json={date:new Date().toISOString(),platform:platform(),release:release(),node:process.version,cpu:cpus()[0]?.model,logicalCpus:cpus().length,totalMemory:totalmem(),samples:30,p50Ms:samples[14],p95Ms:samples[28],maxMs:samples[29],rssBytes:process.memoryUsage().rss,coreBundleBytes:bundle.length,coreBundleGzipBytes:gzipSync(bundle).length};
process.stdout.write(JSON.stringify(json,null,2)+'\n');
