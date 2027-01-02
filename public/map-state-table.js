// Exact saved-state values only. No fetching or conflating missing data with
// confirmed zero. The separate mode metric is provided by the existing map.
(() => {
 const safeCount=n=>Number.isSafeInteger(n)&&n>=0;
 const validRow=item=>item?.status==='complete'&&Number.isSafeInteger(item.rowCount)&&item.rowCount>0&&safeCount(item.total)&&safeCount(item.evTotal)&&item.evTotal<=item.total&&(item.missingMonths==null||Array.isArray(item.missingMonths)&&!item.missingMonths.length);
 // Map colour, rankings, detail and tooltip all use the same numeric proof.
 // Retain the raw response separately for the strict CSV/duplicate check.
 function normalizeRow(item,kind,{duplicate=false}={}){
   if(!item||typeof item!=='object')return null;
   const positiveRows=Number.isSafeInteger(item.rowCount)&&item.rowCount>0;
   const registration=kind==='registrations';
   const complete=registration
     ? item.registrationEvidence===true&&item.status==='complete'&&positiveRows&&safeCount(item.total)&&Array.isArray(item.missingMonths)&&!item.missingMonths.length
     : validRow(item);
   const reported=registration&&item.registrationEvidence!==true&&item.status!=='incomplete'&&positiveRows&&safeCount(item.total);
   if(duplicate||!complete&&!reported)return {...item,status:'incomplete',total:null,evTotal:null,evShare:null};
   return {...item,status:complete?'complete':'reported',
     evTotal:registration?(complete&&safeCount(item.evTotal)&&item.evTotal<=item.total?item.evTotal:null):item.evTotal,
     evShare:registration?null:item.total>0?item.evTotal/item.total:null};
 }
 function normalizeRows(names,states,kind,target=null){
   const rows=new Map(),duplicates=new Set();
   for(const item of Array.isArray(states)?states:[]){
     if(!item||!names.includes(item.state)||target&&item.state!==target)continue;
     if(rows.has(item.state))duplicates.add(item.state);
     rows.set(item.state,item);
   }
   return [...rows].map(([name,item])=>normalizeRow(item,kind,{duplicate:duplicates.has(name)}));
 }
 function buildRows(names,states,{metricValue,selectedState,sort='metric',query='',metricKind='ev_share'}={}) {
  const byName=new Map();
  const duplicates=new Set();
  for(const item of states??[]){
    if(!item||typeof item.state!=='string')continue;
    if(byName.has(item.state))duplicates.add(item.state);
    byName.set(item.state,item);
  }
  const rows=names.map(state=>{
    const item=byName.get(state);
    const valid=metricKind==='ev_share'&&validRow(item)&&!duplicates.has(state);
    const completeRegistrations=metricKind==='registrations'&&item?.registrationEvidence===true&&item.status==='complete'&&safeCount(item.total)&&Number.isSafeInteger(item.rowCount)&&item.rowCount>0&&Array.isArray(item.missingMonths)&&!item.missingMonths.length&&!duplicates.has(state);
    // Older preview rows have counts without monthly proof. Keep them
    // visibly reported-only, never upgrade them to complete.
    const reported=metricKind==='registrations'&&item?.registrationEvidence!==true&&item?.status!=='incomplete'&&Number.isSafeInteger(item?.rowCount)&&item.rowCount>0&&safeCount(item.total)&&!duplicates.has(state);
    const share=valid&&item.total>0?item.evTotal/item.total:null;
    const available=valid||reported||completeRegistrations;
    const measure=available?metricValue?.({...item,evShare:share}):null;
    return {state,total:available?item.total:null,ev:valid||completeRegistrations&&safeCount(item.evTotal)&&item.evTotal<=item.total?item.evTotal:null,share,
      metric:Number.isFinite(measure)?measure:null,
      status:reported?'Reported count':!available?(item&&item.rowCount>0?'Incomplete':'No data'):item.total===0?'Verified zero':'Complete',
      complete:valid||completeRegistrations,reported,selected:state===selectedState};
  });
  const q=String(query).trim().toLocaleLowerCase('en-IN');
  const filtered=rows.filter(row=>row.state.toLocaleLowerCase('en-IN').includes(q));
  const nameOrder=(a,b)=>a.state.localeCompare(b.state,'en-IN');
  filtered.sort((a,b)=>{
    if(sort==='name')return nameOrder(a,b);
    const key=['metric','total','ev'].includes(sort)?sort:'metric';
    const av=a[key],bv=b[key];
    if(av===null&&bv===null)return nameOrder(a,b);
    if(av===null)return 1;if(bv===null)return -1;
    return bv-av||nameOrder(a,b);
  });
  return {rows:filtered,completeCount:rows.filter(x=>x.complete).length,reportedCount:rows.filter(x=>x.reported).length,totalCount:names.length,shownCount:filtered.length};
 }
 // CSV is limited to the exact current all-state EV evidence. The Map's
 // registration-count mode has a distinct evidence contract, so this EV-share
 // export deliberately excludes it; the export never claims a national total.
 const monthPattern=/^\d{4}-(?:0[1-9]|1[0-2])$/;
 function exactDate(value){
   if(typeof value!=='string')return false;
   const match=/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/.exec(value);
   const time=Date.parse(value);
   return Boolean(match&&Number.isFinite(time)&&new Date(time).toISOString()===match[1]+'.'+(match[2]??'').padEnd(3,'0')+'Z');
 }
 const empty=value=>value==null||value===''||Array.isArray(value)&&!value.length;
 const labels=value=>value==null?[]:Array.isArray(value)&&value.length<=100&&value.every(v=>typeof v==='string'&&v.trim()&&v.length<=180)&&new Set(value).size===value.length?value:null;
 const safeText=value=>String(value??'').replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,2000);
 function csvCell(value){
   if(value==null)return '';
   if(typeof value==='number')return Number.isFinite(value)?String(value):'';
   let s=safeText(value);
   if(/^[\s\u0000-\u001f]*[=+\-@]/.test(s))s="'"+s;
   return '"'+s.replaceAll('"','""')+'"';
 }
 function buildCsv(names,states,filters,coverage,{currentMonth,refreshStatus=null,source='Saved Map observation'}={}){
   if(!Array.isArray(names)||names.length!==36||new Set(names).size!==36||!names.every(v=>typeof v==='string'&&v.trim())||
      !Array.isArray(states)||states.length>36||!filters||filters.metric!=='ev_share'||
      !monthPattern.test(filters.from)||!monthPattern.test(filters.to)||filters.from>filters.to||!monthPattern.test(currentMonth)||filters.to>currentMonth||
      filters.cappedFutureDateRange||refreshStatus==='pending')return null;
   if(!['state','rto','rtoSearch','locationText','unresolvedLocation','fuelSegment','fuelType','fuelFilters','selectedFuelTypes','selectedVehicleGroups','selectedVehicleClasses','selectedVehicleCategories','selectedNorms','excludedFuelTypes','excludedVehicleGroups','excludedVehicleClasses','excludedVehicleCategories','excludedNorms','ambiguousRtos'].every(k=>empty(filters[k])))return null;
   const segment=filters.vehicleSegment||'';
   if(!['','2w','3w','4w'].includes(segment))return null;
   const categories=labels(filters.vehicleCategories),classes=labels(filters.vehicleClasses),norms=labels(filters.norms);
   if(!categories||!classes||!norms)return null;
   if(segment){
     const expected={ '2w':['TWO WHEELER(NT)','TWO WHEELER(T)'],'3w':['THREE WHEELER(NT)','THREE WHEELER(T)'],'4w':['LIGHT MOTOR VEHICLE','LIGHT PASSENGER VEHICLE'] }[segment];
     if(JSON.stringify([...categories].sort())!==JSON.stringify([...expected].sort())||classes.length)return null;
   }
   const byName=new Map();
   for(const state of states){
     if(!state||!names.includes(state.state)||byName.has(state.state)||state.status==='complete'&&!validRow(state))return null;
     byName.set(state.state,state);
   }
   const complete=states.filter(validRow).length,window=coverage?.observationWindow;
   if(!complete||coverage?.availableStates!==complete||coverage.totalStates!==names.length||
      window?.completeStates!==complete||window.totalStates!==names.length||
      !exactDate(window.from)||!exactDate(window.to)||Date.parse(window.from)>Date.parse(window.to))return null;
   const periodStatus=filters.to===currentMonth?'Provisional current month included':'Closed calendar months';
   // A saved observation cannot predate the start of the whole requested
   // period. Its source time is preserved, not upgraded to closure proof.
   const firstInstant=Date.UTC(Number(filters.from.slice(0,4)),Number(filters.from.slice(5))-1,1)-19800000;
   if(Date.parse(window.from)<firstInstant)return null;
   const columns=['State or UT','From month','To month','Period status','Vehicle segment','Vehicle categories','Vehicle classes','Emission norms','Matching registrations','Battery EV registrations','Battery EV share (%)','Evidence status','State observation from UTC','State observation through UTC','Snapshot observation from UTC','Snapshot observation through UTC','Complete states','Expected states','Source','Evidence note'];
   const rows=[columns];
   for(const name of [...names].sort((a,b)=>a.localeCompare(b,'en-IN'))){
     const item=byName.get(name),valid=validRow(item);
     const share=valid&&item.total>0?Number((100*item.evTotal/item.total).toFixed(6)):null;
     let from=null,to=null;
     if(valid&&(item.evidenceFrom!=null||item.evidenceThrough!=null)){
       if(!exactDate(item.evidenceFrom)||!exactDate(item.evidenceThrough)||Date.parse(item.evidenceFrom)>Date.parse(item.evidenceThrough)||
          Date.parse(item.evidenceFrom)<Date.parse(window.from)||Date.parse(item.evidenceThrough)>Date.parse(window.to))return null;
       from=item.evidenceFrom;to=item.evidenceThrough;
     }
     const status=valid?item.total===0?'Verified zero':'Complete':item?.rowCount>0?'Incomplete':'No data';
     const note=valid?(from?'Saved state evidence.':'Aggregate snapshot window only; per-state time unavailable.'):'Unavailable, not zero.';
     rows.push([name,filters.from,filters.to,periodStatus,segment||'From query',categories.join(' | '),classes.join(' | '),norms.join(' | '),
       valid?item.total:null,valid?item.evTotal:null,share,status,from,to,window.from,window.to,complete,names.length,source,
       note+(refreshStatus==='failed'?' Refresh failed; saved evidence retained.':'')]);
   }
   return '\uFEFF'+rows.map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n';
 }
 window.VahanMapStateTable=Object.freeze({buildRows,buildCsv,normalizeRow,normalizeRows});
})();
