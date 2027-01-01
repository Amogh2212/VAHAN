import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createMapFixtureServer} from './fixtures/map-workspace.mjs';
const server=createMapFixtureServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url='http://127.0.0.1:'+server.address().port;let browser;
try{
 browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
 const p=await browser.newPage({viewport:{width:1440,height:1000},reducedMotion:'reduce'});
 const calls=[];p.on('request',r=>{if(r.url().includes('/api/'))calls.push(r.url());});
 await p.goto(url+'/map.html');await p.locator('.map-rankings button').first().waitFor();
 const tabStops=p.locator('svg#indiaMap path[tabindex="0"]');assert.equal(await tabStops.count(),1);
 const initial=await tabStops.getAttribute('aria-label');assert.match(initial,/Delhi/);
 const before=calls.length;
 await tabStops.press('Home');assert.match(await p.locator('svg#indiaMap path:focus').getAttribute('aria-label'),/Andaman/);
 await p.locator('svg#indiaMap path:focus').press('End');assert.match(await p.locator('svg#indiaMap path:focus').getAttribute('aria-label'),/West Bengal/);
 await p.locator('svg#indiaMap path:focus').press('ArrowRight');assert.match(await p.locator('svg#indiaMap path:focus').getAttribute('aria-label'),/Andaman/);
 assert.match(await p.locator('#mapTooltip').innerText(),/Andaman/);
 assert.equal(calls.length,before,'keyboard navigation must not run a query');
 await p.locator('svg#indiaMap path:focus').press('Enter');await p.getByRole('heading',{name:'Andaman and Nicobar Islands',exact:true}).waitFor();
 assert.equal(await p.locator('svg#indiaMap path:focus').getAttribute('aria-pressed'),'true');
 await p.locator('svg#indiaMap path:focus').press('Space');await p.getByRole('heading',{name:'State rankings',exact:true}).waitFor();
 assert.equal(await tabStops.count(),1);
 console.log('Map keyboard: one tab stop, alphabetical arrow navigation, Home/End/wrap, no fetch until activation, select/reset.');
}finally{await browser?.close();await new Promise(r=>server.close(r));}
