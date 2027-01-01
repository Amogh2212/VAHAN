import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import {chromium} from 'playwright';
import {createFixtureServer} from './fixtures/e-dashboard.mjs';
const context=vm.createContext({window:{}});
vm.runInContext(await fs.readFile(new URL('../public/query-recovery.js',import.meta.url),'utf8'),context);
const recovery=context.window.VahanQueryRecovery.actions;
const actions=recovery({code:'unsupported_dashboard_query',intent:'comparison',example:'EV registrations in Delhi in October 2026'},'Compare Delhi and Maharashtra');
assert.equal(actions[0].href,'/compare.html?from=recovery');assert.equal(actions[1].query,'Compare Delhi and Maharashtra');assert.equal(actions[2].kind,'stage');
assert.equal(recovery({code:'unsupported_dashboard_query',intent:'exact_day'},'Today')[0].href,'/rto-reports.html');
assert.equal(recovery({code:'unsupported_dashboard_query',intent:'ranking'},'Top states')[0].href,'/map.html');
assert.equal(recovery({code:'unsupported_dashboard_query',intent:'unsupported_metric'},'EV share')[0].href,'/insights.html');
assert.equal(recovery({code:'date_conflict'},'Reversed date')[0].kind,'stage');
assert.deepEqual(JSON.parse(JSON.stringify(recovery({code:'unknown',href:'https://external.example'},'q'))),[]);
assert.equal(recovery({code:'unsupported_dashboard_query',intent:'__proto__',href:'https://external.example'},'q').length,1);
assert.equal(recovery({code:'unsupported_dashboard_query',intent:'comparison',example:'x'.repeat(1001)},'q').length,2);
if(process.argv.includes('--contract-only')){console.log('Recovery actions: known local routes and editable suggestions only; invalid or externally supplied routes ignored.');process.exit(0);}
const server=createFixtureServer();
let browser;
try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
 const page=await browser.newPage({viewport:{width:1280,height:900},reducedMotion:'reduce'});
 const errors=[],posts=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async route=>{
  const u=new URL(route.request().url());
  if(u.origin!==base)return route.abort();
  if(u.pathname!=='/api/query')return route.continue();
  const payload=route.request().postDataJSON();posts.push(payload);
  const q=payload.query||'';
  const common={code:'unsupported_dashboard_query',supportedExample:'EV registrations in Maharashtra from January to March 2026',href:'https://external.example/should-not-be-used'};
  if(q.startsWith('Compare'))return route.fulfill({status:422,json:{...common,unsupportedIntent:'comparison',error:'Use Compare for multiple registration scopes.'}});
  if(q.includes('today'))return route.fulfill({status:422,json:{...common,unsupportedIntent:'exact_day',error:'Daily dates are not supported; choose a month.'}});
  if(q.includes('reversed'))return route.fulfill({status:400,json:{code:'date_conflict',dimension:'date',error:'The date range is reversed.'}});
  if(q.includes('unclear test'))return route.fulfill({status:422,json:{code:'dashboard_query_clarification_required',error:'Choose one precise query.',supportedExample:'Vehicle registrations in Delhi in November 2026'}});
  if(q.includes('two office test'))return route.fulfill({status:422,json:{code:'dashboard_query_clarification_required',error:'Which office?',rtoChoices:[{state:'Uttar Pradesh',label:'Noida - UP16'},{state:'Jammu & Kashmir',label:'Doda - JK06'}]}});
  return route.continue();
 });
 const go=async q=>{await page.goto(base);await page.locator('#overviewQueryInput').fill(q);await page.locator('#overviewAsk').click();};
 await go('Compare vehicle registrations in Delhi and Maharashtra in November 2026');
 const latest=page.locator('#queryChatLog .query-chat-message:not(.is-user)').last();
 await page.getByRole('link',{name:'Open Compare →'}).waitFor();
 assert.match(await latest.innerText(),/Use Compare for multiple/);assert.equal(await page.locator('#queryChatStatusText').innerText(),'Revise your question');
 assert.equal(await latest.locator('a[href^="https:"]').count(),0);
 const before=posts.length;
 if(process.env.VAHAN_TEST_SCREENSHOT_DIR){await fs.mkdir(process.env.VAHAN_TEST_SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:process.env.VAHAN_TEST_SCREENSHOT_DIR+'/query-recovery.png'});}
 for(const width of [320,390,760]){await page.setViewportSize({width,height:850});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+2));}
 await page.setViewportSize({width:1280,height:900});

 await latest.getByRole('link',{name:'Open Compare →'}).click();await page.waitForURL('**/compare.html?from=recovery');
 await page.waitForFunction(()=>document.querySelector('#modeHelp')?.textContent&&document.querySelector('#leftQuery')?.value==='');
 assert.equal(await page.locator('#rightQuery').inputValue(),'');
 assert.equal(await page.locator('#compareBtn').isDisabled(),true);assert.equal(posts.length,before);
 await page.locator('#leftQuery').fill('Vehicle registrations in Noida in 2024');await page.locator('#rightQuery').fill('Vehicle registrations in Noida in 2023');
 await page.locator('#compareBtn').click();await page.waitForFunction(()=>document.querySelector('#leftTotal')?.textContent.replace(/\D/g,'')==='120000');
 assert.equal(posts.length,before+2);
 await go('Vehicle registrations in Delhi today');await page.getByRole('link',{name:'See covered RTO daily reports →'}).waitFor();
 const beforeEdit=posts.length;
 await latest.getByRole('button',{name:'Edit this question'}).click();
 assert.equal(await page.locator('#queryInput').inputValue(),'Vehicle registrations in Delhi today');assert.ok(await page.locator('#queryInput').evaluate(e=>document.activeElement===e));
 await latest.getByRole('button',{name:'Use a monthly example'}).click();
 assert.equal(await page.locator('#queryInput').inputValue(),'EV registrations in Maharashtra from January to March 2026');assert.equal(posts.length,beforeEdit);
 // A missing-choice clarification must not show an empty choice panel.
 await go('unclear test');await page.getByRole('button',{name:'Use a monthly example'}).waitFor();
 assert.equal(await page.locator('#queryClarification').isVisible(),false);
 await latest.getByRole('button',{name:'Use a monthly example'}).click();assert.equal(await page.locator('#queryInput').inputValue(),'Vehicle registrations in Delhi in November 2026');
 await go('two office test');await page.getByText('Which office?',{exact:true}).waitFor();
 assert.equal(await page.locator('#queryClarification').isVisible(),true);
 assert.equal(await page.locator('#queryClarificationChoices button').count(),2);
 await go('Vehicle registrations in Delhi reversed');await page.getByRole('button',{name:'Edit this question'}).waitFor();
 assert.match(await latest.innerText(),/date range is reversed/);
 assert.equal(await latest.locator('a').count(),0);
 // Normal header navigation stages examples instead of silently fetching.
 await page.goto(base);const beforeNav=posts.length;
 await page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Compare',exact:true}).click();
 await page.waitForURL('**/compare.html?from=nav');
 await page.getByText('Review the example queries or edit both scopes.',{exact:false}).waitFor();
 assert.match(await page.locator('#leftQuery').inputValue(),/Maharashtra/);
 assert.equal(await page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Compare',exact:true}).getAttribute('aria-current'),'page');
 await page.getByRole('button',{name:'By location'}).click();assert.equal(posts.length,beforeNav);
 await page.locator('#swapQueries').click();assert.equal(posts.length,beforeNav);
 await page.locator('#leftQuery').fill('Vehicle registrations in Noida in 2024');await page.locator('#rightQuery').fill('Vehicle registrations in Noida in 2023');
 await page.locator('#compareBtn').click();await page.waitForFunction(()=>document.querySelector('#leftTotal')?.textContent.replace(/\D/g,'')==='120000');assert.equal(posts.length,beforeNav+2);
 assert.deepEqual(errors,[]);
 console.log('Query recovery browser: exact rejected intent, safe internal routes, blank staged Compare, editable examples and genuine clarification choices; no accidental fetch.');
}finally{await browser?.close();await new Promise(r=>server.close(r));}
