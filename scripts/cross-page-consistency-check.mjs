import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {publishedEditions,registrationEvidence,mapEvidence,insightEvidence,compare,run} from './check-cross-page-consistency.mjs';
import * as shared from '../public/consistency-evidence.js';
import * as mapScope from '../lib/map-evidence.mjs';
assert.deepEqual(shared.MAP_EV_FUELS,mapScope.MAP_EV_FUELS);
assert.equal(shared.MAP_EV_FUEL_CONTEXT,mapScope.MAP_EV_FUEL_CONTEXT);
assert.equal(shared.MAP_ALL_RTO,mapScope.MAP_ALL_RTO);
const month='2026-11';
const timestamp='2026-12-29T00:00:00.000Z', later='2026-12-29T00:00:01.000Z';
const filters={state:'INDIA TOTAL',from:month,to:month,rto:null,fuelSegment:null,fuelType:null,fuelFilters:[],vehicleCategories:[],norms:[],vehicleClasses:[]};
const row={year:2026,month:11,state:'INDIA TOTAL',rto:'All Vahan4 Running Office',fuel_type:'ALL',fuel_filter:'ALL',vehicle_category_filter:'ALL',norms_filter:'ALL',vehicle_class_filter:'ALL',vehicle_count:100,scraped_at:timestamp};
const all={filters,rows:[row],summary:{total:100},freshness:{latestMonth:month,lastFetchedAt:timestamp}};
const ev={filters:{...filters,fuelFilters:['ELECTRIC(BOV)','PURE EV']},rows:[{...row,fuel_type:'ELECTRIC(BOV)',fuel_filter:'ELECTRIC(BOV)|PURE EV',vehicle_count:1},{...row,fuel_type:'PURE EV',fuel_filter:'ELECTRIC(BOV)|PURE EV',vehicle_count:9,scraped_at:later}],summary:{total:10},freshness:{latestMonth:month,lastFetchedAt:timestamp}};
const manifest=JSON.parse(await readFile('public/insights-editions.json','utf8'));
const published=publishedEditions(manifest); assert.equal(published.at(-1).month,manifest.latest);
const mockManifest={version:1,latest:'2026-12',editions:[{month:'2026-10',path:'/insights-2026-10.html',status:'published'},{month:'2026-11',path:'/insights-2026-11.html',status:'published'},{month:'2026-12',path:'/insights.html',status:'published'},{month:'2027-01',path:'/insights-2027-01.html',status:'draft'}]};
assert.deepEqual(publishedEditions(mockManifest).map(x=>x.path),['/insights-2026-11.html','/insights.html']);
assert.throws(()=>publishedEditions({...mockManifest,editions:[...mockManifest.editions,{...mockManifest.editions[1]}]}),/duplicate/);
assert.throws(()=>publishedEditions({...mockManifest,editions:mockManifest.editions.map((x,i)=>i===1?{...x,path:'//other.com'}:x)}),/path/);
const valid=registrationEvidence(month,all,ev);assert.equal(valid.total,100);assert.equal(valid.ev,10);assert.equal(valid.to,later);
for(const mutate of [
 e=>e.rows.pop(),
 e=>e.rows[1].fuel_type=e.rows[0].fuel_type,
 e=>e.rows[0].vehicle_count=null,
 e=>e.filters.vehicleCategories=['2W'],
 e=>e.filters.selectedVehicleClasses=['MOTOR CAR'],
 e=>e.filters.excludedFuelTypes=['DIESEL'],
 e=>e.filters.rtoSearch='Noida',
 e=>e.filters.selectedFuelTypes=['PETROL'],
 e=>e.rows[0].scraped_at='2026-11-30T18:29:59.999Z',
 e=>e.rows[0].scraped_at='2026-12-32T00:00:00Z',
 e=>e.rows[0].month=10,
 e=>e.summary.total=0,
 e=>e.freshness.lastFetchedAt=later
]){
 const bad=structuredClone(ev);mutate(bad);assert.throws(()=>registrationEvidence(month,all,bad));
}
const stateNames=["Andaman and Nicobar Islands","Andhra Pradesh","Arunachal Pradesh","Assam","Bihar","Chandigarh","Chhattisgarh","Dadra and Nagar Haveli","Delhi","Goa","Gujarat","Haryana","Himachal Pradesh","Jammu & Kashmir","Jharkhand","Karnataka","Kerala","Ladakh","Lakshadweep","Madhya Pradesh","Maharashtra","Manipur","Meghalaya","Mizoram","Nagaland","Odisha","Puducherry","Punjab","Rajasthan","Sikkim","Tamil Nadu","Telangana","Tripura","Uttar Pradesh","Uttarakhand","West Bengal"];
const map={filters:{...filters,state:null,metric:'ev_share'},coverage:{availableStates:36,totalStates:36,rowCount:108,latestMonth:month,observationWindow:{from:timestamp,to:later,completeStates:36,totalStates:36}},states:stateNames.map((state,i)=>({state,total:i===0?65:1,evTotal:i===0?10:0,status:'complete',rowCount:3,missingMonths:[],evidenceFrom:timestamp,evidenceThrough:later}))};
assert.equal(mapEvidence(month,map).total,100);
for(const mutate of [
 m=>m.states.pop(),
 m=>m.states[1].state=m.states[0].state,
 m=>m.states[1].state='fake state',
 m=>m.states[1].status='partial',
 m=>m.states[1].total=null,
 m=>m.states[1].evTotal=2,
 m=>m.filters.rto='UP16',
 m=>m.coverage.availableStates=35,
 m=>m.filters.selectedFuelTypes=['PETROL'],
 m=>m.filters.excludedVehicleClasses=['MOTOR CAR'],
 m=>m.coverage.observationWindow.from='2026-12-28T00:00:00.000Z',
 m=>m.states[0].evidenceThrough='2026-12-30T00:00:00.000Z'
]){
 const bad=structuredClone(map);mutate(bad);assert.throws(()=>mapEvidence(month,bad));
}
const html='<p>National data last verified: 29 Dec 2026, 5:30 am IST</p><span>Nov 2026 · Verified edition</span><article class="hero">Monthly market brief · India Reported registrations<br><b>100</b> Battery-electric registrations<br><b>10</b></article>';
assert.equal(insightEvidence(month,html).ev,10);
for(const label of ['Sep','Sept']){
 assert.equal(insightEvidence('2026-09',html.replace('Nov 2026',label+' 2026')).total,100);
 assert.equal(insightEvidence('2026-08',html.replace('Nov 2026','Aug 2026').replace('29 Dec 2026','02 '+label+' 2026')).ev,10);
}
assert.throws(()=>insightEvidence('2026-10',html),/edition/);
assert.throws(()=>insightEvidence(month,html.replace('Battery-electric registrations','Other fuels')),/count/);
assert.throws(()=>insightEvidence(month,html.replace('5:30 am IST','')),/date/);
assert.throws(()=>insightEvidence(month,html.replace('29 Dec 2026','32 Dec 2026')),/date/);
assert.throws(()=>insightEvidence(month,html.replace('29 Dec 2026, 5:30 am','30 Nov 2026, 11:59 pm')),/closed/);
assert.throws(()=>insightEvidence(month,'<p>National data last verified: 28 Dec 2026, 8:30 am IST</p>'+html),/repeated/);
assert.equal(shared.validEvidenceDate('2026-11-30T18:30:00.000Z'),true);
assert.equal(shared.validEvidenceRecord({total:1,ev:0,from:'2026-11-30T18:30:00.000Z',to:'2026-11-30T18:30:00.000Z'},month),true);
assert.equal(shared.validEvidenceRecord({total:1,ev:0,from:'2026-11-30T18:29:59.999Z',to:'2026-11-30T18:30:00.000Z'},month),false);
assert.equal(shared.validEvidenceDate('2026-02-30T00:00:00Z'),false);
const sources={dashboardCompare:valid,map:mapEvidence(month,map),insights:insightEvidence(month,html)};
assert.equal(compare(month,sources).status,'match');
assert.equal(compare(month,{...sources,insights:{...sources.insights,total:99}}).status,'mismatch_overlapping_windows');
assert.equal(compare(month,{...sources,insights:{...sources.insights,total:99,from:'2026-12-28T00:00:00Z',to:'2026-12-28T00:00:59Z'}}).status,'mismatch_different_windows');
assert.equal(compare(month,{dashboardCompare:valid},['missing']).status,'not_comparable');
assert.equal(compare(month,{...sources,map:{...sources.map,ev:101}}).status,'not_comparable');
const health={status:'ok',storage:'postgres',database:{status:'ok'},buildCommit:'test'};
const requests=[];
async function read(path,type){
 requests.push(path);
 if(path==='/health') return health;
 if(path==='/insights-editions.json') return {version:1,latest:month,editions:[{month,path:'/insights.html',status:'published'}]};
 if(path==='/insights.html') {assert.equal(type,'html');return html;}
 if(path.startsWith('/api/registrations?')){assert.match(path,/savedStorage=postgres/);return {...(path.includes('fuelFilters')?ev:all),storage:'postgres'};}
 if(path.startsWith('/api/map/summary?')){assert.match(path,/savedStorage=postgres/);return {...map,storage:'postgres'};}
 assert.fail('Unexpected request: '+path);
}
assert.equal((await run(read)).results[0].status,'match');assert.equal(requests.length,8);
assert.equal((await run(async(p,t)=>p.startsWith('/api/map/')?{...map,storage:'postgres',states:[]}:read(p,t))).results[0].status,'not_comparable');
for(const path of ['/api/map/summary','/api/registrations'])for(const storage of ['csv',undefined]){
 const result=(await run(async(p,t)=>p.startsWith(path+'?')?{...await read(p,t),storage}:read(p,t))).results[0];
 assert.equal(result.status,'not_comparable');assert.match(result.issues.join('; '),/Authoritative PostgreSQL evidence is unavailable/);
}
let healthReads=0;
await assert.rejects(()=>run(async(p,t)=>p==='/health'?{...health,buildCommit:String(++healthReads)}:read(p,t)),/changed/);
for(const edition of published) {
 const realHtml = await readFile('public'+edition.path,'utf8');
 assert.ok(insightEvidence(edition.month,realHtml).total>0);
}
console.log('Cross-page consistency: all fixture checks passed (manifest rollover, scope, completeness, duplicate states, evidence windows, mismatches, and deploy race).');
