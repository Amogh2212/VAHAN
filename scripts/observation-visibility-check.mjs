import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import {chromium} from 'playwright';
import {createFixtureServer} from './fixtures/e-dashboard.mjs';
const scope=vm.createContext({window:{},document:{querySelector:()=>null},location:{pathname:'/'},URLSearchParams,Intl,Date});
vm.runInContext(await fs.readFile(new URL('../public/system.js',import.meta.url),'utf8'),scope);
const {observationMillis,formatObservation,formatObservationWindow}=scope.window.VahanUI;
assert.equal(observationMillis('2026-12-31T18:30:00.000Z'),Date.parse('2027-01-01T00:00:00+05:30'));
assert.match(formatObservation('2026-12-31T18:30:00.000Z'),/1 Jan 2027.*12:00:00 am IST/);
assert.equal(formatObservationWindow('2026-12-31T18:30:00Z','2027-01-01T00:00:00+05:30'),formatObservation('2026-12-31T18:30:00Z'));
assert.equal(formatObservationWindow('2026-12-31T18:31:00Z','2026-12-31T18:30:00Z'),null);
for(const invalid of [null,undefined,'','2026-01-01','2026-01-01T00:00:00','2026-02-29T00:00:00Z','2026-04-31T00:00:00Z','2026-01-01T24:00:00Z','2026-01-01T00:00:60Z','not a date',123]){
 assert.equal(observationMillis(invalid),null);
 assert.equal(formatObservation(invalid),null);
}
if(process.argv.includes('--contract-only')){console.log('Observation timestamp contract: IST boundary, timezone equality, inverted/invalid/ambiguous/rollover rejection.');process.exit(0);}
const capture=process.env.VAHAN_TEST_REVIEW_MAP?JSON.parse(await fs.readFile(process.env.VAHAN_TEST_REVIEW_MAP,'utf8')):null;
const server=createFixtureServer({reviewMode:Boolean(capture),reviewMapData:capture});
let browser;
try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
 const page=await browser.newPage({viewport:{width:1280,height:900},timezoneId:'America/Los_Angeles',reducedMotion:'reduce'});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
 await page.goto(base+'/?query='+encodeURIComponent('Vehicle registrations in Noida in 2024'));
 await page.locator('#answerObserved').waitFor();
 assert.match(await page.locator('#answerObserved').innerText(),/Oldest fetch: 10 Jan 2025, 5:30:00 am IST/);
 assert.match(await page.locator('#freshness').textContent(),/10 Jan 2025, 5:30:00 am IST/);
 if(capture){
  await page.goto(base+'/?query='+encodeURIComponent('EV registrations across India in November 2026'));
  await page.locator('#answerObserved').waitFor();
  assert.equal(await page.locator('#answerObserved').innerText(),'Fetch time unavailable');
 }
 await page.goto(base+'/compare.html');await page.locator('#leftQuery').fill('Vehicle registrations in Noida in 2024');await page.locator('#rightQuery').fill('Vehicle registrations in Noida in 2023');await page.locator('#compareBtn').click();
 await page.locator('#leftObserved').waitFor();await page.waitForFunction(()=>document.querySelector('#rightObserved').textContent.includes('IST'));
 assert.match(await page.locator('#leftObserved').innerText(),/10 Jan 2025, 5:30:00 am IST/);
 assert.match(await page.locator('#rightObserved').innerText(),/10 Jan 2024, 5:30:00 am IST/);
 for(const width of [320,390,760]){await page.setViewportSize({width,height:850});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+2));}
 if(capture){
  if(process.env.VAHAN_TEST_SCREENSHOT_DIR){
   await fs.mkdir(process.env.VAHAN_TEST_SCREENSHOT_DIR,{recursive:true});
   await page.setViewportSize({width:1280,height:900});
   await page.goto(base+'/?query='+encodeURIComponent('Vehicle registrations in Delhi in November 2026'));
   await page.locator('#answerObserved').waitFor();await page.locator('.scope-detail > summary').click();
   await page.screenshot({path:process.env.VAHAN_TEST_SCREENSHOT_DIR+'/dashboard-observation-captured.png'});
  }
  await page.goto(base+'/map.html');await page.locator('.map-rankings button').first().waitFor();
  assert.match(await page.locator('#coverageText').innerText(),/Saved observations: 31 Dec 2026, 3:20:22 pm IST to 31 Dec 2026, 3:24:53 pm IST/);
  await page.route(url=>url.origin===base&&url.pathname==='/api/map/summary',async route=>{
   const response=await route.fetch(),json=await response.json();
   json.coverage.observationWindow={...json.coverage.observationWindow,from:'invalid',to:'2026-12-31T09:54:53.440Z'};
   return route.fulfill({json});
  });
  await page.reload();await page.locator('.map-rankings button').first().waitFor();
  assert.match(await page.locator('#coverageText').innerText(),/Saved observations: unavailable/);
 }
 assert.deepEqual(errors,[]);
 console.log('Observation visibility browser passed: fixed IST in foreign browser timezone, exact A/B times, missing timestamps, responsive, and guarded Map window.');
}finally{await browser?.close();await new Promise(r=>server.close(r));}
