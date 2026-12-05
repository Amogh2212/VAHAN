import { createHash } from "node:crypto";
import { parsePublicMonthlyCounts, publicMonthlyQueryString } from "./public-dashboard-client.mjs";
import { fetchPublicDashboardWithRetry } from "./public-dashboard-request.mjs";
import { PUBLIC_ORIGIN, resolvePublicRegistrationScope } from "./public-dashboard-scope.mjs";
import { fetchAnnualOemSegment, parseAnnualMakers } from "./rto-oem-annual.mjs";
import { resolveOemTrackingMaker, filtersForScope } from "./rto-oem-tracking-source.mjs";
import { RTO_DAILY_CATEGORY_FILTERS, RTO_DAILY_FUEL_FILTERS, snapshotDateKey } from "./rto-daily-snapshots.mjs";

export const PUNE_OEM_PILOT_SCOPE = Object.freeze({
  state: "Maharashtra", rto: "PUNE - MH12( 25-JAN-2017 )", fuelGroup: "EV", vehicleCategory: "2W",
});
import { publicChartQueryString } from "./public-dashboard-client.mjs";
import { EV_TWO_WHEELER_EXTRA_MAKER_IDS } from "./rto-oem-monthly-candidates.mjs";

const monthlyTablePath = "/analytics/publicdashboard/vahandashboard/durationWiseRegistrationTable";
const digest = (content) => createHash("sha256").update(JSON.stringify(content)).digest("hex");
const key = (id) => String(id ?? "").trim().toUpperCase();
const validCount = (count) => Number.isSafeInteger(count) && count >= 0;
const namedMaker = (name) => key(name) && !/^(?:others?|other\s*\/\s*untracked)$/i.test(String(name).trim());
const UNACCOUNTED_MAKERS = "Unmeasured registrations could change the monthly top five.";
const MAX_EXTRA_MAKERS = 44;
const validMonth = (month) => /^\d{4}-(0[1-9]|1[0-2])$/.test(month ?? "");
const exactScope = (a, b) => ["state", "rto", "fuelGroup", "vehicleCategory"].every((field) => Boolean(a?.[field]) && a[field] === b?.[field]);

export function previousTwoOemMonths(date) {
  const value = new Date(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? "") || !Number.isFinite(value.getTime()) || value.toISOString().slice(0, 10) !== date) {
    throw new Error("A valid IST report date is required.");
  }
  value.setUTCDate(1);
  return [-2, -1].map((offset) => {
    const month = new Date(value);
    month.setUTCMonth(month.getUTCMonth() + offset);
    return month.toISOString().slice(0, 7);
  });
}

/**
 * A subset can prove the full top five when the entire unaccounted total is
 * strictly smaller than fifth place. A boundary tie is not a proof.
 * Source totals and candidates must refer to precisely the same filters.
 */
export function certifyMonthlyOemRanking({ month, scope, total, subsetTotal, makerCounts }) {
  const unavailable = (reason, remainder = null, cutoff = null) => ({
    month, scope, status: "unavailable", reason, total, remainder, cutoff, makers: [],
  });
  if (!validMonth(month) || !validCount(total) || !validCount(subsetTotal) || !Array.isArray(makerCounts)) {
    return unavailable("Missing explicit monthly headline or candidate-subset total.");
  }
  const seen = new Set();
  for (const row of makerCounts) {
    if (!namedMaker(row?.id) || !namedMaker(row.name) || seen.has(key(row.id)) || (row.count !== null && !validCount(row.count))) {
      return unavailable("Invalid or duplicate maker observations.");
    }
    seen.add(key(row.id));
  }
  const measured = makerCounts.filter((row) => row.count !== null);
  const sum = measured.reduce((n, row) => n + row.count, 0);
  if (!validCount(sum) || sum !== subsetTotal || sum > total) {
    return unavailable("The individual maker counts do not reconcile with the matching subset and overall totals.");
  }
  const ordered = measured.filter((row) => row.count > 0)
    .sort((a, b) => b.count - a.count || key(a.id).localeCompare(key(b.id)));
  const remainder = total - sum;
  const cutoff = ordered[4]?.count ?? null;
  // With fewer than five positive names we can certify the short list only
  // when every registration is accounted for. Otherwise check fifth place.
  if (cutoff === null ? remainder !== 0 : remainder >= cutoff) {
    return unavailable(UNACCOUNTED_MAKERS, remainder, cutoff);
  }
  if (cutoff !== null && ordered[5]?.count === cutoff) {
    return unavailable("Fifth place is tied among observed makers.", remainder, cutoff);
  }
  return {
    month, scope, status: "verified", total, remainder, cutoff,
    makers: ordered.slice(0, 5).map(({ id, name, count }, index) => ({ id, name, count, rank: index + 1 })),
  };
}

