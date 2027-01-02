import {checkNationalConsistency,publishedEditions,insightEvidence,validEvidenceRecord} from './consistency-evidence.js';
import {buildConsistencyCsv,sourceLinks} from './consistency-report.js';
import {states as auditStates,groups as auditGroups,fuels as auditFuels,lastClosedIndiaMonth,normalStateScope,buildScopeDraft,checkStateScope,buildStateAuditCsv} from './state-consistency-evidence.js';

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

// Exact state/category/fuel audit: the national edition check remains independent.
const scopeForm=document.querySelector("#scopeAuditForm"),scopeState=document.querySelector("#scopeAuditState"),
 scopeMonth=document.querySelector("#scopeAuditMonth"),scopeGroup=document.querySelector("#scopeAuditGroup"),
 scopeFuel=document.querySelector("#scopeAuditFuel"),scopeButton=document.querySelector("#scopeAuditRun"),
 scopeExport=document.querySelector("#scopeAuditExport"),scopeStatus=document.querySelector("#scopeAuditStatus"),scopeResults=document.querySelector("#scopeAuditResults");
let scopeCsv=null;
const scopeLabels={
 match:["Matched saved counts","match","Both saved views agree for this exact selection. This is not an independent check against today's VAHAN source."],
 mismatch_overlapping_windows:["Mismatch in overlapping windows","error","The saved counts differ for the exact same filters with overlapping observation windows. Review the evidence before relying on either figure."],
 mismatch_different_windows:["Different observation windows","difference","Matching filters have different saved counts from different observation windows. No cause is inferred."],
 not_comparable:["Not comparable","error","At least one view does not have complete matching saved evidence. Missing counts are not zero."],
 captured_only:["Captured Map only","difference","This private review reproduces the recorded state snapshot. There is no independent captured Dashboard/Compare observation for this scope."]
};
function addOption(field,value,label){const option=el("option",label);option.value=value;field.append(option);}
for(const state of auditStates)addOption(scopeState,state,state);
for(const [key,value] of Object.entries(auditGroups))addOption(scopeGroup,key,value.label);
for(const [key,value] of Object.entries(auditFuels))addOption(scopeFuel,key,value.label);
scopeState.value="Delhi";scopeMonth.max=lastClosedIndiaMonth();scopeMonth.value=captured?"2026-11":scopeMonth.max;
scopeStatus.textContent=captured?"Private capture: all-vehicle state totals and combined battery-EV registrations only. Individual fuels and vehicle categories are not bundled.":scopeStatus.textContent;
scopeButton.disabled=false;
function scopeResultCard(result){
 const card=el("article",undefined,"health-scope-card"),header=el("header",undefined,"health-card-head");
 const [badge,style,explanation]=scopeLabels[result.status]??scopeLabels.not_comparable;
 const selection=result.scope;
 header.append(el("h3",selection.state+" · "+monthFmt.format(new Date(selection.month+"-01T00:00:00Z"))),el("span",badge,"health-badge "+style));
 card.append(header,el("p",auditGroups[selection.group].label+" · "+auditFuels[selection.fuel].label,"health-scope-label"),el("p",explanation));
 const wrap=el("div",undefined,"health-scope-table");wrap.tabIndex=0;wrap.setAttribute("role","region");wrap.setAttribute("aria-label","Selected scope evidence table");
 const table=el("table"),head=el("thead"),labels=el("tr");
 for(const heading of ["Saved view","Matching registrations","Observed in India time"]){const th=el("th",heading);th.scope="col";labels.append(th);}
 head.append(labels);table.append(head);const body=el("tbody");
 for(const [key,label] of [["dashboard","Dashboard / Compare"],["map","Map"]]){
   const value=result.sources[key],row=el("tr"),name=el("th",label);name.scope="row";row.append(name,el("td",value?fmt.format(value.total):"—"),
    el("td",value?sourceWindow(value):result.captured&&key==="dashboard"?"No independent capture":"Not verified"));body.append(row);
 }
 table.append(body);wrap.append(table);card.append(wrap);
 if(result.difference!==null)card.append(el("p","Map minus Dashboard / Compare: "+signed(result.difference)+" registrations.","health-scope-difference"));
 if(result.issues.length){const list=el("ul");for(const issue of result.issues)list.append(el("li",issue));card.append(list);}
 const link=window.VahanCompareShare?.buildDashboard(buildScopeDraft(selection));
 if(link){const a=el("a","Stage these exact Dashboard filters →","health-source-link");a.href=link;card.append(a,el("p","The stage link does not submit a query. A new search may read a later observation.","health-link-note"));}
 return card;
}
scopeForm.addEventListener("change",()=>{scopeCsv=null;scopeExport.disabled=true;scopeResults.replaceChildren();scopeStatus.textContent="Selection changed. Select Check to read the exact saved scope.";});
scopeForm.addEventListener("submit",async event=>{
 event.preventDefault();const input={state:scopeState.value,month:scopeMonth.value,group:scopeGroup.value,fuel:scopeFuel.value},now=new Date();
 if(!normalStateScope(input,now)){scopeStatus.textContent="Choose a valid state and a closed calendar month.";return;}
 scopeCsv=null;scopeExport.disabled=true;scopeResults.replaceChildren();scopeStatus.textContent="Reading selected saved evidence…";
 for(const control of [scopeState,scopeMonth,scopeGroup,scopeFuel,scopeButton])control.disabled=true;
 try{
  const result=await checkStateScope(input,read,{captured,now});
  scopeResults.append(scopeResultCard(result));
  scopeCsv=buildStateAuditCsv(result);scopeExport.disabled=!scopeCsv;
  scopeStatus.textContent=captured?"Captured selection displayed. No independent live check or collection.":"Saved selection checked. No new VAHAN fetch or database write.";
 }catch{scopeStatus.textContent="The selected evidence check could not finish. No agreement is claimed.";}
 finally{for(const control of [scopeState,scopeMonth,scopeGroup,scopeFuel,scopeButton])control.disabled=false;}
});
scopeExport.addEventListener("click",()=>{
 if(!scopeCsv)return;
 const url=URL.createObjectURL(new Blob([scopeCsv],{type:"text/csv;charset=utf-8"})),link=el("a");
 link.href=url;link.download="vahan-state-evidence-"+scopeMonth.value+".csv";document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
});
