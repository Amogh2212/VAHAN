import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createFixtureServer} from './fixtures/e-dashboard.mjs';
import {mkdir} from 'node:fs/promises';

const server=createFixtureServer();
let browser;
try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(()=>{window.printCalls=0;window.print=()=>{window.printCalls++}});
  for(const [path,month] of [['/insights.html','November'],['/insights-2026-10.html','October']]){
    await page.goto(url+path);
    await page.getByRole('button',{name:'Print / Save PDF'}).waitFor();
    await page.getByRole('button',{name:'Print / Save PDF'}).click();
    assert.equal(await page.evaluate(()=>window.printCalls),1);
    const initial=await page.request.get(url+'/__requests').then(r=>r.json());
    const peek=()=>page.evaluate(()=>({
      active:[...document.querySelectorAll('[data-category-view][aria-pressed="true"],[data-ev-mode][aria-pressed="true"],[data-maker-year][aria-pressed="true"]')].map(b=>Object.values(b.dataset).join(':')),
      focused:document.querySelector('[data-series-chart]').dataset.activeSeries,
      sources:document.querySelector('#sources details').open,
      details:[...document.querySelectorAll('.insights details')].map(d=>d.open),
      printing:document.documentElement.classList.contains('insights-print-ready')
    }));
    await page.evaluate(()=>{
      for(const q of ['[data-category-view="pie"]','[data-ev-mode="pie"]','[data-category-view="ev"]','[data-maker-year="2025"]'])document.querySelector(q)?.click();
      document.querySelector('[data-series="two"]').click();
      document.querySelector('#segments details').open=true;
    });
    const before=await peek();
    assert.equal(before.focused,'two');assert.equal(before.sources,false);
    await page.evaluate(()=>window.dispatchEvent(new Event('beforeprint')));
    const during=await peek();
    assert.equal(during.focused,'');assert.equal(during.sources,true);assert.equal(during.printing,true);assert(during.details.every(Boolean));
    assert(!during.active.includes('pie'));assert(!during.active.includes('2025'));assert(!during.active.includes('ev'));
    await page.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
    assert.deepEqual(await peek(),before);
    if(process.env.VAHAN_TEST_PDF_DIR){
      await mkdir(process.env.VAHAN_TEST_PDF_DIR,{recursive:true});
      await page.pdf({path:process.env.VAHAN_TEST_PDF_DIR+'/insights-'+month.toLowerCase()+'.pdf',printBackground:true,preferCSSPageSize:true});
      assert.deepEqual(await peek(),before);
    }
    assert.deepEqual(await page.request.get(url+'/__requests').then(r=>r.json()),initial);
  }
  assert.deepEqual(errors,[]);
  console.log('Insights print checks: both editions, print action, canonical views and sources, restored selections, no fetch.');
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
