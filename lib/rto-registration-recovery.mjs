import { fetchPublicRtoRegistrationSegment, PUBLIC_MONTHLY_MAKER_UNAVAILABLE_REASON } from "./public-dashboard-client.mjs";
import { PUBLIC_REGISTRATION_SCOPE_CONTRACT } from "./public-dashboard-scope.mjs";
import { RTO_DAILY_FUEL_FILTERS as groups, RTO_DAILY_CATEGORY_FILTERS } from "./rto-registration-scopes.mjs";
import { proveZero, ZERO_PROOF_METHOD } from "./public-registration-zero.mjs";
const fuels=["EV","ICE"];
// Read-only, bounded recovery. Production writes remain in the caller after validation.
export async function fetchRegistrationCategory({state,rto,targetMonth,vehicleCategory,beforeRequest,fetchImpl,timeoutMs,fetchSegment=fetchPublicRtoRegistrationSegment}={}){
 const category=RTO_DAILY_CATEGORY_FILTERS[vehicleCategory];if(!category)throw Error("Unknown registration category");
 const read=async(fuelValues)=>{
  let receipt;
  try{const segment=await fetchSegment({state,rto,targetMonth,...category,fuels:fuelValues,beforeRequest,fetchImpl,timeoutMs,captureMonthlyReceipt:r=>{receipt=r;}});
   return {segment,receipt};
  }catch(error){return {error:error.message,receipt,sparse:error.message===`Public Dashboard returned no explicit monthly registration value for ${targetMonth}; missing evidence is not zero.`&&Boolean(receipt)};}
 };
 const result={};
 for(const k of fuels)result[k]=await read(groups[k]);
 const missing=fuels.filter(k=>!result[k].segment);
 if(!missing.length||missing.some(k=>!result[k].sparse))return result;
 const initial=result;
 const union=[...groups.EV,...groups.ICE];
 const before=await read(union);
 if(!before.segment||!before.receipt)return initial;
 const observed={};
 for(const k of fuels)observed[k]=await read(groups[k]);
 // A directly explicit response can be retained without reconciliation.
 for(const k of missing)if(observed[k].segment)result[k]=observed[k];
 const still=fuels.filter(k=>!observed[k].segment);
 if(!still.length)return observed;
 if(still.some(k=>!observed[k].sparse))return result;
 const after=await read(union);
 if(!after.segment||!after.receipt)return result;
 const p=proveZero({expected:{...before.segment.filters,mapping:before.segment.validation.mapping},groups,missing:still,unionBefore:before.receipt,unionAfter:after.receipt,segments:Object.fromEntries(fuels.map(k=>[k,observed[k].receipt]))});
 if(!p)return result;
 for(const k of still){
  const rec=observed[k].receipt;
  const v={contract:PUBLIC_REGISTRATION_SCOPE_CONTRACT,mapping:rec.mapping,monthToDateTotal:0,sourceRowCount:0,timePeriod:"0",calendarType:"3",targetMonth,zeroConfirmed:true,zeroSource:ZERO_PROOF_METHOD,zeroProof:p,requestHash:rec.requestHash,responseHash:rec.responseHash,observedAt:rec.observedAt};
  observed[k]={segment:{total:0,makerRows:[],makers:[],topFiveTotal:null,otherUntracked:null,explicitZero:false,scrapedAt:rec.observedAt,source:"vahan-public-dashboard",metricKind:"registration_month_to_date",validation:v,filters:{...before.segment.filters,fuels:[...groups[k]]},freshness:{observedAt:rec.observedAt,sourceReportedAt:null,status:"unconfirmed",reason:"Stable official combined fuel total confirms zero residual for this exact scope; no upstream refresh timestamp available."},oem:{status:"unavailable",reason:PUBLIC_MONTHLY_MAKER_UNAVAILABLE_REASON,makers:[],topFiveTotal:null,otherUntracked:null}}};
 }
 return observed;
}
