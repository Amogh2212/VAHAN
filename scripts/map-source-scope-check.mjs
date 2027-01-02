import assert from 'node:assert/strict';
delete process.env.DATABASE_URL;delete process.env.TELEGRAM_BOT_TOKEN;
process.env.NODE_ENV='test';process.env.TEST_CURRENT_MONTH='2027-01';process.env.VAHAN_DISABLE_LIVE_REFRESH='1';process.env.QUERY_AGENT_MODE='off';
const {validatedMapRefreshRows,startMapRefreshJob,mapFiltersFromQuery,mapSummaryPayload,mapRefreshDisplayRows,coherentMapDisplayRows}=await import('../server.mjs');
const scope=mapFiltersFromQuery('EV share in Delhi in November 2026');
const group={year:2026,months:[11],states:['Delhi'],label:'Delhi total'};
const evGroup={...group,label:'Delhi battery EV',filters:{fuelFilters:['ELECTRIC(BOV)','PURE EV']}};
const row=(fuel,count,extra={})=>({state:'Delhi',year:2026,month:11,rto:'All Vahan4 Running Office',fuel_type:fuel,
  fuel_segment:fuel==='ALL'?'NON_EV':'EV',fuel_filter:fuel==='ALL'?'ALL':'ELECTRIC(BOV)|PURE EV',
  vehicle_category_filter:'ALL',vehicle_class_filter:'ALL',norms_filter:'ALL',vehicle_count:count,
  scraped_at:'2026-12-31T18:30:00Z',source_url:'https://example.invalid/synthetic-source-fixture',...extra});
