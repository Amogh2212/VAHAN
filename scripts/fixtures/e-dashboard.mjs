import { isRtoCalendarDemoPage, rtoCalendarDemoResponse } from "./review-rto-period.mjs";
// Isolated UI review: static assets and labelled fixtures only. No app server or database.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { buildDashboardComparisons } from '../../lib/dashboard-comparisons.mjs';
import {validateReviewMapData,reviewMapResponse,reviewStateRegistrationResponse,exactStateReviewQuery,reviewStateTrendResponse,reviewNationalRegistrationResponse,exactNationalReviewQuery} from './review-map.mjs';
import {reviewGuide} from './review-guide.mjs';
import {createReliabilityReview} from './review-reliability.mjs';
import { comparisonFixture, comparisonFixtureNow, comparisonFixtureRows, comparisonQuery, comparisonPriorFixture, comparisonPriorQuery } from './dashboard-comparison-data.mjs';
const root=path.resolve('public');
const counts=[173348,148091,152806,173552,160256,135274,140476,137112,138070,259252,268441,164751];
const fuelNames=['PETROL','ELECTRIC(BOV)','PURE EV','PETROL(E20)','CNG ONLY','ETHANOL(E100)'];
const fuels=[1774110,128983,81190,59072,8022,52];
let remaining=[...fuels],remainingTotal=2051429;
const rows=counts.flatMap((total,i)=>{
  let available=total;
  const values=remaining.map((count,j)=>j===5 ? available : Math.min(available,Math.floor(count*total/remainingTotal)));
  // Use a proportional allocation that preserves both monthly and annual margins.
  available=total;
  for(let j=0;j<5;j++){values[j]=Math.min(available,remaining[j],Math.floor(remaining[j]*total/remainingTotal));available-=values[j];}
  values[5]=Math.min(available,remaining[5]);available-=values[5];
  for(let j=0;available && j<6;j++){const n=Math.min(available,remaining[j]-values[j]);values[j]+=n;available-=n;}
  remainingTotal-=total;remaining=remaining.map((n,j)=>n-values[j]);
  return values.map((count,j)=>({year:2024,month:i+1,state:'Maharashtra',rto:'All Vahan4 Running Office',fuel_type:fuelNames[j],fuel_segment:j===1||j===2?'EV':'ICE',vehicle_count:count,fuel_filter:'ALL',vehicle_category_filter:'TWO WHEELER(NT)',norms_filter:'ALL',vehicle_class_filter:'ALL',scraped_at:'2024-12-31T00:00:00Z',source_url:'https://vahan.parivahan.gov.in/'}));
});
export const fixture={filters:{state:'Maharashtra',rto:'All Vahan4 Running Office',from:'2024-01',to:'2024-12',selectedVehicleGroups:[],selectedVehicleCategories:['TWO WHEELER(NT)','TWO WHEELER(T)']},dataStatus:'complete',summary:{total:2051429,monthlyAverage:2051429/12,peakMonth:'2024-11',peakMonthCount:268441},rows,trend:counts.map((count,i)=>({month:`2024-${String(i+1).padStart(2,'0')}`,count})),fuelBreakdown:fuelNames.map((fuelType,i)=>({fuelType,count:fuels[i]})),freshness:{source:'Design review fixture · historical screenshot, not live data',latestMonth:'2024-12'},warnings:[],scraper:{autoTriggered:false,failedRuns:[]},persistenceStatus:'fixture',liveRefresh:null};
export const metadata={states:['Maharashtra','Uttar Pradesh','Delhi'],fuelTypes:fuelNames,vehicleGroups:['TWO WHEELER','THREE WHEELER'],vehicleCategories:['TWO WHEELER(NT)','TWO WHEELER(T)','LIGHT MOTOR VEHICLE','LIGHT PASSENGER VEHICLE'],vehicleClasses:['MOTOR CAR','MOTOR CYCLE/SCOOTER'],norms:['BHARAT STAGE VI']};
const noidaFixtures = [comparisonFixture, comparisonPriorFixture];
const fullSegmentTotals = [[42000,70000,5000,3000],[20000,73000,4000,3000]];
const normalizedMonth = ({year,month}) => `${year}-${String(month).padStart(2,"0")}`;
function noidaSlice(scope) {
  if (!scope) return null;
  const item = noidaFixtures.find(item=>scope.state===item.filters.state && scope.rto===item.filters.rto
    && scope.from>=item.filters.from && scope.to<=item.filters.to && scope.from<=scope.to);
  if (!item || Object.entries(scope).some(([key,value])=>!["state","rto","from","to"].includes(key)
    && value != null && !(Array.isArray(value) && !value.length))) return null;
  const trend = item.trend.filter(row=>row.month>=scope.from && row.month<=scope.to);
  if (!trend.length || trend[0].month!==scope.from || trend.at(-1).month!==scope.to) return null;
  const total = trend.reduce((sum,row)=>sum+row.count,0);
  const peak = trend.reduce((best,row)=>row.count>best.count ? row : best);
  let remaining=total;
  const fuelBreakdown=item.fuelBreakdown.map(({fuelType,count},i)=>{
    const n=i===item.fuelBreakdown.length-1?remaining:Math.floor(total*count/item.summary.total);
    remaining-=n;
    return {fuelType,count:n};
  });
  return {...item, filters:{...item.filters,from:scope.from,to:scope.to},
    trend, rows:item.rows.filter(row=>normalizedMonth(row)>=scope.from && normalizedMonth(row)<=scope.to),
    summary:{total,monthlyAverage:total/trend.length,peakMonth:peak.month,peakMonthCount:peak.count},fuelBreakdown,
  };
}
// Exact text created by the builder for the explicitly labelled Noida
// fixture. No other RTO, vehicle/fuel scope or uncaptured year is accepted.
function exactNoidaBuilderScope(query){
 const months=['January','February','March','April','May','June','July','August','September','October','November','December'];
 if(typeof query!=='string')return null;
 const match=query.match(/^Vehicle registrations in UP16 RTO in Uttar Pradesh (?:(?:in ([A-Za-z]+))|(?:from ([A-Za-z]+) to ([A-Za-z]+))) (202[34])$/);
 if(!match)return null;
 const [,,start,end,year]=match;
 const a=months.indexOf(match[1]??start)+1,b=months.indexOf(match[1]??end)+1;
 if(a<1||b<a)return null;
 return {state:'Uttar Pradesh',rto:comparisonFixture.filters.rto,from:year+'-'+String(a).padStart(2,'0'),to:year+'-'+String(b).padStart(2,'0')};
}
function fixtureSegmentCounts(scope, expectedTotal) {
  const slice=noidaSlice(scope);
  if (!slice || slice.summary.total!==expectedTotal) return null;
  const index=noidaFixtures.findIndex(item=>scope.from>=item.filters.from && scope.to<=item.filters.to);
  const full=noidaFixtures[index], group=fullSegmentTotals[index];
  const before=full.trend.filter(row=>row.month<scope.from).reduce((sum,row)=>sum+row.count,0);
  const after=before+expectedTotal;
  const parts=group.slice(0,-1).map(n=>Math.floor(after*n/full.summary.total)-Math.floor(before*n/full.summary.total));
  return [...parts,expectedTotal-parts.reduce((sum,n)=>sum+n,0)];
}
export function createFixtureServer({reviewMode=false,reviewMapData=null,reviewRevision=null}={}) {
const reviewMap=reviewMode&&reviewMapData?validateReviewMapData(reviewMapData):null;
const reliability=reviewMode?createReliabilityReview():null;
let requests=[];
return http.createServer(async(req,res)=>{
 if(reviewMode){
   // Loopback binding alone is not a defence against a malicious hostname
   // resolving to localhost. Never serve review data under another origin.
   const port=req.socket.localPort;
   const allowedHosts=new Set(['127.0.0.1:'+port,'localhost:'+port]);
   res.setHeader('Cache-Control','no-store');
   res.setHeader('X-Content-Type-Options','nosniff');
   res.setHeader('X-Frame-Options','DENY');
   res.setHeader('Referrer-Policy','same-origin');
   const host=req.headers.host;
   if(!allowedHosts.has(host)||!req.url?.startsWith('/')||req.url.startsWith('//')||
      (req.headers.origin&&req.headers.origin!=='http://'+host)){
     res.writeHead(403).end();return;
   }
 }
 const url=new URL(req.url,'http://localhost');let data,status=200;
 // Fictional calendar routes exist exclusively inside an explicitly opened
 // private review page; actual captured readiness remains separate.
 let demoReferrer=false;
 if(reviewMode&&req.headers.referer){
   try{const ref=new URL(req.headers.referer);demoReferrer=ref.origin==="http://"+req.headers.host&&isRtoCalendarDemoPage(ref);}catch{}
 }
 if(demoReferrer){
   const demo=rtoCalendarDemoResponse(url,req.method);
   if(demo){res.writeHead(demo.status,{"content-type":"application/json","cache-control":"no-store"});res.end(JSON.stringify(demo.data));return;}
 }
 if(url.pathname==='/__review-guide'){
   if(!reviewMode||req.method!=='GET'){res.writeHead(reviewMode?405:404).end();return;}
   res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store','content-security-policy':"default-src 'self'; connect-src 'self'; script-src 'none'; frame-ancestors 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'"});
   res.end(reviewGuide({revision:reviewRevision,hasMap:Boolean(reviewMap),hasSeptember:reviewMap?.editions.has('2026-09')}));return;
 }

 if(url.pathname==='/api/query'){
   if(reviewMode&&req.method!=='POST'){res.writeHead(405).end();return;}
   const maxBody=16*1024;
   if(reviewMode&&Number(req.headers['content-length'])>maxBody){res.writeHead(413).end();req.resume();return;}
   let text='',received=0;
   for await(const part of req.iterator({destroyOnReturn:false})){
     received+=Buffer.byteLength(part);
     if(reviewMode&&received>maxBody){res.writeHead(413).end();req.resume();return;}
     text+=part;
   }
   let body;
   try{body=JSON.parse(text);}catch{res.writeHead(400,{'content-type':'application/json'});res.end(JSON.stringify({error:'Invalid JSON query.'}));return;}
   if(!body||typeof body!=='object'||Array.isArray(body)||(reviewMode&&(('query' in body)===('filters' in body)))){
     res.writeHead(400,{'content-type':'application/json'});res.end(JSON.stringify({error:'Use exactly one query or structured scope.'}));return;
   }
   requests.push(body);
   if(reviewMode&&requests.length>256)requests=requests.slice(-256);
   const exactDemoScope = (scope) => body.filters && Object.entries(scope).every(([key, value]) => body.filters[key] === value)
     && Object.entries(body.filters).every(([key, value]) => key in scope || value == null || (Array.isArray(value) && !value.length));
   const demoCurrent = body.query === comparisonQuery || exactDemoScope(comparisonFixture.filters);
   const demoPrevious = body.query === comparisonPriorQuery || exactDemoScope(comparisonPriorFixture.filters);
   const narrowed=noidaSlice(body.filters ?? (body.query==="Vehicle registrations in Noida from January to November 2023"
     ? {...comparisonPriorFixture.filters,to:"2023-11"} : exactNoidaBuilderScope(body.query)));
   // The downloadable review uses only exact, explicitly labelled fixtures or
   // the already-published national aggregate. Never return a different scope
   // as if it answered an arbitrary offline question.
   if(reviewMode){
     const demonstration=reliability.request(body.query);
     if(demonstration){res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(demonstration));return;}
     if(reviewMap){
       const scope=body.filters??exactStateReviewQuery(body.query);
       const aggregate=reviewStateRegistrationResponse(reviewMap,scope);
       if(aggregate){res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(aggregate));return;}
     }
     const national=reviewNationalRegistrationResponse(body.filters??exactNationalReviewQuery(body.query));
     if(national){res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(national));return;}
     if(body.filters){
       const allowed=['state','rto','from','to','fuelSegment','selectedVehicleGroups','selectedVehicleClasses','selectedVehicleCategories','selectedFuelTypes','selectedNorms','excludedFuelTypes','excludedVehicleClasses','excludedVehicleCategories','excludedNorms'];
       const invalidDemoFilter=Object.entries(body.filters).some(([key,value])=>!allowed.includes(key)||
          (!['state','rto','from','to','fuelSegment'].includes(key)&&(!Array.isArray(value)||value.length))||
          (key==='fuelSegment'&&value!=null));
       if(invalidDemoFilter){
         res.writeHead(422,{'content-type':'application/json'});res.end(JSON.stringify({error:'Offline review: no matching saved example for this filter scope.'}));return;
       }
     }
     const demoMaharashtra = /^two[- ]wheeler registrations in Maharashtra in 2024$/i.test(body.query??'');
     if(!demoCurrent&&!demoPrevious&&!narrowed&&!demoMaharashtra){
       res.writeHead(422,{'content-type':'application/json'});res.end(JSON.stringify({error:'Offline review: no matching saved example for this query. Try the report links or vehicle registrations in Noida in 2024.'}));return;
     }
   }
   data=structuredClone(demoCurrent ? comparisonFixture : demoPrevious ? comparisonPriorFixture : narrowed ?? fixture);
   if (body.includeComparisons === true && demoCurrent) {
     data.comparisons = await buildDashboardComparisons(data, comparisonFixtureRows, { now: comparisonFixtureNow });
   }
   if(body.filters && !demoCurrent && !demoPrevious && !narrowed){data.filters={...body.filters,aiProvider:'Filter editor'};data.warnings=['Fixture preview: chart values illustrate layout and do not change with selected scope.'];}
   if(body.query?.includes('missing')){data.dataStatus='missing';data.rows=[];data.trend=[];data.fuelBreakdown=[];data.summary={total:0,monthlyAverage:0};}
   if(body.query?.includes('failed')){status=503;data={error:'Fixture: source unavailable. Try again later.'};}
   if(body.query?.includes('slow'))await new Promise(r=>setTimeout(r,1400));
 }else if(reviewMode&&url.pathname.startsWith('/api/query-refresh/')){
   if(req.method!=='GET'){status=405;data={error:'Read-only simulated job status.'};}
   else{
     const result=reliability.poll(url.pathname.slice('/api/query-refresh/'.length));status=result.status;data=result.data;
   }
 }else if(url.pathname==='/api/compare/maker-search' && req.method==='GET'){
   const q=url.searchParams.get('q')?.trim().toLowerCase() ?? '';
   requests.push({makerSearch:q});
   data={makers:['BMW INDIA PVT LTD','MARUTI SUZUKI INDIA LTD'].filter(name=>q.length>=2 && name.toLowerCase().includes(q))};
 }else if(url.pathname==='/api/compare/makers' && req.method==='POST'){
   let text='';for await(const part of req)text+=part;
   const body=JSON.parse(text);requests.push({makerComparison:body});
   data={maker:body.maker,sides:(body.sides ?? []).map(({scope,total})=>{
     if (!noidaSlice(scope)) return {status:'unavailable',count:null,share:null};
     const rates=body.maker==='BMW INDIA PVT LTD'?[.004,.003]:[.12,.13];
     const count=Math.round(total*rates[scope.from.startsWith('2024')?0:1]);
     return {status:'ready',count,share:total>0?count/total*100:null};
   })};
 }else if(url.pathname==='/api/compare/segment-drivers' && req.method==='POST'){
   let text='';for await(const part of req)text+=part;
   const body=JSON.parse(text);requests.push({segmentDrivers:body.sides});
   const picks=Array.isArray(body.sides)&&body.sides.length===2
     ? body.sides.map(side=>fixtureSegmentCounts(side?.scope,side?.total)) : [];
   data=picks.length===2 && picks.every(Boolean) ? {
     status:'ready',basis:'fixture',rows:['4-wheelers (light)','2-wheelers','3-wheelers','Other'].map((label,i)=>({
       label,a:picks[0][i],b:picks[1][i],
     })),
   } : {status:'unavailable',reason:'no-matching-saved-split'};
 }else if(url.pathname==='/api/metadata/query-filters') data=reviewMap?{...metadata,states:[...reviewMap.editions.get(reviewMap.latest).rows.keys()]}:metadata;
 else if(url.pathname==='/api/metadata/rtos')data=reviewMode?{rtos:url.searchParams.get('state')==='Uttar Pradesh'?['Noida - UP16']:[],catalogScope:'review-fixture'}:{rtos:url.searchParams.get('state')==='Uttar Pradesh'?['NOIDA - UP16']:['PUNE - MH12','MUMBAI CENTRAL - MH01']};
 else if(url.pathname==='/api/me')data={user:null};
 else if(url.pathname==='/api/rto-daily/coverage')data={enabled:true,cycle:null,summary:{},cohortSize:100};
 else if(url.pathname==='/api/rto-daily/search')data={matches:[{state:'Uttar Pradesh',rto:'NOIDA - UP16'}]};
 else if(url.pathname==='/api/rto-daily/status')data={state:'Uttar Pradesh',rto:'NOIDA - UP16',status:{lastSnapshotDate:'2024-12-31',pinned:false,job:null}};
 else if(url.pathname==='/api/rto-daily/trend')data={rows:[{snapshotDate:'2024-12-29',targetMonth:'2024-12',vehicleCount:150,dailyDelta:null,qualityStatus:'verified fixture'},{snapshotDate:'2024-12-30',targetMonth:'2024-12',vehicleCount:162,dailyDelta:12,qualityStatus:'verified fixture'},{snapshotDate:'2024-12-31',targetMonth:'2024-12',vehicleCount:177,dailyDelta:15,qualityStatus:'verified fixture'}]};
 else if(url.pathname==='/api/rto-reports/readiness')data=reviewMode?{run:{snapshotDate:'2027-01-01',completedAt:'2027-01-01T16:48:28Z'},expectedRtos:100,completeRtos:2,previousDayEligibleRtos:97,collectionEligible:false,dailyRegistrationEligible:false,currentCycleEvidence:[],reason:'collection_incomplete'}:{ready:false,expectedRtos:100,completedRtos:0,reasons:['Fixture: no completed collection cycle.']};
 else if(url.pathname==='/api/rto-reports/batches')data={batches:[]};
 else if(url.pathname==='/api/rto-insights/coverage')data={summary:{},warnings:[],sources:[]};
 else if(url.pathname==='/api/rto-insights/summary')data={rows:[],summary:{},warnings:[]};
 else if(reviewMode&&url.pathname.startsWith('/api/map')){
   if(req.method!=='GET'){status=403;data={error:'Offline review never starts source collection.'};}
   else if(!reviewMap){status=503;data={error:'No captured Map snapshot was included in this private bundle.'};}
   else if(url.pathname==='/api/map/summary'){
     const result=reviewMapResponse(reviewMap,url.searchParams);status=result.status;data=result.data;
   }else if(/^\/api\/map\/state\/[^/]+\/rtos$/.test(url.pathname)){
     const result=reviewMapResponse(reviewMap,url.searchParams);status=result.status;
     if(status!==200)data=result.data;
     else{
       const name=decodeURIComponent(url.pathname.split('/')[4]),state=result.data.states.find(row=>row.state===name);
       if(!state){status=404;data={error:'State unavailable in this captured snapshot.'};}
       else data={state,rtos:[],rtoEvidenceStatus:'not_included',filters:result.data.filters};
     }
   }else if(/^\/api\/map\/state\/[^/]+\/trend$/.test(url.pathname)){
     const result=reviewStateTrendResponse(reviewMap,decodeURIComponent(url.pathname.split('/')[4]),url.searchParams);
     status=result.status;data=result.data;
   }else{status=422;data={error:'RTO and unsupported filtered details are outside this captured aggregate review.'};}
 }
 else if(url.pathname.startsWith('/api/map'))data={states:[],summary:{total:0,ev:0,evShare:0},filters:{from:'2024-01',to:'2024-12'},freshness:fixture.freshness,coverage:{availableStates:0,totalStates:36,rowCount:0,latestMonth:null},warnings:[]};
 else if(reviewMode&&url.pathname==='/__review-snapshots'){
   if(req.method!=='GET'){status=405;data={error:'Read-only review.'};}
   else if(!reviewMap){status=503;data={error:'No captured Map snapshot included.'};}
   else data={kind:'captured-aggregates',editions:[...reviewMap.editions.entries()].map(([month,item])=>({month,
     total:[...item.rows.values()].reduce((sum,row)=>sum+row.total,0),
     ev:[...item.rows.values()].reduce((sum,row)=>sum+row.evTotal,0),
     from:item.observedFrom,to:item.observedAt,states:item.rows.size}))};
 }
 else if(url.pathname==='/__requests')data=requests;
 else if(url.pathname.startsWith('/api/')){status=503;data={error:'Fixture: no saved data for this view.'};}
 if(data!==undefined){res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(data));return;}
 const filename=path.resolve(root,'.'+(url.pathname==='/'?'/index.html':url.pathname));
 if(!filename.startsWith(root+path.sep)){res.writeHead(403).end();return;}
 try{
 if(reviewMode){
   const canonicalRoot=await fs.realpath(root);
   if((await fs.realpath(filename))!==path.join(canonicalRoot,path.relative(root,filename))){res.writeHead(403).end();return;}
 }
 let content=await fs.readFile(filename);
 if(reviewMode && filename.endsWith('.html')){
   const banner='<div role="region" aria-label="Private preview status" style="font:12px/1.5 system-ui,sans-serif;background:#eee9fa;color:#332b70;text-align:center;padding:6px 12px;border-bottom:1px solid #d8d1ee">PRIVATE REVIEW · Offline examples and saved report editions · no live collection or database access · <a href="/__review-guide" style="color:#332b70;text-decoration:underline;font-weight:700">Review guide →</a></div>';
   content=content.toString('utf8').replace(/(<body[^>]*>)/i,'$1'+banner);
   if(isRtoCalendarDemoPage(url)){
     const demoBanner='<div role="region" aria-label="Synthetic RTO calendar demonstration" style="font:14px/1.4 system-ui,sans-serif;background:#fff3d7;color:#653d08;text-align:center;padding:10px;font-weight:700">SYNTHETIC RTO CALENDAR · Fictional office and invented counts, not VAHAN data · Neither a production report nor a new fetch · Downloads disabled</div><style>#rtoReportBatchCsv,.rto-report-detail-actions a{display:none!important}</style>';
     content=content.replace(/(<body[^>]*>)/i,'$1'+demoBanner);
   }
   if(url.pathname==='/data-health.html')content=content.replace('data-health-mode="saved"','data-health-mode="captured"');
   if(reviewMap&&url.pathname==='/map.html'){
     content=content.replace('VAHAN · India','VAHAN · Captured state aggregates (separate verification window)')
       .replace('Apply shows saved VAHAN data. Refresh checks what needs updating.','Private review uses captured state totals only. Refresh and RTO data are disabled.');
   }

 }
 res.writeHead(200,{...(reviewMode?{'content-security-policy':"default-src 'self'; connect-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; frame-src 'none'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'"}:{}),'content-type':({'.js':'text/javascript','.css':'text/css','.ttf':'font/ttf','.woff2':'font/woff2','.woff':'font/woff','.webp':'image/webp','.png':'image/png','.ico':'image/x-icon','.json':'application/json','.svg':'image/svg+xml','.html':'text/html'})[path.extname(filename)]||'application/octet-stream','cache-control':'no-store'});res.end(content);}catch{res.writeHead(404).end();}
});
}
