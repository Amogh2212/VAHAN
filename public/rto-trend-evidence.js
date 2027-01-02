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
