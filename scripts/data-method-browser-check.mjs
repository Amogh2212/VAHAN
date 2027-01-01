import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createFixtureServer} from './fixtures/e-dashboard.mjs';
const server=createFixtureServer();
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
try {
 const page=await browser.newPage({viewport:{width:1280,height:900}});
 const requests=[],errors=[],external=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>{
  const req=route.request(),u=new URL(req.url());
  if(u.origin!==base){external.push(u.origin);return route.abort();}
  if(u.pathname.startsWith('/api/'))requests.push([req.method(),u.pathname]);
  return route.continue();
 });
 await page.goto(base+'/');
 await page.getByRole('link',{name:'How the data works',exact:true}).click();
 await page.getByRole('heading',{name:'From a question to a registration count.'}).waitFor();
 assert.equal(await page.locator('.method-flow li').count(),4);
 assert.equal(await page.locator('.method-table tbody tr').count(),4);
 assert.match(await page.locator('main').innerText(),/Missing ≠ zero/);
 assert.match(await page.locator('main').innerText(),/not the government portal/);
 assert.equal(await page.locator('a[href^="https://analytics.parivahan.gov.in"]').count(),1);
 for(const width of [1280,760,390,320]){
  await page.setViewportSize({width,height:850});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
 }
 const before=requests.filter(([method])=>method==='POST').length;
 await page.getByRole('link',{name:'Try an example question'}).click();
 await page.waitForFunction(()=>document.querySelector('#overviewQueryInput')?.value==='Vehicle registrations in Delhi in November 2026');
 assert.equal(requests.filter(([method])=>method==='POST').length,before);
 await page.goto(base+'/data-health.html');
 await page.getByRole('link',{name:'How VAHAN data works'}).click();
 await page.getByRole('heading',{name:'From a question to a registration count.'}).waitFor();
 assert.deepEqual(errors,[]); assert.deepEqual(external,[]);
 console.log('Data method guide: 4-step flow, evidence definitions, navigation, stages without POST, responsive widths and no external network.');
}finally{await browser.close();await new Promise(r=>server.close(r));}
