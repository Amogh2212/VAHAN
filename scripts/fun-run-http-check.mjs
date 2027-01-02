// Real branch HTTP server in a disposable local process. Deliberately no
// Neon, live VAHAN refresh, Groq, Telegram, or background agent credentials.
import assert from 'node:assert/strict';
import net from 'node:net';
import {normalStateScope,buildStateAuditPaths} from '../public/state-consistency-evidence.js';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
const reserve=net.createServer();
await new Promise(resolve=>reserve.listen(0,'127.0.0.1',resolve));
const port=reserve.address().port;await new Promise(resolve=>reserve.close(resolve));
const base='http://127.0.0.1:'+port;
const env={PATH:process.env.PATH,HOME:process.env.HOME,SystemRoot:process.env.SystemRoot,NODE_OPTIONS:process.env.NODE_OPTIONS,
 PORT:String(port),BIND_HOST:'127.0.0.1',NODE_ENV:'production',DATABASE_URL:'',OEM_DATABASE_URL:'',
 REQUIRE_DATABASE_FOR_READINESS:'0',APP_BASE_URL:'https://vahan.invalid',CSRF_SECRET:'isolated-http-test-secret-not-a-real-credential',
 RATE_LIMIT_STORE:'memory',ALLOW_IN_MEMORY_RATE_LIMIT:'1',TRUST_PROXY_HOPS:'0',
 AI_QUERY_PROVIDER:'none',FACTOR_AGENT_PROVIDER:'none',QUERY_AGENT_MODE:'off',
 GEMINI_API_KEY:'',GROQ_API_KEY:'',TELEGRAM_BOT_TOKEN:'',TELEGRAM_ENABLE_POLLING:'0',VAHAN_DISABLE_LIVE_REFRESH:'1',
 DASHBOARD_QUERY_RATE_LIMIT_MAX:'20',EXPENSIVE_RATE_LIMIT_MAX:'20'
};
const child=spawn(process.execPath,['server.mjs'],{env,stdio:['ignore','pipe','pipe']});
let log='';child.stdout.on('data',c=>log+=String(c));child.stderr.on('data',c=>log+=String(c));
async function json(path,body){
 const response=await fetch(base+path,body===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 return {response,data:await response.json()};
}
try{
 let health=null;
 for(let i=0;i<60;i++){
  try{const result=await json('/health');if(result.response.ok){health=result.data;break;}}catch{}
  if(child.exitCode!==null)break;
  await new Promise(r=>setTimeout(r,250));
 }
 assert.equal(health?.status,'ok');assert.equal(health?.liveRefreshDisabled,true);
 // The actual server, not a fixture, serves the new guide and module assets.
 for(const [path,mime,marker] of [
  ['/how-data-works.html','text/html','registration count'],
  ['/overview-story.js','text/javascript','publishedEditions'],
  ['/map-state-table.js','text/javascript','buildCsv'],
  ['/insights-editions.json','application/json','"latest"'],
 ]){
  const response=await fetch(base+path);assert.equal(response.status,200,path);
  assert.ok(response.headers.get('content-type')?.startsWith(mime),path);
  assert.equal(response.headers.get('x-content-type-options'),'nosniff');
  assert.ok((await response.text()).includes(marker),path);
 }
 const meta=await json('/api/metadata/rtos?state=Maharashtra');
 assert.equal(meta.response.status,200);assert.ok(meta.data.rtos.includes('RTO MH04-Mira Bhayander FitnessTrack - MH203'));
 const tg=await json('/api/metadata/rtos?state=Telangana');assert.equal(tg.response.status,200);assert.ok(tg.data.rtos.includes('MULUGU - TG37'));
 for(const [code,state,label] of [
  ['MH203','Maharashtra','RTO MH04-Mira Bhayander FitnessTrack - MH203'],
  ['TG37','Telangana','MULUGU - TG37']
 ]){
  const {response,data}=await json('/api/query',{query:`Vehicle registrations in ${code} RTO in ${state} in November 2026`});
  assert.equal(response.status,200,code+': '+data.error);
  assert.equal(data.filters.rto,label);assert.equal(data.filters.state,state);assert.equal(data.filters.from,'2026-11');
  assert.equal(data.liveRefresh,null);
 }
 const wrong=await json('/api/query',{query:'Vehicle registrations in MH203 RTO in Delhi in November 2026'});
 assert.ok([400,422].includes(wrong.response.status));
 const query='EV share across all states in November 2026';
 const scope={query,from:'2026-10',to:'2026-10',dateSource:'controls'};
 const map=await json('/api/map/summary?'+new URLSearchParams(scope));
 assert.equal(map.response.status,200);assert.equal(map.data.filters.from,'2026-10');assert.equal(map.data.filters.to,'2026-10');
 assert.equal(map.data.filters.metric,'ev_share');assert.equal(map.data.coverage.totalStates,36);
 const refresh=await json('/api/map/query',scope);
 assert.equal(refresh.response.status,200);assert.equal(refresh.data.filters.from,'2026-10');
 assert.equal(refresh.data.liveRefresh.status,'complete');assert.equal(refresh.data.liveRefresh.source,'saved');assert.equal(refresh.data.liveRefresh.jobId??null,null);
 const fuels='Petrol and diesel registrations in Delhi from October to November 2026';
 const exact=await json('/api/map/summary?'+new URLSearchParams({query:fuels}));
 assert.equal(exact.response.status,200,exact.data.error);
 assert.deepEqual(exact.data.filters.fuelFilters,['DIESEL','PETROL']);
 assert.equal(exact.data.coverage.totalStates,1);
 assert.ok(exact.data.states.filter(s=>s.state!=='Delhi').every(s=>s.total===null&&s.status==='incomplete'));
 const auditSelection=normalStateScope({state:'Delhi',month:'2026-11',group:'2w',fuel:'battery'});
 const auditPaths=buildStateAuditPaths(auditSelection);
 for(const [view,path] of Object.entries(auditPaths)){
   const strict=await json(path);assert.equal(strict.response.status,503,"No PostgreSQL must not pass strict evidence");
   const url=new URL(path,base);url.searchParams.delete("savedStorage");
   const result=await json(url.pathname+url.search);assert.equal(result.response.status,200,result.data.error);
   const f=result.data.filters;assert.equal(f.state,'Delhi');assert.equal(f.from,'2026-11');assert.equal(f.to,'2026-11');
   assert.deepEqual([...f.fuelFilters].sort(),[...auditSelection.fuelLabels].sort());
   assert.deepEqual([...f.vehicleCategories].sort(),[...auditSelection.categories].sort());
   if(view==='map')assert.equal(result.data.coverage.totalStates,1);
 }
 const savedFuel=await json('/api/map/query',{query:fuels});
 assert.equal(savedFuel.response.status,200,savedFuel.data.error);assert.equal(savedFuel.data.liveRefresh.source,'saved');
 assert.equal(savedFuel.data.liveRefresh.progress.totalStates,1);assert.equal(savedFuel.data.liveRefresh.savedStateCount,savedFuel.data.coverage.availableStates);
 assert.equal(savedFuel.data.liveRefresh.jobId,null);
 const otherState=await json('/api/map/state/Goa/rtos?'+new URLSearchParams({query:fuels}));
 assert.equal(otherState.response.status,400);
 const aliasState=await json('/api/map/state/Jammu%20and%20Kashmir/rtos?'+new URLSearchParams({query:'EV share in Jammu and Kashmir in November 2026'}));
 assert.equal(aliasState.response.status,200,aliasState.data.error);
 assert.equal(aliasState.data.state.state,'Jammu & Kashmir');
 const aliasTrend=await json('/api/map/state/Jammu%20and%20Kashmir/trend?'+new URLSearchParams({query:'EV share in Jammu and Kashmir in November 2026'}));
 assert.equal(aliasTrend.response.status,200,aliasTrend.data.error);
 assert.equal(aliasTrend.data.filters.state,'Jammu & Kashmir');
 assert.equal(aliasTrend.data.filters.metric,'ev_share');
 assert.equal(aliasTrend.data.from,'2025-12');
 assert.equal(aliasTrend.data.to,'2026-11');
 assert.equal(aliasTrend.data.months.length,12);
 assert.equal(aliasTrend.data.filters.from,aliasTrend.data.from);
 const wrongTrend=await json('/api/map/state/Delhi/trend?'+new URLSearchParams({query:'EV share in Jammu and Kashmir in November 2026'}));
 assert.equal(wrongTrend.response.status,400);

 const wrongAliasState=await json('/api/map/state/Jammu%20and%20Kashmir/rtos?'+new URLSearchParams({query:fuels}));
 assert.equal(wrongAliasState.response.status,400);

 const wrongFuel=await json('/api/map/summary?'+new URLSearchParams({query:'Pure EV share in November 2026'}));
 assert.equal(wrongFuel.response.status,422);
 const broad=await json('/api/map/summary?'+new URLSearchParams({query:'EV share across India January 2026 to January 2027'}));
 assert.equal(broad.response.status,400);
 const malformed=await json('/api/map/summary?'+new URLSearchParams({...scope,from:'2026-13'}));
 assert.equal(malformed.response.status,400);
 const auth=await json('/api/account/export');assert.equal(auth.response.status,401);
 const final=await json('/health');assert.equal(final.data.liveRefreshDisabled,true);
 console.log('Isolated real HTTP server: security headers and static assets, typed manifest, official catalog exact codes, wrong-state held, date-controls GET/POST, saved-only map and protected account export passed.');
}catch(error){console.error(log.slice(-2500));throw error;}
finally{if(child.exitCode===null){child.kill('SIGTERM');await Promise.race([once(child,'exit'),new Promise(r=>setTimeout(()=>{if(child.exitCode===null)child.kill('SIGKILL');r();},2000))]);}}
