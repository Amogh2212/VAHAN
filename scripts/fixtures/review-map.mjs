// Standalone preview only. A minimal derivative of previously verified public
// state aggregates may be supplied with the private bundle (never raw receipts).
import { mapStateTrendFilters } from '../../lib/map-state-trend.mjs';
import { requestedMapMonths } from '../../lib/map-evidence.mjs';
const states = [
 'Andaman and Nicobar Islands','Andhra Pradesh','Arunachal Pradesh','Assam','Bihar','Chandigarh','Chhattisgarh',
 'Dadra and Nagar Haveli','Delhi','Goa','Gujarat','Haryana','Himachal Pradesh','Jammu & Kashmir','Jharkhand',
 'Karnataka','Kerala','Ladakh','Lakshadweep','Madhya Pradesh','Maharashtra','Manipur','Meghalaya','Mizoram',
 'Nagaland','Odisha','Puducherry','Punjab','Rajasthan','Sikkim','Tamil Nadu','Telangana','Tripura',
 'Uttar Pradesh','Uttarakhand','West Bengal',
];
const monthPattern=/^20\d{2}-(0[1-9]|1[0-2])$/;
const validCount=n=>Number.isSafeInteger(n)&&n>=0;
const validTimestamp=v=>typeof v==='string'&&v.endsWith('Z')&&Number.isFinite(Date.parse(v));
const source='VAHAN Public Dashboard (verified captured state aggregates)';
export function validateReviewMapData(input) {
 if(!input||input.version!==1||input.source!==source||!(/^[a-f0-9]{64}$/).test(input.sourceSnapshotSha256??'')||
    !Array.isArray(input.editions)||!input.editions.length||input.editions.length>24)throw Error('Invalid private Map snapshot.');
 const editions=new Map();
 for(const item of input.editions){
  if(!monthPattern.test(item.month??'')||editions.has(item.month)||!validTimestamp(item.observedFrom)||
     !validTimestamp(item.observedAt)||Date.parse(item.observedFrom)>Date.parse(item.observedAt)||
     !Array.isArray(item.states)||item.states.length!==states.length||!validCount(item.nationalTotal)||!validCount(item.nationalEV))throw Error('Invalid review period or observation window.');
  const rows=new Map();
  for(const row of item.states){
   if(!states.includes(row.state)||rows.has(row.state)||!validCount(row.total)||!validCount(row.evTotal)||row.evTotal>row.total)throw Error('Incomplete or invalid state aggregate.');
   rows.set(row.state,{state:row.state,total:row.total,evTotal:row.evTotal});
  }
  if([...rows.values()].reduce((sum,row)=>sum+row.total,0)!==item.nationalTotal||
     [...rows.values()].reduce((sum,row)=>sum+row.evTotal,0)!==item.nationalEV)throw Error('State sums do not match the captured national aggregate.');
  editions.set(item.month,{rows,observedFrom:item.observedFrom,observedAt:item.observedAt});
 }
 return {source,editions,latest:[...editions.keys()].sort().at(-1)};
}
function scopeFrom(params) {
 if([...params.keys()].some(key=>!['query','from','to','dateSource'].includes(key))||['query','from','to'].some(key=>params.getAll(key).length!==1))return null;
 if(params.getAll('dateSource').length>1||(params.has('dateSource')&&params.get('dateSource')!=='controls'))return null;
 const query=params.get('query')?.trim()??'';
 const from=params.get('from'),to=params.get('to');
 if(!monthPattern.test(from??'')||!monthPattern.test(to??'')||from>to||params.get('vehicleSegment')||params.get('compare'))return null;
 // Match only the exact no-vehicle/no-fuel scope. Date selection belongs to
 // from/to controls. Reject query text containing contradictory periods.
 const isEV=/^EV share across (?:all states|India)$/i.test(query);
 const evRegistrations=/^(?:battery )?EV registrations across (?:all states|India)$/i.test(query);
 const isRegistrations=/^(?:matching registrations|vehicle registrations across India)$/i.test(query);
 if(!isEV&&!isRegistrations&&!evRegistrations)return null;
 return {metric:isEV?'ev_share':'registrations',from,to,...(evRegistrations?{fuelSegment:'EV',fuelType:null,fuelFilters:['ELECTRIC(BOV)','PURE EV'],selectedFuelTypes:['ELECTRIC(BOV)','PURE EV']}:{} )};
}
export function reviewMapResponse(review,params) {
 const filters=scopeFrom(params);
 if(!filters)return {status:400,data:{error:'Private Map review supports all-vehicle EV share, matching registrations, or combined battery-EV registrations for captured months only. No other fuel split, prior-year or vehicle-specific data is included.'}};
 const months=requestedMapMonths(filters.from,filters.to);
 if(!months.length||months.some(m=>!review.editions.has(m)))return {status:400,data:{error:'That period is not in the captured private Map snapshot.'}};
 const selected=months.map(m=>review.editions.get(m));
 const rows=states.map(state=>{
  const total=selected.reduce((sum,edition)=>sum+edition.rows.get(state).total,0);
  const evTotal=selected.reduce((sum,edition)=>sum+edition.rows.get(state).evTotal,0);
  if(filters.metric==='registrations')return {state,total:filters.fuelSegment==='EV'?evTotal:total,evTotal:filters.fuelSegment==='EV'?evTotal:null,evShare:null,status:'complete',registrationEvidence:true,rowCount:months.length,rtoCount:null,missingMonths:[]};
  return {state,total,evTotal,evShare:total>0?evTotal/total:null,status:'complete',rowCount:months.length*3,rtoCount:null,missingMonths:[]};
 });
 const observedFrom=selected.map(x=>x.observedFrom).sort()[0],observedAt=selected.map(x=>x.observedAt).sort().at(-1);
 return {status:200,data:{states:rows,filters,coverage:{availableStates:rows.length,totalStates:states.length,rowCount:rows.reduce((sum,row)=>sum+row.rowCount,0),
   latestMonth:filters.to,observationWindow:{from:observedFrom,to:observedAt,completeStates:rows.length,totalStates:states.length}},
   freshness:{source:review.source,lastFetchedAt:observedFrom,latestMonth:filters.to}}};
}

