import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createMapFixtureServer} from './fixtures/map-workspace.mjs';
const server=createMapFixtureServer();
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
try{
 const page=await browser.newPage({viewport:{width:1280,height:900}});
 const requests=[],errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());if(url.origin!==base)return route.abort();
  if(url.pathname==='/api/map/query'){
   requests.push({method:'POST',...req.postDataJSON()});return route.fulfill({status:409,json:{error:'Test refresh held'}});
  }
  if(url.pathname==='/api/map/summary'){
   requests.push({method:req.method(),...Object.fromEntries(url.searchParams)});
   if(url.searchParams.get('dateSource')!=='controls'){
    const m=url.searchParams.get('query')?.includes('November 2026')?'2026-11':url.searchParams.get('query')?.includes('December 2026')?'2026-12':null;
    if(m){url.searchParams.set('from',m);url.searchParams.set('to',m);return route.fulfill({response:await route.fetch({url:url.href})});}
   }
  }
  return route.continue();
 });
 await page.goto(base+'/map.html?from=report-period&month=2026-10');
 await page.locator('.map-rankings button').first().waitFor();
 const q=page.locator('#mapQueryInput'),start=page.locator('#mapFrom'),end=page.locator('#mapTo'),apply=page.getByRole('button',{name:'Apply',exact:true}),hint=page.locator('#mapDateHint');
 await q.fill('EV share across all states in November 2026');await apply.click();
 await page.locator('#coverageText').filter({hasText:'2026-11'}).waitFor();assert.equal(await start.inputValue(),'2026-11');
 await start.fill('2026-09');await end.fill('2026-10');assert.equal(await hint.isVisible(),true);
 await apply.click();await page.locator('#coverageText').filter({hasText:'2026-09 to 2026-10'}).waitFor();
 assert.deepEqual([requests.at(-1).from,requests.at(-1).to,requests.at(-1).dateSource],['2026-09','2026-10','controls']);
 await page.getByRole('button',{name:'2W',exact:true}).click();
 await page.locator('[data-map-vehicle="2w"][aria-pressed="true"]').waitFor();
 assert.equal(requests.at(-1).dateSource,'controls');
 assert.equal(requests.at(-1).from,'2026-09');
 await page.locator('summary').filter({hasText:'Source & coverage'}).click();
 await page.getByRole('button',{name:'Fetch all states'}).click();
 await page.locator('#mapFetchStatus').filter({hasText:'Test refresh held'}).waitFor();
 assert.deepEqual([requests.at(-1).method,requests.at(-1).from,requests.at(-1).to,requests.at(-1).dateSource],['POST','2026-09','2026-10','controls']);
 await q.fill('EV share across all states in December 2026');assert.equal(await hint.isVisible(),false);await apply.click();
 await page.locator('#coverageText').filter({hasText:'2026-12'}).waitFor();assert.equal(await start.inputValue(),'2026-12');
 assert.equal(requests.at(-1).dateSource,undefined);
 assert.deepEqual(errors,[]);
 console.log('Map browser: question dates, explicit controls, vehicle switch and refresh scope, then edited question takes precedence.');
}finally{await browser.close();await new Promise(r=>server.close(r));}
