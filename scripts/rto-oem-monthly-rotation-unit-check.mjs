import assert from "node:assert/strict";
import { fetchPreviousMonthOemRanking, fetchPreviousMonthNationalOemRanking, nationalOemCandidateIds, monthlyOemSelectionEvidence, previousOemMonth, validateMonthlyOemSelection } from "../lib/rto-oem-monthly-pilot.mjs";
import { parseTrackingArguments, runOemTrackingCollection } from "./collect-rto-oem-tracking.mjs";

const scope = { state:"Maharashtra",rto:"Pune",fuelGroup:"EV",vehicleCategory:"2W" };
const date = "2026-12-04";
assert.equal(previousOemMonth(date),"2026-11");
assert.equal(previousOemMonth("2027-01-01"),"2026-12");
assert.throws(() => previousOemMonth("2026-02-30"));
assert.equal(parseTrackingArguments(["--mode","monthly"]).mode,"monthly");
assert.throws(() => parseTrackingArguments(["--mode","monthly","--refresh"]));
const counts = { "A":20,"B":19,"C":18,"D":17,"E":16 };
const makerCounts = Object.entries(counts).map(([id,count]) => ({ id,name:id,count }));
const selection = monthlyOemSelectionEvidence({ month:"2026-11",scope,total:100,subsetTotal:90,makerCounts,
  observedAt:`${date}T01:00:00Z`,source:{ headline:{ count:100 },recheck:{ count:100 } } });
assert.equal(selection.ranking.status,"verified");
assert.equal(validateMonthlyOemSelection(selection.evidence,scope),true);
assert.equal(validateMonthlyOemSelection({ ...selection.evidence,total:106 },scope),false);
assert.equal(validateMonthlyOemSelection(selection.evidence,{ ...scope,vehicleCategory:"3W" }),false);
assert.equal(validateMonthlyOemSelection({ ...selection.evidence,month:"2026-12" },scope),false);
assert.equal(monthlyOemSelectionEvidence({ month:"2026-11",scope,total:106,subsetTotal:90,makerCounts }).ranking.status,"unavailable");

function sourceFixture({ total = 100, missing = false, second = total, extra = {}, requests = [] } = {}) {
  let head = 0;
  return async (url) => {
    const { pathname,searchParams } = new URL(url);
    requests.push({pathname,makers:searchParams.getAll("vehicleMakers[]")});
    if (pathname.endsWith("top5Makerchart")) return Response.json({ labels:Object.keys(counts),datasets:[{ data:Object.values(counts) }] });
    assert.ok(pathname.endsWith("durationWiseRegistrationTable"));
    const list = searchParams.getAll("vehicleMakers[]");
    const value = list.length ? list.reduce((sum, maker) => sum+(counts[maker] ?? extra[maker] ?? 0),0) : head++ ? second : total;
    return Response.json(missing ? [] : [{ yearAsString:"2026 November",registeredVehicleCount:value }]);
  };
}
const sourceOptions = { scope,date,extraMakerIds:[],previousMakers:[{ id:"A",name:"A" }], resolveMaker:async (name) => ({ id:name,name }),
  resolveScope:async () => ({ stateCode:"MH",rtoCode:"12",vehicleClasses:[],vehicleCategories:["TW"],fuels:["EV"] }) };
assert.equal((await fetchPreviousMonthOemRanking({ ...sourceOptions,fetchImpl:sourceFixture() })).ranking.status,"verified");
assert.equal((await fetchPreviousMonthOemRanking({ ...sourceOptions,fetchImpl:sourceFixture({ total:106 }) })).ranking.status,"unavailable");
assert.equal((await fetchPreviousMonthOemRanking({ ...sourceOptions,fetchImpl:sourceFixture({ missing:true }) })).evidence,undefined);
assert.match((await fetchPreviousMonthOemRanking({ ...sourceOptions,fetchImpl:sourceFixture({ second:101 }) })).ranking.reason,/changed/);

