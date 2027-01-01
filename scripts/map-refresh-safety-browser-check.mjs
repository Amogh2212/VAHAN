import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createMapFixtureServer} from './fixtures/map-workspace.mjs';
const server=createMapFixtureServer();
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
try{
 const page=await browser.newPage({viewport:{width:1280,height:900},reducedMotion:'reduce'});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);
 let mode='busy',polls=0,posts=0,initial;
 const id='9a1fc3fe-7a2e-42f3-8edf-de111347f876';
 const initialParams=new URLSearchParams({query:'EV share across all states',from:'2025-12',to:'2025-12'});
 initial=await page.request.get(base+'/api/map/summary?'+initialParams).then(r=>r.json());
 await page.route('**/*',async route=>{
  const u=new URL(route.request().url());
  if(u.origin!==base)return route.abort();
  if(u.pathname==='/api/map/query'){
   posts++;
   if(mode==='busy')return route.fulfill({status:409,json:{error:'Another Map refresh is running. Try again later.'}});
   return route.fulfill({status:202,json:{...initial,liveRefresh:{status:'pending',jobId:id,requiredMonths:['2025-12'],savedStateCount:9,fetchStateCount:36}}});
  }
  if(u.pathname.startsWith('/api/map-refresh/')){
   polls++;
   if(mode==='expired')return route.fulfill({status:404,json:{error:'Original job not found'}});
   const wrong={...initial,states:initial.states.map(s=>s.state==='Delhi'?{...s,total:1,evTotal:1,evShare:1}:s),
     filters:mode==='scope'?{...initial.filters,from:'2025-11',to:'2025-11'}:initial.filters,
     liveRefresh:{status:'complete',jobId:mode==='wrong-id'?'different':id}};
   return route.fulfill({json:wrong});
  }
  return route.continue();
 });
 await page.goto(base+'/map.html?from=report-period&month=2025-12');await page.locator('.map-rankings button').first().waitFor();
 const before=await page.locator('.map-rankings button').first().textContent();
 assert.match(before,/Delhi\s*20%/);
 await page.locator('summary').filter({hasText:'Source & coverage'}).click();
 const button=page.getByRole('button',{name:'Fetch all states'});
 for(const scenario of ['busy','wrong-id','scope','expired']){
  mode=scenario;const priorPolls=polls,priorPosts=posts;
  await button.click();
  const message=scenario==='busy'?/Another Map refresh is running/:scenario==='expired'?/original Map refresh is no longer available/:/refresh response did not match this map|fetch response did not match this map/i;
  await page.locator('#mapFetchStatus').filter({hasText:message}).waitFor();
  assert.match(await page.locator('#mapFetchStatus').getAttribute('class'),/warning/);
  assert.equal(await page.locator('.map-rankings button').first().textContent(),before,'busy or wrong-scope response must leave prior evidence intact');
  assert.equal(await button.isEnabled(),true);
  assert.equal(posts,priorPosts+1);assert.equal(polls,priorPolls+(scenario==='busy'?0:1));
 }
 assert.deepEqual(errors,[]);
 console.log('Map refresh UI: queue busy, wrong job ID, wrong period, expired job retain prior state rankings and unlock explicit retry.');
}finally{await browser.close();await new Promise(r=>server.close(r));}