export function selectRollingOemShortlist({ date, scope, rankings, fallbackMakers = [] }) {
  const months = previousTwoOemMonths(date);
  const fallback = (reason) => ({ method: "2025_fallback", months, reason, makers: fallbackMakers });
  const selected = months.map((month) => rankings.filter((row) => row.month === month && exactScope(row.scope, scope)));
  if (selected.some((rows) => rows.length !== 1 || rows[0].status !== "verified")) {
    return fallback("Both completed months need a verified ranking for the same RTO and segment.");
  }
  const candidates = new Map();
  for (const [index, [month]] of selected.entries()) {
    if (!Array.isArray(month.makers) || month.makers.length > 5
      || new Set(month.makers.map((maker) => key(maker.id))).size !== month.makers.length
      || month.makers.some((maker, rank) => !key(maker.id) || !maker.name || maker.rank !== rank + 1)) {
      return fallback("A monthly maker ranking is invalid.");
    }
    for (const maker of month.makers) {
      const id = key(maker.id);
      const row = candidates.get(id) ?? { id: maker.id, name: maker.name, points: 0, ranks: [null, null] };
      row.points += 6 - maker.rank;
      row.ranks[index] = maker.rank;
      candidates.set(id, row);
    }
  }
  return {
    method: "two_month_points", months, reason: null,
    makers: [...candidates.values()].sort((a, b) => b.points - a.points
      || (a.ranks[1] ?? 6) - (b.ranks[1] ?? 6) || key(a.id).localeCompare(key(b.id)))
      .slice(0, 5).map((maker, index) => ({ ...maker, rank: index + 1 })),
  };
}

// Reuse compatible, already validated Daily API evidence only. A newly
// shortlisted maker is unavailable until both daily observations are present.
export function addSavedDailyToPilotShortlist({ shortlist, scope, date, savedDaily }) {
  if (shortlist.method !== "two_month_points") return shortlist;
  const segment = savedDaily?.state === scope.state && savedDaily.rto === scope.rto && savedDaily.date === date
    && savedDaily.metricKind === "registration_observed_daily_change" && Array.isArray(savedDaily.segments)
    ? savedDaily.segments.find((item) => item?.fuelGroup === scope.fuelGroup && item.vehicleCategory === scope.vehicleCategory) : null;
  const makers = Array.isArray(segment?.makers) ? segment.makers.filter((maker) => key(maker?.id)) : [];
  const byId = new Map(makers.map((maker) => [key(maker.id), maker]));
  return {
    ...shortlist,
    makers: shortlist.makers.map((maker) => {
      const saved = byId.get(key(maker.id));
      const change = validCount(saved?.currentCount) && validCount(saved?.previousCount)
        ? saved.currentCount - saved.previousCount : null;
      const expectedStatus = change < 0 ? "correction" : "available";
      if (change === null || saved.dailyChange !== change || saved.status !== expectedStatus) {
        return { ...maker, dailyChange: null, dailyStatus: "unavailable",
          dailyReason: "A compatible pair of saved daily observations is not available for this maker." };
      }
      return { ...maker, dailyChange: change, dailyStatus: saved.status, dailyReason: saved.reason ?? null };
    }),
  };
}

async function readMonthlySeries(filters, year, makerIds, { fetchImpl, beforeRequest, timeoutMs }) {
  const exactFilters = {
    ...filters, fromYear: String(year), toYear: String(year), vehicleMakers: makerIds,
    calendarType: "3", timePeriod: "0",
  };
  const url = `${PUBLIC_ORIGIN}${monthlyTablePath}?${publicMonthlyQueryString(exactFilters)}`;
  const response = await fetchPublicDashboardWithRetry(url, {
    fetchImpl, beforeRequest, timeoutMs, maxAttempts: 1,
    headers: { accept: "application/json", "x-requested-with": "XMLHttpRequest" },
  });
  if (!response.ok) throw new Error(`Public monthly registration table returned HTTP ${response.status}.`);
  const raw = await response.json();
  if (Array.isArray(raw) && raw.some((row) => {
    const value = row?.registeredVehicleCount;
    return typeof value !== "number" && typeof value !== "string"
      || !/^\d+(?:,\d+)*(?:\.0+)?$/.test(String(value));
  })) throw new Error("The monthly table contained a nonnumeric registration row.");
  const counts = parsePublicMonthlyCounts(raw, year);
  if ([...counts.values()].some((value) => !validCount(value))) throw new Error("Invalid monthly count.");
  return { counts, requestHash: digest(url), responseHash: digest(raw), observedAt: new Date().toISOString() };
}

