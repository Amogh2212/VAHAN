import { createHash } from "node:crypto";
import { RTO_DAILY_FUEL_FILTERS, RTO_DAILY_CATEGORY_FILTERS } from "./rto-registration-scopes.mjs";
export const ZERO_PROOF_METHOD="stable-explicit-fuel-union-v1";
const PATH="/analytics/publicdashboard/vahandashboard/durationWiseRegistrationTable";
const LABELS="January February March April May June July August September October November December".split(" ");
const hash=s=>createHash("sha256").update(s).digest("hex");
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const listEq=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&[...a].sort().every((x,i)=>x===[...b].sort()[i]);
const integer=x=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=0 ? x : typeof x==="string"&&/^\d+(?:,\d{3})*(?:\.0+)?$/.test(x)&&Number.isSafeInteger(Number(x.replaceAll(",","")))?Number(x.replaceAll(",","")):null;
function validExpected(x){
 return !!x&&typeof x.stateCode==="string"&&typeof x.rtoCode==="string"&&/^20\d{2}-(0[1-9]|1[0-2])$/.test(x.targetMonth??"")&&Array.isArray(x.vehicleCategories)&&x.vehicleCategories.length>0&&Array.isArray(x.vehicleClasses)&&x.mapping&&hex(x.mapping.catalogHash);
}
export function strictMonth(receipt,expected,fuels){
 if(!validExpected(expected)||!receipt||typeof receipt.responseJson!=="string"||receipt.responseJson.length>100000||typeof receipt.query!=="string"||!Array.isArray(fuels)||!fuels.length||receipt.requestHash!==hash(PATH+"?"+receipt.query)||receipt.responseHash!==hash(receipt.responseJson))return undefined;
 let response;try{response=JSON.parse(receipt.responseJson)}catch{return undefined}
 if(!Array.isArray(response))return undefined;
 const q=new URLSearchParams(receipt.query);
 const scalars={stateCode:expected.stateCode,rtoCode:expected.rtoCode,fromYear:expected.targetMonth.slice(0,4),toYear:expected.targetMonth.slice(0,4),calendarType:"3",timePeriod:"0",archiveTypeAC:"ACTIVE_COMPLIANT",archiveTypeANC:"ACTIVE_NON_COMPLIANT",fitnessCheck:"0",vehicleType:"",archiveTypePA:"",archiveTypeTA:"",archiveTypeNA:""};
 const arrays={"vehicleSubCategories[]":expected.vehicleCategories,"vehicleClasses[]":expected.vehicleClasses,"vehicleFuels[]":fuels};
 for(const [key,value] of Object.entries(scalars))if(q.getAll(key).length!==1||q.get(key)!==value)return undefined;
 for(const [key,values] of Object.entries(arrays))if(!listEq(q.getAll(key),values))return undefined;
 if([...q.keys()].some(k=>!Object.hasOwn(scalars,k)&&!Object.hasOwn(arrays,k)))return undefined;
 if(receipt.mapping?.catalogHash!==expected.mapping.catalogHash||receipt.mapping?.state!==expected.mapping.state||receipt.mapping?.rto!==expected.mapping.rto||receipt.mapping?.stateCode!==expected.stateCode||receipt.mapping?.rtoCode!==expected.rtoCode)return undefined;
 if(!Number.isFinite(Date.parse(receipt.observedAt)))return undefined;
 const counts=new Map();
 for(const row of response){
  const m=String(row?.yearAsString??"").match(/^(\d{4})[-\s]+([A-Za-z]+)$/);
  if(!m||m[1]!==expected.targetMonth.slice(0,4))return undefined;
  const mo=LABELS.findIndex(x=>x.toLowerCase()===m[2].toLowerCase())+1;
  const n=integer(row?.registeredVehicleCount);
  if(!mo||n===null||counts.has(mo))return undefined;
  counts.set(mo,n);
 }
 return counts.get(Number(expected.targetMonth.slice(5,7)))??null;
}
export function proveZero({expected,groups,missing,unionBefore,unionAfter,segments}={}){
 if(!validExpected(expected)||!groups||!Array.isArray(groups.EV)||!Array.isArray(groups.ICE)||!segments||!Array.isArray(missing)||!missing.length||missing.length>2||new Set(missing).size!==missing.length||missing.some(k=>!["EV","ICE"].includes(k)))return null;
 const union=[...groups.EV,...groups.ICE];
 if(!groups.EV.length||!groups.ICE.length||new Set(union).size!==union.length)return null;
 const a=strictMonth(unionBefore,expected,union),b=strictMonth(unionAfter,expected,union);
 if(!Number.isSafeInteger(a)||a!==b||unionBefore.responseHash!==unionAfter.responseHash)return null;
 const lo=Date.parse(unionBefore.observedAt),hi=Date.parse(unionAfter.observedAt);
 if(hi<lo||hi-lo>30000)return null;
 const ist=t=>new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(t));
 if(ist(lo)!==ist(hi))return null;
 let known=0;
 for(const k of ["EV","ICE"]){
  const s=segments[k],value=strictMonth(s,expected,groups[k]);
  if(value===undefined||Date.parse(s.observedAt)<lo||Date.parse(s.observedAt)>hi)return null;
  if(missing.includes(k)){if(value!==null)return null;}else{if(!Number.isSafeInteger(value))return null;known+=value;}
 }
 if(a!==known)return null;
 return {method:ZERO_PROOF_METHOD,targetMonth:expected.targetMonth,missing:[...missing],unionBefore,unionAfter,segments,unionTotal:a,knownTotal:known};
}
// Recompute independently using the canonical DAILY category and fuel filters.
export function validateDerivedZero(report){
 try{
  const v=report.evidence?.validation,f=report.evidence?.filters,p=v?.zeroProof;
  if(v?.zeroSource!==ZERO_PROOF_METHOD||p?.method!==ZERO_PROOF_METHOD||report.reportTotal!==0||v.zeroConfirmed!==true||report.explicitZero!==false||p?.targetMonth!==v.targetMonth||!p.missing?.includes(report.fuelGroup)||report.rows?.length!==0||report.evidence?.oem?.status!=="unavailable")return false;
  const category=RTO_DAILY_CATEGORY_FILTERS[report.vehicleCategory],groups=RTO_DAILY_FUEL_FILTERS;
  if(!category||!Object.hasOwn(groups,report.fuelGroup)||!listEq(f.vehicleCategories,category.vehicleCategories)||!listEq(f.vehicleClasses,category.vehicleClasses)||!listEq(f.fuels,groups[report.fuelGroup]))return false;
  const proof=proveZero({expected:{...f,mapping:v.mapping},groups,missing:p.missing,unionBefore:p.unionBefore,unionAfter:p.unionAfter,segments:p.segments});
  const original=p.segments?.[report.fuelGroup];
  return !!proof&&proof.unionTotal===p.unionTotal&&proof.knownTotal===p.knownTotal&&original.requestHash===v.requestHash&&original.responseHash===v.responseHash&&original.observedAt===v.observedAt&&Date.parse(report.scrapedAt)===Date.parse(v.observedAt);
 }catch{return false}
}
