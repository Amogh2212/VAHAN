import assert from 'node:assert/strict';
delete process.env.DATABASE_URL;delete process.env.TELEGRAM_BOT_TOKEN;
process.env.NODE_ENV='test';process.env.TEST_CURRENT_MONTH='2027-01';process.env.VAHAN_DISABLE_LIVE_REFRESH=process.argv.includes('--live')?'0':'1';
process.env.VAHAN_ROLLING_QUERY_REFRESH=process.argv.includes('--rolling')?'1':'0';
const {queryData,waitForQueryRefresh,mapFiltersFromQuery,rollingQueryPlan}=await import('../server.mjs');
const base=(count,extra={})=>({year:2026,month:11,state:'Delhi',rto:'All Vahan4 Running Office',
 fuel_type:'ALL',fuel_segment:'NON_EV',fuel_filter:'ALL',vehicle_category_filter:'ALL',norms_filter:'ALL',vehicle_class_filter:'ALL',
 vehicle_count:count,scraped_at:'2026-12-31T08:00:00Z',source_url:'https://example.invalid/fixture',...extra});
const diesel=(n,extra={})=>base(n,{fuel_type:'DIESEL',fuel_filter:'DIESEL',...extra});
const ev=(fuel,n,extra={})=>base(n,{fuel_type:fuel,fuel_segment:'EV',fuel_filter:'ELECTRIC(BOV)|PURE EV',...extra});
const excluded={query:'Vehicle registrations in Delhi in November 2026 excluding diesel'};
const nonEv={query:'Non EV vehicle registrations in Delhi in November 2026'};
const execute=(rows,input=excluded,extra={})=>queryData(input,{readRegistrationCache:async()=>rows,...extra});
if(!process.argv.includes('--live')){
 for (const [name,rows] of [
  ['missing excluded',[base(100)]],['negative',[base(100),diesel(120)]],
  ['wrong context',[base(100),diesel(20,{fuel_filter:'ALL'})]],
  ['wrong state',[base(100),diesel(20,{state:'Goa'})]],
  ['wrong day',[base(100),diesel(20,{scraped_at:'2026-12-30T08:00:00Z'})]],
  ['duplicate',[base(100),diesel(20),diesel(21)]],
  ['unverified zero',[base(100),diesel(0,{explicit_zero:true})]],
  ['unknown source',[base(100),diesel(20,{source_url:''})]],
  ['future observation',[base(100,{scraped_at:'2099-01-01T00:00:00Z'}),diesel(20,{scraped_at:'2099-01-01T00:00:00Z'})]],
 ]){
  const answer=await execute(rows);
  assert.equal(answer.dataStatus,'missing',name);assert.equal(answer.rows.length,0,name);assert.equal(answer.refreshContext.coverage.complete,false,name);
 }
 const complete=await execute([base(100),diesel(20)]);
 assert.equal(complete.summary.total,80);assert.equal(complete.dataStatus,'complete');assert.equal(complete.rows[0].derived_from_exclusion,true);assert.equal(complete.comparisonEvidence,null);
 assert.equal((await execute([base(100),diesel(0)])).summary.total,100);
 assert.equal((await execute([base(100),diesel(100)])).summary.total,0);
 assert.equal((await execute([base(100),ev('PURE EV',20),ev('ELECTRIC(BOV)',10)],nonEv)).summary.total,70);
 assert.equal((await execute([base(100),ev('PURE EV',20)],nonEv)).dataStatus,'missing');
 const exactPetrol=await execute([base(100),base(25,{fuel_filter:'PETROL',fuel_type:'PETROL'}),diesel(20)],{query:'Petrol vehicle registrations in Delhi November 2026 excluding diesel'});
 assert.equal(exactPetrol.summary.total,25);assert.equal(exactPetrol.dataStatus,'complete');assert.equal(exactPetrol.rows[0].derived_from_exclusion,undefined);
 const national=await execute([base(100,{state:'INDIA TOTAL',rto:'OFFICE'}),base(500,{state:'INDIA TOTAL'})],{filters:{from:'2026-11',to:'2026-11'}});
 assert.equal(national.summary.total,500);
 const oldMismatch=rollingQueryPlan({...complete.filters,from:'2026-05',to:'2026-05'},[base(100,{month:5,scraped_at:'2026-12-30T08:00:00Z'}),diesel(20,{month:5})],'2027-01');
 assert.equal(oldMismatch.refreshGroups.length,2);assert.deepEqual(oldMismatch.missingMonths,[{year:2026,months:[5]}]);
 assert.throws(()=>mapFiltersFromQuery(excluded.query,{from:'2026-11',to:'2026-11'}),/does not yet support derived/);
 assert.throws(()=>mapFiltersFromQuery(nonEv.query,{from:'2026-11',to:'2026-11'}),/does not yet support derived/);
 console.log('Saved fuel exclusions: aggregate minus matching components only, genuine zero, incomplete/malformed evidence held, disjoint explicit fuel remains exact, Map negatives rejected.');
}else{
 let saved=[base(100),diesel(20)],saves=0,observed;
 const refresh=async({bad=false}={})=>{
  const initial=await execute(saved,excluded,{scrape:async(_f,groups)=>{
   observed=groups;
   return groups.map(g=>({success:true,year:g.year,months:g.months,rows:g.filters.selectedFuelTypes?.length
    ?[diesel(bad?125:25,{scraped_at:'2027-01-01T08:05:00Z'})]:[base(120,{scraped_at:'2027-01-01T08:00:00Z'})]}));
  },save:async rows=>{saves++;saved=rows;return {skipped:false,savedRows:rows};}});
  assert.equal(initial.liveRefresh?.status,'pending');return waitForQueryRefresh(initial.liveRefresh.jobId,{pollMs:10,timeoutMs:10000});
 };
 const fresh=await refresh();assert.equal(observed.length,2);assert.equal(fresh.summary.total,95);assert.equal(fresh.dataStatus,'live');assert.equal(fresh.liveRefresh.status,'complete');assert.equal(saves,1);
 assert.equal(fresh.freshness.lastFetchedAt,'2027-01-01T08:00:00.000Z');
 const held=await refresh({bad:true});assert.equal(held.summary.total,95);assert.equal(held.liveRefresh.status,'failed');assert.equal(held.dataStatus,'stale');assert.equal(saves,1);
 console.log('Ordinary/rolling fuel exclusion refresh validates both scopes, saves only source rows, derived count and oldest observation, impossible result retains saved answer.');
}
