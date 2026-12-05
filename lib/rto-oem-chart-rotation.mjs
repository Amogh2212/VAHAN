import { createHash } from "node:crypto";
import { publicChartQueryString } from "./public-dashboard-client.mjs";
import { fetchPublicDashboardWithRetry } from "./public-dashboard-request.mjs";
import { PUBLIC_ORIGIN, resolvePublicRegistrationScope } from "./public-dashboard-scope.mjs";
import { parseAnnualMakers } from "./rto-oem-annual.mjs";
import { RTO_DAILY_CATEGORY_FILTERS, RTO_DAILY_FUEL_FILTERS, snapshotDateKey } from "./rto-daily-snapshots.mjs";
import { filtersForScope, resolveOemTrackingMaker } from "./rto-oem-tracking-source.mjs";

export const OEM_CHART_SELECTION_CONTRACT = "public-oem-chart-shortlist-v1";
const chartPath = "/analytics/publicdashboard/vahandashboard/top5Makerchart";
const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const key = name => String(name ?? "").trim().replace(/\s+/g," ").toUpperCase();

export function oemChartRotationSlot(date) {
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(+parsed) || parsed.toISOString().slice(0,10) !== date) throw new Error("Invalid IST chart rotation date.");
  return `${date.slice(0,7)}-${date.slice(8,10) < "15" ? "01" : "15"}`;
}

export function validateChartOemSelection(evidence, scope) {
  try {
    const {chart,mapping,makers,selectionDate,observedAt,slot,requestUrl,contract} = evidence;
    const url = new URL(requestUrl);
    const q = url.searchParams;
    if (contract!==OEM_CHART_SELECTION_CONTRACT || oemChartRotationSlot(selectionDate)!==slot
      || snapshotDateKey(new Date(observedAt),"Asia/Kolkata")!==selectionDate
      || !["state","rto","fuelGroup","vehicleCategory"].every(k=>scope[k]&&scope[k]===evidence.scope[k])
      || url.origin!==PUBLIC_ORIGIN || url.pathname!==chartPath || mapping.state!==scope.state || mapping.rto!==scope.rto
      || q.get("stateCode")!==mapping.stateCode || q.get("rtoCode")!==mapping.rtoCode
      || !Array.isArray(evidence.vehicleCategories) || !evidence.vehicleCategories.length
      || !Array.isArray(evidence.fuels) || !evidence.fuels.length
      || q.get("vehicleSubCategories")!==evidence.vehicleCategories.join(",")
      || q.get("vehicleFuels")!==evidence.fuels.join(",") || q.has("vehicleMakers")
      || q.get("archiveTypeAC")!=="ACTIVE_COMPLIANT" || q.get("archiveTypeANC")!=="ACTIVE_NON_COMPLIANT"
      || ["archiveTypePA","archiveTypeTA","archiveTypeNA"].some(k=>q.get(k))
      || q.get("timePeriod")!=="2" || q.get("fromYear")!==selectionDate.slice(0,4) || q.get("toYear")!==selectionDate.slice(0,4)
      || hash(chart)!==evidence.chartHash || evidence.explicitZero!==false || evidence.rankingComplete!==true) return false;
    const rows = parseAnnualMakers(chart);
    return rows.length===5 && Array.isArray(makers) && makers.length===5
      && new Set(makers.map(m=>key(m.id))).size===5
      && makers.every((m,i)=>m.rank===i+1 && key(m.id) && key(m.id)===key(m.name) && key(m.id)===key(rows[i].name)
        && m.count===rows[i].count && m.count>0 && !/^(OTHERS?|OTHER\s*\/\s*UNTRACKED)$/.test(key(m.id)));
  } catch { return false; }
}

export async function fetchOemChartSelection({scope,date,now=()=>new Date(),fetchImpl=fetch,beforeRequest=async()=>{},
  resolveScope=resolvePublicRegistrationScope,resolveMaker=resolveOemTrackingMaker,timeoutMs=25000}) {
  const slot=oemChartRotationSlot(date);
  const opts={fetchImpl,beforeRequest,timeoutMs};
  const resolved=await resolveScope({state:scope.state,rto:scope.rto,...RTO_DAILY_CATEGORY_FILTERS[scope.vehicleCategory],
    fuels:RTO_DAILY_FUEL_FILTERS[scope.fuelGroup],...opts});
  const filters={...filtersForScope(resolved,Number(date.slice(0,4)),[]),timePeriod:"2"};
  const requestUrl=`${PUBLIC_ORIGIN}${chartPath}?${publicChartQueryString(filters)}`;
  const response=await fetchPublicDashboardWithRetry(requestUrl,{...opts,maxAttempts:1,
    headers:{accept:"application/json","x-requested-with":"XMLHttpRequest"}});
  if (!response.ok) throw new Error(`VAHAN local maker chart returned HTTP ${response.status}.`);
  const chart=await response.json();
  const observedAt=now().toISOString();
  const rows=parseAnnualMakers(chart);
  if (rows.length!==5 || rows.some(v=>v.count<=0 || /^(OTHERS?|OTHER\s*\/\s*UNTRACKED)$/.test(key(v.name))))
    return {ranking:{reason:"The VAHAN chart did not provide five named makers."}};
  const makers=[];
  for (const {name,count,sourceRank} of rows) {
    let maker;
    try { maker=await resolveMaker(name,opts); }
    catch (error) {
      if (!/mapping is missing or ambiguous/i.test(error.message)) throw error;
      return {ranking:{reason:"A chart maker could not be matched exactly to the official filter."}};
    }
    makers.push({id:maker.id,name:maker.id,count,rank:sourceRank});
  }
  const evidence={contract:OEM_CHART_SELECTION_CONTRACT,scope,slot,selectionDate:date,observedAt,requestUrl,mapping:resolved.mapping,
    vehicleCategories:filters.vehicleSubCategories,fuels:filters.vehicleFuels,chart,chartHash:hash(chart),makers,rankingComplete:true,explicitZero:false};
  if (!validateChartOemSelection(evidence,scope)) return {ranking:{reason:"Chart evidence did not match the requested scope and IST date."}};
  return {evidence};
}
