import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {chromium} from 'playwright';
import {existsSync} from 'node:fs';
async function serve(){const child=spawn('node',['scripts/serve-demo.mjs'],{cwd:process.cwd(),stdio:['ignore','pipe','pipe']});let line='';for await(const chunk of child.stdout){line+=chunk;if(line.includes('\n'))break;}return {child,url:line.trim()};}
test('real browser file/text preview, cancel, apply and QR image decode',async()=>{
  const {child,url}=await serve();assert.match(url,/^http:\/\/127\.0\.0\.1:/);
  const browser=await chromium.launch({...(existsSync('/usr/bin/google-chrome')?{executablePath:'/usr/bin/google-chrome'}:{}),headless:true,args:['--no-sandbox']});
  try{
    const source=await browser.newContext(),target=await browser.newContext();
    await source.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
    await target.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
    const a=await source.newPage(),b=await target.newPage();await a.goto(url);await b.goto(url);
    await a.locator('#draft').fill('Portable browser draft');await a.locator('#save').click();
    await a.waitForFunction(()=>document.querySelector('#status').textContent==='Local app draft saved.');
    await a.locator('#capture').click();await a.locator('#approve-export').click();
    const capsule=await a.locator('#out-capsule').inputValue();
    await a.locator('#show-key').click();const key=await a.locator('#key-output').textContent();
    await b.locator('#in-capsule').fill(capsule);await b.locator('#in-key').fill(key);
    await b.locator('#inspect').click();await b.waitForTimeout(250);assert.match(await b.locator('#target-preview').textContent(),/Current target exists: false/,await b.locator('#status').textContent());
    await b.locator('#cancel-receive').click();assert.match(await b.locator('#status').textContent(),/cancelled/);
    await b.locator('#inspect').click();await b.locator('#policy').selectOption('create');await b.locator('#confirm').click();await b.waitForTimeout(500);
    assert.match(await b.locator('#status').textContent(),/Commit status: applied/);
    await b.locator('#load').click();await b.waitForFunction(()=>document.querySelector('#draft').value==='Portable browser draft');
    await a.locator('#data-qr').click();
    const png=await a.locator('#qr').evaluate(canvas=>canvas.toDataURL('image/png').split(',')[1]);
    const c=await browser.newContext();await c.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());const page=await c.newPage();await page.goto(url);
    await page.locator('#in-image').setInputFiles({name:'qr.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
    await page.locator('#in-capsule').evaluate(async element=>{for(let i=0;i<50&&!element.value;i++)await new Promise(r=>setTimeout(r,50));});
    assert.equal(await page.locator('#in-capsule').inputValue(),capsule);
    await c.close();await source.close();await target.close();
  }finally{await browser.close();child.kill('SIGTERM');await once(child,'exit');}
});
