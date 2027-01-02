import { MAP_ALL_RTO, MAP_EV_FUELS, requestedMapMonths } from "./map-evidence.mjs";
import { effectiveSideFilterExclusions } from "./registration-side-exclusion.mjs";

const closedMonthFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit",
});
const rowMonth = ({ year, month }) => `${year}-${String(month).padStart(2, "0")}`;
const previousYear = (month) => `${String(Number(month.slice(0, 4)) - 1).padStart(4, "0")}${month.slice(4)}`;
const sum = (months) => [...months.values()].reduce((total, value) => total + value, 0);
const validTotal = (number) => Number.isSafeInteger(number) && number >= 0;
const present = (value) => Array.isArray(value) ? value.length > 0 : Boolean(value);

function indiaMonth(date) {
  const fields = Object.fromEntries(closedMonthFormatter.formatToParts(date).map(({ type, value }) => [type, value]));
  return `${fields.year}-${fields.month}`;
}

function hasFuelFilter(filters) {
  return ["fuelFilters", "selectedFuelTypes", "fuelType", "fuelSegment"].some((key) => present(filters[key]));
}

function verifiedMonths(rows, keys, now, expectedFuels) {
  const groups = new Map(keys.map((key) => [key, new Map()]));
  const rejected = new Set();
  for (const row of rows ?? []) {
    const month = rowMonth(row);
    const group = groups.get(month);
    if (!group) continue;
    const label = String(row.fuel_type ?? "").toUpperCase();
    const captured = Date.parse(row.scraped_at);
    if (!label || group.has(label) || row.explicit_zero || !validTotal(row.vehicle_count)
      || !Number.isFinite(captured) || captured > now.getTime() || indiaMonth(new Date(captured)) <= month) {
      rejected.add(month);
    } else {
      group.set(label, row.vehicle_count);
    }
  }
  const monthly = new Map();
  for (const [month, fuels] of groups) {
    if (rejected.has(month) || !fuels.size || expectedFuels.some((fuel) => !fuels.has(fuel))) continue;
    const total = fuels.has("ALL") ? fuels.get("ALL") : sum(fuels);
    if (validTotal(total)) monthly.set(month, total);
  }
  return monthly;
}

function comparableMonths(rows, { from, to }, now, expectedFuels = []) {
  const keys = requestedMapMonths(from, to);
  if (!keys.length || !Array.isArray(rows)) return null;
  const monthly = verifiedMonths(rows, keys, now, expectedFuels);
  return monthly.size === keys.length && validTotal(sum(monthly)) ? monthly : null;
}

function supportsComparison(filters) {
  return filters && !filters.unresolvedLocation && !filters.ambiguousRtos?.length
    && (filters.rto || !filters.rtoSearch) && !filters.selectedVehicleGroups?.length
    && !effectiveSideFilterExclusions(filters).length
    && !["excludedFuelTypes", "excludedVehicleGroups"].some((key) => filters[key]?.length);
}

function expectedAnswerFuels(filters) {
  if (!hasFuelFilter(filters)) return ["ALL"];
  return (filters.selectedFuelTypes ?? []).map((fuel) => String(fuel).toUpperCase());
}

// A partial answer may still contain trustworthy individual observations.
// Do not use a display trend as evidence: it can include unclosed or synthetic rows.
export function dashboardComparisonEvidence(filters, rows, now = new Date()) {
  if (!supportsComparison(filters)) return null;
  const keys = requestedMapMonths(filters.from, filters.to);
  if (!keys.length || keys.length > 24) return null;
  const nowMonth = indiaMonth(now);
  const expected = expectedAnswerFuels(filters);
  const monthly = expected.length ? verifiedMonths(rows, keys.filter((key) => key < nowMonth), now, expected) : new Map();
  return {
    closed: filters.to < nowMonth,
    months: keys,
    trend: [...monthly].map(([month, count]) => ({ month, count })),
  };
}

function subsetOfTotals(part, whole) {
  return part && whole && part.size === whole.size && [...part].every(([month, count]) => {
    const total = whole.get(month);
    return validTotal(total) && count <= total;
  });
}

// readRows returns the normal, exact-scope answer rows for a saved-data query.
// Comparisons never start a live fetch, and never compare an open month with a closed one.
export async function buildDashboardComparisons(answer, readRows, { now = new Date() } = {}) {
  const { filters, rows, summary, dataStatus, liveRefresh } = answer;
  if (!supportsComparison(filters) || !["complete", "live"].includes(dataStatus)
    || (liveRefresh && liveRefresh.status !== "complete")) return null;
  const { from, to, state, rto } = filters;
  if (!requestedMapMonths(from, to).length || to >= indiaMonth(now)) return null;
  const expectedFuels = expectedAnswerFuels(filters);
  if (!expectedFuels.length) return null;
  const current = comparableMonths(rows, filters, now, expectedFuels);
  if (!current || sum(current) !== summary?.total) return null;

  const prior = { ...filters, from: previousYear(from), to: previousYear(to) };
  const stateScope = rto && rto !== MAP_ALL_RTO && state && state !== "INDIA TOTAL"
    ? { ...filters, rto: null, rtoSearch: null } : null;
  const evScope = !hasFuelFilter(filters)
    ? { ...filters, selectedFuelTypes: [...MAP_EV_FUELS], fuelFilters: [...MAP_EV_FUELS], fuelSegment: "EV" } : null;
  const read = async (scope, fuels) => {
    if (!scope) return null;
    try { return comparableMonths(await readRows(scope), scope, now, fuels); }
    catch { return null; }
  };
  const [previous, stateTotal, currentEv, previousEv] = await Promise.all([
    read(prior, expectedFuels), read(stateScope, expectedFuels),
    read(evScope, MAP_EV_FUELS), read(evScope && { ...evScope, from: prior.from, to: prior.to }, MAP_EV_FUELS),
  ]);
  const result = {};
  const currentTotal = sum(current);
  const previousTotal = previous ? sum(previous) : 0;
  if (previous) result.yearOverYear = {
    previousFrom: prior.from, previousTo: prior.to, previousTotal,
    percentChange: previousTotal > 0 ? 100 * (currentTotal - previousTotal) / previousTotal : null,
    previousTrend: [...previous].map(([month, count]) => ({ month, count })),
  };
  if (subsetOfTotals(current, stateTotal) && sum(stateTotal) > 0) result.stateShare = {
    state, stateTotal: sum(stateTotal), percent: 100 * currentTotal / sum(stateTotal),
  };
  if (currentTotal > 0 && previousTotal > 0 && subsetOfTotals(currentEv, current) && subsetOfTotals(previousEv, previous)) {
    const currentPercent = 100 * sum(currentEv) / currentTotal;
    const previousPercent = 100 * sum(previousEv) / previousTotal;
    result.evShareChange = {
      previousFrom: prior.from, previousTo: prior.to,
      currentPercent, previousPercent, percentagePointChange: currentPercent - previousPercent,
    };
  }
  return Object.keys(result).length ? result : null;
}
