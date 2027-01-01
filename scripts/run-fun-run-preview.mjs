// User-owned offline review only. No environment keys; no network calls to
// government VAHAN, Render, Neon or AI. Bind loopback only.
import { createFixtureServer } from './fixtures/e-dashboard.mjs';
import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
const args=process.argv.slice(2);
const open=args.includes('--open');
const port=Number(args.find(arg=>arg!=='--open')??8475);
if(!Number.isSafeInteger(port)||port<1024||port>65535)throw new Error('Choose a valid local port (1024–65535).');
let reviewMapData=null;
try{reviewMapData=JSON.parse(await fs.readFile(new URL('../review-map-data.json',import.meta.url),'utf8'));}
catch(error){if(error.code!=='ENOENT')throw error;}
let reviewRevision=null;
try{reviewRevision=(await fs.readFile(new URL('../PREVIEW-REVISION.txt',import.meta.url),'utf8')).trim();}
catch(error){if(error.code!=='ENOENT')throw error;}
const server=createFixtureServer({reviewMode:true,reviewMapData,reviewRevision});
server.listen(port,'127.0.0.1',()=>{
 const url='http://127.0.0.1:'+port;
 console.log('VAHAN private offline review: '+url+'\nLeave this window open while reviewing. Ctrl+C stops it.');
 if(open) {
  const guide=url+'/__review-guide';
  const commands=process.platform==='win32'?['cmd.exe',['/d','/s','/c','start','',guide]]:process.platform==='darwin'?['open',[guide]]:['xdg-open',[guide]];
  const child=spawn(commands[0],commands[1],{stdio:'ignore',detached:true});
  child.on('error',()=>console.log('Could not open browser automatically. Open '+url+' manually.'));
  child.unref();
 }
});
