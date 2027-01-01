import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import {chromium} from 'playwright';
import {createFixtureServer} from './fixtures/e-dashboard.mjs';
const context=vm.createContext({window:{},document:{querySelector:()=>null},location:{pathname:'/'},URLSearchParams,Intl,Date});
for(const file of ['system.js','compare-share.js'])vm.runInContext(await fs.readFile(new URL('../public/'+file,import.meta.url),'utf8'),context);
const {readDashboard,buildDashboard,appliedScope}=context.window.VahanCompareShare,editable=context.window.VahanUI.editableScope;
const scope={state:'Delhi',from:'2026-09',to:'2026-11',rto:'DL-01',selectedVehicleCategories:['TWO WHEELER(T)','TWO WHEELER(NT)'],selectedFuelTypes:['PETROL'],excludedNorms:['NOT APPLICABLE']};
const href=buildDashboard(scope);assert.ok(href.startsWith('/?from=dashboard-share'));
const restored=readDashboard(href.slice(1));assert.equal(restored.state,'Delhi');assert.equal(restored.rto,'DL-01');assert.equal(restored.from,'2026-09');
assert.equal(JSON.stringify(restored.selectedVehicleCategories),JSON.stringify(['TWO WHEELER(NT)','TWO WHEELER(T)']));
assert.equal(JSON.stringify(restored.selectedFuelTypes),JSON.stringify(['PETROL']));assert.equal(JSON.stringify(restored.excludedNorms),JSON.stringify(['NOT APPLICABLE']));
assert.equal(readDashboard(href.slice(1)+'&query=run'),null);assert.equal(readDashboard(href.slice(1)+'&s={}'),null);assert.equal(readDashboard(href.slice(1)+'&from=dashboard-share'),null);
for(const bad of [{...scope,count:1},{...scope,state:'Unknown'},{...scope,state:null},{...scope,from:'2026-13'},
 {...scope,rto:'DL\n1'},{...scope,excludedFuelTypes:['petrol']},{...scope,selectedVehicleGroups:['TWO WHEELER']}])assert.equal(buildDashboard(bad),null);
