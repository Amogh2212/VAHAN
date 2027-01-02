// Optional offline audit (axe-core installed outside the application).
// Run with VAHAN_AXE_PATH pointing to axe.min.js, no production access.
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
import {createFixtureServer} from './fixtures/e-dashboard.mjs';
if(!process.env.VAHAN_AXE_PATH)throw Error('Set VAHAN_AXE_PATH to an installed axe-core/axe.min.js.');
const capture=process.env.VAHAN_TEST_REVIEW_MAP?JSON.parse(await fs.readFile(process.env.VAHAN_TEST_REVIEW_MAP,'utf8')):null;
const server=createFixtureServer({reviewMode:Boolean(capture),reviewMapData:capture});
let browser;const reports=[];
try{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
 for(const width of [1280,390]){
 const page=await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce'});
 await page.addInitScript(()=>{Object.defineProperty(navigator,'clipboard',{value:{writeText:async()=>{throw Error('clipboard unavailable')}}});});
 await page.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
 async function scan(name,target=page){
  if(!await target.evaluate(()=>Boolean(window.axe)))await target.addScriptTag({path:process.env.VAHAN_AXE_PATH});
  const report=await target.evaluate(async()=>{
   const r=await window.axe.run({runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa','best-practice']}});
   return {violations:r.violations.map(v=>({id:v.id,impact:v.impact,description:v.description,nodes:v.nodes.map(n=>({target:n.target,html:n.html.slice(0,250),summary:n.failureSummary?.slice(0,500)}))})),passes:r.passes.length,incomplete:r.incomplete.map(v=>({id:v.id,nodes:v.nodes.length}))};
  });
  reports.push({width,name,...report});
 }
 await page.goto(base+'/');await page.locator('#questionBuilder summary').click();await page.locator('#questionShelf summary').click();await scan('Overview builder and shelf');await page.locator('#builderState').selectOption('Uttar Pradesh');await page.locator('#builderRtoToggle').click();await page.waitForFunction(()=>!document.querySelector('#builderRto').disabled);await page.locator('#builderRto').selectOption('UP16');await scan('Question builder with exact RTO');await page.locator('#builderRtoToggle').click();await page.locator('#storyNational').click();await page.locator('#archiveNational').waitFor();await page.locator('#archiveNational summary').click();await scan('Published national story and sources');await page.locator('#storyDelhi').click();await page.locator('#openFilters').click();await page.locator('.filter-sheet').waitFor();await scan('Dashboard filter dialog');await page.waitForFunction(()=>!document.querySelector('.filter-sheet button[type=submit]').disabled);await page.locator('[data-filter-group=selectedFuelTypes] input[value=PETROL]').check();await page.locator('[data-filter-group=selectedFuelTypes] input[value="PURE EV"]').check();await scan('Filter conflict and selected controls');await page.keyboard.press('Escape');
 await page.goto(base+'/?query='+encodeURIComponent('Vehicle registrations in Noida in 2024'));await page.waitForFunction(()=>!document.querySelector('#copyAnswerSummary').disabled);await page.locator('#downloadMenuBtn').click();await page.locator('#copyAnswerSummary').click();await page.locator('#answerCopyDialog').waitFor();await scan('Dashboard copy summary dialog');await page.keyboard.press('Escape');await page.locator('.scope-detail>summary').click();await page.locator('#answerMonthlyCoverage summary').click();await scan('Dashboard monthly evidence table');await page.locator('#copyDashboardSetup').click();await page.locator('#dashboardSetupDialog').waitFor();await scan('Dashboard setup link dialog');await page.keyboard.press('Escape');
 await page.route('**/api/query',route=>route.fulfill({status:422,json:{code:'unsupported_dashboard_query',unsupportedIntent:'comparison',error:'Use Compare for multiple registration scopes.',supportedExample:'EV registrations in Delhi in October 2026'}}));
 await page.evaluate(()=>sessionStorage.clear());await page.goto(base+'/?draft='+encodeURIComponent('Compare registrations'));await page.locator('#overviewQueryInput').fill('Compare registrations');await page.locator('#overviewAsk').click();await page.getByRole('link',{name:'Open Compare →'}).waitFor();await scan('Query recovery actions');await page.unroute('**/api/query');

 await page.goto(base+'/compare.html?'+new URLSearchParams({from:'share',mode:'month',a:JSON.stringify({state:'Delhi',from:'2026-10',to:'2026-10'}),b:JSON.stringify({state:'Delhi',from:'2026-11',to:'2026-11'})}));await page.locator('#copyCompareSetup').waitFor();await scan('Compare prepared filters');
 await page.goto(base+'/compare.html');await page.locator('#leftQuery').fill('Vehicle registrations in Noida in 2024');await page.locator('#rightQuery').fill('Vehicle registrations in Noida in 2023');await page.locator('#compareBtn').click();await page.locator('#copyCompareSetup').waitFor();await scan('Compare results');await page.locator('#differenceChartMode').click();await scan('Compare signed differences');await page.locator('#copyCompareSetup').click();await page.locator('#compareShareDialog').waitFor();await scan('Compare share dialog');await page.keyboard.press('Escape');await page.locator('#compareEvidence>summary').click();await page.locator('#leftMonthlyCoverage summary').click();await page.locator('#rightMonthlyCoverage summary').click();await scan('Compare monthly evidence tables');
 if(capture){await page.goto(base+'/map.html');await page.locator('.map-rankings button').first().waitFor();await scan('Map results');await page.locator('#openMapStateTable').click();await scan('Map table dialog');await page.keyboard.press('Escape');await page.locator('#mapStateSelect').selectOption('Delhi');await page.getByText('12-month EV share trend',{exact:true}).click();await page.getByText('months with EV share',{exact:false}).waitFor();await page.getByText('View monthly figures',{exact:true}).click();await scan('Map sparse trend table');}
 await page.goto(base+'/rto-reports.html');await page.waitForTimeout(200);await scan('RTO reports');if(capture){await page.locator('#rtoCoverageReviewBtn').click();await scan('RTO coverage details');await page.keyboard.press('Escape');}
 await page.goto(base+'/rto-trends.html');await page.waitForTimeout(200);await scan('RTO trends');
 await page.goto(base+'/rto-insights.html');await page.waitForTimeout(200);await scan('Local RTO insights');
 await page.goto(base+'/account.html');await page.waitForTimeout(200);await scan('Account visitor');
 await page.goto(base+'/insights.html');await page.locator('#regional .state-explore-trigger').first().waitFor();await page.locator('#sources summary').click();await scan('Insights with sources');
 await page.locator('#regional .state-explore-trigger').first().click();await scan('Insights state modal');await page.keyboard.press('Escape');
 await page.locator('#ev-group-more').click();await scan('Insights EV modal');await page.keyboard.press('Escape');await page.locator('.insights-archive-trigger').click();await scan('Insights archive dialog');await page.keyboard.press('Escape');
 await page.goto(base+'/how-data-works.html');await scan('Data methodology guide');
 await page.goto(base+'/data-health.html');await page.locator('#healthRun').click();await page.waitForTimeout(200);await scan('Data confidence');
 if(capture){await page.locator('#scopeAuditFuel').selectOption('battery');await page.locator('#scopeAuditRun').click();await page.getByText('Captured Map only',{exact:true}).waitFor();await scan('Exact state evidence and CSV');await page.locator('#scopeAuditGroup').selectOption('2w');await page.locator('#scopeAuditRun').click();await page.locator('#scopeAuditResults').getByText('Not comparable',{exact:true}).waitFor();await scan('Unavailable exact state evidence');
 await page.goto(base+'/rto-reports.html?cadence=monthly&review=period-calendar');await page.getByRole('heading',{name:'Fictional RTO · simulation',exact:true}).waitFor();await page.getByText('View Daily registration trend',{exact:true}).click();await scan('Fictional monthly RTO evidence calendar and trend');}
 await page.close();
 if(capture){
  // The guide intentionally denies scripts. A local-only browser test context
  // allows the auditing tool to inspect markup; the CSP is separately tested.
  const guide=await browser.newPage({bypassCSP:true,viewport:{width,height:900},reducedMotion:'reduce'});
  await guide.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  await guide.goto(base+'/__review-guide');await scan('Private review guide',guide);await guide.close();
 }
 }
 console.log(JSON.stringify(reports,null,2));
 // Skip links intentionally precede landmarks to support keyboard navigation.
 // Do not hide them or suppress an entire rule to produce a green report.
 const unexpected=reports.flatMap(r=>r.violations.flatMap(v=>v.nodes.filter(n=>!(v.id==='region'&&n.target.length===1&&['.skip-link','#skipToQuery','.skip'].includes(n.target[0])))));
 if(unexpected.length&&process.argv.includes('--strict'))process.exitCode=1;
}finally{await browser?.close();await new Promise(r=>server.close(r));}
