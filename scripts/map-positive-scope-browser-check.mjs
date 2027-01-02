import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createFixtureServer} from './fixtures/e-dashboard.mjs';
process.env.NODE_ENV='test';process.env.TEST_CURRENT_MONTH='2027-01';process.env.DATABASE_URL='';process.env.VAHAN_DISABLE_LIVE_REFRESH='1';process.env.QUERY_AGENT_MODE='off';
const {mapFiltersFromUrl,mapSummaryPayload}=await import('../server.mjs');
const row=(state,month,fuel,count,context='DIESEL|PETROL',extra={})=>({state,rto:'All Vahan4 Running Office',year:2026,month,fuel_type:fuel,vehicle_count:count,fuel_filter:context,
 vehicle_class_filter:'ALL',vehicle_category_filter:'ALL',norms_filter:'ALL',fuel_segment:fuel==='ELECTRIC(BOV)'||fuel==='PURE EV'?'EV':'NON_EV',scraped_at:'2026-12-31T18:30:00Z',source_url:'https://example.invalid/synthetic-fixture',...extra});
const rows=[row('Delhi',10,'DIESEL',21),row('Delhi',10,'PETROL',42),row('Delhi',11,'DIESEL',23),row('Delhi',11,'PETROL',44),
 row('Goa',10,'DIESEL',9999),row('Goa',11,'DIESEL',9999),
 ...[10,11].flatMap(month=>['DIESEL','PETROL'].map(fuel=>row('Bihar',month,fuel,0))),
 row('Delhi',11,'DIESEL',60,'DIESEL'),
 row('Delhi',11,'ALL',500,'ALL'),row('Delhi',11,'ELECTRIC(BOV)',10,'ELECTRIC(BOV)|PURE EV'),row('Delhi',11,'PURE EV',20,'ELECTRIC(BOV)|PURE EV')];
const server=createFixtureServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
try{
 const page=await browser.newPage({viewport:{width:1200,height:900}}),reads=[],external=[],errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.origin!==base){external.push(url.origin);return route.abort();}
  if(url.pathname.startsWith('/api/'))reads.push([req.method(),url.pathname,url.searchParams.get('query')]);
  if(url.pathname==='/api/map/summary'){
    try{return route.fulfill({json:mapSummaryPayload(rows,mapFiltersFromUrl(url))});}catch(e){return route.fulfill({status:e.statusCode??400,json:{error:e.message}});}
  }
  if(url.pathname==='/api/map/state/Delhi/rtos'){
    const filters={...mapFiltersFromUrl(url),state:'Delhi'};
    return route.fulfill({json:{filters,state:mapSummaryPayload(rows,filters).states.find(state=>state.state==='Delhi'),rtos:[{rto:'Example RTO',total:null,status:'incomplete',registrationEvidence:true,rowCount:1}]}});
  }
  return route.continue();
 });
 await page.goto(base+'/map.html');
 await page.locator('#mapQueryInput').fill('Petrol and diesel registrations across India from October to November 2026');
 await page.getByRole('button',{name:'Apply',exact:true}).click();
 await page.getByRole('heading',{name:'Matching registrations by state'}).waitFor();
 assert.match(await page.locator('#coverageText').innerText(),/2 \/ 36 states/);
 await page.getByRole('button',{name:'Delhi: Registrations 130',exact:true}).waitFor();
 await page.getByRole('button',{name:'Goa: no data',exact:true}).waitFor();
 await page.getByRole('button',{name:'Bihar: Registrations 0',exact:true}).waitFor();
 await page.locator('#openMapStateTable').click();
 assert.match(await page.locator('#mapStateTableCoverage').innerText(),/2 of 36 states have complete matching counts/);
 const table=page.locator('#mapStateTableRows');
 assert.match(await table.getByRole('row').filter({hasText:'Delhi'}).innerText(),/130.*130.*—.*Complete/s);
 assert.match(await table.getByRole('row').filter({hasText:'Goa'}).innerText(),/—.*—.*—.*Incomplete/s);
 assert.match(await table.getByRole('row').filter({hasText:'Bihar'}).innerText(),/Verified zero/);
 assert.equal(await page.locator('#mapTableExport').isEnabled(),false,'EV share CSV must not become a registration evidence export');
 await page.keyboard.press('Escape');
 await page.locator('#mapQueryInput').fill('Diesel registrations in Delhi in November 2026');
 await page.getByRole('button',{name:'Apply',exact:true}).click();
 await page.getByRole('button',{name:'Delhi: Registrations 60',exact:true}).waitFor();
 assert.match(await page.locator('#coverageText').innerText(),/1 \/ 1 states.*Scope: Delhi/);
 const old=reads.length;
 await page.getByRole('button',{name:'Goa: no data',exact:true}).press('Enter');
 assert.match(await page.getByRole('status').filter({hasText:'limited to Delhi'}).innerText(),/limited to Delhi/);
 assert.equal(reads.length,old,'out-of-scope state must not fetch new evidence');
 await page.getByRole('button',{name:'Delhi: Registrations 60',exact:true}).press('Enter');
 await page.getByText('Unavailable · incomplete saved scope',{exact:true}).waitFor();
 await page.getByText('Complete saved scope',{exact:true}).waitFor();
 assert.equal(await page.locator('#stateSummary').getByText('EV registrations',{exact:true}).count(),0);
 await page.setViewportSize({width:320,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320);
 assert.ok(reads.every(([method])=>method==='GET'));assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
 console.log('Map exact positive browser: 130 matching registrations, partial Goa withheld, real zero displayed, scope-specific drilldown, no live source requests or mobile overflow.');
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
