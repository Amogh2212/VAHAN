import {RTO_DAILY_CATEGORY_FILTERS,RTO_DAILY_FUEL_FILTERS,strictRegistrationCount} from "./rto-registration-scopes.mjs";

const monthPattern=/^20\d{2}-(?:0[1-9]|1[0-2])$/;
const hash=value=>typeof value==="string"&&/^[a-f0-9]{64}$/.test(value);
const text=value=>typeof value==="string"&&value.trim()===value&&value.length>0;
const sameLabels=(actual,expected)=>Array.isArray(actual)&&Array.isArray(expected)&&actual.every(text)&&
 JSON.stringify([...actual].sort())===JSON.stringify([...expected].sort());
const indiaMonthFormatter=new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit"});
const timestamp=value=>typeof value==="string"||value instanceof Date ? Date.parse(value):NaN;
const indiaMonth=value=>Number.isFinite(timestamp(value))?indiaMonthFormatter.format(new Date(timestamp(value))):null;

// These records are independent of the Daily observation ledger. Older
// accepted captures contain six checked scope summaries plus source hashes;
// new captures also retain the original source validation for each scope.
export function verifyStoredClosedRtoMonth(row,{member,month}={}){
 if(!row||!member||!monthPattern.test(month??"")||row.target_month!==month+"-01"||
  row.state!==member.state||row.rto!==member.rto||!text(member.state)||!text(member.rto)||
  !Array.isArray(row.evidence)||row.evidence.length!==6||!Number.isFinite(timestamp(row.observed_at))||
  !(indiaMonth(row.observed_at)>month))return null;
 const expectedEv=strictRegistrationCount(row.ev),expectedIce=strictRegistrationCount(row.ice);
 if(expectedEv===null||expectedIce===null||!Number.isSafeInteger(expectedEv+expectedIce))return null;
 const keys=new Set(),requests=new Set(),locations=new Set(),times=[];
 let ev=0,ice=0,receipts=0;
 for(const scope of row.evidence){
  const category=Object.hasOwn(RTO_DAILY_CATEGORY_FILTERS,scope?.vehicleCategory)?RTO_DAILY_CATEGORY_FILTERS[scope.vehicleCategory]:null,
   fuel=Object.hasOwn(RTO_DAILY_FUEL_FILTERS,scope?.fuelGroup)?RTO_DAILY_FUEL_FILTERS[scope.fuelGroup]:null,filters=scope?.filters;
  const key=scope?.fuelGroup+"|"+scope?.vehicleCategory;
  if(!category||!fuel||keys.has(key)||!Number.isSafeInteger(scope.total)||scope.total<0||
   !hash(scope.requestHash)||!hash(scope.responseHash)||requests.has(scope.requestHash)||
   !Number.isFinite(timestamp(scope.observedAt))||!(indiaMonth(scope.observedAt)>month)||
   !text(filters?.stateCode)||!text(filters?.rtoCode)||
   filters.targetMonth!==month||filters.calendarType!=="3"||filters.timePeriod!=="0"||filters.archiveScope!=="ACTIVE_ONLY"||
   !sameLabels(filters.vehicleCategories,category.vehicleCategories)||!sameLabels(filters.vehicleClasses,category.vehicleClasses)||!sameLabels(filters.fuels,fuel))return null;
  if(Object.hasOwn(scope,"validation")){
   const v=scope.validation,m=v?.mapping;
   if(v?.contract!=="public-registration-mtd-v1"||v.targetMonth!==month||v.calendarType!=="3"||v.timePeriod!=="0"||
    v.monthToDateTotal!==scope.total||v.requestHash!==scope.requestHash||v.responseHash!==scope.responseHash||
    timestamp(v.observedAt)!==timestamp(scope.observedAt)||m?.state!==member.state||m?.rto!==member.rto||
    m?.stateCode!==filters.stateCode||m?.rtoCode!==filters.rtoCode||!hash(m?.catalogHash)||
    (scope.total===0&&v.zeroConfirmed!==true))return null;
   receipts++;
  }
  keys.add(key);requests.add(scope.requestHash);locations.add(JSON.stringify([filters.stateCode,filters.rtoCode]));
  times.push(timestamp(scope.observedAt));
  if(scope.fuelGroup==="EV")ev+=scope.total;else ice+=scope.total;
 }
 if(keys.size!==6||requests.size!==6||locations.size!==1||!Number.isSafeInteger(ev+ice)||ev!==expectedEv||ice!==expectedIce||
  Math.max(...times)!==timestamp(row.observed_at))return null;
 return {totals:{ev,ice,total:ev+ice},identity:[...locations][0],
  observedAt:new Date(timestamp(row.observed_at)).toISOString(),receiptKind:receipts===6?"full_receipts":"saved_scope_summaries"};
}
