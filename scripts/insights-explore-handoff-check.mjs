import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createFixtureServer} from './fixtures/e-dashboard.mjs';
const server=createFixtureServer();
let browser;
try{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const url='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
 const page=await browser.newPage({viewport:{width:1440,height:1000}});
 const errors=[];page.on('pageerror',error=>errors.push(error.message));
 for(const [path,month] of [['/insights.html','November 2026'],['/insights-2026-10.html','October 2026']]){
  await page.goto(url+path);
  const link=page.getByRole('link',{name:'Electric registrations →'});
  await link.waitFor();
  const draft='EV registrations across India in '+month;
  assert.equal(new URL(await link.getAttribute('href'),url).searchParams.get('draft'),draft);
  const requests=await page.request.get(url+'/__requests').then(r=>r.json());
  await link.click();await page.waitForURL('**/?draft=*');
  assert.equal(await page.locator('#overviewQueryInput').inputValue(),draft);
  assert.equal(await page.locator('.overview-start').isVisible(),true);
  assert.deepEqual(await page.request.get(url+'/__requests').then(r=>r.json()),requests);
 }
 const initial=await page.request.get(url+'/__requests').then(r=>r.json());
 await page.goto(url+'/?draft='+encodeURIComponent('EV registrations in Delhi in October 2026')+'&query='+encodeURIComponent('should not be submitted'));
 assert.equal(await page.locator('#overviewQueryInput').inputValue(),'EV registrations in Delhi in October 2026');
 assert.deepEqual(await page.request.get(url+'/__requests').then(r=>r.json()),initial);
 assert.deepEqual(errors,[]);
 console.log('Insights handoff: both report months stage exact queries; no auto-fetch; draft overrides query.');
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
