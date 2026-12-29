import { collectNationalEvidence } from "../lib/national-consistency.mjs";
import { buildNationalRefreshPlan, verifyPublicMap, verifySavedNational, applyNationalRefresh, TARGET_PERIODS } from "../lib/national-refresh-rollout.mjs";
import { MAP_EV_FUELS } from "../lib/map-evidence.mjs";
import { closePool, hasDatabaseUrl } from "../lib/db.mjs";

const origin="https://vahan-to71.onrender.com";
const mode=process.argv[2];
if(!["--dry-run","--apply-approved"].includes(mode)||process.argv.length!==3)throw Error("Use --dry-run or --apply-approved");
const apply=mode==="--apply-approved",expectedCommit=process.env.GITHUB_SHA;
if(apply&&(!hasDatabaseUrl()||process.env.GITHUB_ACTIONS!=="true"||process.env.GITHUB_REF!=="refs/heads/main"||
  process.env.NATIONAL_REFRESH_APPROVAL!=="REFRESH OCTOBER AND NOVEMBER 2026"||!/^[a-f0-9]{40}$/.test(expectedCommit??"")))throw Error("Production refresh requires the approved main-branch manual workflow");
// Fixed public URLs, no user-supplied server. HTTP GETs do not start scrapes.
async function get(path) {
  const r=await fetch(origin+path,{signal:AbortSignal.timeout(30_000),redirect:"error",headers:{"cache-control":"no-cache"}});
  if(!r.ok)throw Error("Saved endpoint unavailable: "+path+" HTTP "+r.status);
  return r.json();
}
async function health() {
  const h=await get("/health");
  if(h.status!=="ok"||h.storage!=="postgres"||h.database?.status!=="ok"||(apply&&h.buildCommit!==expectedCommit))throw Error("Production database or deployed commit gate failed; no refresh");
  return h.buildCommit;
}
async function map() {const out={};for(const m of TARGET_PERIODS)out[m]=await get("/api/map/summary?"+new URLSearchParams({from:m,to:m,metric:"ev_share"}));return out;}
async function national() {
  const out={};for(const m of TARGET_PERIODS){
    const q=new URLSearchParams({state:"INDIA TOTAL",from:m,to:m});
    const all=await get("/api/registrations?"+q);
    for(const fuel of MAP_EV_FUELS)q.append("fuelFilters",fuel);
    const ev=await get("/api/registrations?"+q);
    out[m]={all,ev};
  }return out;
}
let committed=false;
try{
  const beforeCommit=await health();
  const evidence=await collectNationalEvidence(TARGET_PERIODS);
  const plan=buildNationalRefreshPlan(evidence);
  verifyPublicMap(plan,await map());
  const previous=await national();
  const brief=plan.months.map(m=>({month:m.period,savedTotal:previous[m.period].all.summary.total,savedEv:previous[m.period].ev.summary.total,verifiedTotal:m.total,verifiedEv:m.ev,stateChecks:36}));
  if(await health()!==beforeCommit)throw Error("Deployment changed during collection; hold");
  console.log(JSON.stringify({mode,verifiedFrom:plan.verifiedFrom,verifiedAt:plan.verifiedAt,months:brief}));
  if(apply){
    const saved=await applyNationalRefresh(evidence);
    if(saved.skipped||saved.count!==6)throw Error("Expected a complete six-row committed batch");
    committed=true;
    await health();
    verifySavedNational(plan,await national());
    verifyPublicMap(plan,await map());
    await health();
    console.log("Committed six national rows; saved Dashboard/Compare and Map match both verified months. No state or Insights writes.");
  } else console.log("Dry-run complete. No database writes.");
}catch(error){
  console.error((committed?"Post-commit verification failed; inspect current data, do not auto-rollback: ":"Refresh held before commit: ")+error.message);
  process.exitCode=2;
}finally{await closePool();}
