#!/usr/bin/env node
/** Node-only command line entry. No network or files opened for help/doctor. */
import {readFileSync} from 'node:fs';
import {startRelay} from './relay.js';

const usage=`kayg-kotte AppHandoff development CLI
Usage: apphandoff --help | doctor | relay [--host ADDRESS] [--port NUMBER] [--cert FILE --key FILE] [--origin EXACT_ORIGIN]

relay defaults to loopback HTTP. A non-loopback address requires a trusted TLS certificate and key.
Stop relay with Ctrl-C. No account, telemetry or background service is started.`;
async function main(args:string[]):Promise<number>{
  if(args.length===0||args[0]==='--help'||args[0]==='-h'){process.stdout.write(usage+'\n');return 0;}
  if(args[0]==='doctor'&&args.length===1){process.stdout.write(`AppHandoff development build; Node ${process.version}; WebCrypto ${typeof globalThis.crypto?.subtle==='object'?'available':'unavailable'}; relay idle\n`);return 0;}
  if(args[0]!=='relay'){process.stderr.write('Invalid command. Use --help.\n');return 2;}
  let host='127.0.0.1',port=8765,certPath:string|undefined,keyPath:string|undefined;
  const allowedOrigins:string[]=[];
  for(let i=1;i<args.length;i+=2){
    const option=args[i],value=args[i+1];if(!value){process.stderr.write('Invalid option. Use --help.\n');return 2;}
    if(option==='--host')host=value;else if(option==='--port')port=Number(value);
    else if(option==='--cert')certPath=value;else if(option==='--key')keyPath=value;
    else if(option==='--origin')allowedOrigins.push(value);
    else{process.stderr.write('Invalid option. Use --help.\n');return 2;}
  }
  if(Boolean(certPath)!==Boolean(keyPath)){process.stderr.write('Both --cert and --key are required for TLS.\n');return 2;}
  try{
    const tls=certPath&&keyPath?{cert:readFileSync(certPath),key:readFileSync(keyPath)}:undefined;
    const relay=await startRelay({host,port,tls,allowedOrigins});
    process.stdout.write(`Relay listening at ${relay.address}\n`);
    const stop=async()=>{await relay.close();process.exit(0);};
    process.once('SIGINT',stop);process.once('SIGTERM',stop);
    return 0;
  }catch{process.stderr.write('Relay could not start. Check bind address, TLS files and port.\n');return 1;}
}
main(process.argv.slice(2)).then(code=>{if(code!==0)process.exitCode=code;}).catch(()=>{process.stderr.write('Command failed.\n');process.exitCode=1;});
