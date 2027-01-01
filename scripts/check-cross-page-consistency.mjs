// Read-only monitor. No database access, scrape, refresh or publication.
import { pathToFileURL } from 'node:url';
const origin = 'https://vahan-to71.onrender.com';
import { MAP_EV_FUELS, publishedEditions, registrationEvidence, mapEvidence, insightEvidence, compare, checkNationalConsistency } from '../public/consistency-evidence.js';
export { publishedEditions, registrationEvidence, mapEvidence, insightEvidence, compare };
const require = (ok, message) => { if (!ok) throw new Error(message); };
async function get(path,type='json') {
  require(path.startsWith('/')&&!path.startsWith('//'),'Unexpected endpoint');
  const response=await fetch(origin+path,{method:'GET',redirect:'error',signal:AbortSignal.timeout(30_000),headers:{'cache-control':'no-cache'}});
  require(response.ok,'Endpoint HTTP '+response.status+': '+path);
  return type==='json'?response.json():response.text();
}
export async function run(read=get) { return checkNationalConsistency(read); }
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  try{
    const result=await run();
    console.log(JSON.stringify(result,null,2));
    if(result.results.some(r=>r.status!=='match'))process.exitCode=1;
  }catch(e){console.error(JSON.stringify({status:'not_comparable',error:e.message}));process.exitCode=2;}
}
