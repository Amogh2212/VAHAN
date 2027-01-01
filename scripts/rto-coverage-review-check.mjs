import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
import {createFixtureServer} from './fixtures/e-dashboard.mjs';
const server=createFixtureServer({reviewMode:true});
let browser;
try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
 const page=await browser.newPage({viewport:{width:1280,height:900},reducedMotion:'reduce'});const errors=[],calls=[];
 page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>{const u=new URL(r.request().url());if(u.origin!==base)return r.abort();if(u.pathname.startsWith('/api/'))calls.push([r.request().method(),u.pathname]);return r.continue();});
 await page.goto(base+'/rto-reports.html');const opener=page.locator('#rtoCoverageReviewBtn'),dialog=page.locator('#rtoCoverageReview');
 await opener.waitFor();const before=calls.length;await opener.press('Enter');await dialog.waitFor();
 assert.match(await dialog.innerText(),/2 \/ 100/);assert.match(await dialog.innerText(),/98 incomplete offices lack named evidence/);
 assert.match(await dialog.innerText(),/No individual blocker details/);
 assert.equal(await dialog.locator('.coverage-review-office').count(),0);
 assert.equal(calls.length,before);
 if(process.env.VAHAN_TEST_SCREENSHOT_DIR){await fs.mkdir(process.env.VAHAN_TEST_SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:process.env.VAHAN_TEST_SCREENSHOT_DIR+'/rto-coverage-review-captured.png'});}
 await page.keyboard.press('Escape');assert.equal(await dialog.isVisible(),false);assert.ok(await opener.evaluate(e=>document.activeElement===e));
 // Synthetic named evidence tests only, not a claim about the captured Jan 1 offices.
 const run={snapshotDate:'2027-01-01',completedAt:'2027-01-01T11:19:00Z'};
 const payload={run,expectedRtos:100,completeRtos:97,collectionEligible:false,dailyRegistrationEligible:false,
  missingRtos:[{state:'Delhi',rto:'DL9 TEST OFFICE',validReports:2,missingReports:4,validOemRows:0,expectedOemRows:5,missingOemRows:5},
   {state:'Delhi',rto:'DL52 TEST OFFICE',validReports:6,missingReports:0,validOemRows:3,expectedOemRows:7,missingOemRows:4}],
  currentCycleEvidence:[],partialEvidence:[{state:'Delhi',rto:'DL9 TEST OFFICE',scopes:[{fuelGroup:'EV',vehicleCategory:'2W',total:0},{fuelGroup:'ICE',vehicleCategory:'2W',total:34}]}]};
 await page.route('**/api/rto-reports/readiness',r=>r.fulfill({json:payload}));
 await page.reload();await opener.waitFor();const secondBefore=calls.length;await opener.click();
 assert.match(await dialog.innerText(),/97 \/ 100/);assert.match(await dialog.innerText(),/1 incomplete office lacks named evidence/);
 assert.equal(await dialog.locator('.coverage-review-office').count(),2);
 await dialog.getByText('DL9 TEST OFFICE',{exact:true}).click();
 const office=dialog.locator('.coverage-review-office').filter({hasText:'DL9 TEST OFFICE'});
 const ev=office.locator('.coverage-review-scope').filter({hasText:'2W · EV'});assert.match(await ev.innerText(),/0\s+Verified scope total/);
 const missing=office.locator('.coverage-review-scope').filter({hasText:'3W · EV'});assert.match(await missing.innerText(),/—\s+Evidence unavailable/);
 await dialog.locator('#rtoCoverageReviewSearch').fill('DL52');assert.equal(await dialog.locator('.coverage-review-office').count(),1);
 await dialog.getByText('DL52 TEST OFFICE',{exact:true}).click();assert.match(await dialog.innerText(),/3 \/ 7 expected OEM rows/);
 assert.equal(calls.length,secondBefore);
 for(const width of [320,390,760]){await page.setViewportSize({width,height:850});const box=await dialog.boundingBox();assert.ok(box.x>=0&&box.x+box.width<=width+2);assert.equal(await dialog.evaluate(e=>e.scrollWidth<=e.clientWidth+2),true);}
 await page.keyboard.press('Escape');assert.ok(await opener.evaluate(e=>document.activeElement===e));
 assert.deepEqual(errors,[]);
 console.log('RTO coverage review: captured missing names withheld, exact named blockers, verified zero vs missing, OEM coverage, no fetch and keyboard/mobile passed.');
}finally{await browser?.close();await new Promise(r=>server.close(r));}