const fastRequests = [];
const fast = await fetchPreviousMonthOemRanking({ ...sourceOptions, extraMakerIds:["F"], fetchImpl:sourceFixture({ requests:fastRequests }) });
assert.equal(fast.extraMakersChecked,0);
assert.ok(fastRequests.every(req=>!req.makers.includes("F")), "Do not expand a certified shortlist");
const rescueRequests = [];
const rescued = await fetchPreviousMonthOemRanking({ ...sourceOptions,extraMakerIds:["F","A","F"],
  fetchImpl:sourceFixture({total:106,extra:{F:5},requests:rescueRequests}) });
assert.equal(rescued.extraMakersChecked,1);
assert.equal(rescued.ranking.status,"verified");
assert.equal(rescued.ranking.remainder,11);
assert.equal(validateMonthlyOemSelection(rescued.evidence,scope),true);
assert.equal(rescueRequests.filter(r=>r.makers.join(",")==="A").length,1,"Reuse the fast pass's counts");
assert.equal(rescueRequests.filter(r=>r.makers.join(",")==="F").length,1,"Deduplicate the expansion");
const unproven = await fetchPreviousMonthOemRanking({ ...sourceOptions,extraMakerIds:["F"],
  fetchImpl:sourceFixture({total:108,extra:{F:1}}) });
assert.equal(unproven.extraMakersChecked,1);
assert.equal(unproven.evidence,undefined,"When coverage remains inadequate, keep the fallback");
const failedSourceRequests = [];
const missing = await fetchPreviousMonthOemRanking({...sourceOptions,extraMakerIds:["F"],
  fetchImpl:sourceFixture({missing:true,requests:failedSourceRequests})});
assert.equal(missing.evidence,undefined);
assert.equal(failedSourceRequests.length,1,"Missing headline does not trigger expansion");
await assert.rejects(fetchPreviousMonthOemRanking({ ...sourceOptions,extraMakerIds:Array.from({length:45},(_,i)=>String(i)),
  fetchImpl:sourceFixture() }),/oversized/);

const india = {state:"All India",rto:"All RTOs",fuelGroup:"EV",vehicleCategory:"2W"};
const indiaRanking = { ranking:{...selection.ranking,scope:india} };
assert.deepEqual(nationalOemCandidateIds(indiaRanking,"2026-11"),["A","B","C","D","E"]);
assert.deepEqual(nationalOemCandidateIds(indiaRanking,"2026-10"),[]);
assert.deepEqual(nationalOemCandidateIds({...selection},"2026-11"),[]);
const priorityRequests = [];
const prioritized = await fetchPreviousMonthOemRanking({...sourceOptions,priorityMakerIds:["F","A"],previousMakers:[{id:"A",name:"A"}],
  fetchImpl:sourceFixture({ requests:priorityRequests })});
assert.deepEqual(priorityRequests.filter(r=>r.makers.length===1).map(r=>r.makers[0]),["F","A","B","C","D","E"]);
assert.equal(prioritized.ranking.status,"verified");
assert.ok(!prioritized.ranking.makers.some(m=>m.id==="F"),"A national maker cannot take a local slot without local counts");

const nationalSource = sourceFixture();
const option = (id, items) => `<select id="${id}">${items.map(([value,label])=>`<option value="${value}">${label}</option>`).join("")}</select>`;
const {RTO_DAILY_CATEGORY_FILTERS,RTO_DAILY_FUEL_FILTERS} = await import("../lib/rto-daily-snapshots.mjs");
const select = (id, values) => option(id,values.map(x=>[x,x]));
const national = await fetchPreviousMonthNationalOemRanking({date,extraMakerIds:[],fetchImpl:async url=>{
  const {pathname,searchParams} = new URL(url);
  if (pathname.endsWith("/vahan")) return new Response(
    option("stateCode",[["","--- Select State ---"]])+option("rtoCode",[["0","--- Select RTO ---"]])
    +select("vehicleSubCategory",RTO_DAILY_CATEGORY_FILTERS["2W"].vehicleCategories)
    +select("vehicleClass",RTO_DAILY_CATEGORY_FILTERS["2W"].vehicleClasses??[])
    +select("vehicleFuel",RTO_DAILY_FUEL_FILTERS.EV));
  if(pathname.endsWith("/vehicle-makers")) return Response.json([searchParams.get("search")]);
  assert.equal(searchParams.get("rtoCode"),"0");
  assert.ok(!searchParams.get("stateCode"),"Do not use a state or RTO filter on the national request");
  return nationalSource(url);
}});
assert.deepEqual(nationalOemCandidateIds(national,"2026-11"),["A","B","C","D","E"]);

