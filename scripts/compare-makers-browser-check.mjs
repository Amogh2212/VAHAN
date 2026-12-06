import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createFixtureServer } from './fixtures/e-dashboard.mjs';
import { comparisonQuery, comparisonPriorQuery } from './fixtures/dashboard-comparison-data.mjs';

const server=createFixtureServer();
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
const page=await browser.newPage({viewport:{width:390,height:850}});
page.setDefaultTimeout(10000);
const errors=[];
page.on('pageerror',error=>errors.push(error.message));
await page.route('**/*',rule=>rule.request().url().startsWith(base)?rule.continue():rule.abort());
const maker='BMW INDIA PVT LTD';
try {
  await page.goto(base+'/compare.html');
  await page.locator('#leftQuery').fill(comparisonQuery);
  await page.locator('#rightQuery').fill(comparisonPriorQuery);
  await page.getByRole('button',{name:'Compare',exact:true}).click();
  const section=page.getByRole('region',{name:'Compare makers'});
  await section.waitFor();
  const requests=async()=>await(await fetch(base+'/__requests')).json();
  assert.equal((await requests()).some(r=>r.makerSearch || r.makerComparison),false);
  assert.equal(await section.getByText('Sample data',{exact:true}).isVisible(),true);
  await section.getByRole('searchbox',{name:'Maker name'}).fill('BMW');
  await section.getByRole('button',{name:'Search makers'}).click();
  await section.getByRole('button',{name:'Add maker'}).waitFor();
  assert.equal(await section.getByRole('combobox').inputValue(),maker);
  let one=true;
  await page.route('**/api/compare/makers',async route=>{
    const upstream=await route.fetch();
    const body=await upstream.json();
    if(one){one=false;body.sides[1]={status:'unavailable',count:null,share:null};}
    await route.fulfill({response:upstream,json:body});
  });
  await section.getByRole('button',{name:'Add maker'}).click();
  const row=section.getByRole('row',{name:new RegExp(maker)});
  await row.getByText('Unavailable',{exact:true}).waitFor();
  assert.match(await row.innerText(),/480.*0.4%/s);
  await row.getByRole('button',{name:'Retry '+maker}).click();
  await row.getByText('300 · 0.3%',{exact:true}).waitFor();
  assert.match(await row.innerText(),/-180.*-0.1 pp/s);
  const reqs=(await requests()).filter(r=>r.makerComparison);
  assert.equal(reqs.length,2);
  assert.deepEqual(reqs[0].makerComparison.sides.map(s=>[s.scope.from,s.scope.to]),[['2024-01','2024-12'],['2023-01','2023-12']]);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  await row.getByRole('button',{name:'Remove '+maker}).click();
  assert.equal(await section.getByRole('table').isVisible(),false);
  await page.locator('#leftQuery').fill('Vehicle registrations in Maharashtra in 2024');
  assert.equal(await section.isVisible(),false);
  assert.deepEqual(errors,[]);
  console.log('Compare makers browser check passed: lazy search, matching scope, partial result, retry, shares, removal, and mobile layout.');
} finally {
  await browser.close();
  await new Promise(resolve=>server.close(resolve));
}
