import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import {startRelay} from '../dist/relay.js';
function openssl(args){const run=spawnSync('openssl',args,{stdio:'pipe'});if(run.status!==0)throw Error('openssl failed');}
test('real trusted TLS relay and untrusted cert refusal',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'kayg-tls-'));
  try{
    const caKey=join(dir,'ca.key'),ca=join(dir,'ca.pem'),key=join(dir,'server.key'),csr=join(dir,'server.csr'),cert=join(dir,'server.pem'),ext=join(dir,'ext.cnf');
    openssl(['req','-x509','-newkey','rsa:2048','-nodes','-keyout',caKey,'-out',ca,'-days','1','-subj','/CN=Local test CA']);
    openssl(['req','-newkey','rsa:2048','-nodes','-keyout',key,'-out',csr,'-subj','/CN=127.0.0.1']);
    const {writeFileSync}=await import('node:fs');writeFileSync(ext,'subjectAltName=IP:127.0.0.1\nextendedKeyUsage=serverAuth\n');
    openssl(['x509','-req','-in',csr,'-CA',ca,'-CAkey',caKey,'-CAcreateserial','-out',cert,'-days','1','-extfile',ext]);
    const relay=await startRelay({port:0,tls:{cert:readFileSync(cert),key:readFileSync(key)}});
    try{
      await assert.rejects(()=>fetch(relay.address+'/ah/v1/health'));
      const run=spawn('node',['packages/js/test/tls-client.mjs'],{env:{...process.env,NODE_EXTRA_CA_CERTS:ca},stdio:['pipe','pipe','pipe']});
      run.stdin.end(relay.address);
      let output='',errors='';run.stdout.on('data',chunk=>output+=chunk);run.stderr.on('data',chunk=>errors+=chunk);
      const status=await new Promise(resolve=>run.on('close',resolve));
      assert.equal(status,0,errors);assert.equal(output,'TLS flow passed');
    }finally{await relay.close();}
  }finally{rmSync(dir,{recursive:true,force:true});}
});
