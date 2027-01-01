import assert from "node:assert/strict";
import { chromium } from "playwright";
import { buildDashboardComparisons, dashboardComparisonEvidence } from "../lib/dashboard-comparisons.mjs";
import { comparisonFixture, comparisonFixtureNow as now, comparisonFixtureRows, comparisonPriorCounts, comparisonPriorQuery, comparisonQuery, comparisonPriorFixture } from "./fixtures/dashboard-comparison-data.mjs";
import { createFixtureServer } from "./fixtures/e-dashboard.mjs";

const build = (answer = comparisonFixture, read = comparisonFixtureRows, clock = now) =>
  buildDashboardComparisons(answer, read, { now: clock });
const expected = {
  yearOverYear: { previousFrom: "2023-01", previousTo: "2023-12", previousTotal: 100_000, percentChange: 20,
    previousTrend: comparisonPriorCounts.map((count, i) => ({ month: `2023-${String(i + 1).padStart(2, "0")}`, count })) },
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
assert.equal(zeroPrior.yearOverYear.percentChange, null);
assert.ok(zeroPrior.yearOverYear.previousTrend.every(({ count }) => count === 0));
assert.deepEqual(zeroPrior.stateShare, expected.stateShare);
assert.equal(zeroPrior.evShareChange, undefined);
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

const evidence = (answer) => dashboardComparisonEvidence(answer.filters, answer.rows, now);
assert.deepEqual(evidence(comparisonFixture).trend, comparisonFixture.trend);
assert.deepEqual(evidence(comparisonPriorFixture).trend, expected.yearOverYear.previousTrend);
const partialRows = comparisonPriorFixture.rows.map((row) => row.month === 2 ? { ...row, explicit_zero: true }
  : row.month === 5 ? { ...row, scraped_at: "2023-05-10T00:00:00Z" } : row);
assert.deepEqual(evidence({ ...comparisonPriorFixture, rows: partialRows }).trend.map(({ month }) => month),
  expected.yearOverYear.previousTrend.map(({ month }) => month).filter((month) => !["2023-02", "2023-05"].includes(month)));
assert.equal(dashboardComparisonEvidence(comparisonFixture.filters, comparisonFixture.rows, new Date("2024-12-20Z")).closed, false);
const evFuels = ["ELECTRIC(BOV)", "PURE EV"];
const evScope = { ...comparisonPriorFixture.filters, selectedFuelTypes: evFuels, fuelSegment: "EV" };
const evRows = comparisonFixtureRows(evScope);
assert.equal(dashboardComparisonEvidence(evScope, evRows, now).trend.length, 12);
assert.equal(dashboardComparisonEvidence(evScope, evRows.filter((row) => row.month !== 2 || row.fuel_type !== "PURE EV"), now).trend.length, 11);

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
  const overlayToggle = page.getByRole("button", { name: "Prior year", exact: true });
  assert.equal(await overlayToggle.getAttribute("aria-pressed"), "false");
  assert.equal(await page.locator("#trend .line-prior-path").count(), 0);
  assert.equal(await page.locator(".trend-yoy-highlight").count(), 0);
  await overlayToggle.press("Space");
  assert.equal(await overlayToggle.getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator("#trend .line-prior-path").count(), 1);
  assert.equal(await page.locator("#trendLegend").isVisible(), true);
  assert.match(await page.locator(".trend-yoy-highlight").innerText(), /Jan 2024: 3,000 more registrations than Jan 2023/);
  assert.equal(await page.locator(".trend-yoy-marker[data-month='2024-01']").count(), 1);
  const chart = await page.locator("#trend").evaluate((root) => {
    const prior = root.querySelector(".line-prior-path");
    const coordinates = [...prior.points].map(({ x, y }) => [x, y]);
    const month = root.querySelector('[data-month="2024-12"] .line-point');
    const dash = getComputedStyle(prior).strokeDasharray;
    return { coordinates, x: Number(month.getAttribute("cx")), y: Number(month.getAttribute("cy")), dash };
  });
  assert.equal(chart.coordinates.length, 12);
  assert.ok(Math.abs(chart.coordinates.at(-1)[0] - chart.x) < 0.01, "December points share the same x coordinate");
  assert.ok(chart.coordinates.at(-1)[1] < chart.y, "The larger prior December value is higher on the shared y-axis");
  assert.notEqual(chart.dash, "none");
  await page.getByRole("button", { name: "Show fuel mix for Dec 2024", exact: true }).press("Enter");
  assert.match(await page.locator("#trendSelection").innerText(), /10,000.*10,200.*Dec 2023/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await overlayToggle.press("Space");
  assert.equal(await page.locator("#trend .line-prior-path").count(), 0);

  assert.equal(await page.locator(".trend-yoy-highlight").count(), 0);
  const gapCases = [
    { counts: [10_000, 14_000, 6_000, 10_000], month: "2024-02", label: /Feb 2024: 4,000 fewer/ },
    { counts: [null, 7_000, 10_000, 10_000], month: "2024-02", label: /Feb 2024: 3,000 more/ },
    { counts: [0, 10_000, 10_000, 10_000], month: "2024-01", label: /Jan 2024: 10,000 more/ },
    { counts: [10_000, 10_000, 10_000, 10_000], month: null },
  ];
  for (const { counts, month, label } of gapCases) {
    const edge = await browser.newPage({ viewport: { width: 320, height: 900 } });
    const previousTrend = counts.flatMap((count, i) => count === null ? [] : [{ count, month: `2023-0${i + 1}` }]);
    await edge.route("**/api/query", (route) => route.fulfill({ json: {
      ...comparisonFixture, comparisons: { yearOverYear: { ...expected.yearOverYear, previousTrend } },
    } }));
    await edge.goto(url);
    await edge.getByRole("button", { name: "Prior year", exact: true }).click();
    assert.equal(await edge.locator(".trend-yoy-marker").count(), month ? 1 : 0);
    if (month) {
      assert.equal(await edge.locator(".trend-yoy-marker").getAttribute("data-month"), month);
      assert.match(await edge.locator(".trend-yoy-highlight").innerText(), label);
    }
    assert.equal(await edge.evaluate(() => document.documentElement.scrollWidth), 320);
    await edge.close();
  }

  const linked = await browser.newPage({ viewport: { width: 1440, height: 950 } });
  const queryRequests = [];
  linked.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/query") queryRequests.push(request.postDataJSON());
  });
  await linked.goto(url);
  await linked.getByRole("link", { name: "Compare this result" }).click();
  await linked.waitForURL("**/compare.html?from=dashboard");
  await linked.getByText("1,20,000", { exact: true }).first().waitFor();
  assert.match(await linked.locator("#leftQuery").inputValue(), /Noida|UP16/i);
  assert.equal(await linked.locator("#rightQuery").inputValue(), "");
  assert.equal(queryRequests.length, 1, "Opening Compare must reuse the dashboard result and not query either side");
  await linked.locator("#rightQuery").fill(comparisonPriorQuery);
  await linked.getByRole("button", { name: "Compare", exact: true }).click();
  await linked.getByText("1,00,000", { exact: true }).first().waitFor();
  assert.deepEqual(queryRequests.slice(1), [{ query: comparisonPriorQuery }]);
  await linked.close();
  const shortcut = await browser.newPage({ viewport: { width: 390, height: 900 } });
  const shortcutRequests = [];
  shortcut.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/query") shortcutRequests.push(request.postDataJSON());
  });
  await shortcut.goto(url);
  await shortcut.getByRole("link", { name: "Compare this result" }).click();
  await shortcut.waitForURL("**/compare.html?from=dashboard");
  const priorPeriod = shortcut.getByRole("button", { name: "Use same months last year", exact: true });
  assert.equal(await priorPeriod.isVisible(), true);
  await priorPeriod.click();
  assert.equal(shortcutRequests.length, 1, "Staging last year uses no network");
  assert.equal(await priorPeriod.isVisible(), false);
  assert.equal(await shortcut.locator("#compareBtn").evaluate((button) => button === document.activeElement), true);
  await shortcut.locator("#compareBtn").click();
  await shortcut.locator("#rightTotal").getByText("1,00,000", { exact: true }).waitFor();
  assert.equal(shortcutRequests.length, 2, "The dashboard snapshot stays in A");
  const scope = shortcutRequests[1].filters;
  assert.equal(scope.state, comparisonPriorFixture.filters.state);
  assert.equal(scope.rto, comparisonPriorFixture.filters.rto);
  assert.equal(scope.from, "2023-01");
  assert.equal(scope.to, "2023-12");
  await shortcut.close();

  const current = { ...comparisonFixture, comparisonEvidence: evidence(comparisonFixture),
    comparisons: { stateShare: expected.stateShare, evShareChange: expected.evShareChange } };
  for (const mode of ["complete", "partial", "open", "wrong-scope", "error", "superseded"]) {
    const review = await browser.newPage({ viewport: { width: 320, height: 900 } });
    const calls = [];
    let requested;
    const requestStarted = new Promise((resolve) => { requested = resolve; });
    await review.route("**/api/query", async (route) => {
      const input = route.request().postDataJSON();
      calls.push(input);
      if (!input.includePriorYearEvidence) return route.fulfill({ json: mode === "open"
        ? { ...current, comparisonEvidence: { ...current.comparisonEvidence, closed: false } } : current });
      requested();
      if (mode === "superseded") {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        return route.fulfill({ json: { ...comparisonPriorFixture, comparisonEvidence: evidence(comparisonPriorFixture) } }).catch(() => {});
      }
      if (mode === "error") return route.fulfill({ status: 503, json: { error: "Unavailable" } });
      if (mode === "complete") return route.fulfill({ json: { ...comparisonPriorFixture, comparisonEvidence: evidence(comparisonPriorFixture),
        liveRefresh: { status: "pending", jobId: "test-prior" } } });
      return route.fulfill({ json: {
        ...comparisonPriorFixture,
        filters: mode === "wrong-scope" ? { ...comparisonPriorFixture.filters, rto: "Different RTO" } : comparisonPriorFixture.filters,
        comparisonEvidence: evidence({ ...comparisonPriorFixture, rows: partialRows }),
        dataStatus: "partial",
      } });
    });
    await review.route("**/api/query-refresh/test-prior", (route) => route.fulfill({
      json: { ...comparisonPriorFixture, comparisonEvidence: evidence(comparisonPriorFixture), liveRefresh: { jobId: "test-prior", status: "complete" } },
    }));
    await review.goto(url);
    await review.locator("#total").getByText("1,20,000", { exact: true }).waitFor();
    assert.equal(calls.length, 1, "No historical request before the user clicks");
    const button = review.getByRole("button", { name: "Prior year", exact: true });
    await button.click();
    if (mode === "superseded") {
      await requestStarted;
      const launch = review.getByRole("button", { name: "Open Ask Vahan chat" });
      if (await launch.isVisible()) await launch.click();
      await review.getByRole("textbox", { name: "Registration query" }).fill("Registrations in Delhi in 2024");
      await review.getByRole("button", { name: "Run query" }).click();
      await review.getByRole("heading", { name: "Registrations in Delhi in 2024", exact: true }).waitFor();
      assert.equal(await button.getAttribute("aria-pressed"), "false");
      assert.equal(await review.locator(".line-prior-path").count(), 0);
    } else if (mode === "complete") {
      await review.getByText("Year over year", { exact: true }).waitFor();
      assert.match(await review.locator("#answerComparisons").innerText(), /20(?:\.0)?%/);
      assert.equal(await review.locator(".line-prior-path").count(), 1);
      assert.match(await review.locator(".trend-yoy-highlight").innerText(), /3,000 more registrations/);
      await button.click();
      await button.click();
      assert.equal(calls.length, 2, "Turning the loaded overlay off and on must not refetch");
    } else if (mode === "partial") {
      await review.getByText(/Unverified prior-year months: Feb 2023, May 2023/).waitFor();
      assert.equal(await review.locator(".line-prior-path").count(), 2, "Missing months break the chart line");
      assert.equal(await review.getByText("Year over year", { exact: true }).isVisible(), false);
      assert.equal(await review.locator(".trend-yoy-marker").count(), 0);
    } else if (mode === "open") {
      await review.getByText("Choose only completed months to compare with the prior year.").waitFor();
      assert.equal(calls.length, 1);
    } else {
      await review.getByText(/Couldn’t load matching prior-year data/).waitFor();
      assert.equal(await review.locator(".line-prior-path").count(), 0);
    }
    if (mode !== "open") {
      const historical = calls.find((call) => call.includePriorYearEvidence);
      for (const key of ["state", "rto", "from", "to"]) assert.equal(historical.filters[key], comparisonPriorFixture.filters[key]);
      assert.equal(historical.query, undefined);
      assert.notEqual(historical.includeComparisons, true);
    }
    assert.equal(await review.locator("#total").innerText(), "1,20,000");
    assert.equal(await review.evaluate(() => document.documentElement.scrollWidth), 320);
    await review.close();
  }

  // One click loads every applicable missing comparison, even if the
  // year-over-year result is already saved and its toggle used to short-circuit.
  for (const mode of ["all-missing", "saved-prior", "state-missing", "ev-only", "statewide"]) {
    const combined = await browser.newPage({ viewport: { width: 390, height: 900 } });
    const calls = [];
    const totals = (scope) => {
      const rows = comparisonFixtureRows(scope);
      const comparisonEvidence = dashboardComparisonEvidence(scope, rows, now);
      const trend = comparisonEvidence.trend;
      return { filters: scope, rows, trend, comparisonEvidence, dataStatus: "complete",
        summary: { total: trend.reduce((sum, item) => sum + item.count, 0) } };
    };
    const initialScope = { ...comparisonFixture.filters };
    if (mode === "ev-only") initialScope.selectedFuelTypes = evFuels;
    if (mode === "statewide") initialScope.rto = null;
    const initial = ["ev-only", "statewide"].includes(mode) ? totals(initialScope) : current;
    await combined.route("**/api/query", async (route) => {
      const input = route.request().postDataJSON();
      calls.push(input);
      if (!input.includePriorYearEvidence) return route.fulfill({ json: {
        ...comparisonFixture, ...initial, comparisons: mode === "saved-prior" ? { yearOverYear: expected.yearOverYear } : {},
      } });
      if (mode === "state-missing" && !input.filters.rto) return route.fulfill({ status: 503, json: { error: "Fixture unavailable" } });
      return route.fulfill({ json: totals(input.filters) });
    });
    await combined.goto(url);
    const toggle = combined.getByRole("button", { name: "Prior year", exact: true });
    await toggle.waitFor();
    assert.equal(calls.length, 1);
    await toggle.click();
    await toggle.waitFor();
    assert.equal(await toggle.isEnabled(), true);
    const scopes = calls.slice(1).map(({ filters: f }) => [f.rto ?? null, f.from, f.to, f.selectedFuelTypes.join("|")]);
    const office = comparisonFixture.filters.rto;
    assert.deepEqual(scopes.map(JSON.stringify).sort(), ({
      "all-missing": [[null, "2024-01", "2024-12", ""], [office, "2024-01", "2024-12", evFuels.join("|")],
        [office, "2023-01", "2023-12", evFuels.join("|")], [office, "2023-01", "2023-12", ""]],
      "saved-prior": [[null, "2024-01", "2024-12", ""], [office, "2024-01", "2024-12", evFuels.join("|")],
        [office, "2023-01", "2023-12", evFuels.join("|")]],
      "state-missing": [[null, "2024-01", "2024-12", ""], [office, "2024-01", "2024-12", evFuels.join("|")],
        [office, "2023-01", "2023-12", evFuels.join("|")], [office, "2023-01", "2023-12", ""]],
      "ev-only": [[null, "2024-01", "2024-12", evFuels.join("|")], [office, "2023-01", "2023-12", evFuels.join("|")]],
      "statewide": [[null, "2024-01", "2024-12", evFuels.join("|")], [null, "2023-01", "2023-12", evFuels.join("|")],
        [null, "2023-01", "2023-12", ""]],
    })[mode].map(JSON.stringify).sort());
    if (["all-missing", "saved-prior", "state-missing"].includes(mode)) {
      const result = await combined.locator("#answerComparisons").innerText();
      assert.match(result, /20(?:\.0)?%/);
      assert.match(result, /4(?:\.0)? percentage points/);
      if (mode === "state-missing") {
        assert.doesNotMatch(result, /Share of state/);
        assert.match(await combined.locator("#priorYearStatus").innerText(), /Share of state unavailable/);
      } else {
        assert.match(result, /8(?:\.0)?%.*Uttar Pradesh/s);
        assert.equal(await combined.locator("#priorYearStatus").isVisible(), false);
      }
      assert.equal(await combined.locator("#total").innerText(), "1,20,000");
      const count = calls.length;
      await toggle.click();
      await toggle.click();
      assert.equal(calls.length, count);
    }
    await combined.close();
  }

  await page.route("**/api/query", (route) => route.fulfill({ json: {
    ...comparisonFixture, dataStatus: "partial", comparisons: expected,
  } }));
  await page.reload();
  await page.getByText("Some requested months are missing.", { exact: true }).waitFor();
  assert.equal(await page.locator("#answerComparisons").isVisible(), false);
  assert.equal(await overlayToggle.isVisible(), false);
  console.log("Comparison unit and Chromium checks passed.");
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