const cohort = Array.from({length:100},(_,i) => ({rank:i+1,state:scope.state,rto:i? `RTO ${i+1}`:scope.rto}));
const annual = {id:"1",selection_year:2025,cohort};
const rows = [scope,{...scope,vehicleCategory:"3W"}].map(s=>({...s,status:"pending"}));
const writes = [];
const seen = [];
const priorList = [{id:"Old A",name:"Old A"}];
const deps = {
  now:()=>Date.parse(`${date}T01:00:00Z`), log:()=>{}, acquireLock:async()=>()=>{},
  fetchNational:async()=>indiaRanking,
  fetchMonthly:async ({scope,previousMakers,priorityMakerIds,beforeRequest})=>{
    assert.deepEqual(priorityMakerIds,scope.vehicleCategory==="2W"?["A","B","C","D","E"]:[]);
    seen.push(scope);
    assert.deepEqual(previousMakers,priorList);
    await beforeRequest();
    return scope.vehicleCategory === "2W" ? selection : { ranking:{ status:"unavailable",reason:"Unmeasured makers" } };
  },
  sleep:async()=>{},
  store:{
    getActiveOemBaseline:async()=>annual,
    prepareOemMonthlyVersion:async()=>({ ...annual,id:"3" }),
    getOemMonthlyFallbackId:async()=> "2",
    getOemBaselineScopes:async ({baselineId})=>baselineId==="3"?rows:[...rows].map(r=>({...r,makers:priorList})),
    saveOemMonthlyScope:async item=>{writes.push(item);rows.find(r=>r.vehicleCategory===item.scope.vehicleCategory).status="verified";},
    finishOemMonthlyVersion:async()=>({status:"partial",pending:598,effectiveDate:null})
  },
};
const monthly = await runOemTrackingCollection(parseTrackingArguments(["--mode","monthly","--limit","1"]),deps);
assert.equal(monthly.audit.attempted,2);
assert.equal(monthly.audit.fallbackCount,1);
assert.equal(writes[0].evidence.month,"2026-11");
assert.equal(writes[1].fallbackId,"2");
assert.equal(writes[1].evidence,undefined);
await runOemTrackingCollection(parseTrackingArguments(["--mode","monthly","--limit","1"]),deps);
assert.equal(seen.length,2,"A resumed run must not refetch a prepared scope");

let usedDailyId;
const observed = await runOemTrackingCollection(parseTrackingArguments(["--mode","daily"]),{
  ...deps,store:{
    getActiveOemBaseline:async()=>annual,getOemBaselineForDate:async()=>({...annual,id:"3",tracking_month:"2026-12-01"}),
    createOemDailyRun:async ({baselineId})=>{usedDailyId=baselineId;return {id:"10"};},
    getOemDailyPending:async ({baselineId})=>{assert.equal(baselineId,"3");return [];},
    pruneOemTrackingEvidence:async()=>{},getOemBaselineScopes:async()=>[],listOemDailyObservations:async()=>[],
    finishOemDailyRun:async()=>{}
  },
});
assert.equal(usedDailyId,"3");
assert.equal(observed.audit.baselineId,"3");
console.log("OEM monthly rotation checks passed: prior-month verification, failed-scope fallback, resumption, dated daily selection.");
