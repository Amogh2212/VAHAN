import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createFixtureServer} from './fixtures/e-dashboard.mjs';
const server=createFixtureServer();let browser;
try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const url='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
 const p=await browser.newPage({viewport:{width:1440,height:1000},acceptDownloads:true});
 await p.goto(url+'/compare.html');
 await p.locator('#leftQuery').fill('Vehicle registrations in Noida in 2024');
 await p.locator('#rightQuery').fill('Vehicle registrations in Noida in 2023');
 await p.locator('#compareBtn').click();
 const button=p.locator('#downloadCompareCsv');await button.waitFor();
 const downloadPromise=p.waitForEvent('download');await button.click();const download=await downloadPromise;
 assert.equal(download.suggestedFilename(),'vahan-comparison.csv');
 let csv='';for await(const c of await download.createReadStream())csv+=c.toString();
 assert.match(csv,/Vehicle registrations in Noida in 2024/);assert.match(csv,/Vehicle registrations in Noida in 2023/);assert.match(csv,/comparison/);
 await p.locator('#rightQuery').fill('failed');assert.equal(await button.isVisible(),false);
 await p.locator('#compareBtn').click();await p.waitForFunction(()=>document.querySelector('#compareBtn').disabled===false);assert.equal(await button.isVisible(),false);
 console.log('Compare CSV download fixture and edit/failure gating passed.');
}finally{await browser?.close();await new Promise(r=>server.close(r));}
