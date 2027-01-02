import assert from 'node:assert/strict';
process.env.NODE_ENV='test';process.env.TEST_CURRENT_MONTH='2027-01';process.env.DATABASE_URL='';process.env.VAHAN_DISABLE_LIVE_REFRESH='1';process.env.QUERY_AGENT_MODE='off';
const {mapFiltersFromQuery,mapFiltersFromUrl,freshMapGroupsForFilters,mapSummaryPayload}=await import('../server.mjs');
const {MAP_ALL_RTO,auditMapRegistrationPeriod}=await import('../lib/map-evidence.mjs');
const from='2026-10',to='2026-11',clock=new Date('2027-01-01T00:00:00Z');
const row=(month,fuel,count,extra={})=>({state:'Delhi',rto:MAP_ALL_RTO,year:2026,month,fuel_type:fuel,vehicle_count:count,
  fuel_segment:fuel==='PURE EV'||fuel==='ELECTRIC(BOV)'?'EV':'NON_EV',
  fuel_filter:fuel==='ALL'?'ALL':'DIESEL|PETROL',vehicle_category_filter:'ALL',vehicle_class_filter:'ALL',norms_filter:'ALL',
  scraped_at:'2026-12-31T18:30:00Z',source_url:'https://example.invalid/fixture',...extra});
const dieselPetrol='Petrol and diesel registrations across India from October to November 2026';
const scope=mapFiltersFromQuery(dieselPetrol),same=mapFiltersFromUrl(new URL('http://localhost/api/map/summary?'+new URLSearchParams({query:dieselPetrol})));
assert.deepEqual(scope.fuelFilters,['DIESEL','PETROL']);assert.deepEqual(scope.selectedFuelTypes,['DIESEL','PETROL']);assert.deepEqual(scope,same);
assert.equal(scope.fuelType,null);assert.equal(scope.metric,'registrations');
const scoped=mapFiltersFromQuery('Diesel registrations in Delhi in November 2026');
assert.deepEqual(scoped.fuelFilters,['DIESEL']);assert.equal(scoped.state,'Delhi');assert.equal(freshMapGroupsForFilters(scoped).length,1);
const ev=mapFiltersFromQuery('EV registrations across all states in November 2026');
assert.deepEqual(ev.fuelFilters,['ELECTRIC(BOV)','PURE EV']);
const share=mapFiltersFromQuery('EV share across all states in November 2026');
assert.deepEqual(share.fuelFilters,[]);assert.equal(share.metric,'ev_share');assert.equal(freshMapGroupsForFilters(share).length,72);
assert.equal(freshMapGroupsForFilters(ev).length,36);
for(const query of ['Pure EV share in November 2026','Petrol EV share in November 2026','EV share excluding diesel in November 2026','Petrol share in Delhi in November 2026','EV registrations in Doda in November 2026','EV registrations in UP16 in November 2026','ICE registrations in Delhi in November 2026','EV share across India from January 2026 to January 2027']){
  assert.throws(()=>mapFiltersFromQuery(query),error=>[400,422].includes(error.statusCode),query);
}
assert.equal(mapFiltersFromQuery('matching registrations',{from,to}).metric,'registrations');
assert.equal(mapFiltersFromQuery('Diesel registrations in Jammu and Kashmir in November 2026').state,'Jammu & Kashmir');
assert.throws(()=>mapFiltersFromQuery('matching registrations',{from,to,vehicleCategories:['invented category']}),e=>e.statusCode===422);
assert.throws(()=>mapFiltersFromUrl(new URL('http://localhost/api/map/summary?from=2026-11&to=2026-11&fuelFilters=PETROL')),e=>e.statusCode===422);
const base=[row(10,'DIESEL',21),row(10,'PETROL',42),row(11,'DIESEL',23),row(11,'PETROL',44)];
const clutter=[row(10,'ALL',500),row(11,'ALL',600),row(10,'PETROL',700,{fuel_filter:'PETROL'}),row(10,'PETROL',900,{rto:'Some RTO'}),
 row(10,'PETROL',600,{vehicle_category_filter:'TWO WHEELER(NT)'}),row(10,'PETROL',800,{state:'Goa'})];
const payload=mapSummaryPayload([...base,...clutter],scope);
const state=(result,name='Delhi')=>result.states.find(state=>state.state===name);
assert.equal(state(payload).total,130);assert.equal(state(payload).evTotal,null);assert.equal(state(payload).evShare,null);assert.equal(state(payload).registrationEvidence,true);
assert.equal(state(payload,'Goa').status,'incomplete');assert.equal(state(payload,'Goa').total,null);
assert.equal(state(payload,'Punjab').total,null);assert.equal(payload.coverage.availableStates,1);assert.equal(payload.coverage.totalStates,36);
const all=mapSummaryPayload([...base,...clutter,row(11,'DIESEL',50,{fuel_filter:'ALL'})],mapFiltersFromQuery('Vehicle registrations across India from October to November 2026'));
assert.equal(state(all).total,1100);assert.equal(state(all).evTotal,null);assert.equal(state(all).evShare,null);
const statePayload=mapSummaryPayload([row(11,'DIESEL',60,{fuel_filter:'DIESEL'}),row(11,'DIESEL',500,{fuel_filter:'DIESEL',state:'Goa'})],scoped);
assert.equal(state(statePayload).total,60);assert.equal(statePayload.coverage.totalStates,1);assert.equal(statePayload.coverage.availableStates,1);assert.equal(state(statePayload,'Goa').total,null);
const electric=mapSummaryPayload([row(11,'ELECTRIC(BOV)',10,{fuel_filter:'ELECTRIC(BOV)|PURE EV'}),row(11,'PURE EV',20,{fuel_filter:'ELECTRIC(BOV)|PURE EV'}),row(11,'ALL',900)],ev);
assert.equal(state(electric).total,30);assert.equal(state(electric).evTotal,30);assert.equal(state(electric).evShare,null);
const audit=rows=>auditMapRegistrationPeriod(rows,{from,to,now:clock,context:{fuel_filter:'DIESEL|PETROL'},fuelTypes:['DIESEL','PETROL']});
for(const rows of [base.slice(0,3),[...base,base[0]],base.map((r,i)=>i===0?{...r,vehicle_count:-1}:r),base.map((r,i)=>i===0?{...r,vehicle_count:null}:r),base.map((r,i)=>i===0?{...r,explicit_zero:true}:r),base.map((r,i)=>i===0?{...r,scraped_at:'2026-12-31T17:00:00Z'}:r),base.map((r,i)=>i===0?{...r,scraped_at:'2026-10-31T18:29:00Z'}:r)]){
 const result=audit(rows);assert.equal(result.status,'incomplete');assert.equal(result.total,null);assert.ok(result.missingMonths.length);
}
const zero=audit(base.map(r=>({...r,vehicle_count:0})));assert.equal(zero.status,'complete');assert.equal(zero.total,0);
console.log('Map positive exact scopes: selected fuel context parity, state-only refresh, strict aggregation, no office or gross-total contamination, no fake EV counts, invalid and unsupported scopes held.');
