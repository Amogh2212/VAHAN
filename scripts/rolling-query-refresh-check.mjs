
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
  save: async (rows) => { saveCalls++; saved = [...saved, ...rows]; return { skipped: false }; },
};
const wait = (payload) => waitForQueryRefresh(payload.liveRefresh.jobId, { pollMs: 10, timeoutMs: 5000 });
const octoberInput = { query: "Vehicle registrations in Delhi in October 2026" };
const october = await queryData(octoberInput, fixture);
const sameOctober = await queryData(octoberInput, fixture);
assert.equal(october.dataStatus, "refreshing");
assert.equal(october.liveRefresh.jobId, sameOctober.liveRefresh.jobId);
release();
assert.equal((await wait(october)).summary.total, 103);
assert.equal(scrapeCalls, 1);
assert.equal(saveCalls, 1);

fail = true;
const failed = await wait(await queryData(octoberInput, fixture));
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
console.log("Rolling query refresh: cutoff, India month boundary, rollover, routing, deduplication, save, and failure fallback passed.");

