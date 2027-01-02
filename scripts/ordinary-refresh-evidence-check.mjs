import assert from 'node:assert/strict';
delete process.env.DATABASE_URL;
delete process.env.TELEGRAM_BOT_TOKEN;
process.env.NODE_ENV='test';process.env.TEST_CURRENT_MONTH='2027-01';
process.env.VAHAN_ROLLING_QUERY_REFRESH='0';process.env.VAHAN_DISABLE_LIVE_REFRESH='0';
process.env.QUERY_AGENT_MODE='off';
const {queryData,waitForQueryRefresh}=await import('../server.mjs');
const row=(count,extra={})=>({year:2026,month:11,state:'Delhi',rto:'All Vahan4 Running Office',
 fuel_type:'ALL',fuel_segment:'NON_EV',fuel_filter:'ALL',vehicle_category_filter:'ALL',
 norms_filter:'ALL',vehicle_class_filter:'ALL',vehicle_count:count,scraped_at:'2027-01-01T00:00:00Z',
 source_url:'https://analytics.parivahan.gov.in/analytics/publicdashboard/vahan?lang=en',...extra});
let saved=[row(100,{scraped_at:'2026-12-01T00:00:00Z'})],saves=0,distributionCalls=0;
const scope={filters:{state:'Delhi',from:'2026-11',to:'2026-11'}};
const base={
 readRegistrationCache:async()=>saved,
 save:async rows=>{saves++;saved=rows;return {skipped:false,savedRows:rows};},
 fetchDistribution:async()=>{distributionCalls++;return [];},
};
const wait=async (runs,input=scope)=>{
 const first=await queryData(input,{...base,scrape:async()=>runs});
 assert.equal(first.liveRefresh?.status,'pending');
 return waitForQueryRefresh(first.liveRefresh.jobId,{pollMs:10,timeoutMs:10000});
};
const success=rows=>[{success:true,year:2026,months:[11],rows}];
for(const [name,runs] of [
 ['transport failure with rows',[{success:false,year:2026,months:[11],error:'Fixture timeout',rows:[row(0)]}]],
 ['synthetic run',[{...success([row(0)])[0],syntheticZero:true}]],
 ['inferred zero',success([row(0,{explicit_zero:true})])],
 ['empty',success([])],
 ['negative',success([row(-1)])],
 ['wrong state',success([row(20,{state:'Goa'})])],
 ['wrong month',success([row(20,{month:10})])],
 ['wrong fuel',success([row(20,{fuel_type:'PURE EV'})])],
 ['archived scope',success([row(0,{archive_scope:'ACTIVE_AND_ARCHIVED'})])],
 ['duplicate',success([row(20),row(20)])],
 ['bad timestamp',success([row(20,{scraped_at:null})])],
 ['future timestamp',success([row(20,{scraped_at:'2099-01-01T00:00:00Z'})])],
 ['timestamp before requested month',success([row(20,{scraped_at:'2026-10-01T00:00:00Z'})])],
 ['extra source scope',[...success([row(100)]),...success([row(200)])]],
]) {
 const result=await wait(runs);
 assert.equal(result.liveRefresh.status,'failed',name);
 assert.equal(result.dataStatus,'stale',name);
 assert.equal(result.summary.total,100,name);
 assert.equal(result.freshness.lastFetchedAt,'2026-12-01T00:00:00.000Z',name);
 assert.equal(saves,0,name);assert.equal(distributionCalls,0,name);
}
const directZero=await wait(success([row(0)]));
assert.equal(directZero.liveRefresh.status,'complete');
assert.equal(directZero.dataStatus,'live');
assert.equal(directZero.summary.total,0);assert.equal(saves,1);
saved=[];
const unavailable=await wait(success([]));assert.equal(unavailable.dataStatus,'fetch_failed');
assert.equal(unavailable.rows.length,0);assert.equal(unavailable.trend.length,0);assert.equal(saves,1);
console.log('Ordinary refresh holds failed, synthetic, missing, duplicate and wrong-scope source rows without saving; explicit source zero saved once.');
