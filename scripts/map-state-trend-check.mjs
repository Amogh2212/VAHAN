import assert from "node:assert/strict";
import { buildMapStateTrend, mapStateTrendFilters } from "../lib/map-state-trend.mjs";
import { MAP_ALL_RTO, MAP_EV_FUEL_CONTEXT } from "../lib/map-evidence.mjs";

const context = { vehicle_class_filter: "TEST CLASS" };
const now = new Date("2026-12-31T20:00:00Z"); // Jan 1, 2027 in IST.
const params = { metric: "ev_share", from: "2026-03", to: "2027-01", vehicleClasses: ["Test Class"] };
assert.deepEqual(mapStateTrendFilters(params, "2027-01"), { ...params, from: "2026-01", to: "2026-12" });
assert.deepEqual(mapStateTrendFilters({ ...params, to: "2026-04" }, "2027-01"),
  { ...params, from: "2025-05", to: "2026-04" });
assert.equal(mapStateTrendFilters({ ...params, rto: "Office" }, "2027-01"), null);
assert.equal(mapStateTrendFilters({ ...params, metric: "registrations" }, "2027-01"), null);
assert.equal(mapStateTrendFilters(params, "2027-13"), null);
const snapshot = (month, [total, ev1, ev2], overrides = {}) => [
  ["ALL", total], ["ELECTRIC(BOV)", ev1], ["PURE EV", ev2],
].filter(([, value]) => value !== null).map(([fuel_type, vehicle_count]) => ({
  state: "Jammu and Kashmir", rto: MAP_ALL_RTO, year: 2026, month, fuel_type, vehicle_count,
  fuel_filter: fuel_type === "ALL" ? "ALL" : MAP_EV_FUEL_CONTEXT,
  scraped_at: "2026-12-31T18:00:00Z",
  ...context, ...overrides,
}));
const filter = { state: "Jammu & Kashmir", from: "2026-01", to: "2026-12", now, context };
const result = buildMapStateTrend([
  ...snapshot(1, [50, 2, 3]),
  ...snapshot(2, [100, 0, 0]),
  ...snapshot(3, [50, 2, null]),
  ...snapshot(4, [0, 0, 0]),
  ...snapshot(5, [0, 1, 0]), // Invalid numerator.
  ...snapshot(6, [30, 4, 0], { vehicle_class_filter: "OTHER CLASS" }),
  ...snapshot(7, [30, 4, 0], { rto: "OTHER OFFICE" }),
  ...snapshot(12, [100, 15, 5], {scraped_at:"2026-12-31T18:30:00Z"}),
], filter);
assert.equal(result.months.length, 12);
assert.deepEqual(result.months.slice(0, 5), [
  { month: "2026-01", status: "complete", evShare: .1, evTotal: 5, total: 50 },
  { month: "2026-02", status: "complete", evShare: 0, evTotal: 0, total: 100 },
  { month: "2026-03", status: "missing", evShare: null, evTotal: null, total: null },
  { month: "2026-04", status: "no_registrations", evShare: null, evTotal: 0, total: 0 },
  { month: "2026-05", status: "missing", evShare: null, evTotal: null, total: null },
]);
assert.ok(result.months.slice(5, 11).every(entry => entry.status === "missing"));
assert.equal(buildMapStateTrend(snapshot(12,[100,15,5]),filter).months.at(-1).status,"missing","December capture before India midnight is provisional");
assert.deepEqual(result.months.at(-1), { month: "2026-12", status: "complete", evShare: .2, evTotal: 20, total: 100 });
assert.deepEqual(buildMapStateTrend([], { ...filter, from: "2026-02", to: "2027-01" }).months, []);
assert.equal(buildMapStateTrend([], filter).months.length, 12);

if (process.env.VAHAN_TEST_CHROMIUM) {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ executablePath: process.env.VAHAN_TEST_CHROMIUM });
  try {
    const page = await browser.newPage();
    await page.setContent('<main id="trend"></main>');
    await page.addScriptTag({ path: new URL("../public/map-state-trend.js", import.meta.url).pathname });
    await page.evaluate(payload => window.VahanMapStateTrend.render(document.querySelector("main"), payload), result);
    assert.equal(await page.locator(".map-state-trend-chart circle").count(), 3);
    assert.equal(await page.locator(".map-state-trend-line").count(), 1);
    assert.match(await page.locator("main").innerText(), /3 of 12 months with EV share · 8 missing · 1 without registrations/);
    await page.getByText("View monthly figures").click();
    assert.equal(await page.getByRole("row").count(), 13);
    assert.match(await page.getByRole("row").nth(2).innerText(), /0%/);
    assert.match(await page.getByRole("row").nth(4).innerText(), /No registrations/);
    assert.match(await page.getByRole("row").nth(5).innerText(), /Missing/);
    const expected={state:filter.state,filters:params,currentMonth:"2027-01"};
    const scoped={...result,filters:{...mapStateTrendFilters(params,"2027-01"),state:filter.state}};
    for(const [payload,want] of [
      [scoped,true],
      [{...scoped,state:"Delhi"},false],
      [{...scoped,filters:{...scoped.filters,vehicleClasses:["Wrong class"]}},false],
      [{...scoped,filters:{...scoped.filters,vehicleClasses:"Test Class"}},false],
      [{...scoped,filters:{...scoped.filters,fuelFilters:["PURE EV"]}},false],
      [{...scoped,months:scoped.months.map((m,i)=>i===1?scoped.months[0]:m)},false],
      [{...scoped,months:[...scoped.months].reverse()},false],
      [{...scoped,from:"2025-12"},false],
    ]){
      assert.equal(await page.evaluate(({payload,expected})=>window.VahanMapStateTrend.validPayload(payload,expected),{payload,expected}),want);
      await page.evaluate(({payload,expected})=>window.VahanMapStateTrend.render(document.querySelector("main"),payload,expected),{payload,expected});
      assert.equal(await page.locator("svg").count(),want?1:0);
    }
    await page.evaluate(payload => window.VahanMapStateTrend.render(document.querySelector("main"), payload),
      buildMapStateTrend([], filter));
    assert.equal(await page.locator("svg").count(), 0);
    assert.match(await page.locator("main").innerText(), /0 of 12 months with EV share · 12 missing/);
  } finally {
    await browser.close();
  }
}
console.log("State trend preserves exact closed periods, vehicle filters, gaps, verified zero EVs, and a zero denominator.");
