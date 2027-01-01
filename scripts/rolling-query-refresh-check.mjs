
import assert from "node:assert/strict";

// Isolated fixture: no Neon, notification delivery, live VAHAN, or filesystem writes.
delete process.env.DATABASE_URL;
delete process.env.TELEGRAM_BOT_TOKEN;
process.env.NODE_ENV = "test";
process.env.TEST_CURRENT_MONTH = "2026-11";
process.env.VAHAN_ROLLING_QUERY_REFRESH = "1";
process.env.VAHAN_DISABLE_LIVE_REFRESH = "0";
process.env.QUERY_AGENT_MODE = "off";
const { queryData, rollingQueryPlan, validatedRollingRefreshRows, waitForQueryRefresh } = await import("../server.mjs");

const allRto = "All Vahan4 Running Office";
const row = (month, scraped_at, extra = {}) => ({
  year: 2026, month, scraped_at, state: "Delhi", rto: allRto, fuel_segment: "ALL", fuel_type: "ALL",
  fuel_filter: "ALL", vehicle_category_filter: "ALL", norms_filter: "ALL", vehicle_class_filter: "ALL",
  vehicle_count: 102, ...extra,
});
const scope = (from, to = from) => ({ state: "Delhi", from, to });
const months = (plan) => plan.refreshGroups.flatMap(({ year, months }) => months.map((m) => year * 100 + m));
const january = scope("2026-01");
assert.deepEqual(months(rollingQueryPlan(january, [row(1, "2026-08-31T18:29:59Z")])), [202601], "August in India is three months back");
assert.deepEqual(months(rollingQueryPlan(january, [row(1, "2026-08-31T18:30:00Z")])), [], "September in India is only two months back");
assert.deepEqual(months(rollingQueryPlan(january, [row(1, "2026-09-20T00:00:00Z", { state: "Goa" })])), [202601]);
assert.deepEqual(months(rollingQueryPlan(january, [row(1, null)])), [202601]);
assert.deepEqual(months(rollingQueryPlan(scope("2026-08", "2026-11"), [row(8, "2026-10-03Z"), row(9, "2026-11-09Z")])), [202609, 202610, 202611]);
assert.deepEqual(months(rollingQueryPlan(scope("2026-10", "2027-01"), [
  row(10, "2026-12-01T01:00:00Z"), row(11, "2027-01-01T01:00:00Z"),
], "2027-01")), [202611, 202612, 202701]);
assert.deepEqual(rollingQueryPlan(january, [row(1, "2026-01-20Z")], "2026-02").missingMonths, [{ year: 2026, months: [1] }], "month-to-date data is not a completed month");
const diesel = { ...january, selectedFuelTypes: ["DIESEL", "PETROL"] };
assert.deepEqual(months(rollingQueryPlan(diesel, [row(1, "2026-10-03Z", { fuel_type: "DIESEL", fuel_filter: "DIESEL|PETROL" })])), [202601]);
assert.throws(() => validatedRollingRefreshRows(january, [{ year: 2026, months: [1, 2] }], [
  { success: true, rows: [row(1, "2026-11-10Z")] },
]), /every month/);
assert.throws(() => validatedRollingRefreshRows(january, [{ year: 2026, months: [1] }], [
  { success: true, syntheticZero: true, rows: [row(1, "2026-11-10Z", { vehicle_count: 0 })] },
]), /verified/);

const noida = { ...january, state: "Uttar Pradesh", rto: "Noida - UP16",
  selectedFuelTypes: ["DIESEL"], vehicleClasses: ["MOTOR CAR"] };
const exact = row(1, "2026-10-15T00:00:00Z", { state: "Uttar Pradesh", rto: noida.rto,
  fuel_type: "DIESEL", fuel_filter: "DIESEL", vehicle_class_filter: "MOTOR CAR" });
const nearMatches = [
  { ...exact, state: "Delhi" },
  { ...exact, rto: allRto },
  { ...exact, fuel_filter: "PETROL", fuel_type: "PETROL" },
  { ...exact, vehicle_class_filter: "ALL" },
];
assert.deepEqual(months(rollingQueryPlan(noida, nearMatches)), [202601]);
assert.deepEqual(months(rollingQueryPlan(noida, [...nearMatches, exact])), []);
for (const invalid of [
  ...nearMatches,
  { ...exact, month: 2 },
  { ...exact, year: 2025 },
  { ...exact, scraped_at: null },
  { ...exact, vehicle_count: -1 },
  { ...exact, vehicle_count: 1.5 },
]) {
  assert.throws(() => validatedRollingRefreshRows(noida, [{ year: 2026, months: [1] }], [
    { success: true, rows: [invalid] },
  ]), /invalid rows|every month/);
}
assert.deepEqual(validatedRollingRefreshRows(noida, [{ year: 2026, months: [1] }], [
  { success: true, rows: [{ ...exact, vehicle_count: 0 }] },
]).map((item) => item.vehicle_count), [0], "a verified zero is valid");

