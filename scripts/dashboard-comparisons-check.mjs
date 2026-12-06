import assert from "node:assert/strict";
import { chromium } from "playwright";
import { buildDashboardComparisons } from "../lib/dashboard-comparisons.mjs";
import { comparisonFixture, comparisonFixtureNow as now, comparisonFixtureRows, comparisonQuery } from "./fixtures/dashboard-comparison-data.mjs";
import { createFixtureServer } from "./fixtures/e-dashboard.mjs";

const build = (answer = comparisonFixture, read = comparisonFixtureRows, clock = now) =>
  buildDashboardComparisons(answer, read, { now: clock });
const expected = {
  yearOverYear: { previousFrom: "2023-01", previousTo: "2023-12", previousTotal: 100_000, percentChange: 20 },
  stateShare: { state: "Uttar Pradesh", stateTotal: 1_500_000, percent: 8 },
  evShareChange: { previousFrom: "2023-01", previousTo: "2023-12", currentPercent: 10, previousPercent: 6, percentagePointChange: 4 },
};
assert.deepEqual(await build(), expected);
const missingEv = await build(comparisonFixture, (scope) => comparisonFixtureRows(scope)
  .filter((row) => !(row.year === 2024 && row.month === 2 && row.fuel_type === "PURE EV")));
assert.deepEqual(missingEv, { yearOverYear: expected.yearOverYear, stateShare: expected.stateShare });
const stateTooSmall = await build(comparisonFixture, (scope) => comparisonFixtureRows(scope)
  .map((row) => !scope.rto && row.month === 2 ? { ...row, vehicle_count: 9_999 } : row));
assert.equal(stateTooSmall.stateShare, undefined);
assert.deepEqual(stateTooSmall.yearOverYear, expected.yearOverYear);
const previousGap = await build(comparisonFixture, (scope) => comparisonFixtureRows(scope)
  .filter((row) => !(row.year === 2023 && row.month === 2 && row.fuel_type === "ALL")));
assert.deepEqual(previousGap, { stateShare: expected.stateShare });
const zeroPrior = await build(comparisonFixture, (scope) => comparisonFixtureRows(scope)
  .map((row) => row.year === 2023 ? { ...row, vehicle_count: 0 } : row));
assert.deepEqual(zeroPrior, { stateShare: expected.stateShare });
const failedLookup = await build(comparisonFixture, (scope) => {
  if (!scope.rto) throw new Error("Fixture storage failure");
  return comparisonFixtureRows(scope);
});
assert.deepEqual(failedLookup, { yearOverYear: expected.yearOverYear, evShareChange: expected.evShareChange });
for (const status of ["partial", "stale", "refreshing", "missing", "fetch_failed"]) {
  assert.equal(await build({ ...comparisonFixture, dataStatus: status }, () => assert.fail("must not read")), null);
}
assert.equal(await build({ ...comparisonFixture, liveRefresh: { status: "pending" } }), null);
assert.equal(await build(comparisonFixture, comparisonFixtureRows, new Date("2024-12-20T00:00:00Z")), null);
assert.equal(await build({ ...comparisonFixture, rows: comparisonFixture.rows.slice(1) }), null);
assert.equal(await build({ ...comparisonFixture, rows: comparisonFixture.rows.map((row) =>
  row.month === 12 ? { ...row, scraped_at: "2024-12-31T18:29:59Z" } : row) }), null);
assert.deepEqual(await build({ ...comparisonFixture, rows: comparisonFixture.rows.map((row) =>
  row.month === 12 ? { ...row, scraped_at: "2024-12-31T18:30:00Z" } : row) }), expected);
assert.equal(await build({ ...comparisonFixture, rows: [...comparisonFixture.rows, comparisonFixture.rows[0]] }), null);

const server = createFixtureServer();
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const browser = await chromium.launch({ headless: true, executablePath: process.env.VAHAN_TEST_CHROMIUM });
try {
  const url = `http://127.0.0.1:${server.address().port}/?query=${encodeURIComponent(comparisonQuery)}`;
  const page = await browser.newPage({ viewport: { width: 390, height: 900 } });
  await page.goto(url);
  await page.getByText("Year over year", { exact: true }).waitFor();
  const text = await page.locator("#answerComparisons").innerText();
  assert.match(text, /20(?:\.0)?%/);
  assert.match(text, /8(?:\.0)?%.*Uttar Pradesh/s);
  assert.match(text, /4(?:\.0)? percentage points/);
  assert.equal(await page.locator("#total").innerText(), "1,20,000");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await page.route("**/api/query", (route) => route.fulfill({ json: {
    ...comparisonFixture, dataStatus: "partial", comparisons: expected,
  } }));
  await page.reload();
  await page.getByText("Some requested months are missing.", { exact: true }).waitFor();
  assert.equal(await page.locator("#answerComparisons").isVisible(), false);
  console.log("Comparison unit and Chromium checks passed.");
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