const scopeFields=['state','rto','from','to','fuelSegment'];
const inactiveDimensions=['selectedVehicleGroups','selectedVehicleClasses','selectedVehicleCategories','selectedNorms','excludedFuelTypes','excludedVehicleClasses','excludedVehicleCategories','excludedNorms'];
// Support the two equivalent battery-EV scopes emitted by the filter editor
// and share links. A single fuel label is not sufficient evidence for combined EV.
export function normalizeReviewAggregateScope(scope){
 if(!scope||typeof scope!=='object'||Array.isArray(scope)||
    Object.keys(scope).some(key=>![...scopeFields,...inactiveDimensions,'selectedFuelTypes'].includes(key))||
    inactiveDimensions.some(key=>key in scope&&(!Array.isArray(scope[key])||scope[key].length))||
    scope.rto!=null||(scope.state!=null&&!states.includes(scope.state))||
    !monthPattern.test(scope.from??'')||!monthPattern.test(scope.to??'')||scope.from>scope.to)return null;
 const fuelSegment=scope.fuelSegment??null,fuelLabels=scope.selectedFuelTypes??[];
 if((fuelSegment!==null&&fuelSegment!=='EV')||!Array.isArray(fuelLabels))return null;
 const combinedLabels=fuelLabels.length===2&&fuelLabels.includes('ELECTRIC(BOV)')&&fuelLabels.includes('PURE EV');
 if(fuelLabels.length&&!combinedLabels)return null;
 return {state:scope.state??null,rto:null,from:scope.from,to:scope.to,fuelSegment:fuelSegment==='EV'||combinedLabels?'EV':null};
}

const publishedNational={ '2026-10':{total:3216119,ev:359227}, '2026-11':{total:4206971,ev:348333} };
export function reviewNationalRegistrationResponse(input){
 const scope=normalizeReviewAggregateScope(input);
 if(!scope||scope.state!==null||scope.from!==scope.to||!Object.hasOwn(publishedNational,scope.from))return null;
 const month=scope.from,counts=publishedNational[month],isEV=scope.fuelSegment==='EV';
 const total=isEV?counts.ev:counts.total;
 return {filters:{...scope,selectedFuelTypes:isEV?['ELECTRIC(BOV)','PURE EV']:[]},dataStatus:'complete',
   summary:{total,monthlyAverage:total,peakMonth:month,peakMonthCount:total},rows:[],trend:[{month,count:total}],fuelBreakdown:[],
   freshness:{source:'Published VAHAN report · December 29 verification, offline reproduction',latestMonth:month},
   warnings:['Historical published aggregate only. Detailed fuel rows and live refresh are disabled in this review.'],persistenceStatus:'fixture',liveRefresh:null,scraper:{autoTriggered:false,failedRuns:[]}};
}
export function exactNationalReviewQuery(query){
 if(typeof query!=='string')return null;
 const match=/^((?:EV|Vehicle) registrations) across India in (October|November) 2026$/i.exec(query);
 if(!match)return null;
 const month=match[2].toLowerCase()==='october'?'2026-10':'2026-11';
 return {state:null,rto:null,from:month,to:month,fuelSegment:/^EV/i.test(match[1])?'EV':null};
}

