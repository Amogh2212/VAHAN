import assert from 'node:assert/strict';
import {effectiveSideFilterExclusions,deriveExcludedScopeRows} from '../lib/registration-side-exclusion.mjs';
process.env.DATABASE_URL='';process.env.VAHAN_DISABLE_LIVE_REFRESH='1';process.env.NODE_ENV='test';process.env.TEST_CURRENT_MONTH='2027-01';
const {queryData,interpretDashboardQuery,rollingQueryPlan}=await import('../server.mjs');
const row=(month,category,count,changes={})=>({year:2026,month,state:'Delhi',rto:'All Vahan4 Running Office',fuel_type:'ALL',fuel_segment:'ALL',
 fuel_filter:'ALL',vehicle_category_filter:category,norms_filter:'ALL',vehicle_class_filter:'ALL',vehicle_count:count,scraped_at:'2026-12-31T00:00:00Z',
 source_url:'https://analytics.parivahan.gov.in/analytics/publicdashboard/vahan?lang=en',...changes});
const scope={state:'Delhi',from:'2026-11',to:'2026-11',excludedVehicleCategories:['LIGHT MOTOR VEHICLE']};
const excluded=(n,changes={})=>row(11,'LIGHT MOTOR VEHICLE',n,changes);
const base=row(11,'ALL',100);
let invoked=0;const execute=(rows,input={filters:scope})=>queryData(input,{readRegistrationCache:async()=>rows,
 aiProvider:()=> 'groq',decodeAi:async()=>{invoked++;throw Error('Do not invoke AI');},scrape:async()=>{invoked++;throw Error('Do not scrape');}});
for(const [name,rows] of [
 ['missing excluded',[base]],
 ['negative subtraction',[base,excluded(120)]],
 ['different India-day',[base,excluded(20,{scraped_at:'2026-12-30T00:00:00Z'})]],
 ['bad observation',[base,excluded(20,{scraped_at:'invalid'})]],
 ['synthetic zero',[base,excluded(0,{explicit_zero:true})]],
 ['conflicting duplicates',[base,excluded(20),excluded(21)]],
 ['different source',[base,excluded(20,{source_url:'https://different.invalid'})]],
]){
 const answer=await execute(rows);
 assert.equal(answer.dataStatus,'missing',name);assert.equal(answer.trend.length,0,name);
 assert.equal(answer.rows.length,0,name);assert.equal(answer.refreshContext.coverage.complete,false,name);
 assert.deepEqual(answer.refreshContext.coverage.missingMonths,[{year:2026,months:[11]}],name);
 assert.ok(answer.warnings.some(w=>/missing is not zero/i.test(w)),name);
}
for(const [excludedCount,total] of [[20,80],[0,100],[100,0]]){
 const answer=await execute([base,excluded(excludedCount,{scraped_at:'2026-12-31T00:10:00Z'})]);
 assert.equal(answer.dataStatus,'complete');assert.equal(answer.summary.total,total);
 assert.equal(answer.rows[0].derived_from_exclusion,true);
 assert.equal(answer.rows[0].scraped_at,'2026-12-31T00:00:00.000Z');
 assert.equal(answer.refreshContext.coverage.complete,true);
 assert.equal(answer.comparisonEvidence,null);
}
const earlier=excluded(20,{scraped_at:'2026-12-31T00:00:01Z'}),later=excluded(35,{scraped_at:'2026-12-31T00:05:00Z'});
const latest=await execute([base,earlier,later]);assert.equal(latest.summary.total,65,'latest matching context wins');
const partial=await execute([row(10,'ALL',120),row(10,'LIGHT MOTOR VEHICLE',20),base],{filters:{...scope,from:'2026-10'}});
assert.equal(partial.dataStatus,'partial');assert.equal(partial.summary.total,100);assert.deepEqual(partial.trend,[{month:'2026-10',count:100}]);
assert.deepEqual(partial.refreshContext.coverage.missingMonths,[{year:2026,months:[11]}]);
const fuelRows=(category,petrol,diesel)=>[
 row(11,category,petrol,{fuel_type:'PETROL',fuel_segment:'NON_EV',fuel_filter:'DIESEL|PETROL'}),
 row(11,category,diesel,{fuel_type:'DIESEL',fuel_segment:'NON_EV',fuel_filter:'DIESEL|PETROL'}),
];
const explicitFuels={filters:{...scope,selectedFuelTypes:['PETROL','DIESEL']}};
const completeFuel=await execute([...fuelRows('ALL',60,40),...fuelRows('LIGHT MOTOR VEHICLE',10,5)],explicitFuels);
assert.equal(completeFuel.summary.total,85);assert.equal(completeFuel.dataStatus,'complete');
const missingFuel=await execute([...fuelRows('ALL',60,40),fuelRows('LIGHT MOTOR VEHICLE',10,5)[0]],explicitFuels);
assert.equal(missingFuel.dataStatus,'missing');assert.equal(missingFuel.trend.length,0);
assert.equal(deriveExcludedScopeRows(fuelRows('ALL',60,40),fuelRows('LIGHT MOTOR VEHICLE',10,5)).length,0,'unqualified per-fuel lists do not prove an all-fuel total');
const light='LIGHT MOTOR VEHICLE|LIGHT PASSENGER VEHICLE',invalid='FOUR WHEELER (INVALID CARRIAGE)';
const fourW='four wheeler registrations in Delhi in November 2026',filter=interpretDashboardQuery(fourW).filters;
assert.equal(effectiveSideFilterExclusions(filter).length,0);
for(const rows of [[row(11,light,100)],[row(11,light,100),row(11,invalid,20)]]){
 const answer=await execute(rows,{query:fourW});
 assert.equal(answer.dataStatus,'complete');assert.equal(answer.summary.total,100);
 assert.equal(answer.refreshContext.coverage.complete,true);
 assert.equal(answer.rows[0].derived_from_exclusion,undefined);
 const plan=rollingQueryPlan(answer.filters,rows,'2027-01');
 assert.equal(plan.refreshGroups.length,1);assert.equal(plan.missingMonths.length,0);
}
const intersect={vehicleCategories:['LIGHT MOTOR VEHICLE','LIGHT PASSENGER VEHICLE'],excludedVehicleCategories:['LIGHT MOTOR VEHICLE','FOUR WHEELER (INVALID CARRIAGE)']};
assert.deepEqual(effectiveSideFilterExclusions(intersect)[0].values,['LIGHT MOTOR VEHICLE'],'internal exclusions are constrained to the included scope');
await assert.rejects(execute([],{filters:{...scope,selectedVehicleCategories:intersect.vehicleCategories,excludedVehicleCategories:intersect.excludedVehicleCategories}}),/both_selected_and_excluded/);
const national=await execute([base],{filters:{state:null,from:'2026-11',to:'2026-11'}});
assert.equal(national.dataStatus,'missing');assert.equal(national.refreshContext.coverage.complete,false);
assert.equal(invoked,0);
console.log('Saved exclusions: missing/negative/wrong-time/duplicate/synthetic held, exact zero and partial/monthly/fuel evidence, redundant 4W no subtraction or extra source scope, national coverage exact, no AI/scrape.');
