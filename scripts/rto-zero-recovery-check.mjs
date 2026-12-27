import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {proveZero,validateDerivedZero,ZERO_PROOF_METHOD} from "../lib/public-registration-zero.mjs";
import {fetchRegistrationCategory} from "../lib/rto-registration-recovery.mjs";
import {RTO_DAILY_CATEGORY_FILTERS,RTO_DAILY_FUEL_FILTERS as groups} from "../lib/rto-registration-scopes.mjs";
import {validatePublicRegistrationEvidence,verifiedRtoRegistrationSourceSql,PUBLIC_REGISTRATION_SCOPE_CONTRACT} from "../lib/public-dashboard-scope.mjs";
const mapping={state:"Delhi",rto:"DL10",stateCode:"DL",rtoCode:"10",catalogHash:"a".repeat(64)},category=RTO_DAILY_CATEGORY_FILTERS["3W"],expected={...category,stateCode:"DL",rtoCode:"10",targetMonth:"2026-12",mapping};
const {EV,ICE}=groups,all=[...EV,...ICE],baseTime=Date.parse("2026-12-27T12:00:00Z");
const hash=x=>createHash("sha256").update(x).digest("hex");
const row=n=>[{yearAsString:"2026-December",registeredVehicleCount:n}];
function receipt(fuels,response,t,over={},categories=expected.vehicleCategories,map=mapping){
 const params={stateCode:"DL",rtoCode:"10",fromYear:"2026",toYear:"2026",calendarType:"3",timePeriod:"0",archiveTypeAC:"ACTIVE_COMPLIANT",archiveTypeANC:"ACTIVE_NON_COMPLIANT",fitnessCheck:"0",vehicleType:"",archiveTypePA:"",archiveTypeTA:"",archiveTypeNA:"",...over};
 const q=new URLSearchParams(params);fuels.forEach(x=>q.append("vehicleFuels[]",x));categories.forEach(x=>q.append("vehicleSubCategories[]",x));
 const query=q.toString(),responseJson=JSON.stringify(response);
 return {query,responseJson,requestHash:hash("/analytics/publicdashboard/vahandashboard/durationWiseRegistrationTable?"+query),responseHash:hash(responseJson),mapping:map,observedAt:new Date(baseTime+t).toISOString()};
}
const before=n=>receipt(all,row(n),1000),after=n=>receipt(all,row(n),4000),ev=n=>receipt(EV,row(n),2000),iceMissing=receipt(ICE,[],3000),evMissing=receipt(EV,[],2000);
const baseline={expected,groups,missing:["ICE"],unionBefore:before(86),unionAfter:after(86),segments:{EV:ev(86),ICE:iceMissing}};
const checks=[
 ["DL10 stable total",baseline,true],
 ["both absent explicit zero",{...baseline,missing:["EV","ICE"],unionBefore:before(0),unionAfter:after(0),segments:{EV:evMissing,ICE:iceMissing}},true],
 ["positive residual",{...baseline,unionBefore:before(87),unionAfter:after(87)},false],
 ["negative residual",{...baseline,unionBefore:before(85),unionAfter:after(85)},false],
 ["unstable union",{...baseline,unionAfter:after(87)},false],
 ["missing union",{...baseline,unionBefore:receipt(all,[],1000),unionAfter:receipt(all,[],4000)},false],
 ["wrong office",{...baseline,unionBefore:receipt(all,row(86),1000,{rtoCode:"9"})},false],
 ["wrong year",{...baseline,unionBefore:receipt(all,row(86),1000,{fromYear:"2025"})},false],
 ["wrong archive",{...baseline,unionBefore:receipt(all,row(86),1000,{archiveTypePA:"PERMANENT_ARCHIVE"})},false],
 ["wrong category valid hash",{...baseline,unionBefore:receipt(all,row(86),1000,{},["TWO WHEELER(NT)"])},false],
 ["wrong fuel valid hash",{...baseline,unionBefore:receipt(EV,row(86),1000)},false],
 ["invalid count",{...baseline,segments:{EV:receipt(EV,row("86 garbage"),2000),ICE:iceMissing}},false],
 ["duplicate period",{...baseline,segments:{EV:receipt(EV,[...row(86),...row(0)],2000),ICE:iceMissing}},false],
 ["out of observation window",{...baseline,segments:{EV:receipt(EV,row(86),100),ICE:iceMissing}},false],
 ["changed catalog mapping",{...baseline,unionAfter:receipt(all,row(86),4000,{},expected.vehicleCategories,{...mapping,catalogHash:"b".repeat(64)})},false],
 ["overlapping fuel groups",{...baseline,groups:{EV,ICE:[...ICE,EV[0]]}},false],
 ["invalid raw digest",{...baseline,unionAfter:{...after(86),responseHash:"a".repeat(64)}},false],
 ["scope missing but explicit 0",{...baseline,segments:{EV:ev(86),ICE:receipt(ICE,row(0),3000)}},false],
 ["healthy control no recovery",{...baseline,missing:[],segments:{EV:ev(61),ICE:receipt(ICE,row(221),3000)}},false],
 ["cross-day observation",{...baseline,unionAfter:receipt(all,row(86),43200000)},false],
];
for(const [name,opts,want] of checks)assert.equal(Boolean(proveZero(opts)),want,name);
const inputs={state:"Delhi",rto:"DL10",vehicleCategory:"3W",targetMonth:"2026-12"};
const exact=(a,b)=>a.length===b.length&&a.every(x=>b.includes(x));
function mock(sequence){
 let at=0;const requests=[];
 return {requests,fetchSegment:async({fuels,captureMonthlyReceipt})=>{
  const v=sequence[at++];assert(v,'unexpected request');const [bucket,value]=v;
  assert(exact(fuels,bucket==='EV'?EV:bucket==='ICE'?ICE:all));requests.push(bucket);
  if(value==='http')throw Error("HTTP 503");
  const rec=receipt(fuels,value===null?[]:row(value),at*1000);captureMonthlyReceipt(rec);
  if(value===null)throw Error("Public Dashboard returned no explicit monthly registration value for 2026-12; missing evidence is not zero.");
  const filters={...category,stateCode:"DL",rtoCode:"10",targetMonth:"2026-12",fuels,archiveScope:"ACTIVE_ONLY",calendarType:"3",timePeriod:"0"};
  return {total:value,validation:{mapping,requestHash:rec.requestHash,responseHash:rec.responseHash,observedAt:rec.observedAt,contract:PUBLIC_REGISTRATION_SCOPE_CONTRACT,monthToDateTotal:value,sourceRowCount:0,timePeriod:"0",calendarType:"3",targetMonth:"2026-12",zeroConfirmed:value===0},filters,makers:[],explicitZero:value===0,scrapedAt:rec.observedAt,source:"vahan-public-dashboard",metricKind:"registration_month_to_date",oem:{status:"unavailable",reason:"Not verified"}};
 }};
}
let m=mock([["EV",86],["ICE",null],["all",86],["EV",86],["ICE",null],["all",86]]);
let out=await fetchRegistrationCategory({...inputs,fetchSegment:m.fetchSegment});assert.equal(out.EV.segment.total,86);assert.equal(out.ICE.segment.total,0);assert.equal(out.ICE.segment.explicitZero,false);
const s=out.ICE.segment;
const report={state:inputs.state,rto:inputs.rto,fuelGroup:"ICE",vehicleCategory:"3W",reportTotal:s.total,explicitZero:s.explicitZero,scrapedAt:s.scrapedAt,rows:[],metricKind:s.metricKind,source:s.source,evidence:{validation:s.validation,filters:s.filters,oem:s.oem}};
assert(validateDerivedZero(report));assert.doesNotThrow(()=>validatePublicRegistrationEvidence(report));
assert(validateDerivedZero(JSON.parse(JSON.stringify(report))));
for(const mutate of [x=>delete x.evidence.validation.zeroProof,x=>{delete x.evidence.validation.zeroProof;delete x.evidence.validation.zeroSource},x=>x.evidence.validation.zeroProof.unionTotal=99,x=>x.evidence.validation.zeroProof.segments.ICE.responseJson='[{"yearAsString":"2026-December","registeredVehicleCount":0}]',x=>x.evidence.filters.fuels=EV,x=>x.evidence.validation.zeroSource='bogus']){const x=structuredClone(report);mutate(x);assert.throws(()=>validatePublicRegistrationEvidence(x),/derived registration zero proof/)}
m=mock([["EV",null],["ICE",null],["all",null]]);out=await fetchRegistrationCategory({...inputs,fetchSegment:m.fetchSegment});assert(!out.EV.segment&&!out.ICE.segment);assert.equal(m.requests.length,3);
m=mock([["EV",61],["ICE",221]]);out=await fetchRegistrationCategory({...inputs,fetchSegment:m.fetchSegment});assert.equal(out.EV.segment.total,61);assert.equal(out.ICE.segment.total,221);assert.equal(m.requests.length,2);
m=mock([["EV",86],["ICE","http"]]);out=await fetchRegistrationCategory({...inputs,fetchSegment:m.fetchSegment});assert(!out.ICE.segment);assert.equal(m.requests.length,2);
m=mock([["EV",86],["ICE",null],["all",86],["EV",85],["ICE",null],["all",86]]);out=await fetchRegistrationCategory({...inputs,fetchSegment:m.fetchSegment});assert(!out.ICE.segment);
m=mock([["EV",null],["ICE",null],["all",0],["EV",null],["ICE",null],["all",0]]);out=await fetchRegistrationCategory({...inputs,fetchSegment:m.fetchSegment});assert.equal(out.EV.segment.total,0);assert.equal(out.ICE.segment.total,0);assert.equal(out.EV.segment.validation.zeroProof.method,ZERO_PROOF_METHOD);
assert.match(verifiedRtoRegistrationSourceSql(),/stable-explicit-fuel-union-v1/);
console.log("20 receipt controls, six collector scenarios, six forged proof controls and SQL marker checks passed.");

