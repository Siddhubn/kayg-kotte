import {webcrypto} from 'node:crypto';
import {makeEnvelope,sealEnvelope,openCapsule} from '../dist/codec.js';
if(!globalThis.crypto)globalThis.crypto=webcrypto;
let input='';for await(const part of process.stdin)input+=part;
const req=JSON.parse(input);
let output;
if(req.action==='seal')output=await sealEnvelope(makeEnvelope({appId:'org.example.notes',stateId:'draft',schemaVersion:1,revision:'r1',subject:null,state:req.state}));
else output=await openCapsule(req.capsule,req.key,'org.example.notes','draft');
process.stdout.write(JSON.stringify(output));
