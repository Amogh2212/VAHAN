// Deliberate closed-month national repair. No network requests or writes on import.
import { reconcileNationalEvidence } from "./national-consistency.mjs";
import { optionsFromHtml } from "./insights-category-collector.mjs";
import { MAP_ALL_RTO, MAP_EV_FUEL_CONTEXT, MAP_EV_FUELS, normalizeMapEvidenceState, auditMapStateEvidence } from "./map-evidence.mjs";
import { replaceRegistrationRows, REGISTRATION_HEADERS } from "./registrations.mjs";
const assert=(ok,message)=>{if(!ok)throw Error(message)};
const count=n=>Number.isSafeInteger(n)&&n>=0;
export const TARGET_PERIODS=["2026-10","2026-11"];
export const MAX_AGE_MS=5*60_000;
const samePeriods=p=>JSON.stringify(p)===JSON.stringify(TARGET_PERIODS);
export function buildNationalRefreshPlan(evidence,now=Date.now()) {
  assert(samePeriods(evidence?.periods),"Refresh is limited to October and November 2026");
  const r=reconcileNationalEvidence(evidence);
  assert(r.eligible&&r.candidateRows.length===6,r.issues.join("; ")||"Incomplete national evidence");
  const start=Math.min(...r.results.map(x=>Date.parse(x.verifiedFrom))),end=Math.max(...r.results.map(x=>Date.parse(x.verifiedAt)));
  assert(Number.isFinite(now)&&Number.isFinite(start)&&Number.isFinite(end)&&now>=end&&now-end<=MAX_AGE_MS,"Evidence is expired or in the future; collect again");
  const states=new Map(optionsFromHtml(evidence.catalogHtml,"stateCode").map(o=>[o.value,normalizeMapEvidenceState(o.label)]));
  assert(states.size===36&&new Set(states.values()).size===36,"State names must be unique");
  return {rows:r.candidateRows,verifiedFrom:new Date(start).toISOString(),verifiedAt:new Date(end).toISOString(),
    months:r.results.map(m=>({period:m.period,total:m.national.total,ev:m.national.ev,states:m.stateRows.map(s=>({...s,state:states.get(s.code)}))}))};
}
function validateStateRows(expected,rows) {
  assert(Array.isArray(rows)&&rows.length===36&&new Set(rows.map(r=>normalizeMapEvidenceState(r.state))).size===36,"Map coverage incomplete or duplicated");
  const byState=new Map(rows.map(r=>[normalizeMapEvidenceState(r.state),r]));
  for(const expectedState of expected.states) {
    const row=byState.get(expectedState.state);
    assert(row?.status==="complete"&&count(row.total)&&count(row.evTotal)&&row.total===expectedState.total&&row.evTotal===expectedState.ev,
      expected.period+" Map mismatch: "+expectedState.state);
  }
}
export function verifyPublicMap(plan, payloads) {
  for(const month of plan.months) {
    const p=payloads[month.period],f=p?.filters;
    assert(f?.from===month.period&&f?.to===month.period&&f?.metric==="ev_share"&&!f.state&&!f.rto&&!f.vehicleSegment&&!f.fuelSegment&&!f.fuelType
      &&["fuelFilters","vehicleCategories","norms","vehicleClasses"].every(k=>Array.isArray(f[k])&&!f[k].length),"Map filters differ");
    assert(p.coverage?.availableStates===36&&p.coverage?.totalStates===36,"Map lacks complete coverage");
    validateStateRows(month,p.states);
  }
}
export function verifySavedNational(plan,payloads) {
  for(const m of plan.months)for(const scope of ["all","ev"]){
    const p=payloads[m.period]?.[scope],f=p?.filters,ev=scope==="ev";
    const expected=plan.rows.filter(r=>r.year===Number(m.period.slice(0,4))&&r.month===Number(m.period.slice(5))&&r.fuel_filter===(ev?MAP_EV_FUEL_CONTEXT:"ALL"));
    assert(f?.state==="INDIA TOTAL"&&f.from===m.period&&f.to===m.period&&p?.summary?.total===(ev?m.ev:m.total)&&Array.isArray(f.fuelFilters)&&JSON.stringify([...f.fuelFilters].sort())===JSON.stringify(ev?[...MAP_EV_FUELS].sort():[])&&!f.rto&&!f.fuelSegment&&!f.fuelType&&["vehicleCategories","norms","vehicleClasses"].every(k=>Array.isArray(f[k])&&!f[k].length),"Saved total mismatch: "+m.period+" "+scope);
    assert(Array.isArray(p.rows)&&p.rows.length===expected.length,"Saved scope rows incomplete");
    for(const row of expected){
      const actual=p.rows.find(r=>r.fuel_type===row.fuel_type);
      assert(actual&&actual.year===row.year&&actual.month===row.month&&actual.state===row.state&&actual.rto===row.rto&&actual.fuel_filter===row.fuel_filter&&
        ["vehicle_category_filter","norms_filter","vehicle_class_filter"].every(k=>actual[k]==="ALL")&&actual.vehicle_count===row.vehicle_count&&Date.parse(actual.scraped_at)>=Date.parse(row.scraped_at),"Saved row or freshness mismatch");
    }
  }
}
// Read only the 72 verified state-month contexts, with exact total and EV fuel
// contexts, while the common writer lock is held. If state evidence differs,
// the transaction aborts before any national replacement. No state writes.
export async function applyNationalRefresh(evidence,{now=()=>Date.now(),save=replaceRegistrationRows}={}) {
  const plan=buildNationalRefreshPlan(evidence,now());
  return save(plan.rows,{beforeWrite:async write=>{
    // Revalidate after waiting for the shared write lock, not just before it.
    buildNationalRefreshPlan(evidence,now());
    for(const month of plan.months){
      const stateNames=month.states.map(s=>s.state);
      const {rows}=await write(`select ${REGISTRATION_HEADERS.join(",")} from registrations where year=$1 and month=$2 and state<>'INDIA TOTAL' and rto=$3 and fuel_filter=any($4::text[]) and vehicle_category_filter='ALL' and norms_filter='ALL' and vehicle_class_filter='ALL'`,
        [Number(month.period.slice(0,4)),Number(month.period.slice(5)),MAP_ALL_RTO,["ALL",MAP_EV_FUEL_CONTEXT]]);
      // Require exact two EV component rows, no arbitrary fuel aliases. The
      // Map helper also checks completeness and timestamp coherence.
      const exact=rows.filter(r=>(r.fuel_filter==="ALL"&&r.fuel_type==="ALL")||(r.fuel_filter===MAP_EV_FUEL_CONTEXT&&MAP_EV_FUELS.includes(r.fuel_type))).map(r=>({...r,scraped_at:new Date(r.scraped_at).toISOString()}));
      assert(exact.length===108,"Database state evidence must contain exactly 108 matching rows per month");
      const audits=auditMapStateEvidence(exact,{states:stateNames,from:month.period,to:month.period,now:new Date(now())});
      validateStateRows(month,audits);
    }
    buildNationalRefreshPlan(evidence,now());
  }});
}
