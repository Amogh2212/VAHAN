import assert from 'node:assert/strict';
delete process.env.DATABASE_URL;delete process.env.TELEGRAM_BOT_TOKEN;
process.env.NODE_ENV='test';
process.env.TEST_CURRENT_MONTH='2026-11';
process.env.VAHAN_ROLLING_QUERY_REFRESH='1';
process.env.VAHAN_DISABLE_LIVE_REFRESH='0';
process.env.QUERY_AGENT_MODE='off';
process.env.MAX_PENDING_QUERY_REFRESH_JOBS='2';
process.env.MAX_RETAINED_QUERY_REFRESH_JOBS='3';
const {queryData,waitForQueryRefresh}=await import('../server.mjs');
const office='All Vahan4 Running Office';
const row=(state,month,count,scraped_at='2026-11-01T00:00:00Z')=>({
  state,rto:office,year:2026,month,vehicle_count:count,scraped_at,fuel_segment:'ALL',fuel_type:'ALL',fuel_filter:'ALL',
  vehicle_category_filter:'ALL',vehicle_class_filter:'ALL',norms_filter:'ALL',
});
let saved=[row('Delhi',10,10),row('Bihar',10,30)];
let release;
const gate=new Promise(r=>release=r);
let scrapes=0,saves=0;
const fixture={
 readRegistrationCache:async()=>saved,
 scrape:async(filters,groups)=>{
  scrapes++;
  await gate;
  return groups.map(({year,months})=>({year,months,success:true,rows:months.map(month=>row(filters.state,month,50,'2026-11-20T00:00:00Z'))}));
 },
 save:async(rows)=>{
  saves++;
  saved=[...saved.filter(old=>!rows.some(fresh=>fresh.state===old.state&&fresh.year===old.year&&fresh.month===old.month)),...rows];
  return {skipped:false};
 }
};
const query=state=>queryData({query:`Vehicle registrations in ${state} in October 2026`},fixture);
const first=await query('Delhi');
const second=await query('Maharashtra');
const identical=await query('Delhi');
assert.equal(first.liveRefresh.status,'pending');assert.equal(second.liveRefresh.status,'pending');
assert.equal(identical.liveRefresh.jobId,first.liveRefresh.jobId,'identical scope shares existing work even at capacity');
assert.equal(scrapes,1,'upstream remains serialized');
const deferredSaved=await query('Bihar');
assert.equal(deferredSaved.liveRefresh.status,'deferred');assert.equal(deferredSaved.liveRefresh.jobId,null);
assert.equal(deferredSaved.dataStatus,'stale');assert.equal(deferredSaved.summary.total,30);
assert.equal(deferredSaved.refreshContext.coverage.refreshReason,'queue_capacity');
assert.ok(deferredSaved.warnings.some(w=>w.includes('No new fetch started')));
assert.ok(!deferredSaved.warnings.some(w=>/refresh failed/i.test(w)));
const deferredPartial=await queryData({query:'Vehicle registrations in Bihar from September to October 2026'},fixture);
assert.equal(deferredPartial.liveRefresh.status,'deferred');assert.equal(deferredPartial.dataStatus,'partial');
assert.equal(deferredPartial.summary.total,30);assert.equal(deferredPartial.trend.length,1);
const deferredMissing=await query('Goa');
assert.equal(deferredMissing.dataStatus,'missing');assert.equal(deferredMissing.liveRefresh.status,'deferred');
assert.equal(deferredMissing.rows.length,0);
assert.equal(scrapes,1);assert.equal(saves,0);
release();
await waitForQueryRefresh(first.liveRefresh.jobId,{pollMs:10,timeoutMs:5000});
await waitForQueryRefresh(second.liveRefresh.jobId,{pollMs:10,timeoutMs:5000});
assert.equal(scrapes,2);assert.equal(saves,2);
const retry=await query('Bihar');
assert.equal(retry.liveRefresh.status,'pending');
await waitForQueryRefresh(retry.liveRefresh.jobId,{pollMs:10,timeoutMs:5000});
assert.equal(scrapes,3);assert.equal(saves,3);
const fourth=await query('Goa');
await waitForQueryRefresh(fourth.liveRefresh.jobId,{pollMs:10,timeoutMs:5000});
assert.equal(scrapes,4);
// Upstream collection is serialized, but persistence/finalization can finish
// in either order. Exactly one of the two initial completed jobs is evicted.
const initialRetention=await Promise.allSettled([first,second].map(answer=>waitForQueryRefresh(answer.liveRefresh.jobId)));
assert.equal(initialRetention.filter(result=>result.status==='fulfilled').length,1);
const evicted=initialRetention.filter(result=>result.status==='rejected');
assert.equal(evicted.length,1);assert.equal(evicted[0].reason.statusCode,404);
assert.equal((await waitForQueryRefresh(retry.liveRefresh.jobId)).summary.total,50);
assert.equal((await waitForQueryRefresh(fourth.liveRefresh.jobId)).summary.total,50);
console.log('Actual query admission fixture: two pending jobs, same-scope reuse, saved-only/missing deferral, no extra fetch/write, explicit retry, finished-job retention passed.');
