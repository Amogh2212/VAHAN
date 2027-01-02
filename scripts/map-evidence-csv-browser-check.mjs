import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
import {createFixtureServer} from './fixtures/e-dashboard.mjs';
const mapPath=process.argv[2]??process.env.VAHAN_TEST_REVIEW_MAP;
if(!mapPath){console.log('Captured Map CSV browser check requires the local aggregate fixture; strict unit check is separate.');process.exit(0);}
const data=JSON.parse(await fs.readFile(mapPath,'utf8')),server=createFixtureServer({reviewMode:true,reviewMapData:data});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
try{
 const page=await browser.newPage({viewport:{width:1280,height:900},acceptDownloads:true}),reads=[],errors=[],external=[];
 page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',route=>{
  const req=route.request(),u=new URL(req.url());
  if(u.origin!==base){external.push(u.origin);return route.abort();}
  if(u.pathname.startsWith('/api/'))reads.push([req.method(),u.pathname]);
  return route.continue();
 });
 await page.goto(base+'/map.html');await page.locator('.map-rankings button').first().waitFor();
 await page.locator('#openMapStateTable').click();const exportButton=page.locator('#mapTableExport');
 assert.equal(await exportButton.isEnabled(),true);assert.match(await page.locator('#mapTableExportNote').textContent(),/all 36 states/);
 await page.locator('#mapStateTableSearch').fill('Delhi');assert.equal(await page.locator('#mapStateTableRows tr').count(),1);
 const start=reads.length;
 const [download]=await Promise.all([page.waitForEvent('download'),exportButton.click()]);
 const csv=await fs.readFile(await download.path(),'utf8');assert.equal(csv.trim().split('\r\n').length,37);
 const edition=data.editions.find(e=>e.month==='2026-11'),delhi=edition.states.find(s=>s.state==='Delhi');
 assert.match(csv,new RegExp('"Delhi","2026-11","2026-11"[^\\r\\n]*,'+delhi.total+','+delhi.evTotal+','));
 assert.match(csv,/"Complete",,,"2026-12-31/);
 assert.match(csv,/per-state time unavailable/);
 assert.equal(reads.length,start);
 await page.setViewportSize({width:320,height:844});assert.equal(await page.locator('#mapStateTableDialog').evaluate(e=>e.scrollWidth<=e.clientWidth+1),true);
 await page.keyboard.press('Escape');
 // Registration count mode lacks complete EV evidence by design.
 await page.locator('#mapQueryInput').fill('matching registrations');await page.getByRole('button',{name:'Apply',exact:true}).click();await page.getByRole('heading',{name:'Matching registrations by state'}).waitFor();
 await page.locator('#openMapStateTable').click();assert.equal(await exportButton.isDisabled(),true);
 assert.match(await page.locator('#mapStateTableCoverage').textContent(),/36 of 36 states have complete matching counts/);
 const reported=page.locator('#mapStateTableRows tr').filter({has:page.getByRole('button',{name:'Delhi',exact:true})});
 assert.match(await reported.innerText(),/Complete/);assert.equal(await reported.locator('td').nth(2).innerText(),'—');
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.ok(reads.every(([m])=>m==='GET'));
 console.log('Captured Map CSV browser: real December 31 window, 36 states despite search, no new requests, registration mode held, mobile.');
}finally{await browser.close();await new Promise(r=>server.close(r));}
