import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import {chromium} from 'playwright';
import {createFixtureServer} from './fixtures/e-dashboard.mjs';
import {reviewGuide} from './fixtures/review-guide.mjs';
const revision='a'.repeat(40);
const unsafe=reviewGuide({revision:'<script>bad</script>',hasMap:false});
assert.doesNotMatch(unsafe,/<script>bad<\/script>/);
assert.match(unsafe,/local working copy/);
const capture=process.env.VAHAN_TEST_REVIEW_MAP?JSON.parse(await fs.readFile(process.env.VAHAN_TEST_REVIEW_MAP,'utf8')):null;
const server=createFixtureServer({reviewMode:true,reviewMapData:capture,reviewRevision:revision});
const normal=createFixtureServer();
let browser;
try{
 await Promise.all([new Promise(r=>server.listen(0,'127.0.0.1',r)),new Promise(r=>normal.listen(0,'127.0.0.1',r))]);
 const base='http://127.0.0.1:'+server.address().port;
 assert.equal((await fetch('http://127.0.0.1:'+normal.address().port+'/__review-guide')).status,404);
 assert.equal((await fetch(base+'/__review-guide',{method:'POST'})).status,405);
 const response=await fetch(base+'/__review-guide');
 assert.equal(response.status,200);assert.match(response.headers.get('content-security-policy'),/script-src 'none'/);
 assert.match(response.headers.get('content-security-policy'),/frame-ancestors 'none'/);assert.equal(response.headers.get('x-frame-options'),'DENY');assert.equal(response.headers.get('x-content-type-options'),'nosniff');
 assert.match(await response.text(),/Revision aaaaaaaaaaaa/);
 const raw=(path,options={})=>new Promise((resolve,reject)=>{
   const req=http.request(base+path,{method:options.method??'GET',headers:options.headers??{}},r=>{r.resume();r.on('end',()=>resolve(r.statusCode));});
   req.on('error',reject);req.end(options.body);
 });
 assert.equal(await raw('/__requests',{headers:{Host:'attacker.invalid:'+server.address().port}}),403);
 assert.equal(await raw('/__review-guide',{headers:{Host:'localhost:'+server.address().port}}),200);
 assert.equal(await raw('/api/query',{method:'POST',headers:{Origin:'http://attacker.invalid','content-type':'application/json'},body:'{"query":"test"}'}),403);
 assert.equal(await raw('/api/query',{method:'POST',headers:{'content-type':'application/json','content-length':17000},body:'x'.repeat(17000)}),413);
 assert.equal(await raw('/api/query',{method:'POST',headers:{'content-type':'application/json','transfer-encoding':'chunked'},body:'x'.repeat(17000)}),413);
 assert.deepEqual(await fetch(base+'/__requests').then(r=>r.json()),[],'rejected requests must not enter the local query log');

 browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
 const page=await browser.newPage({viewport:{width:1280,height:900},reducedMotion:'reduce'});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
 await page.goto(base+'/__review-guide');
 assert.equal(await page.locator('.guide-card').count(),6);
 assert.equal(await page.getByRole('link',{name:'Stage Bihar Oct/Nov'}).count(),capture?1:0);
 const before=await page.request.get(base+'/__requests').then(r=>r.json());assert.equal(before.length,0);
 if(process.env.VAHAN_TEST_SCREENSHOT_DIR){await fs.mkdir(process.env.VAHAN_TEST_SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:process.env.VAHAN_TEST_SCREENSHOT_DIR+'/review-guide.png'});}
 for(const width of [320,390,760]){await page.setViewportSize({width,height:850});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+2));if(width===390&&process.env.VAHAN_TEST_SCREENSHOT_DIR)await page.screenshot({path:process.env.VAHAN_TEST_SCREENSHOT_DIR+'/review-guide-mobile.png'});}
 await page.setViewportSize({width:1280,height:900});
 await page.getByRole('link',{name:'Stage November EV query'}).click();await page.waitForURL('**/?draft=*');
 await page.waitForFunction(()=>document.querySelector('#overviewQueryInput')?.value==='EV registrations across India in November 2026');
 assert.deepEqual(await page.request.get(base+'/__requests').then(r=>r.json()),before);
 await page.getByRole('link',{name:'Review guide →'}).click();
 await page.getByRole('link',{name:'Stage Noida example'}).click();
 await page.waitForURL('**/compare.html?from=share*');await page.waitForFunction(()=>document.querySelector('#leftQuery')?.value.includes('Noida'));
 assert.match(await page.locator('#rightQuery').inputValue(),/2023/);
 assert.deepEqual(await page.request.get(base+'/__requests').then(r=>r.json()),before);
 await page.locator('#compareBtn').click();await page.waitForFunction(()=>document.querySelector('#leftTotal')?.textContent.replace(/\D/g,'')==='120000');
 const after=await page.request.get(base+'/__requests').then(r=>r.json());assert.equal(after.length,2);
 // The private debugging log is deliberately bounded, even after repeated use.
 const repetitions=Array.from({length:258},(_,i)=>({query:'Offline unsupported fixture '+i}));
 for(let i=0;i<repetitions.length;i+=8)await Promise.all(repetitions.slice(i,i+8).map(body=>raw('/api/query',{method:'POST',headers:{'content-type':'application/json',Origin:base},body:JSON.stringify(body)})));
 const bounded=await fetch(base+'/__requests').then(r=>r.json());assert.equal(bounded.length,256);
 assert.ok(bounded.some(body=>body.query==='Offline unsupported fixture 257'));assert.ok(bounded.every(body=>typeof body.query==='string'&&body.query.startsWith('Offline unsupported fixture ')));

 assert.deepEqual(errors,[]);
 console.log('Private review guide: six working routes, strict loopback Host/origin, size bounds, responsive, staged national and Noida examples, exact explicit Compare passed.');
}finally{await browser?.close();await Promise.all([new Promise(r=>server.close(r)),new Promise(r=>normal.close(r))]);}
