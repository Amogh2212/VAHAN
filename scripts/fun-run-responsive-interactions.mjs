import fs from 'node:fs/promises';
import {chromium} from 'playwright';
import {createFixtureServer} from './fixtures/e-dashboard.mjs';
const map=process.env.VAHAN_TEST_REVIEW_MAP?JSON.parse(await fs.readFile(process.env.VAHAN_TEST_REVIEW_MAP,'utf8')):null;
const server=createFixtureServer({reviewMode:Boolean(map),reviewMapData:map});
let browser;const results=[];
try{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
 for(const width of [320,360,390,760]){
  const page=await browser.newPage({viewport:{width,height:850},reducedMotion:'reduce'});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  await page.addInitScript(()=>{Object.defineProperty(navigator,'clipboard',{value:{writeText:async()=>{throw Error('clipboard unavailable')}}});});
  async function measure(name){
   const snapshot=await page.evaluate(()=>{
    const normalize=e=>e&&(e.id||e.className?.toString().slice(0,70)||e.tagName);
    const root=document.documentElement;
    const elements=[...document.querySelectorAll('body *')].flatMap(e=>{
     if(!(e instanceof HTMLElement)||e.closest('[hidden],script,style,dialog:not([open])')||e.closest('details:not([open])')&&!e.closest('summary'))return[];
     const c=getComputedStyle(e),r=e.getBoundingClientRect();
     if(c.display==='none'||c.visibility==='hidden'||!r.width||!r.height||r.right<=root.clientWidth+2&&r.left>=-2)return[];
     let p=e.parentElement;
     while(p&&p!==document.body){if(['auto','scroll','hidden','clip'].includes(getComputedStyle(p).overflowX)&&p.clientWidth>0)return[];p=p.parentElement;}
     return [{el:normalize(e),parent:normalize(e.parentElement),x:Math.round(r.x),end:Math.round(r.right),text:e.innerText?.trim().slice(0,100)}];
    }).slice(0,8);
    return {width:root.clientWidth,scroll:root.scrollWidth,body:document.body.scrollWidth,elements,dialog:[...document.querySelectorAll('dialog[open]')].map(e=>({id:e.id,w:Math.round(e.getBoundingClientRect().width),scroll:e.scrollWidth,client:e.clientWidth}))};
   });
   results.push({name,viewport:width,...snapshot,errors:[...errors]});
  }
  for(const path of ['/insights.html','/insights-2026-10.html']){
   await page.goto(base+path);await page.locator('#sources summary').click();await measure(path+' sources expanded');
   await page.locator('#segments [data-category-view=pie]').click();await measure(path+' category pie');
   await page.locator('#ev [data-ev-mode=pie]').click();await page.locator('#ev-group-more').click();await measure(path+' all fuel groups');
   await page.locator('#ev-group-dialog .ev-group-row').filter({hasText:'Three Wheeler'}).click();await measure(path+' three-wheeler fuel mix');await page.keyboard.press('Escape');
   await page.locator('#growth-group-more').click();await measure(path+' growth dialog');await page.keyboard.press('Escape');
   await page.locator('#makers [data-category-view=pie]').click();await measure(path+' manufacturer pie');await page.locator('#combined-maker-legend button').first().click();await measure(path+' maker dialog');await page.keyboard.press('Escape');
   await page.locator('.insights-archive-trigger').click();await measure(path+' archive');await page.keyboard.press('Escape');
   await page.locator('#regional [data-category-panel=bar] .state-explore-trigger').first().click();await measure(path+' state exploration dialog');await page.keyboard.press('Escape');
  }
  await page.goto(base+'/compare.html?'+new URLSearchParams({from:'share',mode:'month',a:JSON.stringify({state:'Delhi',from:'2026-10',to:'2026-10'}),b:JSON.stringify({state:'Delhi',from:'2026-11',to:'2026-11'})}));await page.locator('#copyCompareSetup').waitFor();await measure('compare prepared scope');
  await page.goto(base+'/compare.html');await page.locator('#leftQuery').fill('Vehicle registrations in Noida in 2024');await page.locator('#rightQuery').fill('Vehicle registrations in Noida in 2023');await page.locator('#compareBtn').click();await page.locator('#copyCompareSetup').waitFor();await measure('compare result');await page.locator('#differenceChartMode').click();await measure('compare signed differences');await page.locator('#copyCompareSetup').click();await page.locator('#compareShareDialog').waitFor();await measure('compare share dialog');await page.keyboard.press('Escape');await page.locator('#compareEvidence>summary').click();await page.locator('#leftMonthlyCoverage summary').click();await page.locator('#rightMonthlyCoverage summary').click();await measure('compare monthly coverage');
  await page.goto(base+'/?query='+encodeURIComponent('Vehicle registrations in Noida in 2024'));await page.locator('#total').waitFor();await page.waitForTimeout(300);await measure('Dashboard answered');
  await page.waitForFunction(()=>!document.querySelector('#copyAnswerSummary').disabled);await page.locator('#downloadMenuBtn').click();await page.locator('#copyAnswerSummary').click();await measure('Dashboard copy summary dialog');await page.keyboard.press('Escape');
  await page.locator('#openFilters').click();await measure('Dashboard filter dialog');await page.waitForFunction(()=>!document.querySelector('.filter-sheet button[type=submit]').disabled);await page.locator('[data-filter-group=selectedFuelTypes] input[value=PETROL]').check();await page.locator('[data-filter-group=selectedFuelTypes] input[value="PURE EV"]').check();await measure('Filter conflict and selected controls');await page.keyboard.press('Escape');
  if(map){await page.goto(base+'/rto-reports.html');await page.locator('#rtoCoverageReviewBtn').click();await measure('RTO coverage details');await page.keyboard.press('Escape');}
  if(map){await page.goto(base+'/map.html');await page.locator('.map-rankings button').first().waitFor();await measure('Map captured state result');await page.locator('#openMapStateTable').click();await measure('Map table dialog');await page.keyboard.press('Escape');await page.locator('.map-rankings button').first().click();await measure('Map detail');await page.getByText('12-month EV share trend',{exact:true}).click();await page.getByText('months with EV share',{exact:false}).waitFor();await page.getByText('View monthly figures',{exact:true}).click();await measure('Map sparse trend table');}
  await page.evaluate(()=>sessionStorage.clear());await page.goto(base+'/');await page.locator('#storyNational').click();await page.locator('#archiveNational').waitFor();await page.locator('#archiveNational summary').click();await measure('Published national story');
  await page.locator('#questionBuilder summary').click();await page.locator('#builderState').selectOption('Uttar Pradesh');await page.locator('#builderRtoToggle').click();await page.waitForFunction(()=>!document.querySelector('#builderRto').disabled);await page.locator('#builderRto').selectOption('UP16');await measure('Question builder with exact RTO');
  await page.goto(base+'/how-data-works.html');await measure('Data methodology guide');
  await page.close();
 }
 console.log(JSON.stringify(results,null,2));
 if(results.some(x=>x.scroll>x.width+2||x.errors.length||x.dialog.some(d=>d.scroll>d.client+2)))process.exitCode=1;
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
