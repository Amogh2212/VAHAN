import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createFixtureServer} from './fixtures/e-dashboard.mjs';
import {comparisonFixture,comparisonPriorFixture} from './fixtures/dashboard-comparison-data.mjs';
const server=createFixtureServer();
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
const reason='Live refresh queue is full. No new fetch started. Search again later for updated data.';
const deferred=(status,baseData=comparisonFixture,reasonCode='queue_capacity')=>({...structuredClone(baseData),
 dataStatus:status,liveRefresh:{status:'deferred',reason:reasonCode,jobId:null,requiredMonths:['2024-01']},warnings:[reasonCode==='scope_budget'?'This live refresh needs too many year-and-fuel scopes. Choose a smaller period or fewer fuel labels to request fresh data.':reason],
 ...(status==='missing'?{rows:[],trend:[],fuelBreakdown:[],summary:{total:0,monthlyAverage:0,peakMonth:null}}:{}),
 ...(status==='partial'?{rows:baseData.rows.slice(0,1),trend:baseData.trend.slice(0,1),fuelBreakdown:[],summary:{total:baseData.trend[0].count,monthlyAverage:baseData.trend[0].count,peakMonth:baseData.trend[0].month}}:{})
});
try{
 for(const width of [320,390,1280]){
  const page=await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce'});
  let posts=0,polls=0;
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
   const u=new URL(route.request().url());
   if(u.origin!==base)return route.abort();
   if(u.pathname==='/api/query-refresh')polls++;
   if(u.pathname.startsWith('/api/query-refresh/')){polls++;return route.fulfill({status:500,json:{error:'Unexpected poll'}});}
   if(u.pathname==='/api/query'){
    posts++;const q=route.request().postDataJSON().query??'';
    if(q.includes('complete side'))return route.fulfill({json:comparisonPriorFixture});
    const status=q.includes('missing')?'missing':q.includes('partial')?'partial':'stale';
    return route.fulfill({json:deferred(status,comparisonFixture,q.includes('budget')?'scope_budget':'queue_capacity')});
   }
   return route.continue();
  });
  for(const [query,label,total] of [
    ['saved fixture','Saved only','120000'],['partial fixture','Partial','10000'],['missing fixture','Unavailable',''],['budget partial fixture','Partial','10000'],['budget missing fixture','Unavailable','']
  ]){
    const before=posts;
    await page.goto(base+'/?query='+encodeURIComponent(query));
    await page.waitForFunction(label=>document.querySelector('#sourceStatusPill')?.textContent===label,label);
    assert.equal((await page.locator('#total').textContent()).replace(/\D/g,''),total);
    assert.match(await page.locator('#answerStatusMessage').textContent(),query.includes('budget')?/smaller period or fewer fuel labels/i:/Live refresh is busy/);
    assert.equal(await page.locator('#downloadCsvBtn').isDisabled(),true);
    assert.equal(await page.locator('#copyAnswerSummary').isDisabled(),true);
    assert.equal(posts,before+1);
    assert.equal(polls,0);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+2));
  }
  await page.goto(base+'/compare.html?from=nav');
  const before=posts;
  await page.locator('#leftQuery').fill('saved fixture');
  await page.locator('#rightQuery').fill('complete side');
  await page.locator('#compareBtn').click();
  await page.waitForFunction(()=>document.querySelector('#leftStatus')?.textContent==='Saved only');
  assert.match(await page.locator('#deltaSummary').textContent(),/Difference in available data/);
  assert.equal(await page.locator('#downloadCompareCsv').isVisible(),false);
  assert.equal(posts,before+2);assert.equal(polls,0);
  await page.waitForTimeout(2700);
  assert.equal(posts,before+2);assert.equal(polls,0,'deferred is not automatically retried');
  await page.locator('#leftQuery').fill('budget missing fixture');
  await page.locator('#compareBtn').click();
  await page.waitForFunction(()=>document.querySelector('#leftStatus')?.textContent==='Unavailable');
  assert.match(await page.locator('#compareInsight').textContent(),/smaller period or fewer fuel labels/i);
  assert.equal(posts,before+4);assert.equal(polls,0);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+2));
  assert.deepEqual(errors,[]);await page.close();
 }
 console.log('Refresh capacity UI: saved-only, partial, unavailable, retained counts, export held, no polling or retries, responsive Dashboard and Compare.');
}finally{await browser.close();await new Promise(r=>server.close(r));}
