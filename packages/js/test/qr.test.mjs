import test from 'node:test';
import assert from 'node:assert/strict';
import QRCode from 'qrcode';
import {PNG} from 'pngjs';
import {qrText,decodeQr} from '../dist/qr.js';
test('local QR render and image decode',async()=>{
  const text='ah1:'+('A'.repeat(250));
  const png=PNG.sync.read(await QRCode.toBuffer(text,{errorCorrectionLevel:'M',margin:4,scale:4}));
  const decoded=await decodeQr(new Uint8ClampedArray(png.data),png.width,png.height);
  assert.equal(decoded,text);
});
test('QR 900 byte boundary and refusal',()=>{
  assert.equal(qrText('ah1:'+'A'.repeat(896)).length,900);
  assert.throws(()=>qrText('ah1:'+'A'.repeat(897)),e=>e.code==='QR_TOO_LARGE');
  assert.throws(()=>qrText('https://example.com'),e=>e.code==='INVALID_INPUT');
});
