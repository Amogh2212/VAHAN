import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
import {createFixtureServer} from './fixtures/e-dashboard.mjs';
const server=createFixtureServer({reviewMode:true});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
try{
 const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'});
 const requests=[],errors=[],external=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>{window.printCalls=0;window.print=()=>{window.printCalls++;};});
 await page.route('**/*',route=>{
  const req=route.request(),u=new URL(req.url());
  if(u.origin!==base){external.push(u.origin);return route.abort();}
  if(u.pathname.startsWith('/api/'))requests.push([req.method(),u.pathname]);
  return route.continue();
 });
 await page.goto(base+'/compare.html');
 const print=page.locator('#printCompare');assert.equal(await print.isVisible(),false);
 await page.locator('#leftQuery').fill('Vehicle registrations in Noida in 2024');await page.locator('#rightQuery').fill('Vehicle registrations in Noida in 2023');
 await page.locator('#compareBtn').click();await print.waitFor();
 const before=requests.length;await print.click();
 assert.equal(await page.evaluate(()=>window.printCalls),1);assert.equal(requests.length,before);
 const report=page.locator('#comparisonPrint');
 assert.equal(await report.isVisible(),false);assert.equal(await report.locator('table tbody tr').count(),24);
 const text=await report.textContent();assert.match(text,/1,20,000/);assert.match(text,/1,00,000/);
 assert.match(text,/-20,000 registrations/);assert.match(text,/-16.67% vs A/);
 assert.match(text,/fixture/i);assert.match(text,/Oldest observation/);
 assert.match(text,/A · monthly registrations/);assert.match(text,/2024-12/);
 await page.emulateMedia({media:'print'});
 assert.equal(await report.isVisible(),true);assert.equal(await page.locator('#compareForm').isVisible(),false);
 await fs.mkdir('outputs',{recursive:true});await page.pdf({path:'outputs/compare-print-fixture.pdf',printBackground:true,preferCSSPageSize:true});
 // Finish emulation and explicitly trigger cleanup if the PDF call did not.
 await page.evaluate(()=>window.dispatchEvent(new Event('afterprint')));await page.emulateMedia({media:'screen'});
 assert.equal(await report.count(),0);
 await page.locator('#leftQuery').fill('Different draft');
 assert.equal(await print.isVisible(),false);assert.equal(requests.length,before);
 // Direct print renderer must not manufacture a report for missing evidence.
 assert.equal(await page.evaluate(()=>window.VahanComparePrint.render({dataStatus:'missing'},{dataStatus:'missing'},'A','B')),null);
 const provisional=await page.evaluate(()=>{
  const month=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit'}).format(new Date());
  const side=count=>({dataStatus:'complete',summary:{total:count},filters:{state:'Delhi',from:month,to:month},trend:[{month,count}],freshness:{source:'Synthetic test only'}});
  const a=side(0),b=side(10);
  const report=window.VahanComparePrint.render(a,b,'A','B');
  const pending=window.VahanComparePrint.render({...a,liveRefresh:{status:'pending'}},b,'A','B');
  return {text:report?.textContent,pending:pending===null};
 });
 assert.match(provisional.text,/Difference in available counts/);assert.match(provisional.text,/Percentage unavailable/);assert.match(provisional.text,/Provisional/);assert.ok(provisional.pending);
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 console.log('Compare print: exact saved fixture totals/filters/monthly rows, source and delta, no requests, printable layout, cleanup and draft/missing evidence held.');
}finally{await browser.close();await new Promise(r=>server.close(r));}
