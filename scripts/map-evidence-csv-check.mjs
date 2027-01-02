import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
const context=vm.createContext({window:{}});
vm.runInContext(await fs.readFile('public/map-state-table.js','utf8'),context);
const {buildCsv,buildRows}=context.window.VahanMapStateTable;
const names=['Delhi','Goa','Bihar',...Array.from({length:33},(_,i)=>'State '+(i+1))];
const from='2026-12-31T00:00:00.000Z',to='2026-12-31T00:00:10.000Z';
const states=[
 {state:'Delhi',status:'complete',rowCount:3,total:100,evTotal:20,missingMonths:[],evidenceFrom:from,evidenceThrough:to},
 {state:'Goa',status:'complete',rowCount:3,total:0,evTotal:0,missingMonths:[]},
 {state:'Bihar',status:'incomplete',rowCount:1,total:75,evTotal:0,missingMonths:[{month:'2026-11'}]}
];
const scope={from:'2026-11',to:'2026-11',metric:'ev_share',fuelFilters:[],vehicleCategories:[],vehicleClasses:[],norms:[]};
const coverage={availableStates:2,totalStates:36,observationWindow:{from,to,completeStates:2,totalStates:36}};
const options={currentMonth:'2027-01',source:'=unsafe spreadsheet value'};
const csv=buildCsv(names,states,scope,coverage,options);
assert.ok(csv?.startsWith('\uFEFF'));assert.equal(csv.trim().split('\r\n').length,37);
assert.match(csv,/"Delhi","2026-11","2026-11","Closed calendar months","From query","","","",100,20,20,"Complete","2026-12-31T00:00:00.000Z"/);
assert.match(csv,/"Goa","2026-11","2026-11","Closed calendar months","From query","","","",0,0,,"Verified zero",,,/);
assert.match(csv,/"Bihar","2026-11","2026-11","Closed calendar months","From query","","","",,,,"Incomplete",,,/);
assert.match(csv,/"'\=unsafe spreadsheet value"/);assert.match(csv,/Aggregate snapshot window only; per-state time unavailable/);
assert.match(csv,/Unavailable, not zero/);
const active=buildCsv(names,states,scope,coverage,{...options,refreshStatus:'pending'});assert.equal(active,null);
assert.match(buildCsv(names,states,scope,coverage,{...options,refreshStatus:'failed'}),/Refresh failed; saved evidence retained/);
assert.equal(buildCsv(names,states,{...scope,metric:'registrations'},coverage,options),null);
for(const patch of [{state:'Delhi'},{rto:'UP16'},{fuelFilters:['PETROL']},{excludedNorms:['BS VI']},{to:'2027-02'},{cappedFutureDateRange:true},{from:'2026-12'},{vehicleSegment:'2w'}])
 assert.equal(buildCsv(names,states,{...scope,...patch},coverage,options),null,JSON.stringify(patch));
assert.ok(buildCsv(names,states,{...scope,vehicleSegment:'2w',vehicleCategories:['TWO WHEELER(NT)','TWO WHEELER(T)']},coverage,options));
for(const altered of [{...coverage,availableStates:3},{...coverage,observationWindow:null},{...coverage,observationWindow:{...coverage.observationWindow,from:'2026-13-01T00:00:00Z'}},{...coverage,observationWindow:{...coverage.observationWindow,from:'2026-02-30T00:00:00Z'}}])
 assert.equal(buildCsv(names,states,scope,altered,options),null);
for(const altered of [[...states,states[0]],[{...states[0],rowCount:undefined},...states.slice(1)],[{...states[0],evTotal:101},...states.slice(1)],[{...states[0],evidenceFrom:'2026-12-30T00:00:00.000Z'},...states.slice(1)],[{...states[0],missingMonths:['2026-11']},...states.slice(1)]])
 assert.equal(buildCsv(names,altered,scope,coverage,options),null);
assert.equal(buildRows(names,[{...states[0],rowCount:undefined}],{metricValue:x=>x.evShare}).completeCount,0);
const reported=buildRows(names,[{state:'Delhi',rowCount:2,total:100,evTotal:20}],{metricKind:'registrations',metricValue:item=>item.total});
assert.equal(reported.reportedCount,1);assert.equal(reported.completeCount,0);assert.equal(reported.rows[0].total,100);assert.equal(reported.rows[0].ev,null);assert.equal(reported.rows[0].metric,100);assert.equal(reported.rows[0].status,'Reported count');
console.log('Map CSV: all states, partial and explicit zero, evidence windows and scope, invalid/duplicate rows, formula-safe strings, active refresh held.');
