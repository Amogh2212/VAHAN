import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { collectNationalEvidence, reconcileNationalEvidence, STATE_CODES } from "../lib/national-consistency.mjs";
import { GROUPS } from "../lib/insights-category-collector.mjs";
import { MAP_EV_FUELS, MAP_EV_FUEL_CONTEXT } from "../lib/map-evidence.mjs";
import { selectRegistrationAnswerRows } from "../lib/registration-answer-evidence.mjs";
const months=["2026-10","2026-11"];
const sha=s=>createHash("sha256").update(s).digest("hex");
const select=(name,labels)=>'<select id="'+name+'"><option value="0">All</option>'+labels.map((label,i)=>'<option value="'+label+'">'+label+'</option>').join("")+'</select>';
const html=select("vehicleCategoryGroup",GROUPS)+select("vehicleFuel",[...MAP_EV_FUELS,"PETROL"])+select("stateCode",STATE_CODES);
let call=0;
const clock=()=>new Date(Date.UTC(2026,11,29,5,0,call++));
const client={page:async()=>html,table:async params=>{
  const state=Boolean(params.stateCode), f=params.vehicleFuels;
  assert.equal(params.calendarType,"3");assert.equal(params.timePeriod,"0");
  assert.equal(params.archiveTypeAC,"ACTIVE_COMPLIANT");assert.equal(params.archiveTypeANC,"ACTIVE_NON_COMPLIANT");
  const value=f.length===0?1000:f.length===2?100:f[0]===MAP_EV_FUELS[0]?75:25;
  const factor=state?1:36;
  return [{yearAsString:"2026-Oct",registeredVehicleCount:value*factor},{yearAsString:"2026-Nov",registeredVehicleCount:(value*factor)*2}];
}};
const evidence=await collectNationalEvidence(months,{client,now:clock});
let tests=0;
const test=(name,fn)=>{fn();tests++;console.log("PASS "+name)};
const original=()=>structuredClone(evidence);
const hold=(e,pattern)=>{const r=reconcileNationalEvidence(e);assert.equal(r.eligible,false);assert.equal(r.candidateRows.length,0);assert.match(r.issues.join(" "),pattern);};
const change=(receipt,fn)=>{const body=JSON.parse(receipt.responseJson);fn(body);receipt.responseJson=JSON.stringify(body);receipt.responseHash=sha(receipt.responseJson)};
test("exact national/state reconciliation over two months",()=>{
 const r=reconcileNationalEvidence(evidence);assert.equal(r.eligible,true);assert.equal(r.candidateRows.length,6);
 assert.deepEqual(r.results.map(x=>x.national),[{total:36000,ev:3600},{total:72000,ev:7200}]);
 assert.ok(r.results.every(x=>x.states.count===36&&x.difference.total===0&&x.difference.ev===0));
 const totals=selectRegistrationAnswerRows(r.candidateRows.filter(x=>x.fuel_filter==="ALL"));
 const ev=selectRegistrationAnswerRows(r.candidateRows.filter(x=>x.fuel_filter===MAP_EV_FUEL_CONTEXT));
 assert.equal(totals.reduce((s,x)=>s+x.vehicle_count,0),108000);
 assert.equal(ev.reduce((s,x)=>s+x.vehicle_count,0),10800);
});
test("one state absent",()=>{const e=original();delete e.states.DL;hold(e,/state coverage/)});
test("missing EV row is not zero",()=>{const e=original();change(e.states.DL.ev,a=>a.shift());hold(e,/Missing requested monthly row/)});
test("explicit EV zero allowed with national reconciliation",()=>{const e=original();change(e.states.DL.ev,a=>a[0].registeredVehicleCount=0);for(const k of ["before","after"]){change(e[k].ev,a=>a[0].registeredVehicleCount-=100);change(e[k][MAP_EV_FUELS[0]],a=>a[0].registeredVehicleCount-=75);change(e[k][MAP_EV_FUELS[1]],a=>a[0].registeredVehicleCount-=25);}assert.equal(reconcileNationalEvidence(e).eligible,true)});
test("tampered response is rejected",()=>{const e=original();e.states.DL.total.responseJson="[]";hold(e,/Invalid receipt/)});
test("state filter accidentally ignored",()=>{const e=original();change(e.states.DL.total,a=>a[0].registeredVehicleCount=36000);hold(e,/national and state sum differ/)});
test("wrong state filter rejected despite authentic other receipt",()=>{const e=original();e.states.DL.total=e.states.MH.total;hold(e,/Invalid receipt/)});
test("national changed mid-run",()=>{const e=original();change(e.after.total,a=>a[0].registeredVehicleCount++);hold(e,/National values changed/)});
test("EV component mismatch",()=>{const e=original();for(const k of ["before","after"])change(e[k][MAP_EV_FUELS[0]],a=>a[0].registeredVehicleCount++);hold(e,/EV components differ/)});
test("state EV exceeds total",()=>{const e=original();change(e.states.DL.ev,a=>a[0].registeredVehicleCount=1001);hold(e,/State EV exceeds total/)});
test("same state catalog cannot be silently shortened",()=>{const e=original();e.catalogHtml=e.catalogHtml.replace('<option value="DL">DL</option>','');e.catalogHash=sha(e.catalogHtml);hold(e,/state catalog changed/)});
test("state observation outside bracket",()=>{const e=original();e.states.DL.total.observedAt="2026-12-29T04:00:00Z";hold(e,/not bracketed/)});
test("stale mixed-window capture",()=>{const e=original();e.before.total.observedAt="2026-12-29T04:00:00Z";hold(e,/window too long/)});
test("national total mismatch for one month withholds entire batch",()=>{const e=original();change(e.states.DL.total,a=>a[1].registeredVehicleCount++);hold(e,/national and state sum differ/)});
test("duplicate month row rejected",()=>{const e=original();change(e.states.DL.total,a=>a.push(a[0]));hold(e,/duplicate/)});
test("malformed count rejected",()=>{const e=original();change(e.states.DL.total,a=>a[0].registeredVehicleCount=null);hold(e,/Malformed/)});
test("fractions and negative counts rejected",()=>{const e=original();change(e.states.DL.total,a=>a[0].registeredVehicleCount=-1);hold(e,/Malformed/)});
test("invalid period rejected",()=>{const e=original();e.periods=["2026-13"];hold(e,/unique months/)});
console.log(tests+" consistency checks passed");
// Verify the real Dashboard/Compare shared answer builder's filtered timestamp,
// not a global database timestamp. The branch is isolated, no live calls.
const { evidenceWindow, mapObservationWindow }=await import("../lib/registration-evidence-window.mjs");
const { dashboardPayload }=await import("../server.mjs");
test("timestamp window refuses missing observations",()=>{
 assert.deepEqual(evidenceWindow(["2026-12-29T05:00:00Z",null]),{from:null,to:null});
 const w=evidenceWindow(["2026-12-29T05:01:00Z","2026-12-29T05:00:00Z"]);
 assert.deepEqual(w,{from:"2026-12-29T05:00:00.000Z",to:"2026-12-29T05:01:00.000Z"});
});
test("Map observation window reports partial coverage honestly",()=>{
 assert.deepEqual(mapObservationWindow([{status:"complete",evidenceFrom:"2026-12-29T05:00:00Z",evidenceThrough:"2026-12-29T05:01:00Z"},{status:"incomplete"}]),{from:"2026-12-29T05:00:00.000Z",to:"2026-12-29T05:01:00.000Z",completeStates:1,totalStates:2});
});
test("shared Dashboard/Compare payload uses actual selected rows",()=>{
 const rows=reconcileNationalEvidence(evidence).candidateRows;
 const total=dashboardPayload({filters:{state:"INDIA TOTAL",from:"2026-10",to:"2026-11"},rows,missingMonths:[]});
 assert.equal(total.summary.total,108000);
 assert.equal(total.freshness.lastFetchedAt,rows.filter(r=>r.fuel_type==="ALL")[0].scraped_at);
 const ev=dashboardPayload({filters:{state:"INDIA TOTAL",from:"2026-10",to:"2026-11",selectedFuelTypes:MAP_EV_FUELS,fuelFilters:MAP_EV_FUELS},rows,missingMonths:[]});
 assert.equal(ev.summary.total,10800);
 assert.equal(ev.rows.length,4);
});
console.log(tests+" total checks passed");
