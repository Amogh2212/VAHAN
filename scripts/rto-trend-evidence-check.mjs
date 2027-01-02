import assert from "node:assert/strict";
import {prepareRtoTrend,rtoTrendSegments,prepareRtoFuelScopes,prepareRtoPeriodEvidence,validMonthlyEvChange} from "../public/rto-trend-evidence.js";
const rows=prepareRtoTrend([
 {date:"2026-07-05",ev:0,ice:10,total:10},
 {date:"2026-07-01",ev:10,ice:20,total:30},
 {date:"2026-07-02",ev:11,ice:21,total:32},
 {date:"2026-07-04",ev:-4,ice:7,total:3,status:"correction"},
 {date:"2026-07-06",ev:999,ice:0,total:999,status:"unavailable"},
 {date:"2026-07-06",ev:1,ice:2,total:3},
 {date:"2026-07-07",ev:2,ice:3,total:999},
 {date:"2026-07-08",ev:null,ice:5,total:null},
 {date:"2026-02-30",ev:999,ice:999,total:1998},
]);
assert.equal(rows.length,8);
assert.deepEqual(rows[2],{date:"2026-07-03",ev:null,ice:null,total:null});
assert.equal(rows[3].ev,-4);
assert.equal(rows[4].ev,0);
assert.deepEqual(rows[5],{date:"2026-07-06",ev:null,ice:null,total:null});
assert.equal(rows[6].total,null);
assert.equal(rows[7].ev,null);
assert.equal(rows[7].ice,5);
const path=rtoTrendSegments(rows,"ev",i=>10*i,value=>100-value);
assert.equal(path,"M0.0,90.0 L10.0,89.0 M30.0,104.0 L40.0,100.0 M60.0,98.0");
assert.deepEqual(prepareRtoTrend([{date:"2025-01-01",ev:1},{date:"2026-12-31",ev:2}]),[]);
const scopes=prepareRtoFuelScopes([
 {vehicleCategory:"2W",fuelGroup:"EV",total:0},{vehicleCategory:"2W",fuelGroup:"ICE",total:0},
 {vehicleCategory:"3W",fuelGroup:"EV",total:200},
 {vehicleCategory:"4W",fuelGroup:"EV",total:50},{vehicleCategory:"4W",fuelGroup:"EV",total:51},
 {vehicleCategory:"4W",fuelGroup:"ICE",total:"25"},
]);
assert.deepEqual(scopes,[{label:"2W",ev:0,ice:0,total:0},{label:"3W",ev:200,ice:null,total:null},{label:"4W",ev:null,ice:null,total:null}]);
assert.deepEqual(prepareRtoTrend(scopes,{categoryMode:true}),scopes);
assert.equal(prepareRtoTrend([{label:"4W",ev:3},{label:"2W",ev:1}],{categoryMode:true})[1].ev,null);
console.log("RTO chart evidence: calendar gaps, duplicate dates/scopes withheld, source corrections, true zero, conflicting total and partial fuel scopes passed.");

const weekDates=Array.from({length:7},(_,i)=>`2026-07-${20+i}`);
const week={cadence:"weekly",source:{validationContract:"verified-daily-registration-rollup-v1"},period:{start:"2026-07-20",end:"2026-07-26"},
 trend:weekDates.map(date=>({date,ev:1,ice:2,total:3,status:"available"})),
 coverage:{expectedDays:7,verifiedDays:7,missingDates:[]},
 metrics:{period:{ev:7,ice:14,total:21},subtotal:{ev:7,ice:14,total:21}}};
assert.equal(prepareRtoPeriodEvidence(week).complete,true);
assert.equal(prepareRtoPeriodEvidence({...week,source:{validationContract:"unknown"}}),null);
for(const mutate of [
 p=>p.trend.pop(),p=>p.trend.push(p.trend[0]),p=>p.trend[0].total=999,p=>p.trend[0].status="unknown",
 p=>p.coverage.missingDates=["2026-07-20"],p=>p.coverage.verifiedDays=6,p=>p.metrics.period.total=999,
 p=>p.metrics.subtotal.total=999,p=>p.trend.push({date:"2026-07-27",ev:1,ice:2,total:3,status:"available"}),
]){
 const copy=structuredClone(week);mutate(copy);assert.equal(prepareRtoPeriodEvidence(copy).complete,false,mutate.toString());
}
const month={cadence:"monthly",period:{start:"2026-11-01",end:"2026-11-30"},
 trend:[{date:"2026-11-01",ev:0,ice:9,total:9,status:"available"}],
 coverage:{expectedDays:30,verifiedDays:1,missingDates:Array.from({length:29},(_,i)=>`2026-11-${String(i+2).padStart(2,"0")}`)},
 metrics:{period:{ev:40,ice:60,total:100},subtotal:{ev:0,ice:9,total:9}},
 source:{validationContract:"verified-daily-registration-rollup-v1",fullMonthSource:"official_vahan",fullMonthReceiptKind:"saved_scope_summaries",fullMonthObservedAt:"2026-12-31T10:00:00Z"}};
const cal=prepareRtoPeriodEvidence(month);
assert.equal(cal.official,true);assert.equal(cal.rows.length,30);assert.equal(cal.verifiedDays,1);assert.equal(cal.rows[0].ev,0);assert.equal(cal.rows[1].total,null);
for(const mutate of [
 p=>delete p.source.fullMonthReceiptKind,p=>p.source.fullMonthObservedAt="2026-11-30T08:00:00Z",p=>p.metrics.period.total=101,
]){
 const copy=structuredClone(month);mutate(copy);const held=prepareRtoPeriodEvidence(copy);
 assert.equal(held.official,false);assert.deepEqual(held.values,{ev:0,ice:9,total:9});
}
const change={priorMonth:"2026-10",categories:[{category:"2W",prior:10,current:20,delta:10},{category:"3W",prior:10,current:10,delta:0},{category:"4W",prior:12,current:10,delta:-2}]};
assert.equal(validMonthlyEvChange(change,40,"2026-11"),true);
assert.equal(validMonthlyEvChange({...change,priorMonth:"2026-09"},40,"2026-11"),false);
assert.equal(validMonthlyEvChange(change,41,"2026-11"),false);
assert.equal(validMonthlyEvChange({...change,categories:[change.categories[0],change.categories[0],change.categories[2]]},40,"2026-11"),false);
console.log("RTO period calendar: exact calendar slots, invalid stored coverage/counts held, official receipt independent of Daily gaps, legacy official evidence held, verified category comparison.");
