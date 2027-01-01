import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { chromium } from "playwright";
import { createFixtureServer, fixture } from "./fixtures/e-dashboard.mjs";

const server = createFixtureServer();
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const url = `http://127.0.0.1:${server.address().port}/`;
const capture = process.env.VAHAN_DASHBOARD_CAPTURE_DIR;
const browser = await chromium.launch({ headless: true, executablePath: process.env.VAHAN_TEST_CHROMIUM });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(url);
  assert.equal(await page.locator(".overview-start").isVisible(), true);
  assert.equal(await page.locator(".overview-answer").isVisible(), false);
  assert.equal(await page.locator("#downloadMenuBtn").isEnabled(), false);
  if (capture) {
    await fs.mkdir(capture, { recursive: true });
    await page.screenshot({ path: `${capture}/dashboard-start.png` });
  }
  const example = page.getByRole("button", { name: /What about two-wheelers/ });
  const registrationRequests=[];
  page.on("request", request => { if(request.url().endsWith("/api/query"))registrationRequests.push(request); });
  await example.press("Enter");
  assert.equal(await page.locator("#overviewQueryInput").evaluate((el) => el === document.activeElement), true);
  assert.match(await page.locator("#overviewQueryInput").inputValue(), /Maharashtra from July to October 2026/);
  assert.equal(registrationRequests.length,0,"presets stage instead of submitting");
  await page.locator("#overviewQueryInput").fill("Two wheeler registrations in Maharashtra in 2024");
  await page.locator("#overviewAsk").click();
  await page.getByRole("button", { name: "View on dashboard" }).click();
  await page.waitForFunction(() => document.querySelector("#total").textContent === "20,51,429");
  assert.equal(await page.locator(".overview-start").isVisible(), false);
  assert.equal(await page.locator("#downloadMenuBtn").isEnabled(), true);
  assert.deepEqual(await page.locator("#scopeSummary button").allTextContents(), [
    "Maharashtra · All RTOs", "Jan 2024 – Dec 2024", "Two-wheelers",
  ]);
  const source = page.getByText(fixture.freshness.source, { exact: true });
  assert.equal(await source.count(), 1);
  assert.equal(await source.isVisible(), false);
  await page.getByText("Source & coverage", { exact: true }).click();
  assert.equal(await source.isVisible(), true);
  await page.getByText("Exact filters", { exact: true }).click();
  assert.match(await page.locator("#filters").innerText(), /TWO WHEELER/);
  await page.getByText("Source & coverage", { exact: true }).click();

  const select = page.getByRole("combobox", { name: "Fuel distribution period" });
  const month = page.getByRole("button", { name: "Show fuel mix for Nov 2024", exact: true });
  await month.press("Enter");
  assert.equal(await select.inputValue(), "2024-11");
  assert.equal(await month.getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator("#trendSelection").innerText(), "Nov 2024 · 2,68,441 registrations");
  await select.selectOption("");
  assert.equal(await page.locator("#trendSelection").isVisible(), false);
  assert.equal(await month.getAttribute("aria-pressed"), "false");
  assert.equal(await page.locator("#fuelBreakdown .fuel-item").count(), 5);
  await page.getByRole("button", { name: "Show all 6 fuels" }).click();
  assert.equal(await page.locator("#fuelBreakdown .fuel-item").count(), 6);
  await page.getByRole("button", { name: "Show fewer fuels" }).click();
  await page.getByRole("button", { name: "Fuel breakdown for Nov 2024", exact: true }).press("Space");
  assert.equal(await select.inputValue(), "2024-11");
  await select.selectOption("");
  assert.equal(await page.locator(".monthly-summary tbody tr:visible").count(), 3);
  await page.getByRole("button", { name: "View all months" }).click();
  assert.equal(await page.locator(".monthly-summary tbody tr:visible").count(), 12);
  assert.equal(await page.locator("#rowChart").isVisible(), false);
  await page.getByText("Detailed rows", { exact: true }).click();
  assert.equal(await page.locator("#rowChart").isVisible(), true);
  await page.getByText("Detailed rows", { exact: true }).click();
  await page.getByRole("button", { name: "Show fewer months" }).click();

  for (const width of [1536, 1024, 768, 480, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForFunction(() => {
      const plot = document.querySelector("#trend");
      const svg = plot.querySelector("svg");
      return Math.abs(Number(svg.getAttribute("viewBox").split(" ")[2]) - Math.max(250, plot.clientWidth)) <= 1;
    });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, `Unexpected horizontal page overflow at ${width}px`);
    assert.equal(await page.locator("#total").isVisible(), true);
    if (width < 481) {
      const tableFits = await page.locator("#monthlySummary").evaluate((element) => element.scrollWidth <= element.clientWidth);
      assert.equal(tableFits, true, `Monthly columns do not fit at ${width}px`);
    }
    if (capture && [1536, 390].includes(width)) {
      await page.locator("#answerHeading").evaluate((element) => element.blur());
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: `${capture}/dashboard-${width}.png`, fullPage: true });
    }
  }

  // Deliberately separate unavailable evidence from a real explicit zero.
  const gapped = structuredClone(fixture);
  gapped.dataStatus = "partial";
  gapped.filters.from = "2024-01";
  gapped.filters.to = "2024-04";
  gapped.trend = [{ month: "2024-01", count: 0 }, { month: "2024-03", count: 30 }, { month: "2024-04", count: 40 }];
  gapped.rows = gapped.trend.map(({ month, count }) => ({ ...fixture.rows[0], month: Number(month.slice(-2)), fuel_type: "ALL", vehicle_count: count }));
  gapped.fuelBreakdown = [];
  gapped.summary = { total: 70, monthlyAverage: 70/3, peakMonth: "2024-04", peakMonthCount: 40 };
  gapped.warnings = ["Some requested months are missing from local data.", "Confirm the repaired vehicle category.", "Some filters were inferred."];
  const sparse = await browser.newPage({ viewport: { width: 390, height: 900 }, reducedMotion: "reduce" });
  sparse.on("pageerror", (error) => errors.push(error.message));
  await sparse.route("**/api/query", (route) => route.fulfill({ json: gapped }));
  await sparse.goto(url + "?query=" + encodeURIComponent("January to April registrations"));
  await sparse.getByText("Some requested months are missing.", { exact: true }).waitFor();
  assert.equal(await sparse.getByText("Some requested months are missing from local data.", { exact: true }).count(), 0);
  assert.equal(await sparse.getByText("Confirm the repaired vehicle category.", { exact: true }).isVisible(), true);
  assert.equal(await sparse.locator(".warning-toast").count(), 0);
  const extraNote = sparse.getByText("Some filters were inferred.", { exact: true });
  assert.equal(await extraNote.isVisible(), false);
  await sparse.getByText("More data notes", { exact: true }).click();
  assert.equal(await extraNote.isVisible(), true);
  assert.equal(await sparse.locator("#trend .line-path").count(), 1, "Jan has a point but no line across missing February");
  assert.equal(await sparse.locator('.trend-month-hit[data-month="2024-01"]').count(), 1);
  assert.equal(await sparse.locator('.trend-month-hit[data-month="2024-02"]').count(), 0);
  assert.equal(await sparse.getByText("Gaps are months without data, not zero registrations.", { exact: true }).isVisible(), true);
  assert.match(await sparse.locator("#fuelBreakdown").innerText(), /unavailable/);
  assert.equal(await sparse.getByRole("columnheader", { name: "Share shown" }).isVisible(), true);
  assert.equal(await sparse.locator("#toggleEvidence").isVisible(), false);
  assert.equal(await sparse.locator("#rawBreakdown > summary").isVisible(), true);
  const missing = await browser.newPage();
  missing.on("pageerror", (error) => errors.push(error.message));
  await missing.goto(url + "?query=missing%20fixture");
  await missing.getByText("No saved data matches these filters.", { exact: true }).waitFor();
  assert.equal(await missing.locator("#total").innerText(), "—");
  assert.equal(await missing.locator("#dashboardLayout").isVisible(), false);
  assert.equal(await missing.locator("#downloadMenuBtn").isEnabled(), false);

  const one = await browser.newPage();
  one.on("pageerror", (error) => errors.push(error.message));
  await one.route("**/api/query", (route) => route.fulfill({ json: {
    ...gapped, dataStatus: "complete", warnings: [],
    filters: { ...gapped.filters, from: "2024-01", to: "2024-01" },
    trend: gapped.trend.slice(0, 1), rows: gapped.rows.slice(0, 1),
    summary: { total: 0, monthlyAverage: 0, peakMonth: "2024-01", peakMonthCount: 0 },
  } }));
  await one.goto(url + "?query=January%20registrations");
  await one.locator(".overview-answer").waitFor();
  assert.equal(await one.locator("#total").innerText(), "0");
  assert.equal(await one.locator("#card-average").isVisible(), false);
  assert.equal(await one.locator("#card-peak").isVisible(), false);
  assert.equal(await one.locator("#scopeSummary button").last().innerText(), "Two-wheelers");
  assert.equal(await one.getByRole("button", { name: "Jan 2024", exact: true }).count(), 1);
  assert.equal(await one.locator("#trendPanel").isVisible(), false);
  assert.equal(await one.locator("#monthlySummary").isVisible(), false);
  assert.equal(await one.getByRole("heading", { name: "Registration details" }).isVisible(), true);
  await one.getByText("Detailed rows", { exact: true }).press("Enter");
  assert.equal(await one.locator("#rowChart").isVisible(), true);
  assert.equal(await one.locator("#downloadMenuBtn").isEnabled(), true);

  // One available month in a larger requested range is sparse evidence, not a single-month query.
  const sparseOne = await browser.newPage();
  sparseOne.on("pageerror", (error) => errors.push(error.message));
  await sparseOne.route("**/api/query", (route) => route.fulfill({ json: {
    ...gapped, trend: gapped.trend.slice(0,1), rows: gapped.rows.slice(0,1),
    summary: { total: 0, monthlyAverage: 0, peakMonth: "2024-01", peakMonthCount: 0 },
  } }));
  await sparseOne.goto(url + "?query=January%20to%20April");
  await sparseOne.locator(".overview-answer").waitFor();
  assert.equal(await sparseOne.locator("#trendPanel").isVisible(), true);
  assert.equal(await sparseOne.locator("#monthlySummary").isVisible(), true);
  assert.equal(await sparseOne.getByText("Some requested months are missing.", { exact: true }).isVisible(), true);

  const dense = await browser.newPage({ viewport: { width: 320, height: 780 }, reducedMotion: "reduce" });
  dense.on("pageerror", (error) => errors.push(error.message));
  const denseFixture = structuredClone(fixture);
  const longRto = "Deputy Regional Transport Office, Chhatrapati Sambhajinagar Metropolitan Area";
  const longToken = "PETROL-HYBRID-EXTENDED-CLASSIFICATION-ONLY-FOR-THIS-TEST";
  denseFixture.filters = { ...denseFixture.filters, rto: longRto, from: "2023-01", to: "2024-12", selectedVehicleClasses: ["Light motor vehicle for passenger transport", "Agricultural tractor and attached trailer"] };
  const before = denseFixture.trend.map(({ month, count }) => ({ month: month.replace("2024-", "2023-"), count }));
  denseFixture.trend = [...before, ...denseFixture.trend];
  denseFixture.fuelBreakdown = Array.from({ length: 15 }, (_, i) => ({ fuelType: `${longToken}-${i}`, count: 99_999_999 - i }));
  await dense.route("**/api/query", (route) => route.fulfill({ json: denseFixture }));
  await dense.goto(url + "?query=Two-year%20registrations");
  await dense.locator(".overview-answer").waitFor();
  assert.match(await dense.locator("#scopeSummary").innerText(), new RegExp(longRto));
  const plotLabels = await dense.locator("#trend .x-axis-label").allTextContents();
  assert.ok(plotLabels.some((label) => label.endsWith("’23")));
  assert.ok(plotLabels.some((label) => label.endsWith("’24")));
  assert.equal(await dense.locator("#trend .trend-month-hit").count(), 24);
  await dense.getByText("Source & coverage", { exact: true }).press("Enter");
  await dense.getByText("Exact filters", { exact: true }).press("Space");
  assert.equal(await dense.locator("#filters").isVisible(), true);
  await dense.getByRole("button", { name: "Show all 15 fuels", exact: true }).press("Enter");
  assert.equal(await dense.locator("#fuelBreakdown .fuel-item").count(), 15);
  const overflow = await dense.evaluate(() => {
    const fuel = document.querySelector("#fuelBreakdown");
    return { screen: document.documentElement.scrollWidth - innerWidth, fuel: fuel.scrollWidth - fuel.clientWidth };
  });
  assert.deepEqual(overflow, { screen: 0, fuel: 0 });
  if (capture) {
    await dense.evaluate(() => window.scrollTo(0,0));
    await dense.screenshot({ path: `${capture}/dashboard-dense-mobile.png`, fullPage: true });
  }
  const largeText = await browser.newPage({ viewport: { width: 640, height: 1000 }, reducedMotion: "reduce" });
  largeText.on("pageerror", (error) => errors.push(error.message));
  await largeText.goto(url + "?query=Two-wheeler%20registrations");
  await largeText.locator(".overview-answer").waitFor();
  await largeText.getByText("Source & coverage", { exact: true }).press("Enter");
  await largeText.getByText("Exact filters", { exact: true }).press("Enter");
  const enlarged = await largeText.evaluate(() => {
    const elements = [...document.querySelectorAll("#app :is(h1,h2,h3,p,button,summary,select,dt,dd,span,small,strong,th,td)")];
    const sizes = elements.map((element) => Number.parseFloat(getComputedStyle(element).fontSize));
    elements.forEach((element, index) => { element.style.fontSize = `${sizes[index] * 2}px`; });
    const lines = ["#total", "#average"].map((selector) => {
      const range = document.createRange();
      range.selectNodeContents(document.querySelector(selector));
      return range.getClientRects().length;
    });
    return { width: document.documentElement.scrollWidth, lines };
  });
  assert.deepEqual(enlarged, { width: 640, lines: [1, 1] }, "200% text should keep registration figures readable");
  assert.deepEqual(errors, []);
  console.log("Dashboard checks passed: starter, scope, single source, keyboard fuel drill-down, disclosure, empty vs zero, six viewport widths.");
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
