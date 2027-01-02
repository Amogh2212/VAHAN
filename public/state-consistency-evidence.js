// On-demand, read-only comparison of the two saved state-registration views.
// This never asks the VAHAN source to refresh, or compares a filtered count to
// the independently published national edition.
import {STATE_EVIDENCE_NAMES,MAP_ALL_RTO,MAP_EV_FUELS,validEvidenceDate} from "./consistency-evidence.js";
export const states=STATE_EVIDENCE_NAMES;
export const groups=Object.freeze({
  all:Object.freeze({label:"All vehicle categories",categories:[]}),
  "2w":Object.freeze({label:"Two-wheelers",categories:["TWO WHEELER(NT)","TWO WHEELER(T)"]}),
  "3w":Object.freeze({label:"Three-wheelers",categories:["THREE WHEELER(NT)","THREE WHEELER(T)"]}),
  "4w":Object.freeze({label:"Light four-wheelers",categories:["LIGHT MOTOR VEHICLE","LIGHT PASSENGER VEHICLE"]})
});
export const fuels=Object.freeze({
  all:Object.freeze({label:"All registrations",labels:[]}),
  battery:Object.freeze({label:"Battery EV registrations",labels:[...MAP_EV_FUELS]}),
  petrol:Object.freeze({label:"Petrol registrations",labels:["PETROL"]}),
  diesel:Object.freeze({label:"Diesel registrations",labels:["DIESEL"]})
});
const monthPattern=/^20\d{2}-(?:0[1-9]|1[0-2])$/;
const count=v=>Number.isSafeInteger(v)&&v>=0;
const require=(ok,msg)=>{if(!ok)throw Error(msg);};
const exactList=(a,b)=>Array.isArray(a)&&JSON.stringify([...a].sort())===JSON.stringify([...b].sort());
const empty=(f,keys)=>keys.every(k=>f[k]==null||f[k]==="");
const emptyOptional=(f,keys)=>keys.every(k=>f[k]==null||Array.isArray(f[k])&&f[k].length===0);
const dateFormatter=new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit"});
export function lastClosedIndiaMonth(now=new Date()){
 const [year,month]=dateFormatter.format(now).split("-").map(Number);
 return new Date(Date.UTC(year,month-2,1)).toISOString().slice(0,7);
}
function validWindow(month,from,to,now){
 const closed=Date.UTC(+month.slice(0,4),+month.slice(5),1)-19800000;
 return validEvidenceDate(from)&&validEvidenceDate(to)&&Date.parse(from)>=closed&&Date.parse(from)<=Date.parse(to)&&Date.parse(to)<=now.getTime()+60000;
}
export function normalStateScope(input,now=new Date()){
 if(!input||!states.includes(input.state)||!monthPattern.test(input.month??"")||input.month>lastClosedIndiaMonth(now)||
   !Object.hasOwn(groups,input.group)||!Object.hasOwn(fuels,input.fuel))return null;
 return {state:input.state,month:input.month,group:input.group,fuel:input.fuel,
  categories:[...groups[input.group].categories],fuelLabels:[...fuels[input.fuel].labels]};
}
export function buildStateAuditPaths(scope){
 const query=new URLSearchParams({state:scope.state,from:scope.month,to:scope.month,savedStorage:"postgres"});
 for(const value of scope.categories)query.append("vehicleCategories",value);
 for(const value of scope.fuelLabels)query.append("fuelFilters",value);
 const map=new URLSearchParams(query);
 // Explicit state in both controls and text, so a default national intent
 // cannot widen this scope even if the parser changes.
 map.set("query","Matching registrations in "+scope.state);
 map.set("dateSource","controls");
 return {dashboard:"/api/registrations?"+query,map:"/api/map/summary?"+map};
}
export function buildScopeDraft(scope){
 return {state:scope.state,from:scope.month,to:scope.month,selectedVehicleCategories:scope.categories,selectedFuelTypes:scope.fuelLabels};
}
const noLocation=["rtoSearch","rtoText","locationText","unresolvedLocation"];
const noOtherDimensions=["selectedVehicleGroups","selectedVehicleClasses","selectedNorms","excludedFuelTypes","excludedVehicleGroups","excludedVehicleClasses","excludedVehicleCategories","excludedNorms","ambiguousRtos"];
function assertFilters(f,scope,{map=false}={}){
 require(f?.state===scope.state&&f.from===scope.month&&f.to===scope.month&&
   (f.rto==null||f.rto===""||f.rto===MAP_ALL_RTO)&&empty(f,noLocation)&&!f.dateError&&!f.cappedFutureDateRange&&emptyOptional(f,noOtherDimensions)&&
   exactList(f.vehicleCategories,scope.categories)&&exactList(f.fuelFilters,scope.fuelLabels)&&
   exactList(f.vehicleClasses,[])&&exactList(f.norms,[])&&
   (f.selectedVehicleCategories==null||exactList(f.selectedVehicleCategories,scope.categories))&&
   (f.selectedFuelTypes==null||exactList(f.selectedFuelTypes,scope.fuelLabels))&&
   (f.fuelSegment==null||f.fuelSegment===""||(scope.fuel==="battery"&&f.fuelSegment==="EV"))&&
   (f.fuelType==null||f.fuelType===""||(scope.fuelLabels.length===1&&f.fuelType===scope.fuelLabels[0]))&&
   (!map||f.metric==="registrations"&&(f.vehicleSegment==null||f.vehicleSegment==="")),
   "Returned filters do not match the selected registration scope.");
}
const context=labels=>labels.length?[...labels].sort((a,b)=>a.localeCompare(b)).join("|"):"ALL";
export function stateRegistrationEvidence(scope,p,now=new Date()){
 require(p?.storage==="postgres","Authoritative PostgreSQL evidence is unavailable.");
 assertFilters(p?.filters,scope);
 const expected=scope.fuelLabels.length?scope.fuelLabels:["ALL"];
 const month=scope.month;
 require(Array.isArray(p.rows)&&p.rows.length===expected.length&&exactList(p.rows.map(r=>r.fuel_type),expected)&&
  p.rows.every(r=>r.state===scope.state&&r.rto===MAP_ALL_RTO&&r.year===Number(month.slice(0,4))&&r.month===Number(month.slice(5))&&
    r.fuel_filter===context(scope.fuelLabels)&&r.vehicle_category_filter===context(scope.categories)&&r.vehicle_class_filter==="ALL"&&r.norms_filter==="ALL"&&
    count(r.vehicle_count)&&r.explicit_zero!==true&&r.derived_from_exclusion!==true&&(!r.archive_scope||r.archive_scope==="ACTIVE_ONLY")&&typeof r.source_url==="string"&&Boolean(r.source_url.trim())&&validEvidenceDate(r.scraped_at)),
  "Saved registration rows are missing, duplicated or carry a different source scope.");
 const dates=p.rows.map(r=>Date.parse(r.scraped_at)),from=new Date(Math.min(...dates)).toISOString(),to=new Date(Math.max(...dates)).toISOString();
 const total=p.rows.reduce((sum,r)=>sum+r.vehicle_count,0);
 require(new Set(p.rows.map(r=>r.source_url)).size===1&&Date.parse(to)-Date.parse(from)<=30*60000&&
   count(total)&&p.summary?.total===total&&p.freshness?.latestMonth===month&&p.freshness.lastFetchedAt===from&&validWindow(month,from,to,now),
   "Saved row counts or observation window do not reconcile.");
 return {total,from,to};
}
export function stateMapEvidence(scope,p,now=new Date()){
 require(p?.storage==="postgres","Authoritative PostgreSQL evidence is unavailable; cached fallback cannot pass the comparison.");
 assertFilters(p?.filters,scope,{map:true});
 const expected=scope.fuelLabels.length||1,c=p?.coverage,w=c?.observationWindow;
 require(Array.isArray(p.states)&&exactList(p.states.map(r=>r.state),states)&&
  p.states.filter(r=>r.state!==scope.state).every(r=>r.status!=="complete"&&r.total==null),
  "Map did not restrict its evidence to this exact state.");
 const row=p.states.find(r=>r.state===scope.state);
 require(row?.status==="complete"&&row.registrationEvidence===true&&row.rowCount===expected&&
  Array.isArray(row.missingMonths)&&!row.missingMonths.length&&count(row.total)&&row.evShare==null&&
  (scope.fuel==="battery"?row.evTotal===row.total:row.evTotal==null)&&
  c?.availableStates===1&&c.totalStates===1&&c.latestMonth===scope.month&&c.rowCount===expected&&
  w?.completeStates===1&&w.totalStates===1&&w.from===row.evidenceFrom&&w.to===row.evidenceThrough&&
  validWindow(scope.month,w.from,w.to,now)&&Date.parse(w.to)-Date.parse(w.from)<=30*60000,
  "Map has no complete matching saved state evidence.");
 return {total:row.total,from:w.from,to:w.to};
}
function capturedMapEvidence(scope,p,now){
 const f=p?.filters,c=p?.coverage,w=c?.observationWindow;
 require(scope.group==="all"&&["all","battery"].includes(scope.fuel)&&f?.metric==="registrations"&&f.from===scope.month&&f.to===scope.month&&
  (scope.fuel==="battery"?f.fuelSegment==="EV"&&exactList(f.fuelFilters,MAP_EV_FUELS)&&exactList(f.selectedFuelTypes,MAP_EV_FUELS):!f.fuelSegment&&emptyOptional(f,["fuelFilters","selectedFuelTypes"]))&&
  empty(f,["state","rto","fuelType",...noLocation])&&emptyOptional(f,["vehicleCategories","vehicleClasses","norms",...noOtherDimensions])&&
  p.freshness?.source==="VAHAN Public Dashboard (verified captured state aggregates)"&&
  exactList(p.states?.map?.(r=>r.state),states)&&p.states.every(r=>r.status==="complete"&&r.registrationEvidence===true&&r.rowCount===1&&
    count(r.total)&&r.evShare==null&&(scope.fuel==="battery"?r.evTotal===r.total:r.evTotal==null))&&
  c?.availableStates===36&&c.totalStates===36&&c.latestMonth===scope.month&&c.rowCount===36&&w?.completeStates===36&&w.totalStates===36&&
  validWindow(scope.month,w.from,w.to,now),"Captured state aggregates are not available for this filter.");
 const row=p.states.find(r=>r.state===scope.state);
 return {total:row.total,from:w.from,to:w.to};
}
const healthy=p=>p?.status==="ok"&&p.storage==="postgres"&&p.database?.status==="ok"&&typeof p.buildCommit==="string"&&Boolean(p.buildCommit);
export async function checkStateScope(input,read,{captured=false,now=new Date()}={}){
 const scope=normalStateScope(input,now);
 require(scope,"Choose an exact state, supported fuel/category and closed month.");
 const result={scope,sources:{},issues:[],status:"not_comparable",difference:null,checkedAt:now.toISOString(),captured};
 if(captured){
  if(scope.group!=="all"||!["all","battery"].includes(scope.fuel)){
    result.issues.push("The private review contains all-vehicle state totals and combined battery-EV counts only. This narrower scope is not captured.");
    return result;
  }
  const params=new URLSearchParams({query:scope.fuel==="battery"?"EV registrations across all states":"matching registrations",from:scope.month,to:scope.month});
  try{
   result.sources.map=capturedMapEvidence(scope,await read("/api/map/summary?"+params),now);
   result.status="captured_only";
  }catch(error){result.issues.push(error.message);}
  return result;
 }
 const before=await read("/health");require(healthy(before),"Saved production storage is not healthy; no comparison performed.");
 const paths=buildStateAuditPaths(scope);
 for(const [name,path,validate] of [["dashboard",paths.dashboard,stateRegistrationEvidence],["map",paths.map,stateMapEvidence]]){
   try{result.sources[name]=validate(scope,await read(path),now);}catch(error){result.issues.push((name==="map"?"Map: ":"Dashboard/Compare: ")+error.message);}
 }
 const after=await read("/health");require(healthy(after)&&before.buildCommit===after.buildCommit,"Deployment changed during the check; retry.");
 result.buildCommit=before.buildCommit;
 const a=result.sources.dashboard,b=result.sources.map;
 if(a&&b){
  result.difference=b.total-a.total;
  const overlap=Math.max(Date.parse(a.from),Date.parse(b.from))<=Math.min(Date.parse(a.to),Date.parse(b.to));
  result.status=result.difference===0?"match":overlap?"mismatch_overlapping_windows":"mismatch_different_windows";
 }
 return result;
}
export function buildStateAuditCsv(result){
 if(!result?.scope||!Array.isArray(result.issues)||!normalStateScope(result.scope,new Date(result.checkedAt))||!validEvidenceDate(result.checkedAt)||
  !["match","mismatch_overlapping_windows","mismatch_different_windows","not_comparable","captured_only"].includes(result.status))return null;
 const scope=result.scope,now=new Date(result.checkedAt),a=result.sources?.dashboard,b=result.sources?.map;
 if([a,b].some(value=>value&&(!count(value.total)||!validWindow(scope.month,value.from,value.to,now)))||
  result.captured&&a||!result.captured&&result.status==="captured_only")return null;
 if(result.captured&&(result.status==="captured_only")!==Boolean(b))return null;
 if(!result.captured){
   const comparable=Boolean(a&&b);
   if(comparable!==(result.status!=="not_comparable")||comparable&&result.difference!==b.total-a.total)return null;
   if(comparable){const overlap=Math.max(Date.parse(a.from),Date.parse(b.from))<=Math.min(Date.parse(a.to),Date.parse(b.to));
    if(result.status!==(result.difference===0?"match":overlap?"mismatch_overlapping_windows":"mismatch_different_windows"))return null;}
 }
 const rows=[["Mode","Checked at UTC","State","Month","Vehicle scope","Fuel scope","Status","View","Registrations","Observed from UTC","Observed to UTC","Map minus Dashboard / Compare","Note"]];
 const prefix=[result.captured?"Captured Map only":"Saved views, read only",result.checkedAt,scope.state,scope.month,groups[scope.group].label,fuels[scope.fuel].label,result.status];
 rows.push([...prefix,"Dashboard / Compare",a?.total??"",a?.from??"",a?.to??"","",a?"Exact saved rows":result.captured?"No independent captured Dashboard/Compare observation":"Unavailable"]);
 rows.push([...prefix,"Map",b?.total??"",b?.from??"",b?.to??"",result.difference??"",b?(result.captured?"Captured snapshot window; not per-state verification time":"Exact saved state scope"):"Unavailable"]);
 for(const issue of result.issues??[])rows.push([...prefix,"","","","","",String(issue).slice(0,500)]);
 const csv=value=>{if(typeof value==="number")return String(value);let text=String(value??"").replace(/[\u0000-\u001f\u007f]/g," ");if(/^[\s]*[=+\-@]/.test(text))text="'"+text;return '"'+text.replaceAll('"','""')+'"';};
 return "\uFEFF"+rows.map(row=>row.map(csv).join(",")).join("\r\n")+"\r\n";
}
