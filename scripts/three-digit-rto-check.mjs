import assert from 'node:assert/strict';
import {normalizeDashboardQueryText} from '../lib/query-normalization.mjs';
process.env.DATABASE_URL='';process.env.VAHAN_DISABLE_LIVE_REFRESH='1';process.env.NODE_ENV='test';process.env.TEST_CURRENT_MONTH='2027-01';
const {interpretDashboardQuery, classifyDashboardQueryRouting, queryData}=await import('../server.mjs');
// Exact office labels from the existing checked-in VAHAN catalog; counts
// below are intentionally synthetic and stay in the injected cache.
const offices=[
 ['MH203','MH-203','Maharashtra','RTO MH04-Mira Bhayander FitnessTrack - MH203',17],
 ['MH04','MH-04','Maharashtra','THANE - MH4',91],
 ['TN641','TN-641','Tamil Nadu','ALANGUDI UO - TN641',23],
 ['TG37','TG-37','Telangana','MULUGU - TG37',34],
 ['TG7','TG-07','Telangana','RTA RANGAREDDY - TG7',42],
];
const rows=offices.map(([,,state,rto,vehicle_count])=>({
 state,rto,vehicle_count,year:2026,month:11,scraped_at:'2026-12-20T00:00:00Z',
 fuel_segment:'ALL',fuel_type:'ALL',fuel_filter:'ALL',vehicle_category_filter:'ALL',vehicle_class_filter:'ALL',norms_filter:'ALL'
}));
let repair=0,scrapes=0;
const deps={readRegistrationCache:async()=>rows,aiProvider:()=> 'groq',decodeAi:async()=>{repair++;throw Error('Exact code must not invoke AI');},scrape:async()=>{scrapes++;throw Error('Offline test cannot scrape');}};
for(const [code,canonical,state,label,count] of offices){
 for(const spelling of [code,canonical,canonical.replace('-',' ')]){
  const query=`Vehicle registrations in ${spelling} RTO in ${state} in November 2026`;
  const parsed=interpretDashboardQuery(query),routed=classifyDashboardQueryRouting(query,parsed);
  assert.equal(routed.state,'local',query+' '+JSON.stringify(parsed.unknownTokens));
  assert.deepEqual(parsed.filters.explicitRtoCodes,[canonical],query);
  assert.equal(parsed.filters.state,state,query);assert.equal(parsed.filters.from,'2026-11');
  const answer=await queryData({query},deps);
  assert.equal(answer.filters.rto,label,query);
  assert.equal(answer.summary.total,count,query);
 }
}
assert.equal(normalizeDashboardQueryText('MH203 MH20 MH-203 TG37'),'mh-203 mh-20 mh-203 tg-37');
for(const query of ['Vehicle registrations in MH203 in Delhi in November 2026','Vehicle registrations in TG37 and MH203 in November 2026']){
 const parsed=interpretDashboardQuery(query);assert.equal(classifyDashboardQueryRouting(query,parsed).state,'reject');
 await assert.rejects(()=>queryData({query},deps),e=>e.statusCode>=400&&e.statusCode<500);
}
await assert.rejects(()=>queryData({query:'Vehicle registrations in MH999 RTO in Maharashtra in November 2026'},deps),e=>e.statusCode===422||e.statusCode===400);
assert.equal(repair,0);assert.equal(scrapes,0);
console.log('Three-digit RTO and Telangana TG codes: exact catalog labels, 15 saved fixture lookups, no truncation, prefix conflicts, unknown code withheld; no AI or source requests.');
