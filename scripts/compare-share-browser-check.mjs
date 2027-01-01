import assert from 'node:assert/strict';
import fs from'node:fs/promises';
import{chromium}from'playwright';
import{createFixtureServer}from'./fixtures/e-dashboard.mjs';
const server=createFixtureServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
let browser;
try{
 browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
 const p=await browser.newPage({viewport:{width:1440,height:1000},reducedMotion:'reduce'});
 const errors=[],calls=[];p.on('pageerror',e=>errors.push(e.message));p.on('request',r=>{if(r.url().endsWith('/api/query'))calls.push(r.postDataJSON());});
 // Exercise clipboard fallback deterministically without sharing anything.
 await p.addInitScript(()=>{Object.defineProperty(navigator,'clipboard',{value:{writeText:async()=>{throw Error('clipboard unavailable')}}});});
 await p.goto(base+'/compare.html');
 await p.locator('#leftQuery').fill('Vehicle registrations in Noida in 2024');
 await p.locator('#rightQuery').fill('Vehicle registrations in Noida in 2023');
 await p.locator('#compareBtn').click();await p.locator('#copyCompareSetup').waitFor();
 await p.locator('#copyCompareSetup').click();const dialog=p.locator('#compareShareDialog');await dialog.waitFor();
 const href=await p.locator('#compareShareUrl').inputValue();assert.ok(href.startsWith(base+'/compare.html?from=share'));
 await fs.mkdir('outputs',{recursive:true});await p.screenshot({path:'outputs/compare-share-link.png'});
 await p.locator('#closeCompareShare').click();assert.ok(await p.locator('#copyCompareSetup').evaluate(e=>e===document.activeElement));
 await p.locator('#leftQuery').fill('Different draft');assert.equal(await p.locator('#copyCompareSetup').isVisible(),false);
 const start=calls.length;
 await p.goto(href);
 assert.match(await p.locator('#leftQuery').inputValue(),/Noida.*2024/);assert.match(await p.locator('#rightQuery').inputValue(),/Noida.*2023/);
 assert.equal(calls.length,start);
 // Swap is staged rather than a hidden refresh.
 await p.locator('#swapQueries').click();assert.match(await p.locator('#leftQuery').inputValue(),/2023/);assert.equal(calls.length,start);
 await p.locator('#compareBtn').click();await p.locator('#copyCompareSetup').waitFor();
 assert.equal(calls.length,start+2);assert.equal(calls[start].filters.from,'2023-01');assert.equal(calls[start+1].filters.from,'2024-01');
 const invalidStart=calls.length;
 await p.goto(href+'&query=bad');assert.equal(await p.locator('#leftQuery').inputValue(),'');assert.equal(await p.locator('#compareBtn').isDisabled(),true);assert.equal(calls.length,invalidStart);
 assert.deepEqual(errors,[]);
 console.log('Compare shared setup: exact dates, no auto-run/swap fetch, explicit two structured requests, invalid link held, clipboard fallback tested.');
}finally{await browser?.close();await new Promise(r=>server.close(r));}
