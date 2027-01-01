import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
import {createFixtureServer} from './fixtures/e-dashboard.mjs';
let browser;
const server=createFixtureServer();
const run={snapshotDate:'2027-01-01',completedAt:'2027-01-01T11:19:00Z'};
try{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const url='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
 const page=await browser.newPage({viewport:{width:1440,height:1000}});
 const checks=[
  {payload:{run,completeRtos:2,expectedRtos:100,previousDayEligibleRtos:97,collectionEligible:false,dailyRegistrationEligible:false},label:'2 of 100 RTOs complete',note:/98 RTOs.*Daily report held/},
  {payload:{run,completeRtos:100,expectedRtos:100,collectionEligible:true,dailyRegistrationEligible:false},label:'100 of 100 RTOs complete',note:/Daily comparison not verified/},
  {payload:{run,completeRtos:null,expectedRtos:100},label:null,note:/Coverage unavailable/}
 ];
 for(const [index,{payload,label,note}] of checks.entries()){
  await page.route('**/api/rto-reports/readiness',route=>route.fulfill({json:payload}));
  await page.goto(url+'/rto-reports.html');
  await page.locator('#rtoReportCoverageNote:not([hidden])').waitFor();
  assert.match(await page.locator('#rtoReportCoverageNote').innerText(),note);
  const meter=page.locator('#rtoReportCoverageMeter');
  assert.equal(await meter.isVisible(),Boolean(label));
  if(label){assert.equal(await page.locator('#rtoReportFetchCoverage').innerText(),label);assert.equal(await meter.evaluate(e=>e.value),payload.completeRtos);}
  if(index===0){assert.ok(await page.evaluate(()=>Math.abs(document.querySelector('#rtoReportFetchSummary').getBoundingClientRect().right-document.querySelector('.rto-report-title-row').getBoundingClientRect().right)<3),'align meter with title row right edge');await fs.mkdir('outputs',{recursive:true});await page.screenshot({path:'outputs/rto-coverage-partial.png',fullPage:false});}
  await page.unroute('**/api/rto-reports/readiness');
 }
 console.log('RTO readiness browser: partial, comparison held, unknown coverage.');
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