const mixed = scope("2025-11", "2026-02");
const mixedRows = [
  row(11, "2026-01-10T00:00:00Z", { year: 2025 }),
  row(12, "2026-03-01T00:00:00Z", { year: 2025 }),
  row(1, "2026-02-01T00:00:00Z"),
  row(2, "2026-03-01T00:00:00Z"),
];
assert.deepEqual(months(rollingQueryPlan(mixed, mixedRows, "2026-04")), [202511, 202602]);
assert.deepEqual(months(rollingQueryPlan(scope("2026-10", "2026-12"), [], "2026-11")), [202610, 202611]);

let saveCalls = 0;
let scrapeCalls = 0;
let fail = false;
let release;
const gate = new Promise((resolve) => { release = resolve; });
const scrapes = [];
let saved = [];
const fixture = {
  readRegistrationCache: async () => saved,
  scrape: async (filters, groups) => {
    scrapeCalls++;
    scrapes.push(groups.flatMap(({ year, months }) => months.map((m) => year * 100 + m)));
    await gate;
    return groups.map(({ year, months }) => fail
      ? { year, months, success: false, error: "Fixture timeout", rows: [row(months[0], "2026-11-10Z", { vehicle_count: 999 })] }
      : { year, months, success: true, rows: months.map((m) =>
        row(m, "2026-11-20T00:00:00Z", { year, state: filters.state, vehicle_count: 103 })) });
  },
  save: async (rows, { replaceContexts }) => {
    assert.equal(replaceContexts, true);
    const key = (row) => [row.year, row.month, row.state, row.rto, row.fuel_filter,
      row.vehicle_category_filter, row.norms_filter, row.vehicle_class_filter].join("|");
    const replaced = new Set(rows.map(key));
    saveCalls++;
    saved = [...saved.filter((row) => !replaced.has(key(row))), ...rows];
    return { skipped: false };
  },
};
const wait = (payload) => waitForQueryRefresh(payload.liveRefresh.jobId, { pollMs: 10, timeoutMs: 5000 });
const octoberInput = { query: "Vehicle registrations in Delhi in October 2026" };
const october = await queryData(octoberInput, fixture);
const sameOctober = await queryData(octoberInput, fixture);
assert.equal(october.dataStatus, "refreshing");
assert.equal(october.liveRefresh.jobId, sameOctober.liveRefresh.jobId);
await assert.rejects(()=>waitForQueryRefresh("1"),error=>error.statusCode===404);
assert.match(october.liveRefresh.jobId,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
release();
assert.equal((await wait(october)).summary.total, 103);
assert.equal(scrapeCalls, 1);
assert.equal(saveCalls, 1);

fail = true;
const failedInitial = await queryData(octoberInput, fixture);
assert.notEqual(failedInitial.liveRefresh.jobId,october.liveRefresh.jobId,"new jobs must have distinct opaque IDs");
const failed = await wait(failedInitial);
assert.equal(failed.dataStatus, "stale");
assert.equal(failed.summary.total, 103, "do not use rows from a failed scrape");
assert.equal(failed.freshness.lastFetchedAt, "2026-11-20T00:00:00.000Z");
assert.equal(saveCalls, 1);

fail = false;
const oldInput = { query: "Vehicle registrations in Delhi in January 2001" };
const old = await queryData(oldInput, fixture);
assert.equal(old.liveRefresh?.status, "pending");
assert.equal((await wait(old)).summary.total, 103);
const oldAgain = await queryData(oldInput, fixture);
assert.equal(oldAgain.liveRefresh, null);
assert.equal(oldAgain.summary.total, 103);

fail = true;
const noCache = await wait(await queryData({ query: "Vehicle registrations in Goa in January 2001" }, fixture));
assert.equal(noCache.dataStatus, "fetch_failed");
assert.equal(noCache.rows.length, 0);
assert.deepEqual(scrapes, [[202610], [202610], [200101], [200101]]);
assert.equal(saveCalls, 2);

fail = false;
saved.push(row(8, "2026-11-01T00:00:00Z", { vehicle_count: 51 }),
  row(8, "2026-08-20T00:00:00Z", { vehicle_count: 7, fuel_type: "PETROL" }));
const range = { filters: { ...scope("2026-08", "2026-10") } };
const combined = await wait(await queryData(range, fixture));
assert.deepEqual(scrapes.at(-1), [202609, 202610]);
assert.deepEqual(combined.trend.map(({ count }) => count), [51, 103, 103]);
assert.equal(combined.dataStatus, "live");
assert.equal(combined.freshness.lastFetchedAt, "2026-11-01T00:00:00.000Z", "ignore rows superseded by the aggregate");

fail = true;
const incomplete = await wait(await queryData({ filters: { ...scope("2026-07", "2026-08") } }, fixture));
assert.equal(incomplete.dataStatus, "partial");
assert.equal(incomplete.summary.total, 51);
assert.match(incomplete.warnings.join(" "), /does not cover the full requested period/);
assert.equal(saveCalls, 3);
// Exercise an expired archive row through the real query entry point, not just the planner.
saved.push(row(1, "2026-08-20T00:00:00Z", { vehicle_count: 61 }));
const januaryInput = { filters: january };
const expired = await queryData(januaryInput, fixture);
assert.equal(expired.dataStatus, "refreshing");
assert.equal(expired.summary.total, 61);
assert.deepEqual(expired.liveRefresh.requiredMonths, ["2026-01"]);
const expiredFailed = await wait(expired);
assert.equal(expiredFailed.dataStatus, "stale");
assert.equal(expiredFailed.summary.total, 61);
assert.equal(expiredFailed.freshness.lastFetchedAt, "2026-08-20T00:00:00.000Z");
assert.equal(saveCalls, 3);

fail = false;
assert.equal((await wait(await queryData(januaryInput, fixture))).summary.total, 103);
const freshArchive = await queryData(januaryInput, fixture);
assert.equal(freshArchive.summary.total, 103);
assert.equal(freshArchive.liveRefresh, null);
assert.equal(saveCalls, 4);

// End-to-end: reject a successful-looking response for the wrong state,
// and preserve the previous count or timestamp when persistence throws.
saved = [row(3, "2026-08-10T00:00:00Z", { vehicle_count: 70 })];
const march = { filters: scope("2026-03") };
const wrongState = await wait(await queryData(march, {
  ...fixture,
  scrape: async () => [{ success: true, rows: [row(3, "2026-11-20T00:00:00Z", { state: "Goa", vehicle_count: 900 })] }],
}));
assert.equal(wrongState.dataStatus, "stale");
assert.equal(wrongState.summary.total, 70);
assert.equal(wrongState.freshness.lastFetchedAt, "2026-08-10T00:00:00.000Z");
assert.equal(saveCalls, 4, "a mismatched response must never be saved");

const saveFailure = await wait(await queryData(march, {
  ...fixture,
  save: async () => { throw new Error("Fixture storage unavailable"); },
}));
assert.equal(saveFailure.dataStatus, "stale");
assert.equal(saveFailure.summary.total, 70);
assert.equal(saveFailure.freshness.lastFetchedAt, "2026-08-10T00:00:00.000Z");
assert.equal((await wait(await queryData(march, fixture))).summary.total, 103);
assert.equal((await queryData(march, fixture)).liveRefresh, null);
assert.equal(saveCalls, 5);

// Delhi EV comparison, with the exact filters the chart sends. Only February
// is missing; do not fetch January again or substitute a different fuel scope.
const evFuels = ["ELECTRIC(BOV)", "PURE EV"];
const evPair = (month, count, year = 2025, captured = "2026-10-15T00:00:00Z") =>
  evFuels.map((fuel) => row(month, captured, { year, fuel_type: fuel, fuel_segment: "EV",
    fuel_filter: evFuels.join("|"), vehicle_count: count }));
saved = evPair(1, 50);
const priorInput = { filters: { ...scope("2025-01", "2025-02"), selectedFuelTypes: evFuels }, includePriorYearEvidence: true };
const archive = {
  ...fixture,
  scrape: async (filters, groups) => {
    assert.equal(filters.state, "Delhi");
    assert.deepEqual(filters.selectedFuelTypes, evFuels);
    assert.deepEqual(groups.map(({ year, months }) => ({ year, months })), [{ year: 2025, months: [2] }]);
    return [{ success: true, rows: evPair(2, 45) }];
  },
};
const emptyFebruary = await queryData(priorInput, archive);
assert.deepEqual(emptyFebruary.comparisonEvidence, {
  closed: true, months: ["2025-01", "2025-02"], trend: [{ month: "2025-01", count: 100 }],
});
const loadedFebruary = await wait(emptyFebruary);
assert.deepEqual(loadedFebruary.comparisonEvidence.trend, [
  { month: "2025-01", count: 100 }, { month: "2025-02", count: 90 },
]);
assert.equal(loadedFebruary.filters.state, "Delhi");
assert.equal(loadedFebruary.summary.total, 190);
assert.equal((await queryData(priorInput, archive)).liveRefresh, null);

console.log("Rolling query refresh: cutoff, India month boundary, rollover, routing, deduplication, save, and failure fallback passed.");
