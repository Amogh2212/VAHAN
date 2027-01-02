// Shared, side-effect-free rendering contract for the RTO browser and report.
// Explicit missing dates remain calendar slots. Never connect across gaps.
const fields=["ev","ice","total"];
const categories=["2W","3W","4W"];
const dayMs=86400000;
const emptyValues=()=>({ev:null,ice:null,total:null});
const exactDay=value=>{
  if(typeof value!=="string"||!/^20\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/.test(value))return null;
  const date=Date.parse(value+"T00:00:00Z");
  return Number.isFinite(date)&&new Date(date).toISOString().slice(0,10)===value?date:null;
};
const dayString=value=>new Date(value).toISOString().slice(0,10);
const safeSigned=value=>Number.isSafeInteger(value)?value:null;
function valuesFor(row){
  if(!row||row.complete===false||["unavailable","missing","incomplete","unverified"].includes(row.status))return emptyValues();
  const ev=safeSigned(row.ev),ice=safeSigned(row.ice),total=safeSigned(row.total);
  // Total is an explicitly reported observation, not a fallback estimate.
  return {ev,ice,total:ev!==null&&ice!==null&&total!==null&&(!Number.isSafeInteger(ev+ice)||total!==ev+ice)?null:total};
}
export function prepareRtoTrend(rows,{categoryMode=false}={}){
  if(!Array.isArray(rows)||rows.length>1000)return [];
  const grouped=new Map(),dupes=new Set();
  for(const row of rows){
    const key=categoryMode?(categories.includes(row?.label)?row.label:null):exactDay(row?.date);
    if(key===null)continue;
    if(grouped.has(key)){dupes.add(key);continue;}
    grouped.set(key,row);
  }
  if(!grouped.size)return [];
  const values=key=>dupes.has(key)?emptyValues():valuesFor(grouped.get(key));
  if(categoryMode)return categories.map(label=>({label,...values(label)}));
  const first=Math.min(...grouped.keys()),last=Math.max(...grouped.keys());
  const days=(last-first)/dayMs+1;
  if(days>400||!Number.isSafeInteger(days))return [];
  return Array.from({length:days},(_,index)=>{
    const key=first+index*dayMs;
    return {date:dayString(key),...values(key)};
  });
}
export function rtoTrendSegments(rows,field,x,y){
  if(!fields.includes(field))return "";
  let started=false;
  return rows.map((row,index)=>{
    const value=row[field];
    if(!Number.isFinite(value)){started=false;return "";}
    const next=(started?"L":"M")+`${x(index).toFixed(1)},${y(value).toFixed(1)}`;
    started=true;
    return next;
  }).filter(Boolean).join(" ");
}
export function prepareRtoFuelScopes(scopes){
  const found=new Map(),duplicates=new Set();
  for(const row of Array.isArray(scopes)?scopes:[]){
    if(!categories.includes(row?.vehicleCategory)||!["EV","ICE"].includes(row.fuelGroup))continue;
    const key=row.vehicleCategory+"|"+row.fuelGroup;
    if(found.has(key)){duplicates.add(key);continue;}
    found.set(key,Number.isSafeInteger(row.total)&&row.total>=0?row.total:null);
  }
  const value=key=>duplicates.has(key)?null:found.get(key)??null;
  return categories.map(label=>{
    const ev=value(label+"|EV"),ice=value(label+"|ICE");
    const total=ev!==null&&ice!==null&&Number.isSafeInteger(ev+ice)?ev+ice:null;
    return {label,ev,ice,total};
  });
}

const sameMetrics=(a,b)=>fields.every(key=>a?.[key]===b?.[key]);
const validTotal=values=>fields.every(key=>Number.isSafeInteger(values?.[key]))&&
 Number.isSafeInteger(values.ev+values.ice)&&values.ev+values.ice===values.total;