const total=row('ALL',120),bov=row('ELECTRIC(BOV)',12),pure=row('PURE EV',8);
const run=(items,extra={})=>({success:true,dimension:'fuel',state:'Delhi',year:2026,months:[11],rows:items,...extra});
assert.deepEqual(validatedMapRefreshRows(scope,group,run([total])),[total]);
assert.deepEqual(validatedMapRefreshRows(scope,evGroup,run([bov,pure])),[bov,pure]);
assert.equal(validatedMapRefreshRows(scope,group,run([row('ALL',0)]))[0].vehicle_count,0);
const invalid=[
 ['empty',group,run([])],
 ['failed with rows',group,run([total],{success:false,error:'fixture timeout'})],
 ['wrong state',group,run([{...total,state:'Goa'}])],
 ['wrong RTO',group,run([{...total,rto:'Unrequested office'}])],
 ['wrong month',group,run([{...total,month:10}])],
 ['wrong metadata',group,run([total],{state:'Goa'})],
 ['wrong metadata month',group,run([total],{months:[10]})],
 ['duplicate',group,run([total,total])],
 ['unknown fuel',group,run([{...total,fuel_type:'PETROL'}])],
 ['wrong category',group,run([{...total,vehicle_category_filter:'TWO WHEELER(NT)'}])],
 ['missing context',group,run([{...total,vehicle_category_filter:undefined}])],
 ['missing source',group,run([{...total,source_url:''}])],
 ['inferred zero',group,run([{...total,vehicle_count:0,explicit_zero:true}])],
 ['derived zero',group,run([{...total,vehicle_count:0,derived_from_exclusion:true}])],
 ['archive scope',group,run([{...total,archive_scope:'ACTIVE_AND_ARCHIVED'}])],
 ['negative',group,run([{...total,vehicle_count:-1}])],
 ['blank',group,run([{...total,vehicle_count:''}])],
 ['fraction',group,run([{...total,vehicle_count:1.5}])],
 ['future observation',group,run([{...total,scraped_at:'2040-01-01T00:00:00Z'}])],
 ['preclosure',group,run([{...total,scraped_at:'2026-11-30T18:29:59Z'}])],
 ['missing component',evGroup,run([bov])],
 ['mismatched context',evGroup,run([bov,{...pure,fuel_filter:'ALL'}])],
 ['mixed source',evGroup,run([bov,{...pure,source_url:'https://example.invalid/other'}])],
 ['mixed window',evGroup,run([bov,{...pure,scraped_at:'2026-12-31T17:00:00Z'}])],
];
for(const [name,g,r] of invalid)assert.throws(()=>validatedMapRefreshRows(scope,g,r),undefined,name);
const oldRows=[row('ALL',100,{scraped_at:'2026-12-01T00:00:00Z'}),row('ELECTRIC(BOV)',10,{scraped_at:'2026-12-01T00:00:00Z'}),row('PURE EV',5,{scraped_at:'2026-12-01T00:00:00Z'})];
function detail(payload){return payload.states.find(state=>state.state==='Delhi');}
let releaseEv,releaseSave,sourceCalls=0,saves=0;
const evGate=new Promise(resolve=>releaseEv=resolve),saveGate=new Promise(resolve=>releaseSave=resolve);
const job=startMapRefreshJob({filters:scope,baseRows:oldRows,groups:[group,evGroup],
 runScraper:async(_f,_g,_p,onRun)=>{sourceCalls++;onRun(run([total]));await evGate;onRun(run([bov,pure]));},
 saveRows:async items=>{saves++;assert.deepEqual(items,[total,bov,pure]);await saveGate;return {skipped:false,count:items.length,savedRows:items};}
});
await new Promise(r=>setImmediate(r));
assert.equal(sourceCalls,1);assert.equal(saves,0);assert.equal(job.progress.completedStates,0);assert.equal(job.liveRows.length,0);
assert.equal(job.saveStatuses[0].status,'waiting','the new total alone must not save');
assert.equal(detail(mapSummaryPayload(mapRefreshDisplayRows(job),scope)).total,100);
releaseEv();await new Promise(r=>setImmediate(r));
assert.equal(saves,1,'the two scopes must save in one transaction');
assert.equal(job.progress.completedStates,0);assert.equal(job.liveRows.length,0);
assert.equal(detail(mapSummaryPayload(mapRefreshDisplayRows(job),scope)).evTotal,15);
releaseSave();await job.promise;
assert.equal(job.status,'complete');assert.equal(job.progress.completedStates,1);assert.equal(job.progress.states[0].rowsScraped,3);
assert.equal(detail(job.payload).total,120);assert.equal(detail(job.payload).evTotal,20);
let rejectedSaves=0;
const failure=startMapRefreshJob({filters:scope,baseRows:oldRows,groups:[group,evGroup],repair:{key:'wrong-scope-fixture',priorFilters:{...scope,from:'2025-11',to:'2025-11'},queued:2,missing:[]},
 runScraper:async(_f,_g,_p,onRun)=>{onRun(run([{...total,state:'Goa'}]));onRun(run([bov],{success:false,error:'fixture partial timeout'}));},
 saveRows:async()=>{rejectedSaves++;throw new Error('wrong source must not be saved');}
});
await failure.promise;
assert.equal(rejectedSaves,0);assert.equal(failure.status,'failed');assert.equal(failure.progress.failedStates,1);assert.equal(failure.progress.completedStates,0);
assert.equal(failure.liveRows.length,0);assert.equal(detail(failure.payload).total,100);assert.equal(detail(failure.payload).evTotal,15);
const duplicateBase=[...oldRows,{...oldRows[0],vehicle_count:999}];
assert.equal(detail(mapSummaryPayload(coherentMapDisplayRows(duplicateBase,[],scope,[group,evGroup]).rows,scope)).status,"incomplete","untouched conflicting base must not be deduplicated into apparently valid evidence");
const mixed=coherentMapDisplayRows(oldRows,[total,{...bov,scraped_at:"2027-01-01T02:00:00Z"},{...pure,scraped_at:"2027-01-01T02:00:00Z"}],scope,[group,evGroup]);
assert.equal(mixed.held.length,1);assert.equal(detail(mapSummaryPayload(mixed.rows,scope)).total,100);
let mixedSaves=0;
const mixedJob=startMapRefreshJob({filters:scope,baseRows:oldRows,groups:[group,evGroup],runScraper:async(_f,_g,_p,onRun)=>{onRun(run([total]));onRun(run([{...bov,scraped_at:"2027-01-01T02:00:00Z"},{...pure,scraped_at:"2027-01-01T02:00:00Z"}]));},saveRows:async rows=>{mixedSaves++;return {skipped:false,count:rows.length,savedRows:rows};}});
await mixedJob.promise;assert.equal(mixedJob.status,"failed");assert.equal(mixedSaves,0);assert.equal(detail(mixedJob.payload).total,100);assert.equal(detail(mixedJob.payload).evTotal,15);
const missing=startMapRefreshJob({filters:scope,baseRows:oldRows,groups:[group,evGroup],runScraper:async(_f,_g,_p,onRun)=>onRun(run([total])),saveRows:async()=>{throw new Error('no pair');}});
await missing.promise;assert.equal(missing.status,'failed');assert.equal(missing.progress.failedStates,1);assert.equal(detail(missing.payload).total,100);
console.log(`Map source save gate: ${invalid.length} malformed/incomplete responses rejected; true zero valid; progress requires one atomic pair save; wrong/partial/missing runs never persist or replace saved evidence; mixed scopes retain complete prior observation.`);
