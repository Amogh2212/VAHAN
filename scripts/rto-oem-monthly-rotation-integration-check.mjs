import assert from "node:assert/strict";
import fs from "node:fs/promises";
import pg from "pg";
import { trackingSourceFixture } from "./fixtures/rto-oem-tracking.mjs";
import { fetchOemTrackingBaselineSegment, fetchTrackedOemSegment } from "../lib/rto-oem-tracking-source.mjs";
import { monthlyOemSelectionEvidence } from "../lib/rto-oem-monthly-pilot.mjs";
import { createOemBaseline, saveOemBaselineScope, prepareOemMonthlyVersion, saveOemMonthlyScope, finishOemMonthlyVersion,
  getActiveOemBaseline, getOemBaselineForDate, getOemMonthlyFallbackId, getOemBaselineScopes, getOemDailyPending,
  createOemDailyRun, saveOemDailyObservation, getDailyOemTracking } from "../lib/rto-oem-tracking.mjs";
import { RTO_DAILY_CATEGORY_FILTERS, RTO_DAILY_FUEL_FILTERS } from "../lib/rto-daily-snapshots.mjs";

const url = new URL(process.env.DATABASE_URL ?? "postgres://invalid");
if (!["localhost","127.0.0.1","[::1]"].includes(url.hostname)) throw new Error("A local scratch PostgreSQL database is required.");
const client = new pg.Client({ connectionString:url.href, ssl:false });
const schema = `oem_monthly_test_${process.pid}`;
const context = { state:"Uttarakhand",rto:"DEHRADUN RTO - UK7",fuelGroup:"EV",vehicleCategory:"2W" };
const cohort = Array.from({length:100},(_,i)=>({ rank:i+1,state:i?"Test state":context.state,rto:i?`Test office ${i}`:context.rto }));
const options = { ...context,year:2025,...RTO_DAILY_CATEGORY_FILTERS["2W"],fuels:RTO_DAILY_FUEL_FILTERS.EV };
const execute = (sql,values) => client.query(sql,values);
const transact = async (fn) => {
  await execute("begin");
  try { const result=await fn(execute); await execute("commit"); return result; }
  catch (error) { await execute("rollback"); throw error; }
};
const annualEvidence = await fetchOemTrackingBaselineSegment({ ...options,fetchImpl:trackingSourceFixture().fetchImpl });
const fallbackScope = { ...context,vehicleCategory:"3W" };
const group3 = await fetchOemTrackingBaselineSegment({ ...options,...RTO_DAILY_CATEGORY_FILTERS["3W"],fetchImpl:trackingSourceFixture().fetchImpl });
const month = "2026-11";
const preparedOn = "2026-12-04";
const activation = "2026-12-05";
const selected = monthlyOemSelectionEvidence({ scope:context,month,total:100,subsetTotal:100,observedAt:`${preparedOn}T02:00:00Z`,
  makerCounts:[{id:"Maker A",name:"Maker A",count:55},{id:"Maker C",name:"Maker C",count:45}],
  source:{headline:{ count:100 },recheck:{ count:100 }} }).evidence;
const fetchDaily = async (day, values) => (await fetchTrackedOemSegment({ ...options,year:2026,
  makers:Object.keys(values).map(id=>({id,name:id})),fetchImpl:trackingSourceFixture({counts:values}).fetchImpl })).makers
  .map(({ evidence }) => ({ ...evidence,observedAt:`${day}T10:00:00Z` }));

