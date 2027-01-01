import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
import {createFixtureServer} from './fixtures/e-dashboard.mjs';
const server=createFixtureServer();
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
try{
 const page=await browser.newPage({viewport:{width:1440,height:900}}),reads=[],posts=[],errors=[],external=[];
 page.on('pageerror',e=>errors.push(e.message));let mode='valid',manifestReads=0;
 const manifest=JSON.parse(await fs.readFile('public/insights-editions.json','utf8'));
 const october=await fs.readFile('public/insights-2026-10.html','utf8'),november=await fs.readFile('public/insights.html','utf8');
 await page.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url());
  if(u.origin!==base){external.push(u.origin);return route.abort();}
  if(req.method()==='POST')posts.push(u.pathname);
  if(u.pathname==='/insights-editions.json'){
   reads.push(u.pathname);manifestReads++;
   if(mode==='single')return route.fulfill({json:{version:1,latest:'2026-11',editions:[manifest.editions.at(-1)]}});
   if(mode==='manifest-bad')return route.fulfill({json:{...manifest,latest:'2026-08'}});
   if(mode==='manifest-race'&&manifestReads%2===0)return route.fulfill({json:{version:1,latest:'2026-10',editions:[{month:'2026-10',path:'/insights.html',status:'published'}]}});
   return route.fulfill({json:manifest});
  }
  if(u.pathname==='/insights-2026-10.html'||u.pathname==='/insights.html'){
   reads.push(u.pathname);
   if(mode==='slow')await new Promise(r=>setTimeout(r,600));
   if(mode==='report-bad'&&u.pathname==='/insights.html')return route.fulfill({contentType:'text/html',body:'<p>Unknown edition</p>'});
   return route.fulfill({contentType:'text/html',body:u.pathname==='/insights.html'?november:october});
  }
  return route.continue();
 });
 await page.goto(base+'/');
 const delhi=page.locator('#archiveDelhi'),national=page.locator('#archiveNational'),button=page.locator('#storyNational'),back=page.locator('#storyDelhi');
 assert.equal(await delhi.isVisible(),true);assert.equal(await national.isVisible(),false);
 assert.deepEqual(reads,[]);assert.deepEqual(posts,[]);
 await button.press('Enter');await national.waitFor();
 assert.equal(await national.locator('.barCol').count(),2);
 assert.equal(await national.locator('.barCol strong').first().innerText(),'32,16,119');
 assert.equal(await national.locator('.barCol strong').last().innerText(),'42,06,971');
 assert.match(await national.locator('#nationalStoryLine').innerText(),/9,90,852 more registrations/);
 assert.equal(await button.getAttribute('aria-pressed'),'true');assert.equal(await delhi.isVisible(),false);
 assert.equal(reads.filter(p=>p==='/insights-editions.json').length,2);
 await national.locator('summary').click();assert.equal(await national.locator('#nationalStorySources li').count(),2);
 await national.locator('#nationalStoryQuery').click();assert.equal(await page.locator('#overviewQueryInput').inputValue(),'Vehicle registrations across India in November 2026');
 assert.deepEqual(posts,[]);
 await page.setViewportSize({width:320,height:844});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
 await back.click();assert.equal(await delhi.isVisible(),true);
 assert.equal(await delhi.locator('.barCol').count(),4);
 mode='single';await button.click();await national.waitFor();
 assert.equal(await national.locator('.barCol').count(),1);
 assert.match(await national.locator('#nationalStoryLine').innerText(),/42,06,971 registrations in the published edition/);
 assert.doesNotMatch(await national.locator('#nationalStoryLine').innerText(),/more|fewer/);await back.click();
 for(const invalid of ['manifest-bad','report-bad','manifest-race']){
  mode=invalid;manifestReads=0;await button.click();
  await page.getByText('Published national figures could not be verified.',{exact:false}).waitFor();
  assert.equal(await delhi.isVisible(),true);assert.equal(await national.isVisible(),false);assert.equal(await button.getAttribute('aria-pressed'),'false');
 }
 mode='slow';manifestReads=0;await button.click();
 await page.getByText('Reading the most recent published editions…').waitFor();
 await back.click();await page.waitForTimeout(800);
 assert.equal(await delhi.isVisible(),true);assert.equal(await national.isVisible(),false);
 assert.deepEqual(posts,[]);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 console.log('Featured story: exact published counts, safe lazy reads, verified sources, staged question, mobile, invalid editions and late-response cancellation.');
}finally{await browser.close();await new Promise(r=>server.close(r));}