export function reviewStateRegistrationResponse(review,input) {
 const scope=normalizeReviewAggregateScope(input);
 if(!scope||scope.state===null)return null;
 const params=new URLSearchParams({query:scope.fuelSegment==="EV"?"EV registrations across all states":"matching registrations",from:scope.from??"",to:scope.to??""});
 const result=reviewMapResponse(review,params);
 if(result.status!==200)return null;
 const item=result.data.states.find(row=>row.state===scope.state);
 if(!item)return null;
 const months=requestedMapMonths(scope.from,scope.to);
 const countKey=scope.fuelSegment==='EV'?'evTotal':'total';
 const trend=months.map(month=>({month,count:review.editions.get(month).rows.get(scope.state)[countKey]}));
 const peak=trend.reduce((best,row)=>row.count>best.count?row:best);
 return {filters:{...scope,selectedFuelTypes:scope.fuelSegment==="EV"?["ELECTRIC(BOV)","PURE EV"]:[],aiProvider:"Filter editor"},dataStatus:"complete",summary:{total:item[countKey],
   monthlyAverage:item[countKey]/months.length,peakMonth:peak.month,peakMonthCount:peak.count},rows:[],trend,fuelBreakdown:[],
   freshness:{...result.data.freshness,source:review.source+" · private December 31 review"},
   warnings:["Captured state aggregate only. It uses the December 31 observation window, which can differ from published report figures. No live source fetch, individual fuel rows or RTO-level details."],
   persistenceStatus:"fixture",liveRefresh:null,scraper:{autoTriggered:false,failedRuns:[]}};
}

// The offline review accepts only exact state questions with a single month
// or an explicit, contiguous month range. Never fuzzy or model parse here.
const monthNames=['january','february','march','april','may','june','july','august','september','october','november','december'];
const monthWords=monthNames.join('|');
const singleQuery=new RegExp('^(Vehicle|EV) registrations in (.+) in ('+monthWords+') (20\\d{2})$','i');
const rangeQuery=new RegExp('^(Vehicle|EV) registrations in (.+) from ('+monthWords+')(?: (20\\d{2}))? to ('+monthWords+') (20\\d{2})$','i');
const monthFor=(name,year)=>year+'-'+String(monthNames.indexOf(name.toLowerCase())+1).padStart(2,'0');
export function exactStateReviewQuery(query){
 if(typeof query!=='string')return null;
 const single=singleQuery.exec(query),range=rangeQuery.exec(query);
 if(!single&&!range)return null;
 const [,subject,place]=single??range;
 const canonical=place.toLowerCase()==='jammu and kashmir'?'Jammu & Kashmir':states.find(s=>s.toLowerCase()===place.toLowerCase());
 if(!canonical)return null;
 const from=single?monthFor(single[3],single[4]):monthFor(range[3],range[4]??range[6]);
 const to=single?from:monthFor(range[5],range[6]);
 if(from>to)return null;
 return {state:canonical,rto:null,from,to,fuelSegment:subject.toLowerCase()==='ev'?'EV':null};
}

// Reproduce the production 12-month window, explicitly marking periods
// absent from the verified capture as missing (never zero).
export function reviewStateTrendResponse(review,state,params){
 const filters=scopeFrom(params);
 if(!states.includes(state)||filters?.metric!=='ev_share'||reviewMapResponse(review,params).status!==200)
  return {status:400,data:{error:'Trend unavailable for this captured scope.'}};
 const [year,month]=review.latest.split('-').map(Number);
 const afterLatest=new Date(Date.UTC(year,month,1)).toISOString().slice(0,7);
 const bounds=mapStateTrendFilters(filters,afterLatest);
 if(!bounds)return {status:400,data:{error:'Trend unavailable for this captured scope.'}};
 const months=requestedMapMonths(bounds.from,bounds.to).map(month=>{
  const row=review.editions.get(month)?.rows.get(state);
  if(!row)return {month,status:'missing',evShare:null,evTotal:null,total:null};
  return {month,status:row.total===0?'no_registrations':'complete',evShare:row.total>0?row.evTotal/row.total:null,evTotal:row.evTotal,total:row.total};
 });
 return {status:200,data:{state,from:bounds.from,to:bounds.to,months,filters:{...bounds,state}}};
}