async function inGroupsOfThree(values, read) {
  const result = [];
  for (let index = 0; index < values.length; index += 3) {
    result.push(...await Promise.all(values.slice(index, index + 3).map(read)));
  }
  return result;
}

export async function fetchPuneOemMonthlyPilot({
  date = snapshotDateKey(), fetchImpl = fetch, beforeRequest = async () => {}, timeoutMs = 15000,
  fetchAnnual = fetchAnnualOemSegment, resolveMaker = resolveOemTrackingMaker, candidateNames = [], savedDaily = null,
} = {}) {
  const scope = PUNE_OEM_PILOT_SCOPE;
  const months = previousTwoOemMonths(date);
  if (date > snapshotDateKey()) throw new Error("The pilot cannot use a future date.");
  const year = Number(date.slice(0, 4));
  const options = { fetchImpl, beforeRequest, timeoutMs };
  const sourceArgs = { state: scope.state, rto: scope.rto,
    ...RTO_DAILY_CATEGORY_FILTERS[scope.vehicleCategory], fuels: RTO_DAILY_FUEL_FILTERS[scope.fuelGroup],
    ...options, maxRequestAttempts: 1 };
  // Annual charts discover candidates only: their counts never enter the score.
  if (!Array.isArray(candidateNames) || candidateNames.length > 12 || candidateNames.some((name) => !namedMaker(name))) {
    throw new Error("Supply at most twelve additional named candidates to this one-segment pilot.");
  }
  const [fallback, current = fallback] = await Promise.all((year === 2025 ? [2025] : [2025, year])
    .map((selectionYear) => fetchAnnual({ ...sourceArgs, year: selectionYear })));
  const annualNames = new Map([...fallback.makers, ...current.makers]
    .filter((row) => namedMaker(row.name)).map((row) => [key(row.name), row.name]));
  const names = new Map([...annualNames, ...candidateNames.map((name) => [key(name), name.trim()])]);
  const unresolvedCandidates = [];
  const resolved = await inGroupsOfThree([...names.values()], async (name) => {
    try { return await resolveMaker(name, options); }
    catch (error) {
      if (annualNames.has(key(name)) || !/mapping is missing or ambiguous/i.test(error.message)) throw error;
      unresolvedCandidates.push(name); // Its possible count stays in the unmeasured remainder.
      return null;
    }
  });
  const makers = [...new Map(resolved.filter(Boolean)
    .map((maker) => [key(maker.id), { id: maker.id, name: maker.name }])).values()];
  const fallbackMakers = fallback.makers.filter((row) => namedMaker(row.name))
    .map((row, index) => ({ name: row.name, count: row.count, rank: index + 1 }));

  const rankings = [];
  const evidence = [];
  for (const sourceYear of new Set(months.map((month) => Number(month.slice(0, 4))))) {
    const headline = await readMonthlySeries(current.filters, sourceYear, [], options);
    const individual = await inGroupsOfThree(makers, async (maker) =>
      ({ maker, series: await readMonthlySeries(current.filters, sourceYear, [maker.id], options) }));
    const subset = makers.length ? await readMonthlySeries(current.filters, sourceYear, makers.map((maker) => maker.id), options) : null;
    const metadata = ({ requestHash, responseHash, observedAt }) => ({ requestHash, responseHash, observedAt });
    const annualMonths = months.filter((value) => Number(value.slice(0, 4)) === sourceYear);
    const proposed = annualMonths.map((month) => {
      const number = Number(month.slice(5));
      const total = headline.counts.get(number) ?? null;
      return certifyMonthlyOemRanking({
        month, scope, total, subsetTotal: subset ? subset.counts.get(number) ?? null : total === 0 ? 0 : null,
        makerCounts: individual.map(({ maker, series }) => ({ ...maker, count: series.counts.get(number) ?? null })),
      });
    });
    const recheck = proposed.some((result) => result.status === "verified")
      ? await readMonthlySeries(current.filters, sourceYear, [], options) : null;
    for (const result of proposed) {
      const month = result.month;
      const number = Number(month.slice(5));
      const total = headline.counts.get(number) ?? null;
      const makerCounts = individual.map(({ maker, series }) => ({ ...maker, count: series.counts.get(number) ?? null }));
      rankings.push(result.status === "verified" && recheck.counts.get(number) !== total
        ? { ...result, status: "unavailable", reason: "The monthly headline changed while checking the makers.", makers: [] }
        : result);
      evidence.push({
        month, makerCounts, headline: metadata(headline), recheck: recheck ? metadata(recheck) : null,
        subset: subset ? metadata(subset) : null,
        makers: individual.map(({ maker, series }) => ({ id: maker.id, ...metadata(series) })),
      });
    }
  }
  const shortlist = selectRollingOemShortlist({ date, scope, rankings, fallbackMakers });
  return { scope, date, rankings, evidence, unresolvedCandidates,
    shortlist: addSavedDailyToPilotShortlist({ shortlist, scope, date, savedDaily }) };
}