// Optional SQL check uses disposable localhost PostgreSQL, never the project database.
if (process.argv.includes("--postgres")) {
 const url = new URL(process.env.RTO_ZERO_TEST_PG_URL);
 assert.ok(["localhost","127.0.0.1","[::1]"].includes(url.hostname), "Only local PostgreSQL allowed");
 const {default:pg}=await import("pg");
 const client=new pg.Client({connectionString:url.toString(),ssl:false});
 await client.connect();
 try {
  await client.query("create temp table rto_daily_snapshots (report_id int, metric_kind text, vehicle_count int, oem text, source_rank int)");
  await client.query("create temp table zero_reports (id int, state text, rto text, fuel_group text, vehicle_category text, report_total int, explicit_zero boolean, scraped_at timestamptz, snapshot_date date, target_month text, source text, metric_kind text, source_row_count int, evidence jsonb)");
  async function accepted(r){
   await client.query("delete from zero_reports");
   await client.query("insert into zero_reports values (1,$1,$2,$3,$4,$5,$6,$7,'2026-12-27','2026-12',$8,$9,0,$10)",[r.state,r.rto,r.fuelGroup,r.vehicleCategory,r.reportTotal,r.explicitZero,r.scrapedAt,r.source,r.metricKind,r.evidence]);
   const result=await client.query("select count(*)::int n from zero_reports r where "+verifiedRtoRegistrationSourceSql("r"));
   return result.rows[0].n===1;
  }
  assert(await accepted(report), "derived zero accepted by actual SQL");
  const direct=structuredClone(report);delete direct.evidence.validation.zeroSource;delete direct.evidence.validation.zeroProof;direct.explicitZero=true;
  assert(await accepted(direct), "direct zero still accepted");
  direct.reportTotal=1;direct.evidence.validation.monthToDateTotal=1;direct.explicitZero=false;direct.evidence.validation.zeroConfirmed=false;
  assert(await accepted(direct), "direct positive still accepted");
  for(const mutate of [
   x=>{delete x.evidence.validation.zeroSource;delete x.evidence.validation.zeroProof},
   x=>{delete x.evidence.validation.zeroProof},
   x=>{x.explicitZero=true},
   x=>{x.evidence.validation.zeroProof.knownTotal=99},
   x=>{x.evidence.validation.zeroProof.segments.ICE.responseJson='[] '},
   x=>{x.evidence.validation.zeroProof.unionBefore.query+='&tampered=1'},
   x=>{x.evidence.validation.zeroProof.missing=['EV']},
  ]) {const x=structuredClone(report);mutate(x);assert(!await accepted(x), "SQL accepted tampered proof");}
  console.log("PostgreSQL: three valid source forms and seven invalid proof cases passed.");
 } finally {await client.end();}
}
