// Coverage model for exact requested calendar months. Displayed values are
// not promoted to verified closed-month evidence unless the backend says so.
(()=>{
 const pattern=/^\d{4}-(?:0[1-9]|1[0-2])$/;
 const index=m=>Number(m.slice(0,4))*12+Number(m.slice(5))-1;
 const key=n=>String(Math.floor(n/12)).padStart(4,'0')+'-'+String(n%12+1).padStart(2,'0');
 const safe=n=>Number.isSafeInteger(n)&&n>=0;
 function exactMonths(from,to){
  if(!pattern.test(from??'')||!pattern.test(to??'')||from>to)return null;
  const a=index(from),b=index(to);
  if(b-a>=240)return null;
  return Array.from({length:b-a+1},(_,i)=>key(a+i));
 }
 function record(points,allowed){
  const values=new Map(),invalid=new Set();
  if(!Array.isArray(points))return {values,invalid,valid:false};
  let valid=true;
  for(const point of points){
   const month=point?.month;
   if(!allowed.has(month)){valid=false;continue;}
   if(!safe(point.count)||values.has(month)||invalid.has(month)){
    valid=false;invalid.add(month);values.delete(month);continue;
   }
   values.set(month,point.count);
  }
  return {values,invalid,valid};
 }
 function model(data,currentMonth=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit'}).format(new Date())){
  const requested=exactMonths(data?.filters?.from,data?.filters?.to);
  if(!requested||!pattern.test(currentMonth))return null;
  const allowed=new Set(requested),display=record(data.trend,allowed);
  const evidence=data.comparisonEvidence;
  const exactEvidence=Array.isArray(evidence?.months)&&evidence.months.length===requested.length&&evidence.months.every((m,i)=>m===requested[i]);
  const proof=exactEvidence?record(evidence.trend,allowed):null;
  // A malformed proof is not trusted. A mismatch for an otherwise valid
  // proof is explicitly marked, rather than blessing the displayed count.
  const trusted=proof?.valid===true?proof.values:new Map();
  const refreshing=data.liveRefresh?.status==='pending'&&Array.isArray(data.liveRefresh.requiredMonths)
    ?new Set(data.liveRefresh.requiredMonths.filter(m=>allowed.has(m))):new Set();
  const months=requested.map(month=>{
   const has=display.values.has(month),count=has?display.values.get(month):null;
   let status;
   if(display.invalid.has(month)||(trusted.has(month)&&(!has||trusted.get(month)!==count)))status='conflict';
   else if(!has)status='missing';
   else if(month>currentMonth)status='conflict';
   else if(month===currentMonth)status='provisional';
   else if(trusted.has(month))status='verified';
   else status='reported';
   return {month,count:status==='conflict'?null:count,status,updating:refreshing.has(month)};
  });
  const counts=Object.fromEntries(['verified','reported','provisional','missing','conflict'].map(status=>[status,months.filter(m=>m.status===status).length]));
  const totalConflict=data.summary?.total!=null&&(!safe(data.summary.total)||(display.valid&&[...display.values.values()].reduce((sum,n)=>sum+n,0)!==data.summary.total));
  return {months,counts,requested:requested.length,returned:counts.verified+counts.reported+counts.provisional,updating:months.filter(m=>m.updating).length,totalConflict,
   proofAvailable:proof?.valid===true,displayMalformed:!display.valid,proofMalformed:evidence!=null&&proof?.valid!==true};
 }
 function hasConflict(data){const result=model(data);return Boolean(result&&(result.counts.conflict||result.displayMalformed||result.proofMalformed||result.totalConflict));}
 function render(summary,details,data,label="Registration"){
  const result=model(data);
  summary.hidden=!result;details.hidden=!result;
  if(!result){summary.textContent="";details.replaceChildren();return;}
  const labels={verified:"Verified closed",reported:"Reported count",provisional:"Provisional",missing:"Missing",conflict:"Conflicting evidence"};
  const fmt=new Intl.NumberFormat("en-IN");
  const monthFmt=new Intl.DateTimeFormat("en-IN",{month:"short",year:"numeric",timeZone:"UTC"});
  const text=(tag,value,className)=>{const n=document.createElement(tag);n.textContent=value;if(className)n.className=className;return n;};
  summary.textContent=[`${result.returned}/${result.requested} months returned`,
    result.counts.verified?`${result.counts.verified} verified closed`:"",
    result.counts.missing?`${result.counts.missing} missing`:"",
    result.counts.provisional?`${result.counts.provisional} provisional`:"",
    result.counts.conflict?`${result.counts.conflict} conflict`:"",
    result.displayMalformed||result.proofMalformed||result.totalConflict?"evidence needs checking":""].filter(Boolean).join(" · ");
  const scopeKey=result.months[0].month+":"+result.months.at(-1).month;
  if(details.dataset.coverageScope!==scopeKey){details.open=false;details.dataset.coverageScope=scopeKey;}
  const focus=details.contains(document.activeElement)?document.activeElement:null;
  const focusSummary=focus?.tagName==="SUMMARY",focusTable=focus?.classList.contains("coverage-table-wrap");
  const title=text("summary","Month-by-month coverage");
  const explanation=text("p","A reported count is not automatically a verified closed month. Missing and conflicting evidence is unavailable, not zero. Current-month counts may change.","coverage-explanation");
  if(result.totalConflict)explanation.append(" The monthly counts do not reconcile to the displayed total.");
  if(result.displayMalformed||!result.proofAvailable) explanation.append(" Closed-month proof is incomplete or not included for this answer.");
  const wrap=document.createElement("div");wrap.className="coverage-table-wrap";wrap.tabIndex=0;wrap.setAttribute("role","region");wrap.setAttribute("aria-label",label+" monthly coverage table");
  const table=document.createElement("table");table.className="coverage-table";table.append(text("caption","Requested calendar months and evidence","sr-only"));
  const head=document.createElement("thead"),header=document.createElement("tr");
  for(const label of ["Month","Count","Evidence"]){const th=text("th",label);th.scope="col";header.append(th);}
  head.append(header);table.append(head);
  const body=document.createElement("tbody");
  for(const month of result.months){
   const tr=document.createElement("tr"),th=text("th",monthFmt.format(new Date(month.month+"-01T00:00:00Z")));th.scope="row";
   const count=text("td",month.count===null?"—":fmt.format(month.count));
   const status=text("td",labels[month.status]+(month.updating?" · updating":""),"coverage-state "+month.status);
   tr.append(th,count,status);body.append(tr);
  }
  table.append(body);wrap.append(table);details.replaceChildren(title,explanation,wrap);
  if(focusSummary)title.focus({preventScroll:true});else if(focusTable&&details.open)wrap.focus({preventScroll:true});
 }
 window.VahanAnswerCoverage=Object.freeze({model,exactMonths,render,hasConflict});
})();