export const OEM_MONTHLY_SELECTION_CONTRACT = "public-oem-tracking-monthly-v1";

// A previous completed IST calendar month, not a rolling 30-day window.
export function previousOemMonth(date) {
  return previousTwoOemMonths(date)[1];
}

export function monthlyOemSelectionEvidence({ scope, month, total, subsetTotal, makerCounts, observedAt, source }) {
  const ranking = certifyMonthlyOemRanking({ scope, month, total, subsetTotal, makerCounts });
  if (ranking.status !== "verified") return { ranking };
  return { ranking, evidence: { contract: OEM_MONTHLY_SELECTION_CONTRACT, scope, month, total, subsetTotal,
    makerCounts, makers: ranking.makers, observedAt, source, rankingComplete: ranking.makers.length === 5 || total === 0,
    explicitZero: total === 0 } };
}

export function validateMonthlyOemSelection(evidence, scope) {
  if (evidence?.contract !== OEM_MONTHLY_SELECTION_CONTRACT || !exactScope(evidence.scope, scope)
    || !Number.isFinite(Date.parse(evidence.observedAt))
    || evidence.month >= snapshotDateKey(new Date(evidence.observedAt), "Asia/Kolkata").slice(0, 7)
    || !evidence.source?.headline || !evidence.source?.recheck
    || evidence.source.headline.count !== evidence.total || evidence.source.recheck.count !== evidence.total) return false;
  const { ranking, evidence: certified } = monthlyOemSelectionEvidence(evidence);
  return ranking.status === "verified" && Array.isArray(evidence.makers) && evidence.makers.length === ranking.makers.length
    && evidence.makers.every((row, i) => ["id", "name", "count", "rank"].every((field) => row[field] === ranking.makers[i][field]))
    && evidence.rankingComplete === certified.rankingComplete && evidence.explicitZero === certified.explicitZero;
}

const INDIA_EV_TWO_WHEELERS = Object.freeze({ state:"All India",rto:"All RTOs",fuelGroup:"EV",vehicleCategory:"2W" });

export async function fetchPreviousMonthNationalOemRanking({ date, fetchImpl = fetch, beforeRequest, timeoutMs, extraMakerIds }) {
  return fetchPreviousMonthOemRanking({ scope:INDIA_EV_TWO_WHEELERS,date,fetchImpl,beforeRequest,timeoutMs,extraMakerIds,
    resolveScope:({state,rto,...filters})=>resolvePublicRegistrationScope({...filters,allIndia:true}) });
}

// A dated, verified national list prioritizes checks. Its counts never enter a local result.
export function nationalOemCandidateIds({ ranking } = {}, month) {
  if (ranking?.status !== "verified" || ranking.month !== month || !exactScope(ranking.scope,INDIA_EV_TWO_WHEELERS)
    || ranking.makers?.length !== 5 || ranking.makers.some(m=>!namedMaker(m?.id))
    || new Set(ranking.makers.map(m=>key(m.id))).size !== 5) return [];
  return ranking.makers.map(({id})=>id);
}

