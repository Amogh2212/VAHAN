import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { chromium } from 'playwright';
import { BUILDER_STATES, VEHICLES, FUELS, composeQuestion, defaultPeriod, indiaMonth, periodShortcut } from '../public/question-builder.js';
import { createFixtureServer } from './fixtures/e-dashboard.mjs';
process.env.DATABASE_URL='';
process.env.VAHAN_DISABLE_LIVE_REFRESH='1';
process.env.NODE_ENV='test';
process.env.TEST_CURRENT_MONTH='2027-01';
const {interpretDashboardQuery, classifyDashboardQueryRouting}=await import('../server.mjs');
assert.equal(indiaMonth(new Date('2026-12-31T18:30:00Z')),'2027-01');
assert.deepEqual(defaultPeriod('2027-01'),{from:'2026-10',to:'2026-12'});
assert.deepEqual(periodShortcut('last-complete','2027-01'),{from:'2026-12',to:'2026-12'});
assert.deepEqual(periodShortcut('last-three','2027-01'),{from:'2026-10',to:'2026-12'});
assert.deepEqual(periodShortcut('current','2027-01'),{from:'2027-01',to:'2027-01'});
assert.deepEqual(periodShortcut('ytd','2026-09'),{from:'2026-01',to:'2026-09'});
assert.deepEqual(periodShortcut('previous-year','2027-01'),{from:'2026-01',to:'2026-12'});
assert.equal(periodShortcut('custom','2027-01'),null);

const base={state:'Delhi',vehicle:'',fuel:'',from:'2026-07',to:'2026-11'};
for(const patch of [{from:''},{to:'2026-06'},{to:'2027-02'},{from:'2025-01'}, {state:'invalid'},{fuel:'invalid'},{vehicle:'invalid'}]){
 assert.ok(composeQuestion({...base,...patch},'2027-01').error);
}
let checked=0;
if (!process.argv.includes("--browser-only")) for(const state of (process.argv.includes('--new-states-only') ? ['Ladakh','Lakshadweep'] : process.argv.includes('--national-only') ? [''] : BUILDER_STATES)) for(const [vehicle] of VEHICLES) for(const [fuel] of FUELS) {
 for(const [from,to] of [['2026-10','2026-12'],['2025-11','2026-02'],['2026-11','2026-11']]) {
 const result=composeQuestion({state,vehicle,fuel,from,to},'2027-01');
 assert.ok(result.query,result.error);
 const parsed=interpretDashboardQuery(result.query);
 const route=classifyDashboardQueryRouting(result.query,parsed);
 assert.equal(route.state,'local',result.query+' '+JSON.stringify(parsed.unknownTokens));
 const f=parsed.filters;
 assert.equal(f.state,state==='Jammu and Kashmir'?'Jammu & Kashmir':state||null,result.query);
 assert.equal(f.from,from,result.query); assert.equal(f.to,to,result.query);
 if(vehicle==='two-wheeler') assert.deepEqual(f.vehicleCategories,['TWO WHEELER(NT)','TWO WHEELER(T)']);
 if(vehicle==='three-wheeler') assert.deepEqual(f.vehicleCategories,['THREE WHEELER(NT)','THREE WHEELER(T)']);
 if(vehicle==='four-wheeler') assert.deepEqual(f.vehicleCategories,['LIGHT MOTOR VEHICLE','LIGHT PASSENGER VEHICLE']);
 if(fuel==='EV') assert.equal(f.fuelSegment,'EV');
 if(fuel==='non-EV') assert.equal(f.fuelSegment,'NON_EV');
 if(['petrol','diesel','CNG'].includes(fuel)) assert.deepEqual(f.selectedFuelTypes,[fuel==='CNG'?'CNG ONLY':fuel.toUpperCase()]);
 checked++;
 }
}
if (checked) console.log('Parser contract checks:',checked);
if (process.argv.includes('--parser-only')) process.exit(0);
const server=createFixtureServer();
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const url='http://127.0.0.1:'+server.address().port;
let browser;
try {
 browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM,args:['--no-sandbox']});
 const page=await browser.newPage({viewport:{width:1440,height:1000},reducedMotion:'reduce'});
 const errors=[];page.on('pageerror', e=>errors.push(e.message));
 await page.goto(url);await page.locator('#builderState option').last().waitFor({state:'attached'});
 const before=await page.request.get(url+'/__requests').then(r=>r.json());
 await page.locator('#questionBuilder summary').click();
 const shortcut=page.locator('#builderPeriodShortcut');
 await shortcut.selectOption('current');
 assert.match(await page.locator('#builderPeriodNote').innerText(),/provisional/);
 assert.equal(await page.locator('[name=from]').inputValue(),indiaMonth());
 assert.deepEqual(await page.request.get(url+'/__requests').then(r=>r.json()),before);
 await shortcut.selectOption('previous-year');
 assert.match(await page.locator('#builderPeriodNote').innerText(),/12 closed months/);
 await shortcut.selectOption('last-three');

 await page.locator('#builderVehicle').selectOption('two-wheeler');await page.locator('#builderFuel').selectOption('EV');
 await page.locator('[name=from]').fill('2026-10');await page.locator('[name=to]').fill('2026-09');
 assert.equal(await shortcut.inputValue(),'custom');
 assert.equal(await page.locator('#stageBuilderQuery').isDisabled(),true);
 await page.locator('[name=to]').fill('2026-11');
 assert.equal(await page.locator('#builderPreview').innerText(),'EV two-wheeler registrations in Delhi from October to November 2026');
 await fs.mkdir('outputs',{recursive:true});await page.screenshot({path:'outputs/question-builder-desktop.png',fullPage:false});
 await page.locator('#stageBuilderQuery').click();
 assert.equal(await page.locator('#overviewQueryInput').inputValue(),'EV two-wheeler registrations in Delhi from October to November 2026');
 assert.equal(await page.locator('#overviewQueryInput').evaluate(e=>e===document.activeElement),true);
 assert.deepEqual(await page.request.get(url+'/__requests').then(r=>r.json()),before,'building must not trigger queries');
 await page.locator('#overviewAsk').click();
 await page.waitForFunction(async()=> (await fetch('/__requests').then(r=>r.json())).length>0);
 const requests=await page.request.get(url+'/__requests').then(r=>r.json());
 assert.equal(requests.length,1); assert.equal(requests[0].query,'EV two-wheeler registrations in Delhi from October to November 2026');
 for(const width of [320,390,760]){
 const mobile=await browser.newPage({viewport:{width,height:900}});
 await mobile.goto(url);await mobile.locator('#questionBuilder summary').click();
 await mobile.locator('#builderState option').last().waitFor({state:'attached'});
 assert.equal(await mobile.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,'no page overflow at '+width);
 assert.equal(await mobile.locator('#stageBuilderQuery').isVisible(),true);
 if(width===390)await mobile.screenshot({path:'outputs/question-builder-mobile.png',fullPage:true});
 await mobile.close();
 }
 assert.deepEqual(errors,[]);
 console.log('Browser checks passed: stage only, invalid dates, one explicit submit, focus, mobile 320/390/760.');
} finally {await browser?.close();await new Promise(resolve=>server.close(resolve));}
