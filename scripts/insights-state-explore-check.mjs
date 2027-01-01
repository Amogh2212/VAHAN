import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
import {createFixtureServer} from './fixtures/e-dashboard.mjs';
import {BUILDER_STATES} from '../public/question-builder.js';
globalThis.window={};
const {stateActions,previousMonth}=await import('../public/insights-state-explore.js');
assert.equal(previousMonth('2026-01'),'2025-12');
assert.equal(previousMonth('2026-11'),'2026-10');
assert.equal(previousMonth('2026-13'),null);
assert.equal(previousMonth('2000-01'),null);
for(const state of BUILDER_STATES.filter(Boolean)){
 const canonical=state==='Jammu and Kashmir'?'Jammu & Kashmir':state;
 for(const view of ['bar','ev','movers']){
  const links=stateActions('2026-11',canonical,view,'2027-01');
  assert.equal(links.length,view==='movers'?3:2);
  for(const [index,subject] of ['Vehicle','EV'].entries())assert.equal(new URL(links[index].href,'http://localhost').searchParams.get('draft'),subject+' registrations in '+state+' in November 2026');
  if(view==='movers'){
   const scope=window.VahanCompareShare.read(new URL(links[2].href,'http://localhost').search);
   assert.equal(scope.left.state,canonical);assert.equal(scope.right.state,canonical);
   assert.deepEqual([scope.left.from,scope.left.to,scope.right.from,scope.right.to],['2026-10','2026-10','2026-11','2026-11']);
   assert.equal(scope.mode,'month');
  }
 }
}
for(const input of [['2026-11','not a state','bar'],['2026-11','Delhi&query=evil','bar'],['2026-13','Delhi','bar'],['2027-02','Delhi','bar'],['2026-11','Delhi','unknown']])assert.deepEqual(stateActions(...input,'2027-01'),[]);
if(process.argv.includes('--contract-only')){console.log('State chart handoff: 108 state/view contracts, rollover, invalid scopes and future dates passed.');process.exit(0);}
const capture=process.env.VAHAN_TEST_REVIEW_MAP?JSON.parse(await fs.readFile(process.env.VAHAN_TEST_REVIEW_MAP,'utf8')):null;
const server=createFixtureServer({reviewMode:Boolean(capture),reviewMapData:capture});
let browser;
try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r)); const base='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
 const page=await browser.newPage({viewport:{width:1280,height:900},reducedMotion:'reduce'});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
 const requests=()=>page.request.get(base+'/__requests').then(r=>r.json());
 await page.goto(base+'/insights.html');const region=page.locator('#regional');await region.locator('.state-explore-trigger').first().waitFor();
 const baseline=(await requests()).length;
 const opener=region.getByRole('button',{name:'Explore Uttar Pradesh · November 2026'}).first();
 await opener.press('Enter');const dialog=page.locator('.insights-state-dialog');await dialog.waitFor();
 assert.match(await dialog.innerText(),/7,23,122/);
 assert.equal((await requests()).length,baseline);
 await page.keyboard.press('Escape');assert.ok(await opener.evaluate(e=>e===document.activeElement));
 for(const width of [320,390,760]){
  await page.setViewportSize({width,height:850});await opener.click();await dialog.waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+2),true);
  const box=await dialog.boundingBox();assert.ok(box.x>=0&&box.x+box.width<=width+2);
  if(width===390&&process.env.VAHAN_TEST_SCREENSHOT_DIR){await fs.mkdir(process.env.VAHAN_TEST_SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:process.env.VAHAN_TEST_SCREENSHOT_DIR+'/insights-state-explore-mobile.png'});}
  await page.keyboard.press('Escape');
 }
 await page.setViewportSize({width:1280,height:900});await opener.click();
 if(process.env.VAHAN_TEST_SCREENSHOT_DIR)await page.screenshot({path:process.env.VAHAN_TEST_SCREENSHOT_DIR+'/insights-state-explore.png'});
 await dialog.getByRole('link',{name:'Ask about all registrations →'}).click();
 await page.waitForURL('**/?draft=*');await page.waitForFunction(()=>document.querySelector('#overviewQueryInput')?.value==='Vehicle registrations in Uttar Pradesh in November 2026');
 assert.equal((await requests()).length,baseline);
 if(capture){
  const total=capture.editions.find(e=>e.month==='2026-11').states.find(s=>s.state==='Uttar Pradesh').total;
  await page.locator('#overviewAsk').click();await page.waitForFunction(n=>document.querySelector('#total')?.textContent.replace(/\D/g,'')===String(n),total);
  assert.match(await page.locator('#freshness').textContent(),/private December 31 review/);
 }
 await page.goto(base+'/insights.html');await region.locator('.state-explore-trigger').first().waitFor();
 await region.getByRole('button',{name:'EV leaders'}).click();
 await region.getByRole('button',{name:'Explore Kerala · November 2026'}).click();
 const startEV=(await requests()).length;
 assert.match(await dialog.innerText(),/17\.12%/);
 await dialog.getByRole('link',{name:'Ask about electric registrations →'}).click();
 await page.waitForURL('**/?draft=*');await page.waitForFunction(()=>document.querySelector('#overviewQueryInput')?.value==='EV registrations in Kerala in November 2026');
 assert.equal((await requests()).length,startEV);
 if(capture){
  const total=capture.editions.find(e=>e.month==='2026-11').states.find(s=>s.state==='Kerala').evTotal;
  await page.locator('#overviewAsk').click();await page.waitForFunction(n=>document.querySelector('#total')?.textContent.replace(/\D/g,'')===String(n),total);
 }
 await page.goto(base+'/insights.html');await region.locator('.state-explore-trigger').first().waitFor();
 await region.getByRole('button',{name:'Biggest movers'}).click();await region.getByRole('button',{name:'Explore Bihar · November 2026'}).click();
 assert.match(await dialog.innerText(),/1,25,961 → 2,69,361/);
 const beforeCompare=(await requests()).length;
 await dialog.getByRole('link',{name:'Compare October 2026 and November 2026 →'}).click();
 await page.waitForURL('**/compare.html?from=share*');await page.waitForFunction(()=>document.querySelector('#leftQuery')?.value.includes('Bihar'));
 assert.match(await page.locator('#leftQuery').inputValue(),/Bihar.*2026-10/);
 assert.match(await page.locator('#rightQuery').inputValue(),/Bihar.*2026-11/);
 assert.equal((await requests()).length,beforeCompare);
 if(capture){
  const totals=['2026-10','2026-11'].map(m=>capture.editions.find(e=>e.month===m).states.find(s=>s.state==='Bihar').total);
  await page.locator('#compareBtn').click();
  await page.waitForFunction(([a,b])=>document.querySelector('#leftTotal')?.textContent.replace(/\D/g,'')===String(a)&&document.querySelector('#rightTotal')?.textContent.replace(/\D/g,'')===String(b),totals);
  const sent=(await requests()).slice(beforeCompare);
  assert.equal(sent.length,2);assert.equal(sent[0].filters.state,'Bihar');assert.equal(sent[0].filters.from,'2026-10');assert.equal(sent[1].filters.from,'2026-11');
 }
 await page.goto(base+'/insights-2026-10.html');await region.locator('.state-explore-trigger').first().waitFor();await region.locator('.state-explore-trigger').first().click();
 assert.match(await dialog.innerText(),/Published October 2026/);
 assert.match(await dialog.getByRole('link',{name:'Ask about all registrations →'}).getAttribute('href'),/October\+2026/);
 assert.deepEqual(errors,[]);
 console.log('Published state exploration passed: exact month links, both reports, three views, keyboard/mobile, no automatic queries'+(capture?', actual captured state total/EV/compare results.':'.'));
}finally{await browser?.close();await new Promise(r=>server.close(r));}
