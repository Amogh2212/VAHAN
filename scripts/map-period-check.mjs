import assert from 'node:assert/strict';
import '../public/map-period.js';
import {chromium} from 'playwright';
import {createMapFixtureServer} from './fixtures/map-workspace.mjs';
const period=globalThis.VahanMapPeriod,now='2027-01';
assert.equal(period.currentIndiaMonth(new Date('2026-12-31T18:30:00Z')),now);
assert.equal(period.currentIndiaMonth(new Date('2026-12-31T18:29:59Z')),'2026-12');
assert.equal(period.previousMonth(now),'2026-12');
const m='2026-11', manifest={version:1,latest:m,editions:[{status:'published',month:m,path:'/insights.html'}]};
assert.equal(period.latestPublishedMonth(manifest,now),m);
assert.equal(period.latestPublishedMonth({...manifest,editions:[...manifest.editions,...manifest.editions]},now),null);
assert.equal(period.latestPublishedMonth({...manifest,version:2},now),null);
for(const query of ['?from=report-period&month=2027-01','?from=report-period&month=2026-13','?from=report-period&month=2026-11&query=evil','?from=report-period&month=2026-11&month=2026-10','?from=report-period&from=else&month=2026-11'])assert.deepEqual(period.read(query,now),{requested:true,month:null});
assert.deepEqual(period.read('?from=report-period&month=2026-10',now),{requested:true,month:'2026-10'});
assert.equal(period.build(m,now),'/map.html?from=report-period&month=2026-11');
assert.equal(period.build(now,now),null);
if(process.argv.includes('--contract-only')){console.log('Map period contracts passed');process.exit(0);}
const server=createMapFixtureServer();
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
try{
 const page=await browser.newPage({viewport:{width:1280,height:900}});
 const seen=[],errors=[];let mode='manifest',release;
 page.on('pageerror',e=>errors.push(e.message));
 await page.clock.install({time:new Date('2027-01-01T02:00:00Z')});
 await page.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.origin!==base)return route.abort();
  if(url.pathname==='/insights-editions.json'){
   if(mode==='slow')await new Promise(r=>{release=r;});
   if(mode==='unavailable')return route.fulfill({status:503,body:'offline'});
   return route.fulfill({json:manifest});
  }
  if(url.pathname.startsWith('/api/map/'))seen.push([req.method(),url.pathname,url.searchParams.get('from'),url.searchParams.get('to'),url.searchParams.get('query')]);
  return route.continue();
 });
 async function assertRead(path,expected){
  seen.length=0;
  await page.goto(base+path);
  await page.locator('.map-rankings button').first().waitFor();
  assert.deepEqual(seen,[['GET','/api/map/summary',expected,expected,'EV share across all states']]);
  assert.equal(await page.locator('#mapFrom').inputValue(),expected);
  assert.equal(await page.locator('#mapTo').inputValue(),expected);
 }
 await assertRead('/map.html',m);
 await assertRead('/map.html?from=report-period&month=2026-10','2026-10');
 seen.length=0;await page.goto(base+'/map.html?from=report-period&month=2026-10&query=evil');
 await page.locator('#mapFetchStatus').filter({hasText:'could not be verified'}).waitFor();
 assert.deepEqual(seen,[]);
 mode='unavailable';await assertRead('/map.html','2026-12');
 mode='slow';seen.length=0;release=null;
 await page.goto(base+'/map.html',{waitUntil:'domcontentloaded'});
 await page.locator('#mapFetchStatus').filter({hasText:'Finding the latest'}).waitFor();
 await page.locator('#mapFrom').fill('2026-09');
 await page.locator('#mapTo').fill('2026-09');
 await page.getByRole('button',{name:'Apply',exact:true}).click();
 await page.locator('.map-rankings button').first().waitFor();
 release?.();
 await page.waitForTimeout(300);
 assert.deepEqual(seen,[['GET','/api/map/summary','2026-09','2026-09','EV share across all states']]);
 assert.equal(await page.locator('#mapFrom').inputValue(),'2026-09');
 assert.deepEqual(errors,[]);
 console.log('Default latest report, exact deep link, invalid link, fallback and manifest race passed (saved GET only).');
}finally{await browser.close();await new Promise(r=>server.close(r));}
