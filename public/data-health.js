import {checkNationalConsistency,publishedEditions,insightEvidence,validEvidenceRecord} from './consistency-evidence.js';
import {buildConsistencyCsv,sourceLinks} from './consistency-report.js';

const run=document.querySelector('#healthRun'),status=document.querySelector('#healthStatus'),results=document.querySelector('#healthResults');
const captured=document.body.dataset.healthMode==='captured';
const exportButton=document.querySelector('#healthExport');let latestCsv=null;
const fmt=new Intl.NumberFormat('en-IN');
const dateFmt=new Intl.DateTimeFormat('en-IN',{dateStyle:'medium',timeStyle:'medium',timeZone:'Asia/Kolkata'});
const monthFmt=new Intl.DateTimeFormat('en-IN',{month:'long',year:'numeric',timeZone:'UTC'});
const names={dashboardCompare:'Dashboard / Compare',map:'Map',insights:'Insights'};
const descriptions={
 match:['Matched','match','The complete stored national figures agree for both registration and battery-EV totals.'],
 mismatch_overlapping_windows:['Mismatch in overlapping windows','error','The numbers differ even though collection windows overlap. Review the underlying evidence before relying on the comparison.'],
 mismatch_different_windows:['Different observation windows','difference','The counts differ and were captured at different times. This may reflect source revisions; it does not prove that a calculation is wrong.'],
 not_comparable:['Not comparable','error','Some required evidence is missing, incomplete or invalid. No agreement is claimed.'],
 captured:['Captured comparison only','difference','This offline view compares recorded Map aggregates with the published edition. Dashboard/Compare reproduces the edition totals; it is not an independent validation.']
};
function el(tag,text,cls){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;}
function signed(n){return (n>0?'+':'')+fmt.format(n);}
function fmtShare(ev,total){return new Intl.NumberFormat('en-IN',{style:'percent',minimumFractionDigits:2,maximumFractionDigits:2}).format(ev/total);}
function timestamp(t){return dateFmt.format(new Date(t))+' IST';}
function sourceWindow(value){return timestamp(value.from)+(value.from===value.to?'':' – '+timestamp(value.to));}
function render(result){
 const card=el('article',undefined,'health-card');
 const header=el('header',undefined,'health-card-head');
 const [badge,style,explanation]=descriptions[result.status]??descriptions.not_comparable;
 header.append(el('h2',monthFmt.format(new Date(result.month+'-01T00:00:00Z'))),el('span',badge,'health-badge '+style));
 card.append(header,el('p',explanation));
 const tableWrap=el('div',undefined,'health-table');tableWrap.tabIndex=0;tableWrap.setAttribute('aria-label',monthFmt.format(new Date(result.month+'-01T00:00:00Z'))+' registration evidence table');tableWrap.setAttribute('role','region');
 const table=el('table'),head=el('thead'),labels=el('tr');
 for(const label of ['View','Registrations','Battery EVs','Observed in India time']){const th=el('th',label);th.scope='col';labels.append(th);}
 head.append(labels);table.append(head);const body=el('tbody');
 for(const key of ['dashboardCompare','map','insights']){
   const record=result.sources[key],row=el('tr'),label=el('th',names[key]);label.scope='row';row.append(label);
   for(const count of ['total','ev']){const cell=el('td');cell.append(el('strong',record?fmt.format(record[count]):'—'));if(count==='ev'&&record&&record.total>0)cell.append(el('small',fmtShare(record.ev,record.total)+' of registrations'));row.append(cell);}
   row.append(el('td',record?sourceWindow(record):captured&&key==='dashboardCompare'?'Edition reproduction, not independent evidence':'Not verified'));body.append(row);
 }
 table.append(body);tableWrap.append(table);card.append(tableWrap);
 const pairs=result.differences??[];
 if(pairs.length){const box=el('div',undefined,'health-change');box.append(el('strong','Differences (right minus left)'));const list=el('ul');for(const d of pairs)list.append(el('li',names[d.right]+' vs '+names[d.left]+': '+signed(d.totalDelta)+' registrations; '+signed(d.evDelta)+' battery EVs.'));box.append(list);card.append(box);}
 if(result.issues?.length){const list=el('ul');for(const message of result.issues)list.append(el('li',message));card.append(list);}
 const links=sourceLinks(result.month,result.editionPath);
 if(links){
   const actions=el('div',undefined,'health-actions');
   for(const [label,href] of [['Open published report',links.report],
      ['Open Map month',links.map],
      ['Review registration query',window.VahanCompareShare?.buildDashboard(links.all)],
      ['Review battery EV query',window.VahanCompareShare?.buildDashboard(links.ev)]]){
     if(!href)continue;
     const link=el('a',label,'health-source-link');link.href=href;actions.append(link);
   }
   if(actions.childElementCount){card.append(actions,el('p','Query links stage exact filters. A new search may return newer data than this observation.','health-link-note'));}
 }
 return card;
}
async function read(path,type='json'){
 if(!path.startsWith('/')||path.startsWith('//'))throw Error('Unexpected endpoint');
 const response=await fetch(path,{method:'GET',credentials:'same-origin',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(20000)});
 if(!response.ok)throw Error('Saved evidence unavailable (HTTP '+response.status+')');
 return type==='json'?response.json():response.text();
}
async function checkCaptured(){
 const manifest=await read('/insights-editions.json'),capturedData=await read('/__review-snapshots');
 if(capturedData.kind!=='captured-aggregates'||!Array.isArray(capturedData.editions)||capturedData.editions.length>24||
    new Set(capturedData.editions.map(r=>r.month)).size!==capturedData.editions.length)throw Error('Captured evidence is invalid.');
 const checks=[];
 for(const edition of publishedEditions(manifest)){
  const sources={},issues=[];
  try{sources.insights=insightEvidence(edition.month,await read(edition.path,'html'));}catch{issues.push('Published edition evidence is unavailable.');}
  const map=capturedData.editions.find(r=>r.month===edition.month);
  if(validEvidenceRecord(map,edition.month)&&map.states===36)sources.map=map;
  else issues.push('The captured 36-state aggregate is not available.');
  if(issues.length){checks.push({month:edition.month,editionPath:edition.path,status:'not_comparable',sources,issues});continue;}
  const insight=sources.insights;
  const differences=map.total===insight.total&&map.ev===insight.ev?[]:[{left:'insights',right:'map',totalDelta:map.total-insight.total,evDelta:map.ev-insight.ev}];
  checks.push({month:edition.month,editionPath:edition.path,status:'captured',sources:{map,insights:insight},differences,issues:[]});
 }
 return {checkedAt:new Date().toISOString(),results:checks};
}
if(captured){
 run.textContent='Compare captured snapshots';
 status.textContent='Private offline review. Compare the two recorded observation windows; this does not run the production checker.';
}else{status.textContent='Select Check saved data to compare the existing snapshots. Nothing is fetched from VAHAN or changed.';}
run.addEventListener('click',async()=>{
 run.disabled=true;latestCsv=null;exportButton.disabled=true;results.replaceChildren();status.textContent=captured?'Reading captured snapshots…':'Checking the existing saved evidence…';
 try{
  const result=await(captured?checkCaptured():checkNationalConsistency(read));
  results.replaceChildren(...result.results.map(render));
  latestCsv=buildConsistencyCsv(result,{captured});exportButton.disabled=!latestCsv;
  status.textContent=captured?'Captured observations displayed. No independent live verification was performed.':
    'Saved-data check completed at '+timestamp(result.checkedAt)+'. No collection or publication triggered.';
 }catch{
  status.textContent='The evidence check could not finish. No agreement is claimed. Try again later.';
 }finally{run.disabled=false;}
});

exportButton.addEventListener('click',()=>{
 if(!latestCsv)return;
 const url=URL.createObjectURL(new Blob([latestCsv],{type:'text/csv;charset=utf-8'}));
 const a=el('a');a.href=url;a.download='vahan-data-confidence-'+new Date().toISOString().slice(0,10)+'.csv';
 document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
});

// Enable only after the handler is attached, so an early click cannot be lost.
run.disabled=false;
