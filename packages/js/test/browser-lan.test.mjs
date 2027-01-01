import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {chromium} from 'playwright';
import {existsSync} from 'node:fs';
import {startRelay} from '../dist/relay.js';
async function serve(){const child=spawn('node',['scripts/serve-demo.mjs'],{cwd:process.cwd(),stdio:['ignore','pipe','pipe']});let text='';for await(const chunk of child.stdout){text+=chunk;if(text.includes('\n'))break;}return {child,url:text.trim()};}
test('two isolated browser contexts complete explicit LAN handoff',async()=>{
  const {child,url}=await serve();assert.match(url,/^http:\/\/127\.0\.0\.1:/);
  const relay=await startRelay({port:0,allowedOrigins:[url]});
  const browser=await chromium.launch({...(existsSync('/usr/bin/google-chrome')?{executablePath:'/usr/bin/google-chrome'}:{}),headless:true,args:['--no-sandbox']});
  try{
    const aContext=await browser.newContext(),bContext=await browser.newContext();
    const allow=(route)=>{const host=new URL(route.request().url()).hostname;return host==='127.0.0.1'?route.continue():route.abort();};
    await aContext.route('**/*',allow);await bContext.route('**/*',allow);
    const a=await aContext.newPage(),b=await bContext.newPage();await a.goto(url);await b.goto(url);
    await a.locator('#draft').fill('Browser LAN text');await a.locator('#save').click();
    await a.waitForFunction(()=>document.querySelector('#status').textContent==='Local app draft saved.');
    await b.locator('#relay').fill(relay.address);await b.locator('#offer-create').click();
    await b.waitForFunction(()=>document.querySelector('#offer-out').value.startsWith('aho1:'));
    const offer=await b.locator('#offer-out').inputValue();
    await a.locator('#relay').fill(relay.address);await a.locator('#offer-in').fill(offer);
    a.on('dialog',dialog=>dialog.accept());await a.locator('#lan-send').click();
    await a.waitForFunction(()=>document.querySelector('#status').textContent.includes('uploaded'));
    await b.locator('#lan-fetch').click();await b.waitForFunction(()=>document.querySelector('#target-preview').textContent.includes('Current target exists: false'));
    await b.locator('#policy').selectOption('create');await b.locator('#confirm').click();
    await b.waitForFunction(()=>document.querySelector('#status').textContent.includes('Commit status:'));
    assert.match(await b.locator('#status').textContent(),/Commit status: applied; relay ACK sent/);
    await b.locator('#load').click();await b.waitForFunction(()=>document.querySelector('#draft').value==='Browser LAN text');
    await a.locator('#load').click();await a.waitForFunction(()=>document.querySelector('#draft').value==='Browser LAN text');
    await aContext.close();await bContext.close();
  }finally{await browser.close();await relay.close();child.kill('SIGTERM');await once(child,'exit');}
});
