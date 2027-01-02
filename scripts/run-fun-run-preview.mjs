// User-owned offline review only. No environment keys; no network calls to
// government VAHAN, Render, Neon or AI. Bind loopback only.
import { createFixtureServer } from './fixtures/e-dashboard.mjs';
import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
if(Number(process.versions.node.split('.')[0])<22)throw Error('Node.js 22 or newer is required for this preview.');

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
if(reviewRevision){
 const root=await fs.realpath(fileURLToPath(new URL('..',import.meta.url)));
 const manifest=await fs.readFile(path.join(root,'PREVIEW-SHA256SUMS.txt'),'utf8');
 const seen=new Set();
 for(const line of manifest.trimEnd().split('\n')){
  const match=line.match(/^([a-f0-9]{64})  ([A-Za-z0-9_. \/-]+)$/);
  if(!match)throw Error('Invalid preview integrity manifest. Extract a fresh copy.');
  const [,digest,name]=match;
  if(name.startsWith('/')||name.split('/').some(p=>!p||p==='.'||p==='..')||seen.has(name))throw Error('Invalid preview integrity path.');
  seen.add(name);
  const target=path.join(root,...name.split('/')),actual=await fs.realpath(target);
  if(actual!==target||!(await fs.lstat(target)).isFile())throw Error('Unexpected linked or non-file preview asset.');
  if(createHash('sha256').update(await fs.readFile(target)).digest('hex')!==digest)throw Error('Preview integrity check failed for '+name+'. Extract a fresh copy.');
 }
 for(const required of ['PREVIEW-REVISION.txt','scripts/run-fun-run-preview.mjs','scripts/fixtures/e-dashboard.mjs','public/index.html'])if(!seen.has(required))throw Error('Incomplete preview integrity manifest.');
 if(reviewMapData&&!seen.has('review-map-data.json'))throw Error('Captured map data is not listed in the preview manifest.');
 console.log('Preview integrity checked: '+seen.size+' files.');
}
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
