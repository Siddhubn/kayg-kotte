/** Optional local QR provider. Loaded only when the caller invokes it. */
import {HandoffError} from './codec.js';
export function qrText(capsule:string):string{
  if(typeof capsule!=='string'||!capsule.startsWith('ah1:')||!/^[!-~]+$/.test(capsule))throw new HandoffError('INVALID_INPUT');
  if(new TextEncoder().encode(capsule).length>900)throw new HandoffError('QR_TOO_LARGE');
  return capsule;
}
export async function renderQr(canvas:HTMLCanvasElement,capsule:string):Promise<void>{
  qrText(capsule);
  try{const QRCode=await import('qrcode');await QRCode.toCanvas(canvas,capsule,{errorCorrectionLevel:'M',margin:4,scale:4});}
  catch{throw new HandoffError('QR_UNAVAILABLE');}
}
export async function decodeQr(pixels:Uint8ClampedArray,width:number,height:number):Promise<string>{
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width*height>4_000_000||pixels.byteLength!==width*height*4)throw new HandoffError('LIMIT_EXCEEDED');
  try{const module=await import('jsqr');const jsQR=module.default as unknown as (data:Uint8ClampedArray,w:number,h:number,options:{inversionAttempts:string})=>{data:string}|null;const result=jsQR(pixels,width,height,{inversionAttempts:'attemptBoth'});if(!result)throw new HandoffError('INVALID_INPUT');return qrText(result.data);}
  catch(error){if(error instanceof HandoffError)throw error;throw new HandoffError('QR_UNAVAILABLE');}
}
