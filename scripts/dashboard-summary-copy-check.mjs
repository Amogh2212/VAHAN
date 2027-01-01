import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import {chromium} from 'playwright';
import {createFixtureServer} from './fixtures/e-dashboard.mjs';
const context=vm.createContext({window:{},document:{querySelector:()=>null},location:{pathname:'/'},URLSearchParams,Intl,Date});
for(const name of ['system.js','answer-coverage.js','compare-export.js','dashboard-summary-copy.js'])vm.runInContext(await fs.readFile(new URL('../public/'+name,import.meta.url),'utf8'),context);
const {build}=context.window.VahanAnswerSummary;
const sample={dataStatus:'complete',filters:{state:'Delhi',from:'2026-10',to:'2026-11',selectedFuelTypes:['PETROL']},summary:{total:100},trend:[{month:'2026-10',count:0},{month:'2026-11',count:100}],freshness:{source:'VAHAN saved fixture',lastFetchedAt:'2026-12-31T18:30:00Z'},warnings:['Example only'],persistenceStatus:'saved',liveRefresh:null};
const result=build(sample,'Registration count');
assert.match(result,/State: Delhi/);assert.match(result,/Selected fuel labels: PETROL/);assert.match(result,/Total: 100 registrations/);assert.match(result,/2 of 2 requested months/);assert.match(result,/1 Jan 2027.*12:00:00 am IST/);assert.match(result,/Notes: Example only/);
assert.match(build({...sample,summary:{total:0},trend:sample.trend.map(row=>({...row,count:0}))},'Zero example'),/Total: 0 registrations/);
for(const data of [
 {...sample,dataStatus:'stale'},{...sample,dataStatus:'partial'},{...sample,dataStatus:'refreshing'},{...sample,liveRefresh:{status:'pending'}},{...sample,liveRefresh:{status:'failed'}},
 {...sample,freshness:{source:'Unknown'}},{...sample,freshness:{source:'VAHAN',lastFetchedAt:'2026-02-30T00:00:00Z'}},
 {...sample,trend:[sample.trend[0]]},{...sample,trend:[sample.trend[0],sample.trend[0]]},{...sample,summary:{total:101}},
 {...sample,filters:{...sample.filters,selectedFuelTypes:[{invalid:true}]}},{...sample,filters:{...sample.filters,cappedFutureDateRange:true}},
 {...sample,warnings:['The saved total does not cover the full requested period.']}
])assert.equal(build(data,'bad scope'),null);
assert.equal(build({...sample,comparisonEvidence:{months:['2026-10','2026-11'],trend:[{month:'2026-11',count:99}]}},'conflicting proof'),null);
if(process.argv.includes('--contract-only')){console.log('Answer summary contract: reconciled exact scope/period, true zero, source and timestamp, invalid/partial/stale/pending withheld.');process.exit(0);}
const capture=process.env.VAHAN_TEST_REVIEW_MAP?JSON.parse(await fs.readFile(process.env.VAHAN_TEST_REVIEW_MAP,'utf8')):null;
const server=createFixtureServer({reviewMode:Boolean(capture),reviewMapData:capture});let browser;
try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
 const page=await browser.newPage({viewport:{width:1280,height:900},reducedMotion:'reduce',timezoneId:'America/Los_Angeles'});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
 await page.addInitScript(()=>{window.clipboardShouldFail=true;window.copiedSummary=null;Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{if(window.clipboardShouldFail)throw Error('Clipboard blocked');window.copiedSummary=text;}}});});
 const requests=()=>page.request.get(base+'/__requests').then(r=>r.json());
 await page.goto(base+'/?query='+encodeURIComponent('Vehicle registrations in Noida in 2024'));const copy=page.locator('#copyAnswerSummary'),menu=page.locator('#downloadMenuBtn');
 await page.waitForFunction(()=>!document.querySelector('#copyAnswerSummary').disabled);
 const before=await requests();assert.equal(await page.evaluate(()=>window.copiedSummary),null);
 await menu.click();await copy.click();const dialog=page.locator('#answerCopyDialog');await dialog.waitFor();
 const text=await page.locator('#answerCopyText').inputValue();assert.match(text,/Total: 1,20,000 registrations/);assert.match(text,/10 Jan 2025, 5:30:00 am IST/);assert.match(text,/Design review fixture/);
 assert.deepEqual(await requests(),before);
 for(const width of [320,390,760]){
  await page.setViewportSize({width,height:850});
  const box=await dialog.boundingBox();assert.ok(box.x>=0&&box.x+box.width<=width+2);
  assert.ok(await dialog.evaluate(e=>e.scrollWidth<=e.clientWidth+2));
 }
 await page.keyboard.press('Escape');await page.waitForFunction(()=>document.activeElement===document.querySelector('#downloadMenuBtn'));
 await page.evaluate(()=>window.clipboardShouldFail=false);
 await menu.click();await copy.click();await page.getByText('Answer summary copied.',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>window.copiedSummary),text);
 assert.deepEqual(await requests(),before);
 if(capture){
  await page.setViewportSize({width:1280,height:900});
  await page.goto(base+'/?query='+encodeURIComponent('Vehicle registrations in Delhi in November 2026'));
  await page.waitForFunction(()=>!document.querySelector('#copyAnswerSummary').disabled);
  assert.equal(await page.locator('#downloadCsvBtn').isDisabled(),true,'raw CSV held when only aggregate is bundled');
  await menu.click();await copy.click();await dialog.waitFor();
  const capturedText=await page.locator('#answerCopyText').inputValue();
  assert.match(capturedText,/Total: 1,14,277 registrations/);assert.match(capturedText,/31 Dec 2026, 3:20:22 pm IST/);assert.match(capturedText,/Captured state aggregate only/);
  if(process.env.VAHAN_TEST_SCREENSHOT_DIR){await fs.mkdir(process.env.VAHAN_TEST_SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:process.env.VAHAN_TEST_SCREENSHOT_DIR+'/dashboard-copy-summary.png'});}
  await dialog.getByRole('button',{name:'Close'}).click();
  await page.goto(base+'/?query='+encodeURIComponent('EV registrations across India in November 2026'));
  await page.locator('#answerObserved').waitFor();
  assert.equal(await copy.isDisabled(),true,'copy never asserts unavailable source time');
 }else{
  await page.goto(base+'/?query='+encodeURIComponent('missing data'));
  await page.waitForFunction(()=>document.querySelector('#sourceStatusPill').textContent==='Missing');
  assert.equal(await copy.isDisabled(),true);
 }
 assert.deepEqual(errors,[]);
 console.log('Dashboard answer copy browser passed: explicit copy/fallback, scope and date, captured aggregate with raw export held, missing evidence withheld, keyboard/mobile, no auto-fetch.');
}finally{await browser?.close();await new Promise(r=>server.close(r));}