export async function fetchPreviousMonthOemRanking({
  scope, date, previousMakers = [], priorityMakerIds = [], fetchImpl = fetch, beforeRequest = async () => {}, timeoutMs = 15000,
  resolveScope = resolvePublicRegistrationScope, resolveMaker = resolveOemTrackingMaker,
  extraMakerIds = scope?.fuelGroup === "EV" && scope?.vehicleCategory === "2W" ? EV_TWO_WHEELER_EXTRA_MAKER_IDS : [],
}) {
  if (!Array.isArray(extraMakerIds) || extraMakerIds.length > MAX_EXTRA_MAKERS || extraMakerIds.some((id) => !namedMaker(id)))
    throw new Error("Invalid or oversized monthly OEM candidate expansion.");
  if (!Array.isArray(priorityMakerIds) || priorityMakerIds.length > 5 || priorityMakerIds.some(id=>!namedMaker(id)))
    throw new Error("Invalid priority OEM candidates.");
  const month = previousOemMonth(date);
  const year = Number(month.slice(0, 4));
  const index = Number(month.slice(5));
  const opts = { fetchImpl, beforeRequest, timeoutMs, maxAttempts: 1 };
  const resolvedScope = await resolveScope({ state: scope.state, rto: scope.rto,
    ...RTO_DAILY_CATEGORY_FILTERS[scope.vehicleCategory], fuels: RTO_DAILY_FUEL_FILTERS[scope.fuelGroup],
    ...opts, maxRequestAttempts: 1 });
  const filters = filtersForScope(resolvedScope, year, []);
  const information = ({ requestHash, responseHash, observedAt }) => ({ requestHash, responseHash, observedAt });
  const headline = await readMonthlySeries(filters, year, [], opts);
  const total = headline.counts.get(index) ?? null;
  if (total === null) return { ranking: certifyMonthlyOemRanking({ month, scope, total, subsetTotal: null, makerCounts: [] }) };
  let subset = null;
  const individual = [];
  const readMakers = async (candidates) => {
    for (const maker of candidates) individual.push({maker,
      series:await readMonthlySeries(filters,year,[maker.id],opts)});
  };
  const candidateCounts = () => individual.map(({maker,series}) => ({...maker,count:series.counts.get(index) ?? null}));
  const sourceSubset = () => total === 0 ? 0 : subset?.counts.get(index) ?? null;
  const evaluate = () => certifyMonthlyOemRanking({ month,scope,total,subsetTotal:sourceSubset(),makerCounts:candidateCounts() });
  let extraMakersChecked = 0;
  if (total > 0) {
    const chart = await fetchPublicDashboardWithRetry(
      `${PUBLIC_ORIGIN}/analytics/publicdashboard/vahandashboard/top5Makerchart?${publicChartQueryString(filters)}`,
      { ...opts, headers: { accept: "application/json", "x-requested-with": "XMLHttpRequest" } });
    if (!chart.ok) throw new Error(`Public OEM candidate chart returned HTTP ${chart.status}.`);
    const names = parseAnnualMakers(await chart.json()).filter(({ name }) => namedMaker(name));
    const makers = new Map();
    for (const id of [...priorityMakerIds, ...previousMakers.filter(({id,name})=>namedMaker(id)&&namedMaker(name)).map(({id})=>id)]) {
      makers.set(key(id),{id:String(id),name:String(id)});
    }
    for (const { name } of names) {
      if (makers.has(key(name))) continue;
      // An unresolved name remains in the unmeasured remainder.
      try {
        const maker = await resolveMaker(name, opts);
        makers.set(key(maker.id), { id: maker.id, name: maker.name });
      } catch (error) {
        if (!/mapping is missing or ambiguous/i.test(error.message)) throw error;
      }
    }
    await readMakers(makers.values());
    if (makers.size) subset = await readMonthlySeries(filters,year,[...makers.values()].map(({id})=>id),opts);

    // Only expand when missing coverage could change the top five. A matching
    // initial ranking, a missing total, or inconsistent evidence is not retried
    // with a bigger query. Reuse the first pass's individual observations.
    if (!makers.size || evaluate().reason === UNACCOUNTED_MAKERS) {
      const extra = [];
      for (const id of extraMakerIds) {
        const canonical = String(id).trim();
        if (makers.has(key(canonical))) continue;
        const maker = {id:canonical,name:canonical};
        makers.set(key(canonical),maker);
        extra.push(maker);
      }
      if (extra.length) {
        extraMakersChecked = extra.length;
        await readMakers(extra);
        subset = await readMonthlySeries(filters,year,[...makers.values()].map(({id})=>id),opts);
      }
    }
  }
  const makerCounts = candidateCounts();
  const subsetTotal = sourceSubset();
  const ranking = evaluate();
  if (ranking.status !== "verified") return { ranking, extraMakersChecked };
  const recheck = await readMonthlySeries(filters, year, [], opts);
  if (recheck.counts.get(index) !== total)
    return { ranking: { ...ranking, status: "unavailable", makers: [], reason: "The monthly headline changed during verification." }, extraMakersChecked };
  const result = monthlyOemSelectionEvidence({ scope, month, total, subsetTotal, makerCounts, observedAt: recheck.observedAt,
    source: { headline: { ...information(headline), count: total }, recheck: { ...information(recheck), count: recheck.counts.get(index) }, subset: subset ? information(subset) : null,
      makers: individual.map(({ maker, series }) => ({ id: maker.id, ...information(series) })), extraMakersChecked } });
  return { ...result, extraMakersChecked };
}
