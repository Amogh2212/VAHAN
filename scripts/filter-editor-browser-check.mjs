import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createFixtureServer} from './fixtures/e-dashboard.mjs';
const server=createFixtureServer();
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
try{
 const page=await browser.newPage({viewport:{width:1280,height:900}});
 const posts=[],external=[],errors=[];let failRtos=false,failedOnce=false,slowState=false;
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url());
  if(u.origin!==base){external.push(u.origin);return route.abort();}
  if(u.pathname==='/api/query'){posts.push(req.postDataJSON());await new Promise(r=>setTimeout(r,350));return route.continue();}
  if(u.pathname==='/api/metadata/rtos'){
   const state=u.searchParams.get('state');
   if(state==='Delhi'&&failRtos&&!failedOnce){failedOnce=true;return route.fulfill({status:503,json:{error:'Fixture unavailable'}});}
   if(state==='Uttar Pradesh'&&slowState) await new Promise(r=>setTimeout(r,350));
   return route.fulfill({json:{rtos:state==='Delhi'?['DELHI - DL01']:state==='Uttar Pradesh'?['NOIDA - UP16']:['PUNE - MH12']}});
  }
  return route.continue();
 });
 await page.goto(base+'/');
 await page.getByRole('button',{name:'Filters',exact:true}).click();
 const sheet=page.locator('.filter-sheet'),apply=sheet.getByRole('button',{name:'Apply filters'});
 await apply.waitFor();await page.waitForFunction(()=>!document.querySelector('.filter-sheet button[type=submit]').disabled);
 const group=name=>sheet.locator('[data-filter-group="'+name+'"]');
 const toggle=(name,value)=>group(name).getByRole('checkbox',{name:value,exact:true});
 const problem=sheet.locator('.filter-draft-problem');
 await sheet.locator('[name=from]').fill('2026-10');await sheet.locator('[name=to]').fill('2026-11');
 const fuel=group('selectedFuelTypes');
 await toggle('selectedFuelTypes','PETROL').check();
 assert.match(await fuel.locator('[data-count]').innerText(),/^1 selected$/);
 await fuel.getByRole('button',{name:'Show selected fuel labels only'}).click();
 assert.equal(await fuel.locator('.filter-options label:visible').count(),1);
 await fuel.locator('[data-search]').fill('does-not-exist');
 assert.equal(await fuel.locator('[data-no-match]').isVisible(),true);
 assert.equal(await fuel.locator('.filter-options').isVisible(),false);
 await fuel.locator('[data-search]').fill('');await fuel.getByRole('button',{name:'Show selected fuel labels only'}).click();
 await toggle('selectedFuelTypes','ELECTRIC(BOV)').check();
 assert.equal(await apply.isDisabled(),true);assert.match(await problem.innerText(),/battery-electric or other/);
 await toggle('selectedFuelTypes','PETROL').uncheck();
 assert.equal(await apply.isEnabled(),true);
 await sheet.locator('[name=fuelSegment]').selectOption('NON_EV');
 assert.match(await problem.innerText(),/match the chosen fuel family/);
 await sheet.locator('[name=fuelSegment]').selectOption('');
 await toggle('excludedFuelTypes','ELECTRIC(BOV)').check();
 assert.match(await problem.innerText(),/included and excluded/);
 await group('excludedFuelTypes').getByRole('button',{name:'Clear exclude fuel labels'}).click();
 assert.equal(await apply.isEnabled(),true);
 await toggle('selectedVehicleGroups','TWO WHEELER').check();
 await toggle('selectedVehicleClasses','MOTOR CAR').check();
 assert.match(await problem.innerText(),/not both/);
 await group('selectedVehicleGroups').getByRole('button',{name:'Clear vehicle group'}).click();
 assert.equal(await apply.isEnabled(),true);
 await toggle('excludedVehicleCategories','TWO WHEELER(T)').check();
 await toggle('excludedNorms','BHARAT STAGE VI').check();
 assert.match(await problem.innerText(),/one dimension only/);
 await group('excludedNorms').getByRole('button',{name:'Clear exclude norms'}).click();
 assert.equal(await apply.isEnabled(),true);
 await sheet.locator('[name=from]').fill('2026-12');
 assert.match(await problem.innerText(),/start month must/);
 await sheet.locator('[name=from]').fill('2026-10');
 assert.equal(await apply.isEnabled(),true);assert.equal(posts.length,0);
 // RTO loading failure blocks the draft; retry gets the exact state list.
 failRtos=true;
 await sheet.locator('[name=state]').selectOption('Delhi');
 await sheet.getByRole('button',{name:'Retry RTO options'}).waitFor();
 assert.equal(await apply.isDisabled(),true);assert.match(await problem.innerText(),/Retry the RTO list/);
 await sheet.getByRole('button',{name:'Retry RTO options'}).click();
 await page.waitForFunction(()=>!document.querySelector('.filter-sheet button[type=submit]').disabled);
 await sheet.locator('[name=rto]').selectOption('DELHI - DL01');
 slowState=true;
 await sheet.locator('[name=state]').selectOption('Uttar Pradesh');
 await sheet.locator('[name=state]').selectOption('Delhi');
 await page.waitForFunction(()=>!document.querySelector('.filter-sheet button[type=submit]').disabled);
 await page.waitForTimeout(450);
 assert.deepEqual(await sheet.locator('[name=rto] option').evaluateAll(options=>options.map(o=>o.value)),['','DELHI - DL01']);
 assert.equal(await sheet.locator('[name=rto]').inputValue(),'');
 assert.equal(posts.length,0);
 await sheet.getByRole('button',{name:'Clear selections'}).click();
 await page.waitForFunction(()=>!document.querySelector('.filter-sheet button[type=submit]').disabled);
 assert.equal(await sheet.locator('input[type=checkbox]:checked').count(),0);
 assert.equal(await sheet.locator('[name=from]').inputValue(),'2026-10');
 assert.equal(await sheet.locator('[name=to]').inputValue(),'2026-11');
 // Apply a known exact saved fixture scope; no unsupported filters.
 await sheet.locator('[name=state]').selectOption('Uttar Pradesh');
 await page.waitForFunction(()=>!document.querySelector('.filter-sheet button[type=submit]').disabled);
 await sheet.locator('[name=rto]').selectOption('NOIDA - UP16');
 await sheet.locator('[name=from]').fill('2024-01');await sheet.locator('[name=to]').fill('2024-12');
 await apply.click();
 await sheet.getByRole('button',{name:'Applying…'}).waitFor();
 assert.equal(await sheet.locator('fieldset[disabled]').count(),4);
 assert.equal(await sheet.getByRole('button',{name:'Clear selections'}).isDisabled(),true);
 await sheet.waitFor({state:'detached'});
 assert.equal(posts.length,1);assert.equal(posts[0].filters.state,'Uttar Pradesh');assert.equal(posts[0].filters.rto,'NOIDA - UP16');assert.equal(posts[0].filters.from,'2024-01');
 await page.setViewportSize({width:320,height:844});
 await page.getByRole('button',{name:'Filters',exact:true}).click();
 await sheet.waitFor();await page.waitForFunction(()=>!document.querySelector('.filter-sheet button[type=submit]').disabled);
 await toggle('selectedFuelTypes','PETROL').check();
 assert.equal(await sheet.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
 await sheet.getByRole('button',{name:'Cancel',exact:true}).click();
 assert.equal(posts.length,1);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 console.log('Filter editor: selected counts/show only/search/clear, local conflict/date validation, RTO failure/retry and race, explicit Apply, mobile, no automatic POST.');
}finally{await browser.close();await new Promise(r=>server.close(r));}
