import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createFixtureServer} from './fixtures/e-dashboard.mjs';
import {builderRtoChoices,BUILDER_RTO_PREFIXES,composeQuestion} from '../public/question-builder.js';
import {rtoStateForCode} from '../lib/query-normalization.mjs';
process.env.DATABASE_URL='';process.env.VAHAN_DISABLE_LIVE_REFRESH='1';process.env.NODE_ENV='test';process.env.TEST_CURRENT_MONTH='2027-01';
const {interpretDashboardQuery,classifyDashboardQueryRouting}=await import('../server.mjs');
for(const [state,prefixes] of Object.entries(BUILDER_RTO_PREFIXES))for(const prefix of prefixes)
 assert.equal(rtoStateForCode(prefix),state==='Jammu and Kashmir'?'Jammu & Kashmir':state);
assert.deepEqual(builderRtoChoices('Maharashtra',['RTO MH04-Mira Bhayander FitnessTrack - MH203','PUNE - MH12','PUNE - MH12','Different MH12','UP16','unknown']),[['MH203','RTO MH04-Mira Bhayander FitnessTrack - MH203']]);
const baseScope={state:'Maharashtra',vehicle:'two-wheeler',fuel:'EV',from:'2026-10',to:'2026-11',rto:'MH203'};
for(const stateAndRto of [['Maharashtra','MH203'],['Telangana','TG37'],['Tamil Nadu','TN641'],['Uttar Pradesh','UP16']]){
 const result=composeQuestion({...baseScope,state:stateAndRto[0],rto:stateAndRto[1]},'2027-01');
 assert.ok(result.query);
 const parsed=interpretDashboardQuery(result.query),route=classifyDashboardQueryRouting(result.query,parsed);
 assert.equal(route.state,'local');assert.equal(parsed.filters.state,stateAndRto[0]);assert.equal(parsed.filters.from,'2026-10');assert.equal(parsed.filters.to,'2026-11');
}
assert.ok(composeQuestion({...baseScope,state:'Delhi'},'2027-01').error);
assert.ok(composeQuestion({...baseScope,rto:'MH0000'},'2027-01').error);
if(process.argv.includes('--contract-only')){console.log('RTO builder code/choice contracts passed');process.exit(0);}
const server=createFixtureServer({reviewMode:true});await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
try{
 const page=await browser.newPage({viewport:{width:1280,height:900}});
 const reads=[],posts=[],errors=[],external=[];let failOnce=false,slow=false;
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url());
  if(u.origin!==url){external.push(u.origin);return route.abort();}
  if(u.pathname==='/api/query')posts.push(req.postDataJSON());
  if(u.pathname==='/api/metadata/rtos'){
   const state=u.searchParams.get('state');reads.push(state);
   if(state==='Maharashtra'){
    if(failOnce){failOnce=false;return route.fulfill({status:503,json:{error:'fixture unavailable'}});}
    if(slow)await new Promise(r=>setTimeout(r,450));
    return route.fulfill({json:{rtos:['RTO MH04-Mira Bhayander FitnessTrack - MH203','PUNE - MH12','wrong TG37']}});
   }
  }
  return route.continue();
 });
 await page.goto(url+'/');await page.locator('#questionBuilder summary').click();
 const state=page.locator('#builderState'),toggle=page.locator('#builderRtoToggle'),rtos=page.locator('#builderRto'),stage=page.locator('#stageBuilderQuery');
 await state.selectOption('Uttar Pradesh');assert.deepEqual(reads,[]);
 await toggle.click();await page.waitForFunction(()=>!document.querySelector('#builderRto').disabled);
 assert.deepEqual(reads,['Uttar Pradesh']);assert.match(await page.locator('#builderRtoStatus').innerText(),/example office names/);
 await rtos.selectOption('UP16');await page.locator('#questionBuilderForm [name=from]').fill('2024-01');await page.locator('#questionBuilderForm [name=to]').fill('2024-12');
 assert.match(await page.locator('#builderPreview').innerText(),/UP16 RTO in Uttar Pradesh from January to December 2024/);
 assert.equal(posts.length,0);
 failOnce=true;await state.selectOption('Maharashtra');
 await page.locator('#builderRtoRetry').waitFor();assert.equal(await stage.isDisabled(),true);
 await page.locator('#builderRtoRetry').click();await page.waitForFunction(()=>!document.querySelector('#builderRto').disabled);
 assert.deepEqual(await rtos.locator('option').evaluateAll(o=>o.map(x=>x.value)),['','MH12','MH203']);
 await rtos.selectOption('MH203');assert.match(await page.locator('#builderPreview').innerText(),/MH203 RTO in Maharashtra/);
 await page.locator('#builderRtoSearch').fill('Pune');assert.deepEqual(await rtos.locator('option').evaluateAll(o=>o.map(x=>x.value)),['','MH203','MH12']);
 assert.equal(await rtos.inputValue(),'MH203');assert.match(await page.locator('#builderRtoStatus').innerText(),/Current selection retained/);
 await page.locator('#builderRtoSearch').fill('missing test office');assert.equal(await rtos.inputValue(),'MH203');assert.match(await page.locator('#builderRtoStatus').innerText(),/No matching offices/);
 await page.locator('#builderRtoSearch').fill('');
 // When a delayed state list returns after a newer state, do not overwrite.
 await state.selectOption('Uttar Pradesh');await page.waitForFunction(()=>!document.querySelector('#builderRto').disabled);
 slow=true;await state.selectOption('Maharashtra');await state.selectOption('Uttar Pradesh');
 await page.waitForFunction(()=>!document.querySelector('#builderRto').disabled);await page.waitForTimeout(550);
 assert.deepEqual(await rtos.locator('option').evaluateAll(o=>o.map(x=>x.value)),['','UP16']);
 assert.equal(await rtos.inputValue(),'');
 await state.selectOption('');assert.equal(await toggle.isDisabled(),true);assert.equal(await page.locator('#builderRtoPanel').isVisible(),false);
 assert.equal(await stage.isEnabled(),true);
 await state.selectOption('Uttar Pradesh');await toggle.click();await page.waitForFunction(()=>!document.querySelector('#builderRto').disabled);
 await rtos.selectOption('UP16');await page.setViewportSize({width:320,height:844});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
 await stage.click();assert.equal(posts.length,0);
 assert.equal(await page.locator('#overviewQueryInput').inputValue(),'Vehicle registrations in UP16 RTO in Uttar Pradesh from January to December 2024');
 await page.locator('#overviewAsk').click();await page.waitForFunction(()=>document.querySelector('#total')?.textContent.replace(/\D/g,'')==='120000');
 assert.equal(posts.length,1);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 console.log('RTO builder: optional metadata, exact code, wrong-prefix/duplicate held, state switch/race and retry, 320px, explicit Search returns labelled fixture.');
}finally{await browser.close();await new Promise(r=>server.close(r));}
