import assert from 'node:assert/strict';
delete process.env.DATABASE_URL;delete process.env.TELEGRAM_BOT_TOKEN;
process.env.NODE_ENV='test';process.env.TEST_CURRENT_MONTH='2026-11';
process.env.VAHAN_ROLLING_QUERY_REFRESH='0';
process.env.VAHAN_DISABLE_LIVE_REFRESH=process.argv.includes('--disabled')?'1':'0';
process.env.QUERY_AGENT_MODE='off';
process.env.MAX_PENDING_QUERY_REFRESH_JOBS='1';
const {queryData,waitForQueryRefresh}=await import('../server.mjs');
const make=(state,month,vehicle_count,fuel_type='ALL')=>({state,rto:'All Vahan4 Running Office',year:2025,month,vehicle_count,fuel_type,fuel_segment:'ALL',fuel_filter:'ALL',vehicle_category_filter:'ALL',vehicle_class_filter:'ALL',norms_filter:'ALL',scraped_at:'2026-10-01T00:00:00Z'});
const rows=['Delhi','Bihar','Goa','Punjab'].flatMap(state=>Array.from({length:12},(_,i)=>make(state,i+1,100)));
rows.push({...make('Haryana',12,777),year:2026,scraped_at:'2026-11-10T00:00:00Z'});
let release;
const gate=new Promise(r=>release=r);
let charts=0,scrapes=0,saves=0,mode='exact';
const fixture={
 readRegistrationCache:async()=>rows,
 scrape:async(filters,groups)=>{
  scrapes++;await gate;
  return groups.map(({year,months})=>({year,months,success:mode!=='failed',error:mode==='failed'?'Fixture failed':null,
    rows:mode==='failed'?[]:months.map(m=>make(filters.state,m,200))}));
 },
 save:async()=>{saves++;return {skipped:false};},
 fetchDistribution:async({state,year})=>{
  charts++;assert.equal(year,2025);
  if(mode==='wrong')return [{fuelType:'PETROL',count:2399}];
  if(mode==='duplicate')return [{fuelType:'PETROL',count:1200},{fuelType:'petrol',count:1200}];
  return [{fuelType:'PETROL',count:2000},{fuelType:'PURE EV',count:400}];
 },
};
const ask=state=>queryData({query:`Vehicle registrations in ${state} in 2025`},fixture);
const first=await ask('Delhi');
assert.equal(first.summary.total,1200);
assert.equal(first.freshness.latestMonth,"2025-12","latest month must belong to the answer, not another cached scope");
assert.deepEqual(first.fuelBreakdown,[]);
assert.equal(charts,0,'immediate saved answer must never call separate live chart');
if(process.argv.includes('--disabled')){
 assert.equal(first.liveRefresh,null);assert.equal(scrapes,0);assert.equal(saves,0);
 console.log('Disabled-source full-year query: saved data only, no chart request or scrape.');process.exit(0);
}
assert.equal(first.liveRefresh.status,'pending');
const deferred=await ask('Bihar');assert.equal(deferred.liveRefresh.status,'deferred');
assert.deepEqual(deferred.fuelBreakdown,[]);assert.equal(charts,0);
release();
const finish=async answer=>waitForQueryRefresh(answer.liveRefresh.jobId,{pollMs:10,timeoutMs:5000});
const final=await finish(first);
assert.equal(final.summary.total,2400);
assert.equal(final.fuelBreakdown.reduce((sum,item)=>sum+item.count,0),2400);
assert.equal(charts,1);
for(const [state,nextMode] of [['Bihar','wrong'],['Goa','duplicate'],['Punjab','failed']]){
 mode=nextMode;const before=charts;
 const initial=await ask(state);assert.deepEqual(initial.fuelBreakdown,[]);
 const done=await finish(initial);assert.deepEqual(done.fuelBreakdown,[]);
 assert.equal(charts,before+(mode==='failed'?0:1));
 if(mode==='failed')assert.equal(done.dataStatus,'stale');
}
assert.equal(scrapes,4);assert.equal(saves,3);
console.log('Full-year source fixture: no optional chart on immediate/deferred/failure, one exact reconciled chart after success, mismatched/duplicate breakdowns withheld.');
