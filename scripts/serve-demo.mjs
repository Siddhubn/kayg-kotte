import http from 'node:http';
import https from 'node:https';
import {readFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {isIP} from 'node:net';
const root=resolve('examples/vanilla-web');
const files=new Map([['/','index.html'],['/index.html','index.html'],['/style.css','style.css'],['/dist/app.js','dist/app.js']]);
const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8'};
let host='127.0.0.1',port=0,cert,key;
for(let i=2;i<process.argv.length;i+=2){const option=process.argv[i],value=process.argv[i+1];if(!value)throw Error('missing option');if(option==='--host')host=value;else if(option==='--port')port=Number(value);else if(option==='--cert')cert=value;else if(option==='--key')key=value;else throw Error('invalid option');}
const loopback=['localhost','127.0.0.1','::1'].includes(host);
const privateIp=isIP(host)===4&&(/^(10\.|192\.168\.)/.test(host)||(()=>{const p=host.split('.').map(Number);return p[0]===172&&p[1]>=16&&p[1]<=31;})());
if(!loopback&&!privateIp||!Number.isInteger(port)||port<0||port>65535||Boolean(cert)!==Boolean(key)||!loopback&&!cert)throw Error('private address and TLS required');
const handler=async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
  const expectedHost=(host.includes(':')?'['+host+']':host)+':'+server.address().port;
  if(req.headers.host!==expectedHost){res.writeHead(400);res.end();return;}
  const file=files.get(req.url);
  if(req.method!=='GET'||!file){res.writeHead(404);res.end();return;}
  try{const bytes=await readFile(resolve(root,file));const ext=file.slice(file.lastIndexOf('.'));res.writeHead(200,{'Content-Type':types[ext]});res.end(bytes);}catch{res.writeHead(500);res.end();}
};
const server=cert&&key?https.createServer({cert:readFileSync(cert),key:readFileSync(key),maxHeaderSize:8192},handler):http.createServer({maxHeaderSize:8192},handler);
server.listen(port,host,()=>process.stdout.write((cert?'https':'http')+'://'+(host.includes(':')?'['+host+']':host)+':'+server.address().port+'\n'));
