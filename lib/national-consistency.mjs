// Read-only consistency rehearsal: no production DB/queue/publisher imports.
// The edition is only eligible when exact national observations bracket a
// complete state cohort collected using the same source and filters.
import { createHash } from "node:crypto";
import { makeClient, requestParams, parseMonthCount, catalogFromHtml, optionsFromHtml, queryString } from "./insights-category-collector.mjs";
import { MAP_EV_FUELS, MAP_EV_FUEL_CONTEXT, MAP_ALL_RTO } from "./map-evidence.mjs";

export const SOURCE = "https://analytics.parivahan.gov.in/analytics/publicdashboard/vahan?lang=en";
export const STATE_CODES = "AN AP AR AS BR CH CG DL GA GJ HR HP JK JH KA KL LA LD MP MH MN ML MZ NL OR PY PB RJ SK TN TG TR DD UP UK WB".split(" ").sort();
const SCOPES = ["total", "ev", ...MAP_EV_FUELS];
const sha = s => createHash("sha256").update(s).digest("hex");
const nonnegative = n => Number.isSafeInteger(n) && n >= 0;
const periodValid = p => /^20\d{2}-(0[1-9]|1[0-2])$/.test(p);
const assert = (ok,msg) => { if (!ok) throw new Error(msg); };
const exactSet = (actual, expected) => Array.isArray(actual) && actual.length === expected.length && new Set(actual).size === expected.length && expected.every(v => actual.includes(v));
function fuelCodes(catalog) {
  const labels = catalog.fuels.filter(f => f.batteryElectric).map(f => f.label.toUpperCase());
  assert(exactSet(labels, MAP_EV_FUELS), "Unexpected EV definition");
  return Object.fromEntries(MAP_EV_FUELS.map(label => [label, catalog.fuels.find(f=>f.label.toUpperCase()===label).value]));
}
function params(period, code, scope, fuels) {
  const codes = scope === "total" ? [] : scope === "ev" ? MAP_EV_FUELS.map(f=>fuels[f]) : [fuels[scope]];
  return {...requestParams(period, [], codes), ...(code ? {stateCode:code}: {})};
}
function capture(client, period, code, scope, fuels, now) {
  return (async () => {
    const query = queryString(params(period,code,scope,fuels),{arrayFormat:"brackets"});
    const body = await client.table(params(period,code,scope,fuels));
    const responseJson = JSON.stringify(body);
    return { query, requestHash:sha(query), responseJson,responseHash:sha(responseJson), observedAt:now().toISOString() };
  })();
}
function count(receipt, period, code, scope, fuels, {allowMissing=false}={}) {
  const expected = queryString(params(period,code,scope,fuels),{arrayFormat:"brackets"});
  assert(receipt?.query===expected && receipt.requestHash===sha(expected) && typeof receipt.responseJson==="string" && receipt.responseHash===sha(receipt.responseJson), "Invalid receipt / filter: "+code+" "+scope);
  const observed = Date.parse(receipt.observedAt);
  assert(Number.isFinite(observed),"Invalid capture time");
  try{return {value:parseMonthCount(JSON.parse(receipt.responseJson),period),observed};}
  catch(error){
    // Only a well-formed sparse response with the exact requested row absent
    // may participate in the separate residual proof. Parse errors and wrong
    // receipt identity are never converted to missing or zero.
    if(allowMissing&&error.message==="Missing requested monthly row: "+period)return {value:null,observed,missing:true};
    throw error;
  }
}
export function reconcileNationalEvidence(evidence, { maxWindowMs=15*60_000, requireStateComponents=false }={}) {
  const issues=[], results=[];
  let catalog, fuels;
  try {
    assert(typeof evidence?.catalogHtml==="string" && evidence.catalogHash===sha(evidence.catalogHtml),"Invalid catalog receipt");
    catalog=catalogFromHtml(evidence.catalogHtml);
    fuels=fuelCodes(catalog);
    const stateValues=optionsFromHtml(evidence.catalogHtml,"stateCode").map(o=>o.value);
    assert(exactSet(stateValues,STATE_CODES),"Official state catalog changed; review required");
    assert(Array.isArray(evidence.periods)&&evidence.periods.length>0&&new Set(evidence.periods).size===evidence.periods.length&&evidence.periods.every(periodValid)&&new Set(evidence.periods.map(p=>p.slice(0,4))).size===1,"Expected unique months in one year");
    assert(exactSet(Object.keys(evidence.states??{}),STATE_CODES),"Incomplete or duplicate state coverage");
    assert(exactSet(Object.keys(evidence.before??{}),SCOPES)&&exactSet(Object.keys(evidence.after??{}),SCOPES),"Missing national observations");
    for(const state of STATE_CODES) assert(exactSet(Object.keys(evidence.states[state]??{}),requireStateComponents?SCOPES:["total","ev"]),"Incomplete state scopes: "+state);
  } catch(err) { return {eligible:false,issues:[err.message],results:[],candidateRows:[]}; }
  const candidateRows=[];
  for(const period of evidence.periods) {
    try {
      const timestamps=[];
      const read=(receipt,code,scope,allowMissing=false)=>{const c=count(receipt,period,code,scope,fuels,{allowMissing});timestamps.push(c.observed);return c;};
      const before=Object.fromEntries(SCOPES.map(s=>[s,read(evidence.before[s],"",s)]));
      const states=STATE_CODES.map(code=>{
        const total=read(evidence.states[code].total,code,"total"), ev=read(evidence.states[code].ev,code,"ev");
        assert(ev.value<=total.value,"State EV exceeds total: "+code);
        const components=requireStateComponents?Object.fromEntries(MAP_EV_FUELS.map(f=>[f,read(evidence.states[code][f],code,f,true)])):null;
        if(components){
          const missing=MAP_EV_FUELS.filter(f=>components[f].missing);
          if(missing.length){
            // The two exact fuel labels partition the directly observed EV
            // union. Recover only a proven residual ZERO, never an unknown
            // or positive residual. National component checks below provide
            // independent reconciliation across all 36 states.
            assert(missing.length===1,"Both state EV components absent: "+code);
            const absent=missing[0],other=MAP_EV_FUELS.find(f=>f!==absent);
            assert(nonnegative(components[other].value)&&components[other].value===ev.value,"State EV component missing without zero residual proof: "+code+" "+absent);
            components[absent]={...components[absent],value:0,zeroProof:{method:"direct_union_minus_explicit_other",missingFuel:absent,otherFuel:other,unionCount:ev.value,otherCount:components[other].value,
              missingRequestHash:evidence.states[code][absent].requestHash,missingResponseHash:evidence.states[code][absent].responseHash,
              unionRequestHash:evidence.states[code].ev.requestHash,unionResponseHash:evidence.states[code].ev.responseHash,
              otherRequestHash:evidence.states[code][other].requestHash,otherResponseHash:evidence.states[code][other].responseHash}};
          }
        }
        if(components)assert(MAP_EV_FUELS.reduce((sum,f)=>sum+components[f].value,0)===ev.value,"State EV components differ from direct union: "+code);
        return {code,total:total.value,ev:ev.value,...(components?{components,totalObserved:total.observed}:{})};
      });
      const after=Object.fromEntries(SCOPES.map(s=>[s,read(evidence.after[s],"",s)]));
      const beforeEnd=Math.max(...Object.values(before).map(x=>x.observed)), afterStart=Math.min(...Object.values(after).map(x=>x.observed));
      assert(afterStart>=beforeEnd && STATE_CODES.every(code=>(requireStateComponents?SCOPES:["total","ev"]).every(s=>{const t=Date.parse(evidence.states[code][s].observedAt);return t>=beforeEnd && t<=afterStart;})),"State observations not bracketed");
      assert(Math.max(...timestamps)-Math.min(...timestamps)<=maxWindowMs,"Capture window too long");
      assert(SCOPES.every(s=>before[s].value===after[s].value),"National values changed during collection");
      const total=after.total.value, ev=after.ev.value;
      assert(nonnegative(total)&&nonnegative(ev)&&ev<=total,"Invalid national counts");
      assert(MAP_EV_FUELS.reduce((sum,f)=>sum+after[f].value,0)===ev,"National EV components differ from direct union");
      const stateTotal=states.reduce((sum,s)=>sum+s.total,0), stateEv=states.reduce((sum,s)=>sum+s.ev,0);
      if(requireStateComponents)for(const f of MAP_EV_FUELS)assert(states.reduce((sum,s)=>sum+s.components[f].value,0)===after[f].value,"State fuel component sum differs from national: "+f);
      const same = stateTotal===total && stateEv===ev;
      results.push({period,national:{total,ev},states:{count:states.length,total:stateTotal,ev:stateEv},stateRows:states,difference:{total:total-stateTotal,ev:ev-stateEv},verifiedFrom:new Date(Math.min(...timestamps)).toISOString(),verifiedAt:new Date(Math.max(...timestamps)).toISOString(),eligible:same});
      if(!same){issues.push(period+": Direct national and state sum differ");continue;}
      const base={year:Number(period.slice(0,4)),month:Number(period.slice(5)),state:"INDIA TOTAL",rto:MAP_ALL_RTO,vehicle_category_filter:"ALL",norms_filter:"ALL",vehicle_class_filter:"ALL",source_url:SOURCE};
      candidateRows.push({...base,fuel_segment:"NON_EV",fuel_type:"ALL",fuel_filter:"ALL",vehicle_count:total,scraped_at:new Date(after.total.observed).toISOString()});
      for(const f of MAP_EV_FUELS)candidateRows.push({...base,fuel_segment:"EV",fuel_type:f,fuel_filter:MAP_EV_FUEL_CONTEXT,vehicle_count:after[f].value,scraped_at:new Date(after[f].observed).toISOString()});
    } catch(err){issues.push(period+": "+err.message);}
  }
  const eligible=issues.length===0&&results.length===evidence.periods.length;
  return {eligible,issues,results,candidateRows:eligible?candidateRows:[]};
}
export async function collectNationalEvidence(periods,{client=makeClient({delayMs:1800,arrayFormat:"brackets"}),now=()=>new Date(),includeStateComponents=false}={}) {
  const ist=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit"}).formatToParts(now());
  const current=ist.find(p=>p.type==="year").value+"-"+ist.find(p=>p.type==="month").value;
  assert(Array.isArray(periods)&&periods.length>0&&periods.every(p=>periodValid(p)&&p<current)&&new Set(periods).size===periods.length&&new Set(periods.map(p=>p.slice(0,4))).size===1,"Choose unique closed months in one year");
  const catalogHtml=await client.page(), catalog=catalogFromHtml(catalogHtml), fuels=fuelCodes(catalog);
  assert(exactSet(optionsFromHtml(catalogHtml,"stateCode").map(o=>o.value),STATE_CODES),"Official state catalog changed; review required");
  const evidence={periods,catalogHtml,catalogHash:sha(catalogHtml),before:{},states:{},after:{}};
  const p=periods[0];
  for(const scope of SCOPES)evidence.before[scope]=await capture(client,p,"",scope,fuels,now);
  // Monthly endpoint returns a year of rows, so Oct/Nov share these same requests.
  for(const code of STATE_CODES) {
    evidence.states[code]={};
    for(const scope of (includeStateComponents?SCOPES:["total","ev"]))evidence.states[code][scope]=await capture(client,p,code,scope,fuels,now);
  }
  for(const scope of SCOPES)evidence.after[scope]=await capture(client,p,"",scope,fuels,now);
  return evidence;
}
