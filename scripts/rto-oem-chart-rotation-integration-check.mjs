import assert from "node:assert/strict";
import fs from "node:fs/promises";
import pg from "pg";
import { trackingSourceFixture } from "./fixtures/rto-oem-tracking.mjs";
import { fetchOemTrackingBaselineSegment, fetchTrackedOemSegment } from "../lib/rto-oem-tracking-source.mjs";
import { fetchOemChartSelection } from "../lib/rto-oem-chart-rotation.mjs";
import { createOemBaseline, saveOemBaselineScope, prepareOemChartVersion, saveOemChartScope, finishOemChartVersion,
  getActiveOemBaseline, getOemBaselineForDate, getOemChartFallbackId, getOemBaselineScopes, getOemDailyPending,
  createOemDailyRun, saveOemDailyObservation, getDailyOemTracking } from "../lib/rto-oem-tracking.mjs";
import { RTO_DAILY_CATEGORY_FILTERS, RTO_DAILY_FUEL_FILTERS } from "../lib/rto-daily-snapshots.mjs";

const url = new URL(process.env.DATABASE_URL ?? "postgres://invalid");
if (!["localhost","127.0.0.1","[::1]"].includes(url.hostname)) throw new Error("A local scratch PostgreSQL database is required.");
const client = new pg.Client({ connectionString:url.href, ssl:false });
const schema = `oem_monthly_test_${process.pid}`;
const restricted=process.env.ROLE_FIXTURE_OEM_CHART_RESTRICTED==='1';
if(restricted){assert.equal(url.hostname,'127.0.0.1');assert.equal(url.pathname,'/oem_chart_fixture');assert.equal(url.username,'fixture_oem_writer');}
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
await client.connect();
try {
  if(!restricted){await execute(`create schema ${schema}`);await execute(`set search_path to ${schema}`);const ddl=await fs.readFile(new URL("../db/rto-oem-tracking.sql",import.meta.url),"utf8");await execute(ddl);await execute(ddl);}
  const annual = await createOemBaseline({ sourceCohortRunId:1,cohort },transact);
  await execute("update rto_oem_tracking_baselines set is_active=true,activated_at='2026-11-15T00:00:00Z' where id=$1",[annual.id]);
  await saveOemBaselineScope({baselineId:annual.id,...context,evidence:annualEvidence},transact);
  await saveOemBaselineScope({baselineId:annual.id,...fallbackScope,evidence:group3},transact);
  // A new chart version can take effect on the 15th. A/B/C/D/E are
  // illustrative identities, not a claim about the real Dehradun chart.
  const chartSelection = async (day,names) => (await fetchOemChartSelection({scope:context,date:day,
    now:()=>new Date(`${day}T01:00:00Z`),
    resolveScope:async()=>({stateCode:"UK",rtoCode:"7",vehicleClasses:[],vehicleCategories:["two"],fuels:["85"],
      mapping:{state:context.state,rto:context.rto,stateCode:"UK",rtoCode:"7"}}),
    resolveMaker:async name=>({id:name}),
    fetchImpl:async url=>{
      assert.equal(new URL(url).searchParams.get("timePeriod"),"2");
      return Response.json({labels:names,datasets:[{data:[95,81,60,51,40]}]});
    }
  })).evidence;
  const stage = async (day,names,expectedFallback) => {
    const selection = await chartSelection(day,names);
    const version = await prepareOemChartVersion({annual,date:day},transact);
    const fallbackId = await getOemChartFallbackId({annualId:annual.id,date:day},execute);
    assert.equal(fallbackId,expectedFallback);
    await assert.rejects(saveOemChartScope({baselineId:version.id,fallbackId,scope:context,evidence:{...selection,slot:"2000-12-01"}},transact));
    await saveOemChartScope({baselineId:version.id,fallbackId,scope:context,evidence:selection},transact);
    await saveOemChartScope({baselineId:version.id,fallbackId,scope:fallbackScope,reason:"No names returned"},transact);
    await execute("update rto_oem_tracking_scopes set status='unavailable',error_reason='Test fixture' where baseline_id=$1 and status='pending'",[version.id]);
    return version;
  };
  const start="2027-02-01", half="2027-02-15", prior="2027-02-14", after="2027-02-16";
  const first = await stage(start,["Maker A","Maker B","Maker C","Maker D","Maker E"],annual.id);
  assert.equal((await finishOemChartVersion({baselineId:first.id,date:start},transact)).effectiveDate,start);
  const second = await stage(half,["Maker A","Maker F","Maker C","Maker D","Maker E"],first.id);
  assert.equal((await finishOemChartVersion({baselineId:second.id,date:half},transact)).effectiveDate,half);
  // Use 2027 YTD evidence in the demonstration, saved through normal guards.
  const chartDaily=async (id,date,counts)=>{
    const run=await createOemDailyRun({baselineId:id,date},transact);
    const v=await fetchTrackedOemSegment({...options,year:2027,makers:Object.keys(counts).map(id=>({id,name:id})),
      fetchImpl:trackingSourceFixture({counts}).fetchImpl});
    for(const {evidence} of v.makers) await saveOemDailyObservation({...context,baselineId:id,runId:run.id,makerId:evidence.makerId,date,
      evidence:{...evidence,observedAt:`${date}T10:00:00Z`}},transact);
  };
  await chartDaily(first.id,prior,{"Maker A":1200,"Maker B":630});
  await chartDaily(second.id,half,{"Maker A":1217,"Maker F":900});
  await chartDaily(second.id,after,{"Maker A":1223,"Maker F":912});
  const chartReports=[];
  for(const date of [prior,half,after]) chartReports.push(await getDailyOemTracking({...context,date},execute));
  const [priorReport,swapDay,nextDay]=chartReports.map(r=>r.segments[0]);
  assert.equal(priorReport.selectionDate,start);
  assert.equal(swapDay.selectionDate,half);
  assert.equal(swapDay.makers.find(m=>m.id==="Maker A").dailyChange,17);
  assert.equal(swapDay.makers.find(m=>m.id==="Maker F").dailyChange,null);
  assert.equal(nextDay.makers.find(m=>m.id==="Maker F").dailyChange,12);
  assert.ok(priorReport.makers.some(m=>m.id==="Maker B"));
  assert.ok(!swapDay.makers.some(m=>m.id==="Maker B"));
  assert.deepEqual(chartReports[1].segments[1].makers.map(m=>m.id),["Maker A","Maker B"],"Unverified chart retains the prior list");
  await createOemDailyRun({baselineId:second.id,date:"2027-03-01"},transact);
  const late = await stage("2027-03-01",["Maker A","Maker B","Maker C","Maker D","Maker E"],second.id);
  assert.equal((await finishOemChartVersion({baselineId:late.id,date:"2027-03-01"},transact)).effectiveDate,"2027-03-02");
  assert.equal((await getOemBaselineForDate("2027-03-01",execute)).id,second.id);
  if(process.env.OEM_CHART_PREVIEW_OUTPUT) await fs.writeFile(process.env.OEM_CHART_PREVIEW_OUTPUT,JSON.stringify(chartReports,null,2));
  console.log("PostgreSQL chart rotation passed: first and fifteenth, same-day baseline, next-day delta, unchanged history, and late activation.");
} finally {
  await execute("set search_path to public").catch(()=>{});
  await execute(`drop schema if exists ${schema} cascade`).catch(()=>{});
  await client.end();
}
