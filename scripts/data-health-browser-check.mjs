import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { chromium } from 'playwright';
import {createFixtureServer} from './fixtures/e-dashboard.mjs';
const capturePath=process.env.VAHAN_TEST_REVIEW_MAP;
const capturedData=capturePath ? JSON.parse(await fs.readFile(capturePath,'utf8')) : null;
const server=createFixtureServer({reviewMode:Boolean(capturedData),reviewMapData:capturedData});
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
   if(url.pathname.startsWith('/api/')||url.pathname==='/health'||url.pathname==='/__review-snapshots')requests.push([route.request().method(),url.pathname]);
   return route.continue();
 });
 await page.goto(base+'/data-health.html');
 const button=page.locator('#healthRun'),download=page.locator('#healthExport');await button.waitFor();
 const takeCsv=async()=>{const before=requests.length;const [artifact]=await Promise.all([page.waitForEvent('download'),download.click()]);const contents=await fs.readFile(await artifact.path(),'utf8');assert.equal(requests.length,before,'downloading current evidence must not perform a source request');return contents;};
 assert.equal(await download.isDisabled(),true);
 assert.deepEqual(requests,[],'Opening the page must not read evidence');
 await button.click();
 if(capturedData){
   await page.getByText('Captured observations displayed.',{exact:false}).waitFor();
   assert.equal(await page.locator('.health-card').count(),2);
   assert.equal(await page.getByText('Captured comparison only',{exact:true}).count(),2);
   assert.match(await page.locator('.health-results').textContent(),/independent validation/);
   assert.match(await page.locator('.health-results').textContent(),/\+433 registrations; \+66 battery EVs/);
   assert.match(await page.locator('.health-results').textContent(),/\+1,444 registrations; \+209 battery EVs/);
   assert.deepEqual(requests,[['GET','/__review-snapshots']]);
   assert.equal(await download.isEnabled(),true);
   const csv=await takeCsv();
   assert.match(csv,/Captured offline comparison only/);
   assert.match(csv,/no independent Dashboard\/Compare observation/);
   assert.match(csv,/1444,209/);
   assert.equal(await page.getByRole('link',{name:'Open published report'}).count(),2);
   assert.equal(await page.getByRole('link',{name:'Open Map month'}).last().getAttribute('href'),'/map.html?from=report-period&month=2026-11');
   const setup=await page.getByRole('link',{name:'Review registration query'}).last().getAttribute('href');
   assert.ok(setup.startsWith('/?from=dashboard-share'));

   if(process.env.VAHAN_TEST_SCREENSHOT_DIR){
     await fs.mkdir(process.env.VAHAN_TEST_SCREENSHOT_DIR,{recursive:true});
     await page.screenshot({path:process.env.VAHAN_TEST_SCREENSHOT_DIR+'/data-health-desktop.png',fullPage:true});
     await page.setViewportSize({width:390,height:844});
     assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
     await page.screenshot({path:process.env.VAHAN_TEST_SCREENSHOT_DIR+'/data-health-mobile.png',fullPage:true});
   }
   await page.setViewportSize({width:320,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
   const beforePosts=requests.filter(([method])=>method==='POST').length;
   await page.getByRole('link',{name:'Review battery EV query'}).last().click();
   const sheet=page.locator('dialog.filter-sheet');await sheet.waitFor();
   await sheet.locator('input[name=from]').waitFor();
   assert.equal(await sheet.locator('input[name=from]').inputValue(),'2026-11');
   assert.equal(await sheet.locator('input[name=to]').inputValue(),'2026-11');
   assert.equal(await sheet.locator('input[name=selectedFuelTypes][value="ELECTRIC(BOV)"]').isChecked(),true);
   assert.equal(await sheet.locator('input[name=selectedFuelTypes][value="PURE EV"]').isChecked(),true);
   await sheet.getByRole('button',{name:'Cancel',exact:true}).click();
   assert.equal(requests.filter(([method])=>method==='POST').length,beforePosts);
 }else{
   await page.getByText('The evidence check could not finish.',{exact:false}).waitFor();
   assert.equal(await page.locator('.health-card').count(),0);
   assert.deepEqual(requests,[['GET','/health']]);
   // The normal saved-data path uses the same strict checker as the CLI.
   const month='2026-11',time='2026-12-29T00:00:00.000Z',later='2026-12-29T00:00:01.000Z';
   const names=JSON.parse((await fs.readFile('public/india-states.js','utf8')).split('window.INDIA_STATE_GEOMETRY = ')[1].trim().replace(/;$/,'')).map(r=>r.state).filter(name=>name!=='Daman and Diu');
   const filters={state:'INDIA TOTAL',from:month,to:month,rto:null,fuelSegment:null,fuelType:null,fuelFilters:[],vehicleCategories:[],norms:[],vehicleClasses:[]};
   const row={year:2026,month:11,state:'INDIA TOTAL',rto:'All Vahan4 Running Office',fuel_type:'ALL',fuel_filter:'ALL',vehicle_category_filter:'ALL',norms_filter:'ALL',vehicle_class_filter:'ALL',vehicle_count:100,scraped_at:time};
   const all={filters,rows:[row],summary:{total:100},freshness:{latestMonth:month,lastFetchedAt:time}};
   const ev={filters:{...filters,fuelFilters:['ELECTRIC(BOV)','PURE EV']},rows:[{...row,fuel_type:'ELECTRIC(BOV)',fuel_filter:'ELECTRIC(BOV)|PURE EV',vehicle_count:1},{...row,fuel_type:'PURE EV',fuel_filter:'ELECTRIC(BOV)|PURE EV',vehicle_count:9,scraped_at:later}],summary:{total:10},freshness:{latestMonth:month,lastFetchedAt:time}};
   const manifest={version:1,latest:month,editions:[{month,path:'/insights.html',status:'published'}]};
   const map={filters:{...filters,state:null,metric:'ev_share'},coverage:{availableStates:36,totalStates:36,rowCount:108,latestMonth:month,observationWindow:{from:time,to:later,completeStates:36,totalStates:36}},states:names.map((state,i)=>({state,total:i===0?65:1,evTotal:i===0?10:0,status:'complete',rowCount:3,missingMonths:[],evidenceFrom:time,evidenceThrough:later}))};
   let mode='match',checks=0;const reads=[];
   await page.route(url=>url.origin===base&&['/health','/insights-editions.json','/insights.html','/api/registrations','/api/map/summary'].includes(url.pathname),async route=>{
     assert.equal(route.request().method(),'GET');
     const url=new URL(route.request().url());reads.push(url.pathname);
     let json;
     if(url.pathname==='/health')json={status:'ok',storage:'postgres',database:{status:'ok'},buildCommit:mode==='race'?String(++checks):'fixture'};
     else if(url.pathname==='/insights-editions.json')json=manifest;
     else if(url.pathname==='/api/registrations'){assert.equal(url.searchParams.get('savedStorage'),'postgres');json={...(url.searchParams.has('fuelFilters')?ev:all),storage:mode==='registrationFallback'?'csv':'postgres'};}
     else if(url.pathname==='/api/map/summary'){assert.equal(url.searchParams.get('savedStorage'),'postgres');json={...map,storage:mode==='mapFallback'?'csv':'postgres',...(mode==='missing'?{states:map.states.slice(1)}:{})};}
     else return route.fulfill({contentType:'text/html',body:'<p>National data last verified: 29 Dec 2026, 5:30 am IST</p><span>Nov 2026 · Verified edition</span><article class="hero">Monthly market brief · India Reported registrations<br><b>'+(mode==='different'?99:100)+'</b> Battery-electric registrations<br><b>10</b></article>'});
     return route.fulfill({json});
   });
   for(const [scenario,label] of [['match','Matched'],['different','Mismatch in overlapping windows'],['missing','Not comparable'],['mapFallback','Not comparable'],['registrationFallback','Not comparable'],['race',null]]){
     mode=scenario;reads.length=0;await button.click();
     if(label){await page.getByText(label,{exact:true}).waitFor();assert.equal(await page.locator('.health-card').count(),1);
       await download.waitFor();assert.equal(await download.isEnabled(),true);
       const csv=await takeCsv();assert.match(csv,/Read-only saved national evidence/);
       if(['missing','mapFallback','registrationFallback'].includes(mode))assert.match(csv,/not_comparable/);
       if(mode.endsWith('Fallback'))assert.match(await page.locator('.health-results').textContent(),/Authoritative PostgreSQL evidence is unavailable/);
       if(mode==='different')assert.match(csv,/mismatch_overlapping_windows/);
     }
     else{await page.getByText('The evidence check could not finish.',{exact:false}).waitFor();assert.equal(await page.locator('.health-card').count(),0);assert.equal(await download.isDisabled(),true);}
     assert.deepEqual(reads,['/health','/insights-editions.json','/api/registrations',...(mode==='registrationFallback'?[]:['/api/registrations']),'/api/map/summary','/insights.html','/health','/insights-editions.json']);
   }

 }
 assert.deepEqual(errors,[]);
 console.log('Data Health browser check passed: user-initiated GET-only, captured difference or unavailable evidence, no external requests.');
} finally {await browser?.close();await new Promise(resolve=>server.close(resolve));}
