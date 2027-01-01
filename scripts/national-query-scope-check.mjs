import assert from 'node:assert/strict';
process.env.DATABASE_URL='';
process.env.VAHAN_DISABLE_LIVE_REFRESH='1';
process.env.NODE_ENV='test';
process.env.TEST_CURRENT_MONTH='2027-01';
const {interpretDashboardQuery:parse,classifyDashboardQueryRouting:route,mapFiltersFromQuery,queryData}=await import('../server.mjs');
const phrases=['in India','across India','throughout India','all India','pan India','nationwide','all states'];
for(const phrase of phrases){
 const q=`EV registrations ${phrase} from October to November 2026`;
 const p=parse(q);assert.equal(route(q,p).state,'local',q);
 assert.equal(p.filters.state,null,q);assert.equal(p.filters.rto,null,q);
 assert.equal(p.filters.locationSource,'national',q);assert.equal(p.filters.from,'2026-10');assert.equal(p.filters.to,'2026-11');
 assert.equal(p.filters.fuelSegment,'EV');
 assert.ok(p.evidence.some(e=>e.dimension==='location'&&e.canonicalValues.includes('All India')));
 const map=mapFiltersFromQuery(q,{state:'Delhi',rto:'DL-09',rtoSearch:'DL-09',locationText:'Delhi'});
 assert.equal(map.state,null,q);assert.equal(map.rto,null,q);assert.equal(map.rtoSearch,null,q);
}
for(const q of ['EV registrations in India and Delhi in November 2026','EV registrations across India for MH12 in November 2026','Vehicle registrations nationwide in Noida in November 2026']){
 const p=parse(q);assert.equal(route(q,p).state,'reject',q);assert.ok(p.conflicts.some(x=>x.code==='location_conflict'));
 assert.throws(()=>mapFiltersFromQuery(q),/national scope/);
}
for(const q of ['BMW India registrations in November 2026','India registration counts in November 2026','EV registrations in Indira in November 2026']){
 const p=parse(q);assert.notEqual(p.filters.locationSource,'national',q);assert.notEqual(route(q,p).state,'local',q);
}
const unscoped=mapFiltersFromQuery('EV registrations in November 2026',{state:'Delhi',rto:null});
assert.equal(unscoped.state,'Delhi','implicit date-only map query preserves fallback scope');
let decoderCalls=0;
await assert.rejects(queryData({query:'Show spark-fuel vehicle registrations across India in January 2025.'},{
 aiProvider:()=> 'groq',
 decodeAi:async()=>{decoderCalls++;return {filters:{
  aiProvider:'Groq',supported:true,selectedFuelTypes:['PETROL'],selectedVehicleGroups:[],selectedVehicleClasses:[],selectedVehicleCategories:[],
  selectedNorms:[],excludedFuelTypes:[],excludedVehicleGroups:[],excludedVehicleClasses:[],excludedVehicleCategories:[],excludedNorms:[],
  state:'Maharashtra',from:'2025-01',to:'2025-01',metric:'registrations',semanticConfidence:.95,semanticExplanation:'Mapped spark fuel to petrol.'
 },warnings:[]};}
}),e=>e.statusCode===422&&e.details?.code==='dashboard_query_clarification_required','AI must not invent a state for an explicit national question');
assert.equal(decoderCalls,1);
console.log('National geography: 7 exact scopes, 3 conflicts, 3 false-positive controls, fallback preservation passed.');
