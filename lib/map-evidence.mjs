import { canonicalAggregateState, reconcileAggregateStateAliases } from "./state-aggregate-aliases.mjs";
export const MAP_EV_FUELS = ["ELECTRIC(BOV)", "PURE EV"];
export const MAP_EV_FUEL_CONTEXT = MAP_EV_FUELS.join("|");
export const MAP_ALL_RTO = "All Vahan4 Running Office";

export function normalizeMapEvidenceState(state) {
  return canonicalAggregateState(state);
}
function monthKey(row) {
  return `${row.year}-${String(row.month).padStart(2, "0")}`;
}

export function requestedMapMonths(from, to) {
  if (!/^\d{4}-\d{2}$/.test(from ?? "") || !/^\d{4}-\d{2}$/.test(to ?? "") || from > to) return [];
  if ([from, to].some((value) => Number(value.slice(5)) < 1 || Number(value.slice(5)) > 12)) return [];
  const months = [];
  let [year, month] = from.split("-").map(Number);
  while (`${year}-${String(month).padStart(2, "0")}` <= to) {
    months.push(`${year}-${String(month).padStart(2, "0")}`);
    month += 1;
    if (month > 12) { year += 1; month = 1; }
  }
  return months;
}

function matchesSideContext(row, context) {
  return ["vehicle_category_filter", "norms_filter", "vehicle_class_filter"]
    .every((key) => (row[key] ?? "ALL") === (context[key] ?? "ALL"));
}

const validCount = row => Boolean(row && Number.isSafeInteger(row.vehicle_count) && row.vehicle_count >= 0
  && row.explicit_zero!==true && row.derived_from_exclusion!==true && (!row.archive_scope||row.archive_scope==="ACTIVE_ONLY"));
const indiaMonthFormatter=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit"});
const capturedMonth=date=>{const parts=indiaMonthFormatter.formatToParts(new Date(date));return parts.find(p=>p.type==="year").value+"-"+parts.find(p=>p.type==="month").value;};
function sumFuelRows(rows, context) {
  const matching = rows.filter((row) => (row.fuel_filter ?? "ALL") === context);
  const byFuel = new Map();
  for (const row of matching) {
    if (!MAP_EV_FUELS.includes(row.fuel_type)) continue;
    if (!byFuel.has(row.fuel_type)) byFuel.set(row.fuel_type, []);
    byFuel.get(row.fuel_type).push(row);
  }
  if (!MAP_EV_FUELS.every((fuel) => byFuel.has(fuel))) return null;
  return {
    total: MAP_EV_FUELS.every(fuel=>validCount(byFuel.get(fuel)[0])) ? MAP_EV_FUELS.reduce((sum, fuel) => sum + byFuel.get(fuel)[0].vehicle_count, 0) : null,
    invalid: MAP_EV_FUELS.some(fuel=>!validCount(byFuel.get(fuel)[0])),
    rows: MAP_EV_FUELS.map((fuel) => byFuel.get(fuel)[0]),
    duplicated: MAP_EV_FUELS.some((fuel) => byFuel.get(fuel).length !== 1),
  };
}

export function auditMapStateEvidence(rows, { states = [], from, to, now = new Date(), context = {} } = {}) {
  const months = requestedMapMonths(from, to);
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Calcutta", year: "numeric", month: "2-digit" }).formatToParts(now);
  const currentMonth = `${parts.find((part) => part.type === "year").value}-${parts.find((part) => part.type === "month").value}`;
  const grouped = new Map();
  for (const row of reconcileAggregateStateAliases(rows)) {
    if (row.rto !== MAP_ALL_RTO || !matchesSideContext(row, context)) continue;
    const key = `${normalizeMapEvidenceState(row.state)}\u0000${monthKey(row)}`;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(row);
  }
  const stateNames = [...new Set((states.length ? states : rows.map(row=>row.state)).map(normalizeMapEvidenceState))];
  if (!states.length) stateNames.sort();
  return stateNames.map((state) => {
    const monthEvidence = months.map((month) => {
      const scopeRows = grouped.get(`${state}\u0000${month}`) ?? [];
      const totalRows = scopeRows.filter((row) => row.fuel_type === "ALL" && (row.fuel_filter ?? "ALL") === "ALL");
      const totalRow = totalRows[0];
      const total = validCount(totalRow) ? totalRow.vehicle_count : null;
      const evEvidence = sumFuelRows(scopeRows, MAP_EV_FUEL_CONTEXT) ?? sumFuelRows(scopeRows, "ALL");
      const ev = evEvidence?.total ?? null;
      const issues = [];
      if (!totalRow) issues.push("missing_total");
      if (!evEvidence) issues.push("missing_ev_fuels");
      if (totalRows.length > 1) issues.push("duplicate_total_scope");
      if (evEvidence?.duplicated) issues.push("duplicate_ev_scope");
      if ((totalRow&&!validCount(totalRow)) || evEvidence?.invalid || (ev !== null && (!Number.isSafeInteger(ev) || ev < 0))) issues.push("invalid_count");
      if (total !== null && ev !== null && ev > total) issues.push("ev_exceeds_total");
      const evidenceRows=[totalRow,...(evEvidence?.rows??[])];
      const sources=new Set(evidenceRows.map(row=>row?.source_url).filter(Boolean));
      if(sources.size>1)issues.push("scope_source_mismatch");
      const evidenceDates = evidenceRows.map((row) => Date.parse(row?.scraped_at));
      if (total !== null && ev !== null && evidenceDates.some((date) => !Number.isFinite(date))) issues.push("missing_capture_time");
      if (total !== null && ev !== null && evidenceDates.every(Number.isFinite)) {
        if(evidenceDates.some(date=>date>now.getTime()+60_000))issues.push("future_capture_time");
        if(month>currentMonth||evidenceDates.some(date=>capturedMonth(date)<month || (month<currentMonth&&capturedMonth(date)===month)))issues.push("unclosed_month_capture");
      }
      if (evidenceDates.every(Number.isFinite) && evidenceDates.length === 3 &&
        Math.max(...evidenceDates) - Math.min(...evidenceDates) > 30 * 60_000) issues.push("scope_timestamp_mismatch");
      if (month === currentMonth && evidenceDates.every(Number.isFinite) && evidenceDates.length === 3 &&
        now.getTime() - Math.min(...evidenceDates) > 24 * 60 * 60_000) issues.push("stale_current_month");
      return {
        month, total, ev, issues,
        totalCapturedAt: totalRow?.scraped_at ?? null,
        evCapturedAt: evEvidence?.rows.map((row) => row.scraped_at) ?? [],
        totalSource: totalRow?.source_url ?? null,
        evSources: evEvidence?.rows.map((row) => row.source_url) ?? [],
      };
    });
    const missingMonths = monthEvidence.filter((item) => item.issues.length);
    const complete = months.length > 0 && missingMonths.length === 0;
    const total = complete ? monthEvidence.reduce((sum, item) => sum + item.total, 0) : null;
    const evTotal = complete ? monthEvidence.reduce((sum, item) => sum + item.ev, 0) : null;
    if(complete&&(!Number.isSafeInteger(total)||!Number.isSafeInteger(evTotal)))return {state,status:"incomplete",total:null,evTotal:null,evShare:null,months:monthEvidence,missingMonths:[{month:to,issues:["invalid_count"]}]};
    return {
      state,
      status: complete ? "complete" : "incomplete",
      total,
      evTotal,
      evShare: total > 0 ? evTotal / total : null,
      months: monthEvidence,
      missingMonths,
    };
  });
}

