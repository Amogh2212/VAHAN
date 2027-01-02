// Verify the actual extracted private ZIP using a clean child environment.
// The child starts the loopback-only review server, not the application backend.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
const directory=path.resolve(process.argv[2]??'');
if(!process.argv[2])throw Error('Provide an extracted review directory.');
const revision=(await fs.readFile(path.join(directory,'PREVIEW-REVISION.txt'),'utf8')).trim();
assert.match(revision,/^[a-f0-9]{40}$/);
await assert.rejects(()=>fs.stat(path.join(directory,'node_modules')),error=>error.code==='ENOENT');
const map=JSON.parse(await fs.readFile(path.join(directory,'review-map-data.json'),'utf8'));
const port=await new Promise((resolve,reject)=>{const probe=net.createServer();probe.on('error',reject);probe.listen(0,'127.0.0.1',()=>{const port=probe.address().port;probe.close(()=>resolve(port));});});
const base='http://127.0.0.1:'+port;
const launchEnv={PATH:process.env.PATH,HOME:process.env.HOME,SYSTEMROOT:process.env.SYSTEMROOT??''};
// An altered extracted asset must be rejected before the preview listens.
// Restore the exact scratch copy even if the negative control fails.
const integrityAsset=path.join(directory,'public','data-health.js'),original=await fs.readFile(integrityAsset);
try{
 await fs.writeFile(integrityAsset,Buffer.concat([original,Buffer.from('\n// synthetic integrity negative control\n')]));
 const bad=spawn(process.execPath,['scripts/run-fun-run-preview.mjs',String(port)],{cwd:directory,env:launchEnv,stdio:['ignore','pipe','pipe']});
 let log='';bad.stdout.on('data',s=>log+=s);bad.stderr.on('data',s=>log+=s);
 const result=await new Promise(resolve=>{const timer=setTimeout(()=>{bad.kill('SIGTERM');resolve(null);},5000);bad.on('exit',code=>{clearTimeout(timer);resolve(code);});});
 assert.ok(result!==null&&result!==0,'altered bundle must fail before listening');
 assert.match(log,/Preview integrity check failed for public\/data-health.js/);assert.doesNotMatch(log,/VAHAN private offline review/);
}finally{await fs.writeFile(integrityAsset,original);}
const child=spawn(process.execPath,['scripts/run-fun-run-preview.mjs',String(port)],{cwd:directory,env:{PATH:process.env.PATH,HOME:process.env.HOME,SYSTEMROOT:process.env.SYSTEMROOT??''},stdio:['ignore','pipe','pipe']});
let output='',browser;
child.stdout.on('data',s=>{output+=s;});child.stderr.on('data',s=>{output+=s;});
try{
 for(let i=0;i<50;i++){
  if(child.exitCode!==null)throw Error('Preview failed to start: '+output);
  if(output.includes(base))break;
  await new Promise(r=>setTimeout(r,100));
 }
 assert.match(output,/VAHAN private offline review/);assert.match(output,/Preview integrity checked: \d+ files/);
 const hostGate=await new Promise((resolve,reject)=>{
  const request=http.get(base+'/__requests',{headers:{Host:'untrusted.invalid:'+port}},r=>{r.resume();r.on('end',()=>resolve(r.statusCode));});request.on('error',reject);
 });
 assert.equal(hostGate,403);
 if(process.platform!=='win32'){
  const linked=path.join(directory,'public','__test_linked_asset.txt');
  try{await fs.symlink('../README.md',linked);assert.equal((await fetch(base+'/__test_linked_asset.txt')).status,403);}
  finally{await fs.rm(linked,{force:true});}
 }

 browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
 const page=await browser.newPage({viewport:{width:1280,height:900},reducedMotion:'reduce',acceptDownloads:true});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
 await page.goto(base+'/__review-guide');assert.match(await page.locator('.meta').innerText(),new RegExp(revision.slice(0,12)));assert.equal(await page.locator('.guide-card').count(),6);
 if(process.env.VAHAN_TEST_SCREENSHOT_DIR){await fs.mkdir(process.env.VAHAN_TEST_SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:process.env.VAHAN_TEST_SCREENSHOT_DIR+'/review-guide-real-revision.png'});}
 await page.getByRole('link',{name:'Stage November EV query'}).click();await page.waitForURL('**/?draft=*');
 await page.waitForFunction(()=>document.querySelector('#overviewQueryInput')?.value==='EV registrations across India in November 2026');
 assert.equal((await page.request.get(base+'/__requests').then(r=>r.json())).length,0);
 await page.locator('#overviewAsk').click();await page.waitForFunction(()=>document.querySelector('#total')?.textContent.replace(/\D/g,'')==='348333');
 await page.getByRole('link',{name:'Review guide →'}).click();await page.getByRole('link',{name:'Stage Bihar Oct/Nov'}).click();
 await page.waitForURL('**/compare.html?from=share*');await page.waitForFunction(()=>document.querySelector('#leftQuery')?.value.includes('Bihar'));
 assert.equal((await page.request.get(base+'/__requests').then(r=>r.json())).length,1);
 await page.locator('#compareBtn').click();
 const totals=['2026-10','2026-11'].map(m=>map.editions.find(e=>e.month===m).states.find(s=>s.state==='Bihar').total);
 await page.waitForFunction(([a,b])=>document.querySelector('#leftTotal')?.textContent.replace(/\D/g,'')===String(a)&&document.querySelector('#rightTotal')?.textContent.replace(/\D/g,'')===String(b),totals);
 await page.getByRole('link',{name:'Review guide →'}).click();await page.getByRole('link',{name:'Data confidence'}).click();
 await page.getByRole('button',{name:'Compare captured snapshots'}).click();await page.getByText('Captured observations displayed.',{exact:false}).waitFor();
 assert.equal(await page.locator('.health-card').count(),2);assert.match(await page.locator('.health-results').textContent(),/\+1,444 registrations; \+209 battery EVs/);
 const [evidenceCsv]=await Promise.all([page.waitForEvent('download'),page.locator('#healthExport').click()]);
 const evidenceText=await fs.readFile(await evidenceCsv.path(),'utf8');
 assert.match(evidenceText,/Captured offline comparison only/);
 assert.match(evidenceText,/1444,209/);assert.match(evidenceText,/no independent Dashboard\/Compare observation/);
 await page.locator('#scopeAuditFuel').selectOption('battery');await page.locator('#scopeAuditRun').click();await page.getByText('Captured Map only',{exact:true}).waitFor();
 assert.match(await page.locator('#scopeAuditResults').textContent(),/11,379/);assert.match(await page.locator('#scopeAuditResults').textContent(),/No independent capture/);
 await page.getByRole('link',{name:'Open Map month'}).last().click();
 await page.locator('.map-rankings button').first().waitFor();
 assert.equal(await page.locator('#mapFrom').inputValue(),'2026-11');
 assert.match(await page.locator('#coverageText').textContent(),/36 \/ 36/);
 await page.locator('#openMapStateTable').click();
 const [mapCsv]=await Promise.all([page.waitForEvent('download'),page.locator('#mapTableExport').click()]);
 const mapCsvText=await fs.readFile(await mapCsv.path(),'utf8');assert.equal(mapCsvText.trim().split('\r\n').length,37);assert.match(mapCsvText,/per-state time unavailable/);
 await page.keyboard.press('Escape');

 if(map.editions.some(e=>e.month==='2026-09')){
  await page.getByRole('link',{name:'Review guide →'}).click();
  await page.getByRole('link',{name:'Stage Delhi Sep–Nov'}).click();
  await page.waitForFunction(()=>document.querySelector('#overviewQueryInput')?.value==='Vehicle registrations in Delhi from September to November 2026');
  await page.locator('#overviewAsk').click();
  const total=map.editions.reduce((sum,e)=>sum+e.states.find(s=>s.state==='Delhi').total,0);
  await page.waitForFunction(total=>document.querySelector('#total')?.textContent.replace(/\D/g,'')===String(total),total);
 }
 const explicit=new URLSearchParams({from:'share',mode:'month',a:JSON.stringify({from:'2026-10',to:'2026-10',selectedFuelTypes:['PURE EV','ELECTRIC(BOV)']}),b:JSON.stringify({from:'2026-11',to:'2026-11',fuelSegment:'EV'})});
 const before=(await page.request.get(base+'/__requests').then(r=>r.json())).length;
 await page.goto(base+'/compare.html?'+explicit);
 await page.locator('#copyCompareSetup').waitFor();
 assert.equal((await page.request.get(base+'/__requests').then(r=>r.json())).length,before);
 await page.locator('#compareBtn').click();
 await page.waitForFunction(()=>document.querySelector('#leftTotal')?.textContent.replace(/\D/g,'')==='359227'&&document.querySelector('#rightTotal')?.textContent.replace(/\D/g,'')==='348333');
 await page.goto(base+'/__review-guide');
 const beforeDemo=(await page.request.get(base+'/__requests').then(r=>r.json())).length;
 await page.getByRole('link',{name:'Simulate busy source'}).click();
 await page.waitForFunction(()=>document.querySelector('#overviewQueryInput')?.value.startsWith('Demo: busy source'));
 assert.equal((await page.request.get(base+'/__requests').then(r=>r.json())).length,beforeDemo);
 await page.locator('#overviewAsk').click();
 await page.waitForFunction(()=>document.querySelector('#sourceStatusPill')?.textContent==='Saved only');
 assert.match(await page.locator('#answerHeading').textContent(),/Demo:/);
 assert.equal(await page.locator('#copyAnswerSummary').isDisabled(),true);
 assert.equal((await page.request.get(base+'/__requests').then(r=>r.json())).length,beforeDemo+1);
 await page.goto(base+'/__review-guide');await page.getByRole('link',{name:'Stage Noida example'}).click();
 await page.waitForFunction(()=>document.querySelector('#leftQuery')?.value.toLowerCase().includes('noida'));
 await page.locator('#compareBtn').click();
 await page.locator('#differenceChartMode').waitFor();
 await page.locator('#differenceChartMode').click();
 assert.equal(await page.locator('.comparison-delta-mark').count(),12);
 assert.equal(await page.locator('.comparison-zero').count(),1);
 await page.evaluate(()=>sessionStorage.clear());await page.goto(base+'/');await page.locator('#storyNational').click();
 await page.locator('#archiveNational').waitFor();assert.match(await page.locator('#nationalStoryLine').textContent(),/9,90,852 more registrations/);
 await page.locator('#questionBuilder summary').click();await page.locator('#builderState').selectOption('Uttar Pradesh');await page.locator('#builderRtoToggle').click();
 await page.waitForFunction(()=>!document.querySelector('#builderRto').disabled);
 await page.locator('#builderRto').selectOption('UP16');await page.locator('#questionBuilderForm [name=from]').fill('2024-01');await page.locator('#questionBuilderForm [name=to]').fill('2024-12');
 const beforeRto=(await page.request.get(base+'/__requests').then(r=>r.json())).length;
 await page.locator('#stageBuilderQuery').click();assert.equal((await page.request.get(base+'/__requests').then(r=>r.json())).length,beforeRto);
 await page.locator('#overviewAsk').click();await page.waitForFunction(()=>document.querySelector('#total')?.textContent.replace(/\D/g,'')==='120000');
 assert.equal((await page.request.get(base+'/__requests').then(r=>r.json())).length,beforeRto+1);
 await page.goto(base+'/__review-guide');
 await page.getByRole('link',{name:'Try simulated monthly calendar'}).click();
 await page.getByRole('heading',{name:'Fictional RTO · simulation',exact:true}).waitFor();
 assert.equal(await page.locator('.rto-evidence-day.unavailable').count(),23);
 assert.equal(await page.locator('.rto-evidence-day.correction').count(),1);
 assert.match(await page.locator('#rtoReportDetail').innerText(),/260 registrations across 8 of 31/);
 await page.goto(base+'/rto-reports.html');
 await page.locator('#rtoReportFetchCoverage').filter({hasText:'2 of 100'}).waitFor();
 await page.goto(base+'/how-data-works.html');await page.getByRole('heading',{name:'From a question to a registration count.'}).waitFor();
 assert.deepEqual(errors,[]);
 console.log('Extracted ZIP passed: exact revision, integrity manifest and tamper rejection, no dependency folder, loopback launch, staged national/real state comparison, captured data health, state CSV, signed chart, guide, exact RTO builder and isolated synthetic calendar.');
}finally{await browser?.close();if(child.exitCode===null)child.kill('SIGTERM');await new Promise(resolve=>{if(child.exitCode!==null||child.signalCode!==null)resolve();else child.once('exit',resolve);});}
