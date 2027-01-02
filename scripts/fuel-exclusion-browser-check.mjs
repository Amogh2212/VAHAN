import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
import {createFixtureServer} from './fixtures/e-dashboard.mjs';
delete process.env.DATABASE_URL;delete process.env.TELEGRAM_BOT_TOKEN;
process.env.NODE_ENV='test';process.env.VAHAN_DISABLE_LIVE_REFRESH='1';
const {queryData}=await import('../server.mjs');
const query='Vehicle registrations in Delhi in November 2026 excluding diesel';
const row=(fuel,count)=>({year:2026,month:11,state:'Delhi',rto:'All Vahan4 Running Office',
 fuel_type:fuel,fuel_segment:'NON_EV',fuel_filter:fuel,vehicle_category_filter:'ALL',norms_filter:'ALL',vehicle_class_filter:'ALL',
 vehicle_count:count,scraped_at:'2026-12-31T08:00:00Z',source_url:'https://example.invalid/fixture'});
const answer=await queryData({query},{readRegistrationCache:async()=>[row('ALL',100),row('DIESEL',20)]});
assert.equal(answer.summary.total,80);assert.equal(answer.rows[0].derived_from_exclusion,true);
const server=createFixtureServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
try{
 const page=await browser.newPage({viewport:{width:390,height:900},acceptDownloads:true});
 await page.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
 await page.route('**/api/query',route=>route.fulfill({json:answer}));
 await page.goto(base+'/?query='+encodeURIComponent(query));
 await page.waitForFunction(()=>document.querySelector('#total')?.textContent.trim()==='80');
 await page.locator('#downloadMenuBtn').click();
 const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#downloadCsvBtn').click()]);
 const csv=await fs.readFile(await download.path(),'utf8');
 assert.match(csv,/derived_from_exclusion/);assert.match(csv,/80,.*example.invalid\/fixture,true/);
 assert.match(csv,/Exclusion counts are derived/);assert.match(csv,/DIESEL/);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
 console.log('Derived exclusion browser: displayed 80, CSV retains derived row and exact exclusion scope, no external requests.');
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
