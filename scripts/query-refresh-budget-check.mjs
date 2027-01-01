import assert from 'node:assert/strict';
delete process.env.DATABASE_URL;delete process.env.TELEGRAM_BOT_TOKEN;
process.env.NODE_ENV='test';
process.env.TEST_CURRENT_MONTH='2026-11';
process.env.VAHAN_ROLLING_QUERY_REFRESH=process.argv.includes('--rolling')?'1':'0';
process.env.VAHAN_DISABLE_LIVE_REFRESH='0';
process.env.QUERY_AGENT_MODE='off';
process.env.MAX_QUERY_REFRESH_CONTEXT_MONTHS='3';
process.env.MAX_QUERY_REFRESH_SOURCE_SCOPES='2';
const {queryData,waitForQueryRefresh}=await import('../server.mjs');
const row=(state,year,month,count,scraped_at='2026-11-01T00:00:00Z')=>({state,rto:'All Vahan4 Running Office',year,month,vehicle_count:count,scraped_at,
 fuel_segment:'ALL',fuel_type:'ALL',fuel_filter:'ALL',vehicle_category_filter:'ALL',vehicle_class_filter:'ALL',norms_filter:'ALL'});
const saved=[row('Delhi',2026,1,7),
 ...Array.from({length:12},(_,i)=>row('Bihar',2025,i+1,10,'2026-10-15T00:00:00Z')),
 ...Array.from({length:11},(_,i)=>row('Goa',2025,i+1,10,'2026-10-15T00:00:00Z'))];
let scrapes=0,saves=0,charts=0;
const fixture={
 readRegistrationCache:async()=>saved,
 scrape:async(filters,groups)=>{
  scrapes++;
  return groups.map(({year,months})=>({year,months,success:true,rows:months.map(m=>row(filters.state,year,m,15,'2026-11-20T00:00:00Z'))}));
 },
 save:async()=>{saves++;return {skipped:false};},
 fetchDistribution:async()=>{charts++;return []},
};
const ask=query=>queryData({query},fixture);
if(process.argv.includes('--rolling')){
 const complete=await ask('Vehicle registrations in Bihar in 2025');
 assert.equal(complete.liveRefresh,null);assert.equal(complete.summary.total,120);
 assert.equal(complete.refreshContext.coverage.refreshWork.contextMonths,0);
 const gap=await ask('Vehicle registrations in Goa in 2025');
 assert.equal(gap.liveRefresh.status,'pending');assert.equal(gap.refreshContext.coverage.refreshWork.contextMonths,1);
 const done=await waitForQueryRefresh(gap.liveRefresh.jobId,{pollMs:10,timeoutMs:5000});
 assert.equal(done.summary.total,125);assert.equal(scrapes,1);assert.equal(charts,0);
 console.log('Rolling budget counts only planned work: 12 saved months allowed, one missing month refreshed.');process.exit(0);
}
const large=await ask('Vehicle registrations in Delhi from January to April 2026');
assert.equal(large.liveRefresh.status,'deferred');assert.equal(large.liveRefresh.reason,'scope_budget');
assert.equal(large.dataStatus,'partial');assert.equal(large.summary.total,7);
assert.equal(large.refreshContext.coverage.refreshWork.contextMonths,4);
assert.ok(large.warnings.some(m=>m.includes('smaller period or fewer fuel labels')));
const manyFuels=await queryData({filters:{state:'Delhi',from:'2026-10',to:'2026-10',selectedFuelTypes:['PETROL','DIESEL','CNG ONLY']}},fixture);
assert.equal(manyFuels.liveRefresh.status,'deferred');assert.equal(manyFuels.liveRefresh.reason,'scope_budget');
assert.ok(manyFuels.refreshContext.coverage.refreshWork.sourceScopes>=3);
assert.equal(scrapes,0);assert.equal(saves,0);assert.equal(charts,0);
const exact=await ask('Vehicle registrations in Delhi in October 2026');
assert.equal(exact.liveRefresh.status,'pending');
assert.equal((await waitForQueryRefresh(exact.liveRefresh.jobId,{pollMs:10,timeoutMs:5000})).summary.total,15);
assert.equal(scrapes,1);assert.equal(saves,1);
console.log('Query source budget: wide period or many fuel scopes held without scrape/write; small query admitted; saved partial values retained.');
