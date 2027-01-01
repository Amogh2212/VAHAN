import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
import {createFixtureServer} from './fixtures/e-dashboard.mjs';
import {createReliabilityReview,reliabilityQuestions} from './fixtures/review-reliability.mjs';
let time=1000;
const demo=createReliabilityReview({now:()=>time,durationMs:500});
assert.equal(demo.request('ordinary real question'),null);
const busy=demo.request(reliabilityQuestions.busy);assert.equal(busy.summary.total,120000);assert.equal(busy.liveRefresh.status,'deferred');
assert.equal(demo.request(reliabilityQuestions.unavailable).rows.length,0);
const expired=demo.request(reliabilityQuestions.expired);assert.equal(demo.poll(expired.liveRefresh.jobId).status,404);
const pending=demo.request(reliabilityQuestions.delayed);assert.equal(demo.poll(pending.liveRefresh.jobId).data.liveRefresh.status,'pending');
time+=500;
const updated=demo.poll(pending.liveRefresh.jobId).data;
assert.equal(updated.summary.total,121000);
assert.equal(updated.trend.reduce((sum,point)=>sum+point.count,0),121000);
assert.equal(updated.rows.reduce((sum,row)=>sum+row.vehicle_count,0),121000);
assert.equal(updated.fuelBreakdown.reduce((sum,row)=>sum+row.count,0),121000);
const ids=Array.from({length:9},()=>demo.request(reliabilityQuestions.delayed).liveRefresh.jobId);
assert.equal(demo.poll(ids[0]).status,404);assert.equal(demo.poll(ids.at(-1)).status,200);
time+=120001;assert.equal(demo.poll(ids.at(-1)).status,404);
const server=createFixtureServer({reviewMode:true});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
try{
 const page=await browser.newPage({viewport:{width:1280,height:900},reducedMotion:'reduce'});
 const errors=[],outside=[],polls=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('request',r=>{if(!r.url().startsWith(base))outside.push(r.url());if(r.url().includes('/api/query-refresh/'))polls.push(r.url());});
 await page.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
 const count=async()=> (await page.request.get(base+'/__requests').then(r=>r.json())).length;
 for(const [link,question,label,total] of [
  ['Simulate busy source',reliabilityQuestions.busy,'Saved only','120000'],
  ['Simulate unavailable data',reliabilityQuestions.unavailable,'Unavailable',''],
  ['Simulate expired refresh',reliabilityQuestions.expired,'Stale','120000'],
 ]){
  await page.goto(base+'/__review-guide');const before=await count();
  await page.getByRole('link',{name:link}).click();
  await page.waitForFunction(question=>document.querySelector('#overviewQueryInput')?.value===question,question);
  assert.equal(await count(),before);await page.locator('#overviewAsk').click();
  await page.waitForFunction(label=>document.querySelector('#sourceStatusPill')?.textContent===label,label);
  assert.equal((await page.locator('#total').textContent()).replace(/\D/g,''),total);
  assert.equal(await count(),before+1);
  assert.match(await page.locator('#answerHeading').textContent(),/Demo:/);
  assert.equal(await page.locator('#copyAnswerSummary').isDisabled(),true);
  if(process.env.VAHAN_TEST_SCREENSHOT_DIR&&link==='Simulate busy source'){
   await page.getByRole('button',{name:'View on dashboard'}).click();
   await fs.mkdir(process.env.VAHAN_TEST_SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:process.env.VAHAN_TEST_SCREENSHOT_DIR+'/review-simulated-busy.png'});
  }
 }
 await page.goto(base+'/__review-guide');const before=await count();
 await page.getByRole('link',{name:'Simulate delayed update'}).click();await page.waitForFunction(question=>document.querySelector('#overviewQueryInput')?.value===question,reliabilityQuestions.delayed);assert.equal(await count(),before);
 await page.locator('#overviewAsk').click();
 await page.waitForFunction(()=>document.querySelector('#sourceStatusPill')?.textContent==='Refreshing');
 const id=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('vahan-dashboard:last-answer:v2')).data.liveRefresh.jobId);
 await page.goto(base+'/account.html');await page.goto(base+'/');
 assert.equal(await count(),before+1);
 await page.waitForFunction(()=>document.querySelector('#total')?.textContent.replace(/\D/g,'')==='121000');
 assert.equal(await count(),before+1);
 assert.ok(polls.some(url=>url.endsWith(id)));
 assert.match(await page.locator('#answerHeading').textContent(),/Demo:/);
 if(process.env.VAHAN_TEST_SCREENSHOT_DIR)await page.screenshot({path:process.env.VAHAN_TEST_SCREENSHOT_DIR+'/review-simulated-updated.png'});
 assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);
 console.log('Offline reliability review: labelled busy, unavailable, expired and delayed simulations; exact arithmetic, bound/expiry, staged search and original job resume, no external requests.');
}finally{await browser.close();await new Promise(r=>server.close(r));}