// Registration mode is independent of EV-share mode. Exactly one aggregate
// row, or one explicit row for every selected fuel, is required each month.
// The aggregate ALL count is not an EV count and never implies zero EVs.
export function auditMapRegistrationPeriod(rows, { from, to, now = new Date(), context = {}, fuelTypes = [] } = {}) {
  const months = requestedMapMonths(from, to);
  const selected = [...new Set(fuelTypes)].sort();
  const expected = selected.length ? selected : ["ALL"];
  const expectedContext = context.fuel_filter ?? "ALL";
  const grouped = new Map();
  for (const row of rows) {
    if (!matchesSideContext(row, context) || (row.fuel_filter ?? "ALL") !== expectedContext) continue;
    if (!expected.includes(row.fuel_type)) continue;
    const key = monthKey(row);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(row);
  }
  const currentMonth = capturedMonth(now.getTime());
  const evidence = months.map(month => {
    const matching = grouped.get(month) ?? [];
    const issues = [];
    if (expected.some(fuel => !matching.some(row => row.fuel_type === fuel))) issues.push(selected.length ? "missing_selected_fuels" : "missing_total");
    if (expected.some(fuel => matching.filter(row => row.fuel_type === fuel).length > 1)) issues.push("duplicate_registration_scope");
    if (matching.some(row => !validCount(row))) issues.push("invalid_count");
    if(new Set(matching.map(row=>row.source_url).filter(Boolean)).size>1)issues.push("scope_source_mismatch");
    const times = matching.map(row => Date.parse(row.scraped_at));
    if (times.some(time => !Number.isFinite(time))) issues.push("missing_capture_time");
    else if (times.length) {
      if (times.some(time => time > now.getTime() + 60_000)) issues.push("future_capture_time");
      if (month > currentMonth || times.some(time => capturedMonth(time) < month || (month < currentMonth && capturedMonth(time) === month))) issues.push("unclosed_month_capture");
      if (Math.max(...times) - Math.min(...times) > 30 * 60_000) issues.push("scope_timestamp_mismatch");
      if (month === currentMonth && now.getTime() - Math.min(...times) > 24 * 60 * 60_000) issues.push("stale_current_month");
    }
    const total = issues.length ? null : matching.reduce((sum, row) => sum + row.vehicle_count, 0);
    if (total !== null && !Number.isSafeInteger(total)) issues.push("invalid_count");
    return { month, total: issues.length ? null : total, issues, captures: matching.map(row => row.scraped_at), rowCount: matching.length };
  });
  const missingMonths = evidence.filter(month => month.issues.length).map(({month,issues})=>({month,issues}));
  const complete = months.length > 0 && missingMonths.length === 0;
  const total = complete ? evidence.reduce((sum, month) => sum + month.total, 0) : null;
  if (total !== null && !Number.isSafeInteger(total)) {
    return { status: "incomplete", total: null, evTotal: null, evShare: null, missingMonths: [{month: to,issues:["invalid_count"]}], rowCount: evidence.reduce((sum,month)=>sum+month.rowCount,0), captures: [] };
  }
  return {
    status: complete ? "complete" : "incomplete",
    total,
    // EV-share is not defined in registration mode. Only an explicit
    // battery-EV-only query has a known EV count for its restricted scope.
    evTotal: complete && selected.length > 0 && selected.every(fuel => MAP_EV_FUELS.includes(fuel)) ? total : null,
    evShare: null,
    missingMonths,
    rowCount: evidence.reduce((sum,month)=>sum+month.rowCount,0),
    captures: complete ? evidence.flatMap(month => month.captures) : [],
  };
}