export function prepareRtoPeriodEvidence(payload){
 if(payload?.source?.validationContract!=="verified-daily-registration-rollup-v1")return null;
 const first=exactDay(payload?.period?.start),last=exactDay(payload?.period?.end),cadence=payload?.cadence;
 if(first===null||last===null||last<first||!["weekly","monthly"].includes(cadence))return null;
 const days=(last-first)/dayMs+1;
 if(cadence==="weekly"&&(days!==7||new Date(first).getUTCDay()!==1)||cadence==="monthly"&&(days<28||days>31||
   new Date(first).getUTCDate()!==1||dayString(last).slice(0,7)!==dayString(first).slice(0,7)||new Date(last+dayMs).getUTCDate()!==1))return null;
 const grouped=new Map(),duplicates=new Set();let unexpected=false;
 for(const row of Array.isArray(payload.trend)?payload.trend:[]){
  const key=exactDay(row?.date);
  if(key===null||key<first||key>last){unexpected=true;continue;}
  if(grouped.has(key)){duplicates.add(key);continue;}
  grouped.set(key,row);
 }
 const rows=Array.from({length:days},(_,index)=>{
  const key=first+index*dayMs,row=grouped.get(key);
  const values=duplicates.has(key)||!["available","correction"].includes(row?.status)?emptyValues():valuesFor(row);
  if(!validTotal(values))return {date:dayString(key),...emptyValues(),status:"unavailable",
    reason:duplicates.has(key)?"Conflicting duplicate day":typeof row?.reason==="string"?row.reason:"No verified Daily registration observation"};
  const status=fields.some(field=>values[field]<0)||row?.status==="correction"?"correction":"available";
  return {date:dayString(key),...values,status,reason:status==="correction"?"Source correction":"Verified"};
 });
 const verified=rows.filter(row=>row.status!=="unavailable");
 const subtotal=verified.length?Object.fromEntries(fields.map(field=>{
  const value=verified.reduce((sum,row)=>sum+BigInt(row[field]),0n);
  return [field,value>=BigInt(Number.MIN_SAFE_INTEGER)&&value<=BigInt(Number.MAX_SAFE_INTEGER)?Number(value):null];
 })):emptyValues();
 const validSubtotal=validTotal(subtotal);
 const coverage=payload.coverage??{},missingDates=rows.filter(row=>row.status==="unavailable").map(row=>row.date);
 const declaredMatches=!unexpected&&!duplicates.size&&coverage.expectedDays===days&&coverage.verifiedDays===verified.length&&
  Array.isArray(coverage.missingDates)&&JSON.stringify([...coverage.missingDates].sort())===JSON.stringify(missingDates)&&sameMetrics(payload.metrics?.subtotal,subtotal);
 const complete=verified.length===days&&validSubtotal&&declaredMatches&&sameMetrics(payload.metrics?.period,subtotal);
 const source=payload.source??{},periodValues=payload.metrics?.period;
 const observation=Date.parse(source.fullMonthObservedAt);
 const currentMonth=Number.isFinite(observation)?new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit"}).format(new Date(observation)):null;
 const official=cadence==="monthly"&&source.fullMonthSource==="official_vahan"&&
  ["full_receipts","saved_scope_summaries"].includes(source.fullMonthReceiptKind)&&currentMonth!==null&&currentMonth>dayString(first).slice(0,7)&&
  validTotal(periodValues)&&fields.every(field=>periodValues[field]>=0);
 return {rows,expectedDays:days,verifiedDays:verified.length,subtotal:validSubtotal?subtotal:emptyValues(),
   complete,official,declaredMatches,values:official?periodValues:validSubtotal?subtotal:emptyValues()};
}

export function validMonthlyEvChange(change,currentEv,month){
 if(!change||!/^20\d{2}-(?:0[1-9]|1[0-2])$/.test(month??"")||
   change.priorMonth!==dayString(exactDay(month+"-01")-dayMs).slice(0,7)||!Array.isArray(change.categories)||change.categories.length!==3)return false;
 const seen=new Set();let sum=0;
 for(const row of change.categories){
   if(!categories.includes(row?.category)||seen.has(row.category)||!Number.isSafeInteger(row.prior)||row.prior<0||
    !Number.isSafeInteger(row.current)||row.current<0||row.delta!==row.current-row.prior)return false;
   seen.add(row.category);sum+=row.current;
 }
 return Number.isSafeInteger(sum)&&sum===currentEv;
}