assert.ok(appliedScope({...scope,vehicleCategories:[...scope.selectedVehicleCategories].reverse(),fuelFilters:['PETROL']},editable));
for(const bad of [{...scope,unresolvedLocation:'Unknown'},{...scope,cappedFutureDateRange:true},{...scope,vehicleCategories:['MOTOR CAR']},{...scope,fuelFilters:['DIESEL']},{...scope,fuelSegment:'EV'},{...scope,excludedVehicleGroups:['GROUP']}])assert.equal(appliedScope(bad,editable),null);
const ev=appliedScope({state:'INDIA TOTAL',rto:'All Vahan4 Running Office',from:'2026-11',to:'2026-11',fuelSegment:'EV',selectedFuelTypes:['PURE EV','ELECTRIC(BOV)']},editable);
assert.equal(ev.state,null);assert.equal(ev.rto,null);assert.equal(ev.fuelSegment,null);assert.equal(JSON.stringify(ev.selectedFuelTypes),JSON.stringify(['ELECTRIC(BOV)','PURE EV']));
if(process.argv.includes('--contract-only')){console.log('Dashboard setup links: exact canonical scopes, no results/query text, invalid or lossy metadata held.');process.exit(0);}
const capture=process.env.VAHAN_TEST_REVIEW_MAP?JSON.parse(await fs.readFile(process.env.VAHAN_TEST_REVIEW_MAP,'utf8')):null;
const server=createFixtureServer({reviewMode:Boolean(capture),reviewMapData:capture});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
try{
 const page=await browser.newPage({viewport:{width:1280,height:900},reducedMotion:'reduce'});
 const errors=[],calls=[],external=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(!r.url().startsWith(base))external.push(r.url());if(r.url().endsWith('/api/query'))calls.push(r.postDataJSON());});
 await page.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
 await page.addInitScript(()=>{window.failCopy=true;window.copiedLink=null;Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{if(window.failCopy)throw Error('copy denied');window.copiedLink=value;}}});});
 await page.goto(base+'/?query='+encodeURIComponent('Vehicle registrations in Noida in 2024'));
 const button=page.locator('#copyDashboardSetup'),dialog=page.locator('#dashboardSetupDialog');
 await button.waitFor();const before=calls.length;
 await button.click();await dialog.waitFor();const copied=await page.locator('#dashboardSetupUrl').inputValue();
 const url=new URL(copied),parsed=readDashboard(url.search);
 assert.equal(url.origin,base);assert.equal(parsed.state,'Uttar Pradesh');assert.match(parsed.rto,/Noida/i);assert.equal(parsed.from,'2024-01');assert.equal(parsed.to,'2024-12');assert.equal(await page.locator('#dashboardSetupUrl').evaluate(el=>el.selectionEnd-el.selectionStart),copied.length);
 assert.ok(!copied.includes('120000'));assert.equal(calls.length,before);
 await page.keyboard.press('Escape');assert.equal(await button.evaluate(el=>el===document.activeElement),true);
 await page.evaluate(()=>window.failCopy=false);await button.click();await page.waitForFunction(()=>window.copiedLink!==null);assert.equal(await page.evaluate(()=>window.copiedLink),copied);
 assert.match(await page.locator('#answerCopyNotice').textContent(),/Local review setup link copied/);
 for(const width of [320,390,1280]){
  await page.setViewportSize({width,height:900});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+2));
 }
 await page.goto(copied);const sheet=page.locator('dialog.filter-sheet');await sheet.waitFor();await sheet.getByRole('combobox',{name:'RTO',exact:true}).waitFor();
 assert.equal(await sheet.getByRole('combobox',{name:'State',exact:true}).inputValue(),'Uttar Pradesh');
 await page.waitForFunction(rto=>document.querySelector('dialog.filter-sheet select[name=rto]')?.value===rto,parsed.rto);
 assert.equal(await sheet.locator('input[name=from]').inputValue(),'2024-01');
 assert.equal(calls.length,before);
 if(process.env.VAHAN_TEST_SCREENSHOT_DIR){await fs.mkdir(process.env.VAHAN_TEST_SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:process.env.VAHAN_TEST_SCREENSHOT_DIR+'/dashboard-shared-query-setup.png'});}
 await sheet.getByRole('button',{name:'Cancel',exact:true}).click();assert.equal(calls.length,before);
 await page.goto(copied);await sheet.getByRole('button',{name:'Apply filters',exact:true}).waitFor();await sheet.getByRole('button',{name:'Apply filters',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('#total')?.textContent.replace(/\D/g,'')==='120000');
 assert.equal(calls.length,before+1);assert.equal(calls.at(-1).filters.rto,parsed.rto);assert.ok(!calls.at(-1).query);
 await page.goto(copied+'&query=should-not-run');await page.getByText(/shared query setup could not be verified/).waitFor();assert.equal(calls.length,before+1);assert.equal(await sheet.count(),0);
 if(capture){
   await page.goto(base+'/?query='+encodeURIComponent('Vehicle registrations in Delhi in November 2026'));await button.waitFor();
   await page.evaluate(()=>window.failCopy=true);await button.click();await dialog.waitFor();const realHref=await page.locator('#dashboardSetupUrl').inputValue();
   assert.equal(readDashboard(new URL(realHref).search).state,'Delhi');await page.keyboard.press('Escape');
   const beforeReal=calls.length;await page.goto(realHref);await sheet.getByRole('button',{name:'Apply filters',exact:true}).waitFor();assert.equal(calls.length,beforeReal);
   await sheet.getByRole('button',{name:'Apply filters',exact:true}).click();
   const n=capture.editions.find(e=>e.month==='2026-11').states.find(s=>s.state==='Delhi').total;
   await page.waitForFunction(count=>document.querySelector('#total')?.textContent.replace(/\D/g,'')===String(count),n);assert.equal(calls.length,beforeReal+1);
 }
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 console.log('Dashboard query setup: clipboard/fallback, exact Noida scope, invalid-link hold, cancel/no automatic query, explicit Apply, captured Delhi round-trip if included, responsive and no external calls.');
}finally{await browser.close();await new Promise(r=>server.close(r));}
