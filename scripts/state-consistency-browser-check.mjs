import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
import {states} from '../public/state-consistency-evidence.js';
import {createFixtureServer} from './fixtures/e-dashboard.mjs';
const capturePath=process.env.VAHAN_TEST_REVIEW_MAP;
const data=capturePath?JSON.parse(await fs.readFile(capturePath,'utf8')):null;
const server=createFixtureServer({reviewMode:Boolean(data),reviewMapData:data});
let browser;
try{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
 const page=await browser.newPage({viewport:{width:1440,height:1000},acceptDownloads:true});
 const errors=[],requests=[];
 page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/*',async route=>{
   const url=new URL(route.request().url());
   if(url.origin!==base)return route.abort();
   if(url.pathname.startsWith('/api/')||url.pathname==='/health')requests.push([route.request().method(),url.pathname]);
   return route.continue();
 });
 await page.goto(base+'/data-health.html');
 const button=page.locator('#scopeAuditRun'),download=page.locator('#scopeAuditExport');
 await button.waitFor();assert.equal(await page.locator('#scopeAuditState option').count(),36);
 await page.locator('#scopeAuditMonth').fill('2026-11');
 assert.equal(await download.isDisabled(),true);assert.deepEqual(requests,[]);
 if(data){
  await page.locator('#scopeAuditFuel').selectOption('battery');await button.click();
  await page.getByText('Captured Map only',{exact:true}).waitFor();
  const state=data.editions.find(r=>r.month==='2026-11').states.find(r=>r.state==='Delhi');
  assert.match(await page.locator('#scopeAuditResults').textContent(),new RegExp(new Intl.NumberFormat('en-IN').format(state.evTotal).replace(/,/g,',')));
  assert.match(await page.locator('#scopeAuditResults').textContent(),/No independent capture/);
  await page.getByRole('region',{name:'Selected scope evidence table'}).focus();assert.equal(await page.getByRole('region',{name:'Selected scope evidence table'}).evaluate(e=>document.activeElement===e),true);
  assert.deepEqual(requests,[['GET','/api/map/summary']]);
  const [file]=await Promise.all([page.waitForEvent('download'),download.click()]);
  const csv=await fs.readFile(await file.path(),'utf8');assert.match(csv,/captured_only/);assert.match(csv,/No independent captured/);
  assert.equal(requests.length,1);
  if(process.env.VAHAN_TEST_SCREENSHOT_DIR){await fs.mkdir(process.env.VAHAN_TEST_SCREENSHOT_DIR,{recursive:true});await page.locator('.health-scope').screenshot({path:process.env.VAHAN_TEST_SCREENSHOT_DIR+'/state-audit-captured.png'});}
  await page.setViewportSize({width:320,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
  await page.locator('#scopeAuditGroup').selectOption('2w');assert.equal(await download.isDisabled(),true);
  await button.click();await page.getByText('Not comparable',{exact:true}).waitFor();assert.equal(requests.length,1);
  const stage=page.getByRole('link',{name:'Stage these exact Dashboard filters →'}),href=await stage.getAttribute('href');
  const draft=await page.evaluate(h=>window.VahanCompareShare.readDashboard(new URL(h,location.href).search),href);
  assert.equal(draft.state,'Delhi');assert.equal(draft.from,'2026-11');assert.equal(draft.to,'2026-11');
  assert.deepEqual(draft.selectedVehicleCategories,['TWO WHEELER(NT)','TWO WHEELER(T)']);
  assert.deepEqual(draft.selectedFuelTypes,['ELECTRIC(BOV)','PURE EV']);
  await stage.click();const sheet=page.locator('dialog.filter-sheet');await sheet.waitFor();
  assert.equal(await sheet.locator('input[name=from]').inputValue(),'2026-11');
  assert.equal(await sheet.locator('input[name=selectedFuelTypes][value="PURE EV"]').isChecked(),true);
  assert.equal(requests.filter(([method])=>method==='POST').length,0);await sheet.getByRole('button',{name:'Cancel',exact:true}).click();

 }else{
  await button.click();await page.getByText('The selected evidence check could not finish.',{exact:false}).waitFor();assert.deepEqual(requests,[['GET','/health']]);
  const month='2026-11',time='2026-12-31T09:50:22.000Z',later='2026-12-31T10:00:00.000Z';
  const filters={state:'Delhi',rto:null,from:month,to:month,vehicleCategories:[],vehicleClasses:[],norms:[],fuelFilters:[]};
  const raw={storage:"postgres",filters,rows:[{state:'Delhi',rto:'All Vahan4 Running Office',year:2026,month:11,fuel_type:'ALL',fuel_filter:'ALL',vehicle_category_filter:'ALL',vehicle_class_filter:'ALL',norms_filter:'ALL',vehicle_count:100,source_url:'https://example.invalid/fixture',scraped_at:time}],summary:{total:100},freshness:{latestMonth:month,lastFetchedAt:time}};
  const map={storage:"postgres",filters:{...filters,metric:'registrations'},states:states.map(state=>({state,status:state==='Delhi'?'complete':'incomplete',total:state==='Delhi'?100:null,evTotal:null,evShare:null,registrationEvidence:state==='Delhi',rowCount:state==='Delhi'?1:0,missingMonths:[],evidenceFrom:state==='Delhi'?time:null,evidenceThrough:state==='Delhi'?time:null})),coverage:{availableStates:1,totalStates:1,rowCount:1,latestMonth:month,observationWindow:{completeStates:1,totalStates:1,from:time,to:time}}};
  let mode='match',reads=[],healthReads=0;
  await page.route(url=>url.origin===base&&['/health','/api/registrations','/api/map/summary'].includes(url.pathname),async route=>{
   const u=new URL(route.request().url());reads.push(u.pathname);assert.equal(route.request().method(),'GET');
   if(u.pathname==='/health')return route.fulfill({json:{status:'ok',storage:'postgres',database:{status:'ok'},buildCommit:mode==='race'?String(++healthReads):'test'}});
   assert.equal(u.searchParams.get('savedStorage'),'postgres');assert.equal(u.searchParams.get('state'),'Delhi');assert.equal(u.searchParams.get('from'),month);assert.equal(u.searchParams.get('to'),month);
   if(u.pathname==='/api/registrations')return route.fulfill({json:raw});
   assert.equal(u.searchParams.get('query'),'Matching registrations in Delhi');
   const p=structuredClone(map);const r=p.states.find(r=>r.state==='Delhi');
   if(mode==='missing')p.states.pop();
   if(mode==='difference'){r.total=99;r.evidenceFrom=r.evidenceThrough=p.coverage.observationWindow.from=p.coverage.observationWindow.to=later;}
   return route.fulfill({json:p});
  });
  for(const [m,label] of [['match','Matched saved counts'],['difference','Different observation windows'],['missing','Not comparable'],['race',null]]){
   reads=[];mode=m;await button.click();
   if(label){await page.getByText(label,{exact:true}).waitFor();assert.equal(await download.isEnabled(),true);}
   else {await page.getByText('The selected evidence check could not finish.',{exact:false}).waitFor();assert.equal(await download.isDisabled(),true);}
   assert.deepEqual(reads,['/health','/api/registrations','/api/map/summary','/health']);
  }
 }
 assert.deepEqual(errors,[]);
 console.log('State-scope browser passed: explicit read-only action, captured evidence only, unsupported-scope hold, CSV without reads, mobile layout.');
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
