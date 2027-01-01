import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {metadata} from './fixtures/e-dashboard.mjs';
const {chromium}=await import(process.env.COMPARISON_PLAYWRIGHT_MODULE ? pathToFileURL(process.env.COMPARISON_PLAYWRIGHT_MODULE).href : 'playwright');

// Isolated fixture server: this suite cannot contact VAHAN or the production API.
const root=path.resolve('public'), out=path.resolve('output/playwright/comparison-qa');
const requests=[], checks=[], errors=[];
const delay=(ms)=>new Promise(resolve=>setTimeout(resolve,ms));
function payload(query='',filters=null){
  const right=/2026|right|Delhi/i.test(query),year=right?2026:2025;
  let trend=[0,100,200,300].map((count,i)=>({month:`${year}-${String(i+1).padStart(2,'0')}`,count:right?count*2:count}));
  if(/full/i.test(query))trend=[1412,1419,1368,1107,1211,1225,1545,1250,1328,1561,1862,1428].slice(0,right?10:12).map((count,i)=>({month:`${year}-${String(i+1).padStart(2,'0')}`,count:right?Math.round(count*1.2):count}));
  if(/large/i.test(query))trend=trend.map(item=>({...item,count:item.count*1234567}));
  if(/shorter/i.test(query))trend=trend.slice(0,3);
  if(/gap/i.test(query))trend=trend.filter((_,i)=>i!==1);
  if(/zero/i.test(query))trend=trend.map(item=>({...item,count:0}));
  if(/invalid/i.test(query))trend=[{month:`${year}-01`,count:null},{month:`${year}-02`,count:'bad'},{month:`${year}-03`,count:0}];
  const missing=/missing/i.test(query); if(missing)trend=[];
  const total=trend.reduce((sum,item)=>sum+(typeof item.count==='number'?item.count:0),0);
  const richScope = /scoped/i.test(query) ? {
    rto: right ? 'BENGALURU ELECTRONIC CITY - KA51' : 'GREATER NOIDA GAUTAM BUDDHA NAGAR - UP16',
    selectedVehicleClasses:['LIGHT PASSENGER MOTOR VEHICLE'],
    selectedFuelTypes:[right ? 'DIESEL' : 'PETROL'],
    excludedNorms: right ? ['BHARAT STAGE III'] : [],
  } : {};
  return {filters:filters??{state:right?'Delhi':'Maharashtra',from:`${year}-01`,to:`${year}-${/full/i.test(query)?'12':/shorter/i.test(query)?'03':'04'}`,...richScope},dataStatus:missing?'missing':/partial|gap/i.test(query)?'partial':/pending/i.test(query)?'refreshing':'complete',summary:{total,monthlyAverage:total/4,peakMonth:trend.at(-1)?.month},trend,rows:trend.map(item=>({year,month:Number(item.month.slice(-2)),vehicle_count:item.count})),fuelBreakdown:/fuel-mix/.test(query) ? [{fuelType:'PETROL',count:Math.round(total*(right ? .75 : .9))},{fuelType:'ELECTRIC(BOV)',count:/unbalanced/.test(query)?1:total-Math.round(total*(right ? .75 : .9))}] : [{fuelType:'PETROL',count:total}],freshness:{source:'Fixture archive',lastFetchedAt:right && /different-time/.test(query) ? '2026-12-01T10:00:00Z' : '2026-12-01T00:00:00Z'},warnings:/shared-warning/i.test(query)?['A common coverage note.',right?'Scope B note.':'Scope A note.']:[],scraper:{failedRuns:[]},liveRefresh:/pending/i.test(query)?{status:'pending',jobId:/bad-total/i.test(query)?'bad-total':/empty-failure/i.test(query)?'empty-failure':/failure/i.test(query)?'failure':/wrong-job/i.test(query)?'wrong-job':'success',requiredMonths:[`${year}-04`]}:null};
}
const refreshRequests=[];
const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://fixture');
  const json=(body,status=200)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(body));};
  if(url.pathname==='/api/query'){
    let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw);requests.push(body);
    if(/slow/.test(body.query??''))await delay(650);
    if(/error/.test(body.query??''))return json({error:'Fixture source failed <unsafe>'},503);
    return json(payload(body.query??body.filters?.state,body.filters));
  }
  if(url.pathname.startsWith('/api/query-refresh/')){
    refreshRequests.push(url.pathname);
    if(url.pathname.endsWith('/failure'))return json({error:'Fixture refresh failed'},503);
    await delay(250);const body=payload('refreshed 2025');body.summary.total=999;body.trend[3].count=699;
    const id=url.pathname.split('/').at(-1);
    body.liveRefresh={jobId:id==='wrong-job'?'other-id':id,status:'complete'};
    if(id==='bad-total')body.summary.total=1;
    if(id==='empty-failure'){body.liveRefresh.status='failed';body.dataStatus='fetch_failed';body.rows=[];body.trend=[];body.summary.total=0;}
    return json(body);
  }
  if(url.pathname==='/api/metadata/query-filters')return json(metadata);
  if(url.pathname==='/api/metadata/rtos')return json({rtos:['PUNE - MH12','NOIDA - UP16']});
  if(url.pathname==='/api/me')return json({user:null});
  if(url.pathname.startsWith('/api/'))return json({error:'Unexpected fixture endpoint'},404);
  const file=path.resolve(root,'.'+(url.pathname==='/'?'/compare.html':url.pathname));
  if(!file.startsWith(root+path.sep))return res.writeHead(403).end();
  try{const data=await fs.readFile(file);res.writeHead(200,{'content-type':{'.html':'text/html','.css':'text/css','.js':'text/javascript','.svg':'image/svg+xml','.ttf':'font/ttf'}[path.extname(file)]??'application/octet-stream'});res.end(data);}catch{res.writeHead(404).end();}
});
await fs.mkdir(out,{recursive:true});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM,...(process.env.COMPARISON_BROWSER_CHANNEL?{channel:process.env.COMPARISON_BROWSER_CHANNEL}:{})});
const page=await browser.newPage({viewport:{width:1440,height:1000}});
page.on('pageerror',error=>errors.push(error.message));
await page.route('**/*',route=>route.request().url().startsWith(base)?route.continue():route.abort());
const ready=()=>page.waitForFunction(()=>!document.querySelector('#compareBtn').disabled);
async function compare(left,right){await page.locator('#leftQuery').fill(left);await page.locator('#rightQuery').fill(right);await page.locator('#compareBtn').click();await ready();}
async function check(name,fn){try{await fn();checks.push({name,status:'PASS'});}catch(error){checks.push({name,status:'FAIL',error:error.message});}}
try{
  await page.goto(`${base}/compare.html`,{waitUntil:'networkidle'});await ready();
  await check('Form submission, totals, delta and grouped month alignment',async()=>{
    await compare('left 2025','right 2026');assert.equal(await page.locator('#leftTotal').innerText(),'600');assert.equal(await page.locator('#rightTotal').innerText(),'1,200');assert.match(await page.locator('#deltaSummary').innerText(),/600/);
    assert.equal(await page.locator('#barChartMode').getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('#doubleBarChart svg').count(),1);
    assert.ok(await page.locator('#doubleBarChart svg text').allTextContents().then(texts=>texts.some(text=>/Jan/.test(text))));
    assert.match(await page.locator('.comparison-note').innerText(),/Calendar months aligned across years/);
    assert.equal(await page.locator('.comparison-month').count(),4,"Unrequested months should not appear");
    assert.match(await page.locator('.comparison-detail').innerText(),/Largest monthly difference: Apr · B 300 higher than A/);
    assert.equal(await page.locator('.comparison-peak-mark').count(),1);
    assert.match(await page.locator('.comparison-mark.right').first().evaluate(el=>getComputedStyle(el).fill),/compareBPattern/);

    await page.locator('.comparison-month').nth(1).focus();await page.keyboard.press('Enter');assert.match(await page.locator('.comparison-detail').innerText(),/A: 100\s+B: 200\s+Difference \(B − A\): \+100/);
    await page.keyboard.press('ArrowRight');assert.match(await page.locator('.comparison-detail').innerText(),/A: 200\s+B: 400/);
    await page.keyboard.press('Space');assert.equal(await page.locator('.comparison-month[aria-pressed="true"]').getAttribute('data-month-key'),'03');
    assert.equal(await page.locator('.comparison-month[tabindex="0"]').count(),1);
  });
  await check('Line toggle is keyboard operable, retained and does not issue requests',async()=>{
    const count=requests.length;await page.locator('#lineChartMode').focus();await page.keyboard.press('Enter');assert.equal(await page.locator('#lineChartMode').getAttribute('aria-pressed'),'true');assert.equal(requests.length,count);
    assert.match(await page.locator('.comparison-detail').innerText(),/A: 200\s+B: 400/, 'Selected month survives changing chart type');
    assert.equal(await page.locator('#doubleBarChart svg polyline').count(),2);await page.screenshot({path:path.join(out,'line-desktop.png'),fullPage:true});
    await compare('left 2025','right 2026');assert.equal(await page.locator('#lineChartMode').getAttribute('aria-pressed'),'true');
  });
  await check('Difference mode is signed, reconciled, reversible and read-only',async()=>{
    const count=requests.length;await page.locator('#differenceChartMode').focus();await page.keyboard.press('Enter');
    assert.equal(await page.locator('#differenceChartMode').getAttribute('aria-pressed'),'true');
    assert.equal(requests.length,count);assert.equal(await page.locator('.comparison-zero').count(),1);
    assert.equal(await page.locator('.comparison-delta-mark.positive').count(),3);
    assert.equal(await page.locator('.comparison-delta-mark.zero').count(),1);
    assert.equal(await page.locator('.comparison-delta-mark.negative').count(),0);
    await page.locator('.comparison-month').nth(1).press('Enter');
    assert.match(await page.locator('.comparison-detail').innerText(),/Difference \(B − A\): \+100/);
    await page.locator('#swapQueries').click();await ready();
    assert.equal(await page.locator('.comparison-delta-mark.negative').count(),3);
    assert.equal(await page.locator('.comparison-delta-mark.positive').count(),0);
    await page.screenshot({path:path.join(out,'difference-desktop.png'),fullPage:true});
    await compare('gap 2025','right 2026');
    assert.equal(await page.locator('.comparison-delta-mark').count(),0);
    assert.match(await page.locator('.comparison-note').innerText(),/Differences withheld/);
    await page.locator('.comparison-month').nth(1).focus();
    assert.match(await page.locator('.comparison-detail').innerText(),/A: Unavailable/);
    await page.evaluate(()=>{
      const point=(month,count)=>({dataStatus:'complete',rows:[{}],summary:{total:count},filters:{from:month,to:month},trend:[{month,count}]});
      ComparisonChart.render(point('2025-12',100),point('2026-01',125),'December','January');
    });
    assert.equal(await page.locator('.comparison-delta-mark').count(),0);
    assert.match(await page.locator('.comparison-note').innerText(),/No matched calendar months/);
    await page.evaluate(()=>{
      const month=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit'}).format(new Date());
      const data={dataStatus:'complete',rows:[{}],summary:{total:10},filters:{from:month,to:month},trend:[{month,count:10}]};
      ComparisonChart.render(data,data,'A','B');
    });
    assert.equal(await page.locator('.comparison-delta-mark').count(),0);
    assert.match(await page.locator('.comparison-note').innerText(),/Differences withheld/);
    await compare('left 2025','right 2026');
    await page.setViewportSize({width:320,height:844});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await page.setViewportSize({width:1440,height:1000});
    await page.locator('#lineChartMode').click();
  });
  await check('Swap exchanges scopes, values, queries and gap direction',async()=>{
    await page.locator('#swapQueries').click();await ready();assert.equal(await page.locator('#leftQuery').inputValue(),'right 2026');assert.equal(await page.locator('#leftTotal').innerText(),'1,200');assert.match(await page.locator('#deltaSummary').innerText(),/-600|−600/);
  });
  await check('True zero remains available; missing evidence is unavailable',async()=>{
    await compare('zero 2025','right 2026');assert.equal(await page.locator('#leftTotal').innerText(),'0');assert.match(await page.locator('#deltaSummary').innerText(),/n\/a|unavailable/i);
    await compare('missing 2025','right 2026');assert.match(await page.locator('#leftTotal').innerText(),/—/);assert.match(await page.locator('#deltaSummary').innerText(),/available|unavailable/i);
  });
  await check('Missing middle month breaks line; partial scope is labelled',async()=>{
    await compare('gap 2025','right 2026');assert.equal((await page.locator('#leftStatus').innerText()).toLowerCase(),'partial');assert.match(await page.locator('#chartPanel').innerText(),/blank months|gaps|partial|missing|unavailable/i);assert.equal(await page.locator('.comparison-peak-mark').count(),0);assert.equal(await page.locator('polyline.left').count(),1);assert.equal(await page.locator('circle.left').count(),3);await page.locator('.comparison-month').nth(1).focus();assert.match(await page.locator('.comparison-detail').innerText(),/A: Unavailable/);
  });
  await check('Date models retain same-year dates, multiple years, gaps and invalid values',async()=>{
    const model=await page.evaluate(()=>{
      const scope=(from,to,trend)=>({dataStatus:'complete',rows:[{}],filters:{from,to},trend});
      const simple=ComparisonChart.model(scope('2025-01','2025-01',[{month:'2025-01',count:0}]),scope('2025-02','2025-02',[{month:'2025-02',count:2}]));
      const multiple=ComparisonChart.model(scope('2024-12','2025-02',[{month:'2024-12',count:1},{month:'2025-02',count:2}]),scope('2026-01','2026-01',[{month:'2026-01',count:3}]));
      const invalid=ComparisonChart.model(scope('2025-01','2025-04',[{month:'2025-01',count:null},{month:'2025-02',count:'2'},{month:'2025-03',count:-1},{month:'2025-04',count:0}]),scope('2025-04','2025-04',[{month:'2025-04',count:2}]));
      return {simple:{aligned:simple.aligned,keys:simple.keys},multiple:{aligned:multiple.aligned,keys:multiple.keys},invalid:[...invalid.maps[0]]};
    });assert.deepEqual(model.simple,{aligned:false,keys:['2025-01','2025-02']});assert.equal(model.multiple.aligned,false);assert.equal(model.multiple.keys.length,14);assert.deepEqual(model.invalid,[['2025-04',0]]);
  });
  await check('Adjacent December and January stay in order and outside-period values are not missing data',async()=>{
    await page.evaluate(()=>{
      const point=(month,count)=>({dataStatus:'complete',rows:[{}],summary:{total:count},filters:{from:month,to:month},trend:[{month,count}]});
      ComparisonChart.setMode('bar');
      ComparisonChart.render(point('2025-12',100),point('2026-01',125),'December','January');
    });
    assert.deepEqual(await page.locator('.comparison-month').evaluateAll(items=>items.map(el=>el.dataset.monthKey)),['2025-12','2026-01']);
    await page.locator('.comparison-month').first().focus();
    assert.match(await page.locator('.comparison-detail').innerText(), /A: 100\s+B: Outside period/);
    await page.keyboard.press('ArrowRight');
    assert.match(await page.locator('.comparison-detail').innerText(), /A: Outside period\s+B: 125/);
    assert.equal(await page.locator('.comparison-peak-mark').count(),0);
  });
  await check('Very long unmatched ranges retain both observations and do not bridge omitted months',async()=>{
    await page.evaluate(()=>{
      const point=(month,count)=>({dataStatus:'complete',rows:[{}],summary:{total:count},filters:{from:month,to:month},trend:[{month,count}]});
      ComparisonChart.setMode('line');
      ComparisonChart.render(point('1970-12',100),point('2026-01',125),'Old observation','New observation');
    });
    assert.deepEqual(await page.locator('.comparison-month').evaluateAll(items=>items.map(el=>el.dataset.monthKey)),['1970-12','2026-01']);
    assert.match(await page.locator('.comparison-note').innerText(),/showing observed months only/);
    assert.equal(await page.locator('polyline.comparison-series').count(),0);
  });
  await check('Single observations render visible points, with invalid numbers omitted',async()=>{
    await page.evaluate(()=>{
      const data={dataStatus:'complete',rows:[{}],filters:{from:'2025-01',to:'2025-01'},trend:[{month:'2025-01',count:0},{month:'2025-02',count:null}]};
      ComparisonChart.setMode('line');ComparisonChart.render(data,{...data,trend:[{month:'2025-01',count:5}]},'A single','B single');
    });assert.equal(await page.locator('.comparison-mark').count(),2);assert.equal(await page.locator('.comparison-series').count(),0);assert.doesNotMatch(await page.locator('#doubleBarChart').innerHTML(),/NaN|Infinity/);await page.locator('.comparison-month').focus();assert.match(await page.locator('.comparison-detail').innerText(),/A: 0\s+B: 5/);
  });
  await check('A failed query preserves the other result and keeps error wording in source details',async()=>{
    await compare('error 2025','right 2026');
    assert.match(await page.locator('#deltaSummary').innerText(),/unavailable/i);
    assert.equal(await page.locator('#rightTotal').innerText(),'1,200');
    assert.equal(await page.locator('#chartPanel').isVisible(),true);
    assert.equal(await page.locator('#compareEvidence').getAttribute('open'),null);
    await page.getByText('Source & coverage',{exact:true}).click();
    assert.match(await page.locator('#leftWarnings').innerText(),/Fixture source failed <unsafe>/);
    assert.equal(await page.locator('unsafe').count(),0);
    await compare('left 2025','right 2026');assert.equal(await page.locator('#leftTotal').innerText(),'600');
  });
  await check('Modes preserve edited queries and unlock abandoned loading runs',async()=>{
    await page.locator('#leftQuery').fill('slow left 2025');await page.locator('#compareBtn').click();
    assert.equal(await page.locator('#chartPanel').isVisible(),false);
    assert.equal(await page.locator('#doubleBarChart svg').count(),0);
    await page.locator('#locationMode').click();assert.equal(await page.locator('#locationMode').getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('#leftQuery').inputValue(),'slow left 2025');
    assert.equal(await page.locator('#compareBtn').isEnabled(),true);
    await delay(750);assert.equal(await page.locator('#compareQuickTotals').isVisible(),false);
    assert.match(await page.locator('#leftTotal').textContent(),/-|—/);await page.locator('#monthMode').click();
  });
  await check('Successful refresh retains cached values then atomically replaces',async()=>{
    await compare('pending left 2025','right 2026');assert.equal(await page.locator('#leftTotal').innerText(),'600');await page.waitForFunction(()=>document.querySelector('#leftTotal').textContent==='999');assert.notEqual(await page.locator('#leftStatus').innerText(),'Refreshing');
  });
  await check('Refresh failure preserves values and labels stale evidence',async()=>{
    await compare('pending failure 2025','right 2026');await page.waitForFunction(()=>document.querySelector('#leftStatus').textContent==='Stale',null,{timeout:8000});assert.equal(await page.locator('#leftTotal').innerText(),'600');assert.match(await page.locator('#leftWarnings').textContent(),/fail|saved/i);
  });
  await check('Old refresh cannot overwrite a new submitted comparison',async()=>{
    await compare('pending left 2025','right 2026');const before=refreshRequests.length;await compare('zero 2025','right 2026');await delay(3100);assert.equal(refreshRequests.length,before,'superseded run must not issue obsolete polls');assert.equal(await page.locator('#leftTotal').innerText(),'0');assert.equal(await page.locator('#leftQueryLabel').textContent(),'zero 2025');
  });
  await check('Identical pending comparisons poll one server job',async()=>{
    const before=refreshRequests.length;await compare('pending left 2025','pending left 2025');
    await page.waitForFunction(()=>document.querySelector('#leftTotal').textContent==='999'&&document.querySelector('#rightTotal').textContent==='999');
    assert.equal(refreshRequests.length,before+1);
  });
  await check('Mismatched refresh ID preserves saved result rather than adopting new totals',async()=>{
    await compare('pending wrong-job 2025','right 2026');
    await page.waitForFunction(()=>document.querySelector('#leftStatus').textContent==='Stale',null,{timeout:8000});
    assert.equal(await page.locator('#leftTotal').innerText(),'600');
    assert.match(await page.locator('#leftWarnings').textContent(),/did not match/i);
  });
  await check('Mismatched monthly arithmetic is withheld',async()=>{
    await compare('pending bad-total 2025','right 2026');
    await page.waitForFunction(()=>document.querySelector('#leftStatus').textContent==='Stale',null,{timeout:8000});
    assert.equal(await page.locator('#leftTotal').innerText(),'600');
    assert.match(await page.locator('#leftWarnings').textContent(),/valid registration evidence/i);
  });
  await check('Failed empty refresh payload retains prior cached count',async()=>{
    await compare('pending empty-failure 2025','right 2026');
    await page.waitForFunction(()=>document.querySelector('#leftStatus').textContent==='Stale',null,{timeout:8000});
    assert.equal(await page.locator('#leftTotal').innerText(),'600');
  });
  await check('Shared provenance and warnings appear once; each scope keeps its own note',async()=>{
    await compare('shared-warning left 2025','shared-warning right 2026');
    const evidence = page.locator('#compareEvidence');
    if (!await evidence.getAttribute('open') && !await page.locator('#compareSharedSource').isVisible()) {
      await page.getByText('Source & coverage',{exact:true}).click();
    }
    assert.equal(await page.getByText(/Fixture archive/).count(),1);
    assert.match(await page.locator('#compareSharedSource').innerText(), /Fetched.*IST/);
    assert.doesNotMatch(await page.locator('#leftSource').innerText(), /Fetched/);
    assert.doesNotMatch(await page.locator('#rightSource').innerText(), /Fetched/);
    assert.equal(await page.getByText('A common coverage note.',{exact:true}).count(),1);
    assert.match(await page.locator('#leftWarnings').innerText(),/Scope A note/);
    assert.match(await page.locator('#rightWarnings').innerText(),/Scope B note/);
  });
  await check('Shared applied filters are shown once; different fetch times and filters stay on the right scope',async()=>{
    await compare('scoped large shared-warning left 2025','scoped different-time large shared-warning right 2026');
    assert.equal(await page.locator('#compareSharedFilters').innerText(),'Both · Class: LIGHT PASSENGER MOTOR VEHICLE');
    assert.equal(await page.locator('#leftQuickFilters').innerText(),'Fuel: PETROL');
    assert.match(await page.locator('#rightQuickFilters').innerText(),/Fuel: DIESEL · Exclude norm: BHARAT STAGE III/);
    assert.match(await page.locator('#leftQuickScope').innerText(),/GREATER NOIDA/);
    assert.match(await page.locator('#rightQuickScope').innerText(),/BENGALURU ELECTRONIC CITY/);
    if (!await page.locator('#compareEvidence').getAttribute('open') && !await page.locator('#compareSharedSource').isVisible()) {
      await page.getByText('Source & coverage',{exact:true}).click();
    }
    assert.equal(await page.locator('#compareSharedSource').innerText(),'Fixture archive');
    assert.match(await page.locator('#leftSource').innerText(),/5:30.*IST/);
    assert.match(await page.locator('#rightSource').innerText(),/3:30.*IST/);
    await page.setViewportSize({width:320,height:900});
    const enlarge = await page.addStyleTag({content:'html { font-size: 200% !important; }'});
    try {
      await page.locator('#compareSideDetails > summary').click();
      const screen = await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));
      assert.equal(screen.scroll,screen.width,'Long labels or large counts overflow the page');
      assert.match(await page.locator('#leftTotal').innerText(),/74,07,40,200/);
      await page.screenshot({path:path.join(out,'long-scopes-narrow-200pct.png'),fullPage:true});
    } finally {
      await enlarge.evaluate(el=>el.remove());
      await page.setViewportSize({width:1440,height:1000});
    }
  });
  await check('Unequal partial scopes keep both caveats; legend matches the selected mark without color',async()=>{
    await compare('scoped left 2025','scoped shorter gap partial right 2026');
    const insight = await page.locator('#compareInsight').innerText();
    assert.match(insight,/Different period lengths: A 4 mo\., B 3 mo\./);
    assert.match(insight,/incomplete.*updating/);
    assert.match(await page.locator('#deltaSummary').innerText(),/Difference in available data/);
    assert.equal(await page.locator('.comparison-peak-mark').count(),0);
    await page.locator('#barChartMode').click();
    assert.match(await page.locator('.comparison-legend .legend-swatch.right').evaluate(el=>getComputedStyle(el).backgroundImage),/repeating-linear-gradient/);
    await page.locator('#lineChartMode').click();
    assert.equal(await page.locator('.comparison-legend .legend-swatch.left').evaluate(el=>getComputedStyle(el).borderBottomStyle),'solid');
    assert.equal(await page.locator('.comparison-legend .legend-swatch.right').evaluate(el=>getComputedStyle(el).borderBottomStyle),'dashed');
    assert.equal(await page.locator('.comparison-legend .legend-swatch.right').evaluate(el=>getComputedStyle(el,'::after').borderRadius),'0px');
  });
  await check('Hover uses the formatted readout without native tooltips or average lines',async()=>{
    await compare('left 2025','right 2026');
    assert.equal(await page.locator('.comparison-month title').count(),0);
    await page.locator('.comparison-month').first().hover();
    assert.equal(await page.locator('.comparison-detail.is-month .comparison-detail-month').innerText(),'Jan');
    assert.equal(await page.locator('#compareAverages').count(),0);
    assert.equal(await page.locator('.comparison-average').count(),0);
    await page.locator('#lineChartMode').click();
    assert.equal(await page.locator('.comparison-average').count(),0);
  });
  await check('Fuel mix shows percentage-point change only when both sides have verified totals',async()=>{
    await compare('fuel-mix left 2025','fuel-mix right 2026');
    if ((await page.locator('#compareSideDetails').getAttribute('open')) === null) await page.getByText('Fuel mix comparison',{exact:true}).click();
    assert.match(await page.getByRole('row',{name:/PETROL/}).innerText(),/540 \/ 90.0%[\s\S]*900 \/ 75.0%[\s\S]*-15.0 pp/);
    assert.match(await page.getByRole('row',{name:/ELECTRIC/}).innerText(),/\+15.0 pp/);
    await compare('fuel-mix left 2025','fuel-mix unbalanced right 2026');
    assert.match(await page.locator('#fuelCoverageNote').innerText(),/No verified fuel split for B/);
    assert.match(await page.getByRole('row',{name:/ELECTRIC/}).innerText(),/Unavailable/);
    assert.doesNotMatch(await page.getByRole('row',{name:/ELECTRIC/}).innerText(),/pp/);
  });
  await check('Unsubmitted edits leave the previous scoped answer intact',async()=>{
    await compare('left 2025','right 2026');
    const count=requests.length;
    await page.locator('#leftQuery').fill('a different query');
    assert.equal(requests.length,count);
    assert.match(await page.locator('#compareDraftNote').innerText(),/previous result/i);
    assert.equal(await page.locator('#leftTotal').innerText(),'600');
    assert.match(await page.locator('#leftQuickScope').innerText(),/Maharashtra.*2025/);
    await compare('zero 2025','right 2026');
    assert.equal(await page.locator('#compareDraftNote').isVisible(),false);
  });
  await check('Filter editor cancel makes no request; apply sends structured scope',async()=>{
    await compare('left 2025','right 2026');let count=requests.length;await page.getByRole('button',{name:'Edit left filters',exact:true}).click();await page.getByRole('button',{name:'Cancel',exact:true}).click();assert.equal(requests.length,count);
    await page.getByRole('button',{name:'Edit left filters',exact:true}).click();await page.getByRole('combobox',{name:'State',exact:true}).selectOption('Delhi');await page.getByRole('button',{name:'Apply filters',exact:true}).click();await page.locator('dialog.filter-sheet').waitFor({state:'detached'});assert.ok(requests.slice(count).some(body=>body.filters?.state==='Delhi'));
    await page.getByRole('button',{name:'Edit left filters',exact:true}).click();assert.equal(await page.getByRole('combobox',{name:'State',exact:true}).inputValue(),'Delhi');await page.getByRole('button',{name:'Cancel',exact:true}).click();
    count=requests.length;await page.locator('#swapQueries').click();await ready();assert.equal(requests.slice(count).at(-1).filters.state,'Delhi');
    await page.getByRole('button',{name:'Edit right filters',exact:true}).click();assert.equal(await page.getByRole('combobox',{name:'State',exact:true}).inputValue(),'Delhi');await page.getByRole('button',{name:'Cancel',exact:true}).click();
  });
  await check('Desktop/tablet/mobile overflow, colored result series and screenshots',async()=>{
    await compare('left 2025','right 2026');await page.locator('#barChartMode').click();
    assert.notEqual(await page.locator('.comparison-mark.left').first().evaluate(el=>getComputedStyle(el).fill),await page.locator('.comparison-mark.right').first().evaluate(el=>getComputedStyle(el).fill));
    for(const width of [1440,1024,390,320]){await page.setViewportSize({width,height:900});await delay(80);const size=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));assert.ok(size.scroll<=size.width+1,`Overflow at ${width}: ${size.scroll}`);await page.screenshot({path:path.join(out,`bars-${width}.png`),fullPage:true});}
  });
  await check('Compact plot keeps 260px height and stable axes across desktop/mobile resizes',async()=>{
    for(const width of [1440,1024,390,320,1440]){
      await page.setViewportSize({width,height:900});await delay(150);
      const measure=()=>page.evaluate(()=>{
        const plot=document.querySelector('.comparison-plot'),target=document.querySelector('#doubleBarChart');
        return {height:Number.parseFloat(getComputedStyle(plot).height),viewBoxWidth:plot.viewBox.baseVal.width,viewBoxHeight:plot.viewBox.baseVal.height,targetWidth:target.clientWidth,buttonHeight:Number.parseFloat(getComputedStyle(document.querySelector('#barChartMode')).height),panelHeight:document.querySelector('#chartPanel').offsetHeight};
      });
      const size=await measure();assert.ok(Math.abs(size.height-260)<.1,`Plot height at ${width}: ${size.height}`);assert.equal(size.viewBoxHeight,260);assert.equal(size.viewBoxWidth,size.targetWidth<=620?Math.max(280,size.targetWidth,4*22+56):Math.max(640,size.targetWidth,4*54+90));assert.ok(size.buttonHeight >= (width<=600?43.9:35.9));
      await delay(150);assert.deepEqual(await measure(),size,`Stable ResizeObserver layout at ${width}`);
    }
  });
  await check('Monthly values stay open through chart switches and resize, and close for a new comparison',async()=>{
    await compare('full left 2025','full partial right 2026');
    const table = page.locator('.comparison-data');
    const tableToggle = table.locator('summary');
    await tableToggle.click();
    assert.equal(await table.getAttribute('open'),'');
    await page.locator('#lineChartMode').click();
    assert.equal(await table.getAttribute('open'),'');
    await tableToggle.focus();
    await page.setViewportSize({width:320,height:780});
    await page.waitForFunction(()=>document.querySelector('.comparison-plot').viewBox.baseVal.width<640);
    assert.equal(await table.getAttribute('open'),'');
    assert.equal(await tableToggle.evaluate(el=>el === document.activeElement),true);
    await compare('left 2025','right 2026');
    assert.equal(await table.getAttribute('open'),null);
    await page.setViewportSize({width:1440,height:900});
  });
  await check('Full-year comparison has compact desktop/mobile bars and line screenshots',async()=>{
    await page.setViewportSize({width:1440,height:900});await compare('full left 2025','full partial right 2026');assert.equal(await page.locator('.comparison-mark.left').count(),12);assert.equal(await page.locator('.comparison-mark.right').count(),10);
    const dimensions=await page.evaluate(()=>({panelHeight:document.querySelector('#chartPanel').offsetHeight,plotHeight:getComputedStyle(document.querySelector('.comparison-plot')).height}));
    checks.push({name:'Measured full-year desktop chart dimensions',status:'PASS',...dimensions});
    await page.screenshot({path:path.join(out,'compact-full-year-bars-desktop.png'),fullPage:true});await page.locator('#lineChartMode').click();await page.screenshot({path:path.join(out,'compact-full-year-line-desktop.png'),fullPage:true});
    await page.setViewportSize({width:390,height:900});await delay(150);await page.locator('#barChartMode').click();await page.screenshot({path:path.join(out,'compact-full-year-bars-mobile.png'),fullPage:true});
  });
  await check('No browser runtime errors',async()=>assert.deepEqual(errors,[]));
}finally{
  await fs.writeFile(path.join(out,'assessment.json'),JSON.stringify({status:checks.every(c=>c.status==='PASS')?'PASS':'FAIL',checks,requests:requests.length,errors},null,2));
  await browser.close();await new Promise(resolve=>server.close(resolve));
}
console.log(JSON.stringify(checks,null,2));
if(checks.some(check=>check.status==='FAIL'))process.exitCode=1;
