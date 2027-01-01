import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
import {createFixtureServer} from './fixtures/e-dashboard.mjs';
import {comparisonFixture} from './fixtures/dashboard-comparison-data.mjs';
const server=createFixtureServer();
await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
const points=[{month:'2026-09',count:0},{month:'2026-10',count:17},{month:'2026-12',count:4},{month:'2027-01',count:3}];
const data={...structuredClone(comparisonFixture),filters:{state:'Delhi',rto:null,from:'2026-09',to:'2027-01'},
 dataStatus:'partial',liveRefresh:null,trend:points,fuelBreakdown:[],summary:{total:24,monthlyAverage:6,peakMonth:'2026-10',peakMonthCount:17},
 rows:points.map(p=>({...comparisonFixture.rows[0],state:'Delhi',rto:'All Vahan4 Running Office',year:Number(p.month.slice(0,4)),month:Number(p.month.slice(5)),vehicle_count:p.count})),
 comparisonEvidence:{closed:false,months:['2026-09','2026-10','2026-11','2026-12','2027-01'],trend:points.slice(0,2)},
 freshness:{source:'Synthetic coverage test',lastFetchedAt:'2026-12-31T12:00:00Z',latestMonth:'2027-01'},warnings:['Synthetic coverage fixture only.']};
const closeFixture={...data,filters:{state:'Delhi',rto:null,from:'2026-09',to:'2026-10'},dataStatus:'complete',trend:points.slice(0,2),rows:data.rows.slice(0,2),summary:{total:17,monthlyAverage:8.5,peakMonth:'2026-10',peakMonthCount:17},comparisonEvidence:{closed:true,months:['2026-09','2026-10'],trend:points.slice(0,2)},freshness:{source:'Synthetic closed test',latestMonth:'2026-10',lastFetchedAt:'2026-12-31T12:00:00Z'}};
const conflictFixture={...closeFixture,comparisonEvidence:{...closeFixture.comparisonEvidence,trend:[points[0],{month:'2026-10',count:100}]}};
const currentFixture={...data,filters:{state:'Delhi',rto:null,from:'2027-01',to:'2027-01'},dataStatus:'complete',trend:[points.at(-1)],rows:[data.rows.at(-1)],summary:{total:3,monthlyAverage:3,peakMonth:'2027-01',peakMonthCount:3},comparisonEvidence:{closed:false,months:['2027-01'],trend:[]}};
try{
 const page=await browser.newPage({viewport:{width:1280,height:900},reducedMotion:'reduce'});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>{const D=Date,fixed=new D('2027-01-02T00:00:00Z').getTime();
  window.Date=class extends D{constructor(...args){super(...(args.length?args:[fixed]));}static now(){return fixed;}};
 });
 await page.route('**/*',r=>{
  if(new URL(r.request().url()).origin!==base)return r.abort();
  if(!r.request().url().endsWith('/api/query'))return r.continue();
  const query=r.request().postDataJSON().query??'';
  const payload=query.includes('conflict fixture')?conflictFixture:query.includes('closed fixture')?closeFixture:query.includes('current fixture')?currentFixture:data;
  return r.fulfill({json:payload});
 });
 await page.goto(base+'/?query='+encodeURIComponent('Coverage test fixture'));
 await page.getByText('4/5 months returned',{exact:false}).waitFor();
 assert.match(await page.locator('#answerCoverageText').textContent(),/2 verified closed.*1 missing.*1 provisional/);
 await page.getByText('Source & coverage',{exact:true}).click();
 const summary=page.locator('#answerMonthlyCoverage summary');await summary.press('Enter');
 assert.equal(await page.locator('#answerMonthlyCoverage tbody tr').count(),5);
 const lines=await page.locator('#answerMonthlyCoverage tbody tr').allTextContents();
 assert.match(lines[0],/Sept? 20260Verified closed/);assert.match(lines[1],/Oct 202617Verified closed/);
 assert.match(lines[2],/Nov 2026—Missing/);assert.match(lines[3],/Dec 20264Reported count/);
 assert.match(lines[4],/Jan 20273Provisional/);
 for(const width of [320,390,760,1280]){
  await page.setViewportSize({width,height:900});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+2));
  if(process.env.VAHAN_TEST_SCREENSHOT_DIR&&width===390){await fs.mkdir(process.env.VAHAN_TEST_SCREENSHOT_DIR,{recursive:true});await page.locator('#answerMonthlyCoverage').scrollIntoViewIfNeeded();await page.screenshot({path:process.env.VAHAN_TEST_SCREENSHOT_DIR+'/dashboard-month-coverage-mobile.png'});}
 }
 // With the table open and keyboard focused, a repeat render does not
 // lose the disclosure or focus. This uses the actual shared renderer.
 await page.locator('#answerMonthlyCoverage summary').focus();
 await page.evaluate(data=>window.VahanAnswerCoverage.render(document.querySelector('#answerCoverageText'),document.querySelector('#answerMonthlyCoverage'),data),data);
 assert.equal(await page.locator('#answerMonthlyCoverage').getAttribute('open'),'');
 assert.equal(await page.locator('#answerMonthlyCoverage summary').evaluate(el=>el===document.activeElement),true);
 await page.goto(base+'/?query='+encodeURIComponent('conflict fixture'));
 await page.getByText('Evidence conflict',{exact:true}).waitFor();
 assert.equal(await page.locator('#downloadCsvBtn').isDisabled(),true);
 assert.equal(await page.locator('#downloadPdfBtn').isDisabled(),true);
 assert.equal(await page.locator('#copyAnswerSummary').isDisabled(),true);
 assert.match(await page.locator('#answerCoverageText').innerText(),/1 conflict/);
 await page.goto(base+'/?query='+encodeURIComponent('current fixture'));
 await page.getByText('Current month provisional',{exact:true}).waitFor();
 await page.waitForFunction(()=>!document.querySelector('#downloadCsvBtn').disabled);
 const raw=await page.evaluate(()=>buildReportCsv(latestResult.data,latestResult.query));
 assert.match(raw,/Provisional current month,Included; figures may change/);
 await page.goto(base+'/compare.html?from=nav');
 await page.locator('#leftQuery').fill('closed fixture');await page.locator('#rightQuery').fill('current fixture');await page.locator('#compareBtn').click();
 await page.getByText('Difference in available data',{exact:true}).waitFor();
 assert.match(await page.locator('#compareInsight').innerText(),/current month.*provisional.*percentage change is withheld/i);
 await page.locator('#compareEvidence summary').first().click();
 await page.locator('#leftMonthlyCoverage summary').click();await page.locator('#rightMonthlyCoverage summary').click();
 assert.match(await page.locator('#leftCoverageText').innerText(),/2 verified closed/);
 assert.match(await page.locator('#rightCoverageText').innerText(),/1 provisional/);
 assert.match(await page.locator('#rightMonthlyCoverage tbody').innerText(),/Provisional/);
 for(const width of [320,390,760,1280]){
  await page.setViewportSize({width,height:900});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+2));
 }
 await page.locator('#leftQuery').fill('conflict fixture');await page.locator('#compareBtn').click();
 await page.getByText('Difference withheld because the monthly evidence needs checking.',{exact:true}).waitFor();
 assert.equal(await page.locator('#downloadCompareCsv').isVisible(),false);assert.equal(await page.locator('#chartPanel').isVisible(),false);
 assert.match(await page.locator('#leftCoverageText').textContent(),/1 conflict/);
 assert.deepEqual(errors,[]);
 console.log('Month coverage browser: explicit zero, verified closed, returned-only, missing and provisional; keyboard, mobile table, conflict/export gating, provisional Compare and per-side evidence passed.');
}finally{await browser.close();await new Promise(r=>server.close(r));}
