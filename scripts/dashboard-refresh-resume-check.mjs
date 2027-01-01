import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createFixtureServer} from './fixtures/e-dashboard.mjs';
import {comparisonFixture} from './fixtures/dashboard-comparison-data.mjs';

const server=createFixtureServer();
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port;
const query='Vehicle registrations in Noida in 2024';
const nextQuery='Vehicle registrations in Delhi in November 2026';
const jobId='d6710419-bf4a-4994-9504-a3b1b5e01c2a';
const wrongId='81267bc0-f1fe-4afc-babb-db78352e1d40';
const initial=structuredClone(comparisonFixture);
const fresh=structuredClone(comparisonFixture);
fresh.summary.total+=100;fresh.summary.monthlyAverage=fresh.summary.total/12;
fresh.summary.peakMonthCount+=100;fresh.rows[0].vehicle_count+=100;
fresh.trend[0].count+=100;fresh.fuelBreakdown[0].count+=100;
fresh.freshness.lastFetchedAt='2025-01-11T00:00:00Z';
fresh.liveRefresh={jobId,status:'complete'};
const pending=(id,hasRows=true)=>({...structuredClone(initial),dataStatus:'refreshing',
  liveRefresh:{jobId:id,status:'pending',rolling:true,requiredMonths:['2024-01']},
  ...(!hasRows?{rows:[],trend:[],fuelBreakdown:[],summary:{total:0,monthlyAverage:0,peakMonth:null}}:{})});
const browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
const reports=[];
try {
 for(const scenario of [
  {name:'Resume original opaque job after navigation',mode:'success',id:jobId,hasRows:true,label:'Complete',total:'120100'},
  {name:'Expired job retains saved evidence',mode:'expired',id:jobId,hasRows:true,label:'Stale',total:'120000'},
  {name:'Expired job without rows remains unavailable',mode:'expired',id:jobId,hasRows:false,label:'Fetch failed',total:''},
  {name:'Wrong job response never replaces saved scope',mode:'wrong',id:jobId,hasRows:true,label:'Stale',total:'120000'},
  {name:'Malformed response is held',mode:'invalid',id:jobId,hasRows:true,label:'Stale',total:'120000'},
  {name:'Mismatched monthly arithmetic is held',mode:'bad-total',id:jobId,hasRows:true,label:'Stale',total:'120000'},
  {name:'Network failure marks original answer stale',mode:'network',id:jobId,hasRows:true,label:'Stale',total:'120000'},
  {name:'Legacy numeric IDs are not resumed after deployment',mode:'legacy',id:'1',hasRows:true,label:'Stale',total:'120000'},
 ]){
  const page=await browser.newPage({viewport:{width:1280,height:900},reducedMotion:'reduce'});
  const posts=[],polls=[],errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  // Keep the original poll unresolved until we leave and return. The tests
  // assert request counts from the browser, not a mocked controller.
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==base)return route.abort();
    if(url.pathname==='/api/query'){
      posts.push(route.request().postDataJSON());
      return route.fulfill({json:pending(scenario.id,scenario.hasRows)});
    }
    if(url.pathname.startsWith('/api/query-refresh/')){
      polls.push(url.pathname);
      if(scenario.mode==='expired')return route.fulfill({status:404,json:{error:'Refresh job not found'}});
      if(scenario.mode==='network')return route.abort('failed');
      if(scenario.mode==='wrong')return route.fulfill({json:{...fresh,liveRefresh:{jobId:wrongId,status:'complete'}}});
      if(scenario.mode==='invalid')return route.fulfill({json:{liveRefresh:{jobId,status:'complete'}}});
      if(scenario.mode==='bad-total')return route.fulfill({json:{...fresh,summary:{...fresh.summary,total:1}}});
      return route.fulfill({json:fresh});
    }
    return route.continue();
  });
  await page.goto(base+'/?query='+encodeURIComponent(query));
  await page.waitForFunction(()=>document.querySelector('#sourceStatusPill')?.textContent==='Refreshing');
  assert.equal(posts.length,1);
  await page.goto(base+'/account.html');
  const before=polls.length;
  await page.goto(base+'/');
  assert.match(await page.locator('#answerHeading').textContent(),/Noida in 2024/);
  assert.equal(posts.length,1,'returning must not post a new query');
  await page.waitForFunction(label=>document.querySelector('#sourceStatusPill')?.textContent===label,scenario.label,{timeout:10000});
  await page.waitForFunction(total=>document.querySelector('#total')?.textContent.replace(/\D/g,'')===total,scenario.total);
  assert.equal(posts.length,1);
  assert.equal(polls.length,before+(scenario.mode==='legacy'?0:1));
  if(scenario.label!=='Complete'){
    assert.equal(await page.locator('#downloadCsvBtn').isDisabled(),true);
    assert.equal(await page.locator('#copyAnswerSummary').isDisabled(),true);
  }
  // A second visit restores the final/stale answer, not a pending job.
  await page.goto(base+'/account.html');await page.goto(base+'/');
  assert.equal(await page.locator('#sourceStatusPill').textContent(),scenario.label);
  assert.equal(posts.length,1);
  assert.equal(polls.length,before+(scenario.mode==='legacy'?0:1));
  await page.reload();
  assert.equal(await page.locator('#overviewQueryInput').isVisible(),true,'explicit reload keeps its previous reset behavior');
  assert.deepEqual(errors,[]);
  reports.push(scenario.name);
  await page.close();
 }
 // An already-issued status GET may complete late even after a newer query.
 const page=await browser.newPage({viewport:{width:1280,height:900},reducedMotion:'reduce'});
 let release,started;
 const gate=new Promise(r=>release=r), pollStarted=new Promise(r=>started=r);
 const posts=[],errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.origin!==base)return route.abort();
  if(url.pathname==='/api/query'){
   const body=route.request().postDataJSON();posts.push(body.query);
   if(body.query===nextQuery)return route.fulfill({json:{...fresh,liveRefresh:null,filters:{...fresh.filters,state:'Delhi',rto:null},summary:{...fresh.summary,total:7}}});
   return route.fulfill({json:pending(jobId)});
  }
  if(url.pathname.startsWith('/api/query-refresh/')){
   started();await gate;
   try{await route.fulfill({json:fresh});}catch{/* browser cancelled obsolete GET */}
   return;
  }
  return route.continue();
 });
 try{
  await page.goto(base+'/?query='+encodeURIComponent(query));
  await pollStarted;
  await page.locator('#queryLauncher').click();
  await page.locator('#queryInput').fill(nextQuery);
  await page.locator('#queryForm').evaluate(form=>form.requestSubmit());
  await page.waitForFunction(()=>document.querySelector('#total')?.textContent==='7');
  release();await page.waitForTimeout(500);
  assert.equal(await page.locator('#total').textContent(),'7');
  assert.equal(await page.locator('#answerHeading').textContent(),nextQuery);
  assert.deepEqual(posts,[query,nextQuery]);assert.deepEqual(errors,[]);
  reports.push('Late status GET cannot overwrite a newer submitted answer');
 }finally{release();await page.close();}
 // A quota failure must not resurrect a previous saved scope.
 const quota=await browser.newPage({viewport:{width:1280,height:900},reducedMotion:'reduce'});
 const quotaErrors=[];quota.on('pageerror',e=>quotaErrors.push(e.message));
 try{
  await quota.goto(base+'/?query='+encodeURIComponent(query));
  await quota.waitForFunction(()=>document.querySelector('#total')?.textContent.replace(/\D/g,'')==='120000');
  assert.ok(await quota.evaluate(()=>sessionStorage.getItem('vahan-dashboard:last-answer:v2')));
  await quota.evaluate(()=>{
   const original=Storage.prototype.setItem;
   Storage.prototype.setItem=function(key,value){
    if(key==='vahan-dashboard:last-answer:v2')throw new DOMException('Test quota exceeded','QuotaExceededError');
    return original.call(this,key,value);
   };
  });
  await quota.locator('#queryLauncher').click();
  await quota.locator('#queryInput').fill('Vehicle registrations in Noida in 2023');
  await quota.locator('#queryForm').evaluate(form=>form.requestSubmit());
  await quota.waitForFunction(()=>document.querySelector('#total')?.textContent.replace(/\D/g,'')==='100000');
  assert.equal(await quota.evaluate(()=>sessionStorage.getItem('vahan-dashboard:last-answer:v2')),null);
  await quota.goto(base+'/account.html');await quota.goto(base+'/');
  assert.equal(await quota.locator('#overviewQueryInput').isVisible(),true);
  assert.deepEqual(quotaErrors,[]);
  reports.push('Quota failure clears previous stored scope without losing the in-page result');
 }finally{await quota.close();}
 console.log('Dashboard refresh resume:',reports.length,'scenarios passed.\n'+reports.join('\n'));
}finally{await browser.close();await new Promise(r=>server.close(r));}
