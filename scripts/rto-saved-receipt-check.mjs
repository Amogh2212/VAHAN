import assert from "node:assert/strict";
import {buildDailyRegistrationEvidence} from "../lib/rto-daily-registration-contract.mjs";
import {strictRegistrationCount} from "../lib/rto-registration-scopes.mjs";
import {validateRtoDailyReport} from "../lib/rto-daily-snapshots.mjs";
import {validatePublicRegistrationEvidence} from "../lib/public-dashboard-scope.mjs";
import {withRegistrationEvidence} from "./fixtures/rto-stock-evidence.mjs";
const date="2026-11-02",previous="2026-11-01",state="Uttarakhand",rto="Haridwar RTO";
function snapshot(day,total){
 return ["EV","ICE"].flatMap(fuelGroup=>["2W","3W","4W"].map(vehicleCategory=>{
  const report=withRegistrationEvidence({state,rto,status:"success",fuelGroup,vehicleCategory,filtersConfirmed:true,explicitZero:total===0,reportTotal:total,rows:[],snapshotDate:day,targetMonth:day.slice(0,7),scrapedAt:`${day}T08:00:00Z`},{responseHash:(day===date?"a":"b").repeat(64)});
  return {...report,qualityFlags:{sourceEvidence:report.evidence}};
 }));
}
const valid=[...snapshot(previous,10),...snapshot(date,20)];
const build=rows=>buildDailyRegistrationEvidence({date,state,rto,rows});
assert.equal(build(valid).todayBreakdown.total,60);
assert.equal(build(valid).previousDayBreakdown.total,60);
const unchanged=[...snapshot(previous,10),...snapshot(date,10)];
assert.equal(build(unchanged).todayBreakdown.total,0);
assert.equal(build([...snapshot(previous,10),...snapshot(date,5)]).todayBreakdown.total,-30);
const directZero=buildDailyRegistrationEvidence({date:previous,state,rto,rows:snapshot(previous,0)});
assert.equal(directZero.todayBreakdown.total,0);
const stringRows=structuredClone(valid);stringRows[6].reportTotal="20";
assert.equal(build(stringRows).todayBreakdown.total,60);
const invalid=[
 row=>row.reportTotal=null,row=>row.reportTotal=" ",row=>row.reportTotal=false,
 row=>row.reportTotal="0x14",row=>row.reportTotal="2e1",row=>row.reportTotal=20.5,
 row=>row.reportTotal=21,row=>row.reportTotal=0,
 row=>delete row.qualityFlags.sourceEvidence.validation.monthToDateTotal,
 row=>{row.reportTotal=0;row.qualityFlags.sourceEvidence.validation.monthToDateTotal=0;row.qualityFlags.sourceEvidence.validation.zeroConfirmed=false;},
 row=>row.qualityFlags.sourceEvidence.filters.fuels=["PURE EV"],
 row=>row.qualityFlags.sourceEvidence.filters.vehicleClasses="",
 row=>row.vehicleCategory="__proto__",row=>row.fuelGroup="constructor",
 row=>row.qualityFlags.sourceEvidence.filters.archiveScope="ARCHIVED",
 row=>row.qualityFlags.sourceEvidence.filters.targetMonth="2026-10",
 row=>row.qualityFlags.sourceEvidence.validation.timePeriod="2",
 row=>row.qualityFlags.sourceEvidence.validation.mapping.rto="Another RTO",
 row=>row.qualityFlags.sourceEvidence.validation.mapping.rtoCode="99",
 row=>row.scrapedAt="2026-11-01T08:00:00Z",
 row=>row.qualityFlags.sourceEvidence.validation.observedAt="2026-11-01T08:00:00Z",
 row=>{row.state="Uttar Pradesh";row.qualityFlags.sourceEvidence.validation.mapping.state=row.state;},
];
for(const mutate of invalid){
 const rows=structuredClone(valid);mutate(rows[6]);
 assert.equal(build(rows).baselineEligible,false,mutate.toString());
 assert.equal(build(rows).todayBreakdown.total,null,mutate.toString());
}
const other=structuredClone(valid);
for(const row of other.slice(0,6)) {
 row.rto="Other RTO";
 const proof=row.qualityFlags.sourceEvidence;
 proof.validation.mapping.rto=row.rto;proof.validation.mapping.rtoCode="9";proof.filters.rtoCode="9";
}
assert.equal(buildDailyRegistrationEvidence({date,rows:other}).baselineEligible,false);
assert.equal(build([...snapshot(previous,1),...snapshot(date,Number.MAX_SAFE_INTEGER)]).baselineEligible,false);
const g=snapshot(previous,0)[0];assert.doesNotThrow(()=>validateRtoDailyReport(g));assert.doesNotThrow(()=>validatePublicRegistrationEvidence(g));
for(const value of [null,undefined,""," ","0x0",false,0.1,"0","00"]){
 const x=structuredClone(g);x.reportTotal=value;x.evidence.validation.monthToDateTotal=value;
 assert.throws(()=>validateRtoDailyReport(x));
 assert.throws(()=>validatePublicRegistrationEvidence(x));
}
for(const value of [null," ",false,"00","1e2","0x1",1.2,Infinity])assert.equal(strictRegistrationCount(value),null);
console.log("Daily saved receipt evidence: 22 malformed/mixed scope cases withheld, legitimate zero and signed correction retained, invalid collector totals rejected, compatible decimal DB count accepted.");