await client.connect();
try {
  await execute(`create schema ${schema}`);
  await execute(`set search_path to ${schema}`);
  const ddl=await fs.readFile(new URL("../db/rto-oem-tracking.sql",import.meta.url),"utf8");
  await execute(ddl);
  await execute(ddl); // additive and repeatable on every scheduled run
  const annual = await createOemBaseline({ sourceCohortRunId:1,cohort },transact);
  await execute("update rto_oem_tracking_baselines set is_active=true,activated_at='2026-11-15T00:00:00Z' where id=$1",[annual.id]);
  await saveOemBaselineScope({baselineId:annual.id,...context,evidence:annualEvidence},transact);
  await saveOemBaselineScope({baselineId:annual.id,...fallbackScope,evidence:group3},transact);
  const baseline = await prepareOemMonthlyVersion({annual,date:preparedOn},transact);
  assert.equal((await prepareOemMonthlyVersion({annual,date:preparedOn},transact)).id,baseline.id);
  assert.equal((await getOemBaselineScopes({baselineId:baseline.id},execute)).length,600);
  assert.equal(await getOemMonthlyFallbackId({annualId:annual.id,date:preparedOn},execute),annual.id);
  await assert.rejects(saveOemMonthlyScope({baselineId:baseline.id,fallbackId:annual.id,scope:context,evidence:{...selected,month:"2026-10"}},transact));
  await saveOemMonthlyScope({baselineId:baseline.id,fallbackId:annual.id,scope:context,evidence:selected},transact);
  await saveOemMonthlyScope({baselineId:baseline.id,fallbackId:annual.id,scope:fallbackScope,reason:"Cannot verify fifth place"},transact);
  assert.equal((await finishOemMonthlyVersion({baselineId:baseline.id,date:preparedOn},transact)).pending,598);
  assert.equal((await getOemBaselineForDate(activation,execute)).id,annual.id);
  await execute("update rto_oem_tracking_scopes set status='unavailable',error_reason='Test fixture' where baseline_id=$1 and status='pending'",[baseline.id]);
  const summary=await finishOemMonthlyVersion({baselineId:baseline.id,date:preparedOn},transact);
  assert.equal(summary.refreshed,1);
  assert.equal(summary.effectiveDate,activation);
  assert.equal((await getActiveOemBaseline(execute)).id,annual.id);
  assert.equal((await getOemBaselineForDate(preparedOn,execute)).id,annual.id);
  assert.equal((await getOemBaselineForDate(activation,execute)).id,baseline.id);
  assert.equal(await getOemMonthlyFallbackId({annualId:annual.id,date:"2027-01-01"},execute),baseline.id);
  const daily=async (baselineId,day,values)=>{
    const run=await createOemDailyRun({baselineId,date:day},transact);
    for (const evidence of await fetchDaily(day,values))
      await saveOemDailyObservation({ ...context,baselineId,runId:run.id,makerId:evidence.makerId,date:day,evidence },transact);
  };
  assert.deepEqual((await getOemDailyPending({baselineId:baseline.id,date:activation},execute)).filter(s=>s.vehicleCategory==="2W").map(s=>s.makerId),["Maker A","Maker C"]);
  await daily(annual.id,preparedOn,{"Maker A":20,"Maker B":10});
  await daily(baseline.id,activation,{"Maker A":23,"Maker C":10});
  const response=await getDailyOemTracking({...context,date:activation},execute);
  assert.equal(response.segments[0].selectionMonth,month);
  assert.equal(response.segments[0].makers[0].dailyChange,3);
  assert.equal(response.segments[0].makers[1].dailyChange,null);
  assert.equal(response.segments[1].selectionMonth,null);
  assert.deepEqual(response.segments[1].makers.map(m=>m.id),["Maker A","Maker B"]);
  const old=await getDailyOemTracking({...context,date:preparedOn},execute);
  assert.deepEqual(old.segments[0].makers.map(m=>m.id),["Maker A","Maker B"]);
  await daily(baseline.id,"2026-12-06",{"Maker A":27,"Maker C":15});
  assert.equal((await getDailyOemTracking({...context,date:"2026-12-06"},execute)).segments[0].makers[1].dailyChange,5);
  // In January, an unavailable December scope must retain its November shortlist.
  const january = await prepareOemMonthlyVersion({annual,date:"2027-01-02"},transact);
  await saveOemMonthlyScope({baselineId:january.id,fallbackId:baseline.id,scope:context,reason:"Source gap"},transact);
  const retained = (await getOemBaselineScopes({baselineId:january.id,state:context.state,rto:context.rto},execute))
    .find(s=>s.fuelGroup==="EV" && s.vehicleCategory==="2W");
  assert.equal(retained.evidence.month,month);
  console.log("PostgreSQL monthly rotation passed: 600 scopes, version freeze, per-scope fallbacks, no retroactive changes, daily rollover and newly tracked maker deltas.");
} finally {
  await execute("set search_path to public").catch(()=>{});
  await execute(`drop schema if exists ${schema} cascade`).catch(()=>{});
  await client.end();
}
