import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { spawn } from "node:child_process";
import { chromium } from "playwright";

const PORT = Number(process.env.RTO_REPORT_BROWSER_CHECK_PORT ?? 33_000 + (process.pid % 1_000));
const BASE_URL = `http://127.0.0.1:${PORT}`;
const OUTPUT_DIR = path.resolve("output", "playwright");

const BATCHES = [
  batch(901, "daily", "2026-07-24", "2026-07-24"),
  batch(902, "weekly", "2026-07-20", "2026-07-26"),
  batch(903, "monthly", "2026-07-01", "2026-07-31"),
];
let dailyOemRequests = 0;
const dailyOemDates = [];
const REPORTS = Array.from({ length: 100 }, (_, index) => reportSummary(index + 1));

async function waitForHealth(child) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`RTO report browser-check server exited with code ${child.exitCode}.`);
    try {
      const response = await fetch(`${BASE_URL}/health`);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Timed out waiting for the RTO report browser-check server.");
}

async function main() {
  await fs.mkdir(OUTPUT_DIR, { recursive: true });
  const server = spawn(process.execPath, ["--env-file-if-exists=.env", "server.mjs"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      DATABASE_URL: "",
      NODE_ENV: "test",
      PORT: String(PORT),
      AI_QUERY_PROVIDER: "none",
      FACTOR_AGENT_PROVIDER: "none",
      OLLAMA_BASE_URL: "http://127.0.0.1:11434",
      OLLAMA_QUERY_MODEL: "qwen3:4b",
      OLLAMA_FACTOR_MODEL: "qwen3:4b",
      OLLAMA_TIMEOUT_MS: "10000",
      GEMINI_API_KEY: "",
      GROQ_API_KEY: "",
      VAHAN_DISABLE_LIVE_REFRESH: "1",
      TELEGRAM_BOT_TOKEN: "",
      TELEGRAM_ENABLE_POLLING: "0",
      FACTOR_AGENT_ENABLED: "0",
      FACTOR_AGENT_MODE: "draft_only",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let serverError = "";
  server.stderr.on("data", (chunk) => { serverError += chunk.toString(); });
  let browser;
  try {
    await waitForHealth(server);
    const disabledFactorResponse = await fetch(`${BASE_URL}/api/admin/rto-factor-sources`);
    assert.equal(disabledFactorResponse.status, 503, "factor admin APIs must fail closed when disabled");
    const savedOemResponse = await fetch(`${BASE_URL}/api/rto-reports/oem-daily?state=Maharashtra&rto=Pune&date=2026-07-24`);
    assert.equal(savedOemResponse.status, 200);
    const missingOems = await savedOemResponse.json();
    assert.equal(missingOems.metricKind, "registration_observed_daily_change");
    assert.equal(missingOems.date, "2026-07-24");
    assert.equal(missingOems.segments.length, 6);
    assert.ok(missingOems.segments.every((segment) => segment.status === "unavailable" && !segment.makers.length), "unconfigured storage must not substitute annual figures for daily observations");
    assert.equal((await fetch(`${BASE_URL}/api/rto-reports/oem-daily?state=x&rto=y&date=2026-02-30`)).status, 400);
    assert.equal((await fetch(`${BASE_URL}/api/rto-reports/oem-daily?state=x&date=2026-07-24`)).status, 400);
    assert.equal((await fetch(`${BASE_URL}/api/rto-reports/oem-rankings?state=x&rto=y&date=2026-07-24`)).status, 200, "annual API compatibility is retained");
    browser = await chromium.launch({ headless: true, ...(process.env.RTO_REPORT_BROWSER_EXECUTABLE ? {executablePath:process.env.RTO_REPORT_BROWSER_EXECUTABLE} : {}), ...(process.env.RTO_REPORT_BROWSER_CHANNEL ? {channel:process.env.RTO_REPORT_BROWSER_CHANNEL} : {}) });
    await checkWeeklyWithDisabledFactorAgent(browser);
    await checkRegistrationPeriodsAndArchive(browser);
    const emptyPage = await browser.newPage({ viewport: { width: 1920, height: 825 } });
    await emptyPage.route("https://fonts.googleapis.com/**", (route) =>
      route.fulfill({ status: 200, contentType: "text/css", body: "" }));
    await emptyPage.route("**/api/rto-reports/**", fulfillEmptyReportApi);
    await emptyPage.goto(`${BASE_URL}/rto-reports.html`, { waitUntil: "networkidle" });
    assert.equal(await emptyPage.getByRole("tab", { name: "Daily" }).isVisible(), true);
    assert.equal(await emptyPage.locator("#rtoReportBatchDate").isHidden(), true);
    assert.equal(await emptyPage.locator("#rtoReportSearch").isHidden(), true);
    assert.equal(await emptyPage.locator("#rtoReportStatusFilter").isHidden(), true);
    assert.equal(await emptyPage.locator("#rtoReportBatchCsv").isHidden(), true);
    assert.equal(await emptyPage.locator("#rtoReportBatchStrip").isHidden(), true);
    assert.equal(await emptyPage.locator(".rto-report-list-panel").isHidden(), true);
    assert.equal(await emptyPage.getByRole("heading", { name: "No reports generated yet" }).isVisible(), true);
    assert.match(await emptyPage.locator(".rto-report-empty p").innerText(), /six EV\/ICE and 2W\/3W\/4W monthly-registration observations/);
    await assertTabsContained(emptyPage);
    await assertFetchHeadingContained(emptyPage);
    await assertNoPageOverflow(emptyPage);
    await emptyPage.screenshot({ path: path.join(OUTPUT_DIR, "rto-reports-empty.png"), fullPage: true });
    let guestPrivateRequests = 0;
    await emptyPage.route("**/api/rto-reports/monitored**", (route) => {
      guestPrivateRequests++;
      return json(route, { reports: [] });
    });
    const guestSignIn = emptyPage.locator("#monitoredRtoSignIn");
    assert.equal(await guestSignIn.isHidden(), true);
    await emptyPage.getByRole("button", { name: "My selected RTOs", exact: true }).click();
    assert.equal(await guestSignIn.isVisible(), true);
    assert.equal(await emptyPage.locator("#rtoReportFetchSummary").isHidden(), true);
    assert.equal(await guestSignIn.getByRole("link", { name: "Sign in", exact: true }).getAttribute("href"),
      "/auth/google?returnTo=%2Frto-reports.html%23my-rtos");
    assert.equal(await emptyPage.locator("#monitoredRtoSection").isHidden(), true);
    assert.equal(await emptyPage.locator("#rtoReportWorkspace").isHidden(), true);
    assert.equal(await emptyPage.locator("#rtoReportSearch").isHidden(), true);
    assert.equal(guestPrivateRequests, 0);
    await emptyPage.getByRole("button", { name: "Fixed 100", exact: true }).click();
    assert.equal(await guestSignIn.isHidden(), true);
    assert.equal(await emptyPage.locator("#rtoReportWorkspace").isVisible(), true);
    await emptyPage.close();

    const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
    const consoleErrors = [];
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    await page.route("https://fonts.googleapis.com/**", (route) =>
      route.fulfill({ status: 200, contentType: "text/css", body: "" }));
    await page.route("**/api/rto-reports/**", fulfillReportApi);

    await page.goto(`${BASE_URL}/rto-reports.html`, { waitUntil: "networkidle" });
    assert.equal(await page.getByRole("heading", { name: "RTO reports", exact: true }).isVisible(), true);
    assert.equal(await page.getByText("Collection gate", { exact: true }).count(), 0);
    assert.equal(await page.locator("#rtoReportLastFetched").innerText(), "Last fetched: 24 Jul 2026");
    assert.equal(await page.locator("#rtoReportFetchCoverage").innerText(), "100 of 100 RTOs complete");
    assert.equal(await page.locator(".rto-report-list-item").count(), 100);
    assert.equal(await page.getByRole("heading", { name: "Pune Central RTO" }).isVisible(), true);
    assert.equal(await page.getByRole("heading", { name: "Daily registrations for tracked makers", exact: true }).isVisible(), true);
    await page.locator(".rto-oem-ranking li").first().waitFor();
    assert.equal(await page.getByRole("radio", { name: "EV", exact: true }).getAttribute("aria-checked"), "true");
    assert.match(await page.locator(".rto-daily-oem").innerText(), /Local chart shortlist · Picked 15 Jul 2026/);
    assert.match(await page.locator(".rto-daily-oem").innerText(), /OEM counts fetched \(IST\)/);
    assert.match(await page.locator(".rto-daily-oem").innerText(), /Refresh failed at.*showing saved counts/);
    assert.equal(await page.locator(".rto-oem-daily-value").first().innerText(), "+12");
    assert.equal(await page.locator('[data-oem-status="correction"] .rto-oem-daily-value').innerText(), "-3");
    assert.equal(await page.locator('[data-oem-status="unconfirmed_no_change"] .rto-oem-daily-value').innerText(), "Unavailable");
    assert.match(await page.locator('[data-oem-status="unconfirmed_no_change"]').innerText(), /No observed change; freshness unconfirmed/);
    await page.locator(".rto-oem-observations summary").first().click();
    assert.match(await page.locator(".rto-oem-observations").first().innerText(), /Chart source registrations · rank #1\s+200/);
    assert.match(await page.locator(".rto-oem-observations").first().innerText(), /Previous-day cumulative registrations\s+1,000/);
    const initialDailyOemRequests = dailyOemRequests;
    for (const fuel of ["EV", "ICE"]) for (const category of ["2W", "3W", "4W"]) {
      await page.getByRole("radio", { name: fuel, exact: true }).click();
      await page.getByRole("radio", { name: category, exact: true }).click();
      assert.match(await page.locator(".rto-oem-ranking li").first().innerText(), new RegExp(`${fuel} ${category} maker`));
      assert.equal(await page.locator(".rto-oem-ranking li").count(), 5);
    }
    assert.equal(dailyOemRequests, initialDailyOemRequests, "selector changes use saved responses");
    await page.getByRole("radio", { name: "EV", exact: true }).click();
    assert.equal(await page.getByRole("radio", { name: "4W", exact: true }).getAttribute("aria-checked"), "true");
    await page.getByRole("radio", { name: "EV", exact: true }).press("ArrowRight");
    assert.equal(await page.getByRole("radio", { name: "ICE", exact: true }).getAttribute("aria-checked"), "true");
    assert.equal(await page.getByRole("radio", { name: "ICE", exact: true }).evaluate((button) => document.activeElement === button), true);
    await page.getByRole("radio", { name: "4W", exact: true }).press("Home");
    assert.equal(await page.getByRole("radio", { name: "2W", exact: true }).getAttribute("aria-checked"), "true");
    await page.locator(".rto-daily-oem").screenshot({ path: path.join(OUTPUT_DIR, "rto-oem-daily-desktop.png") });
    assert.equal(await page.getByRole("heading", { name: "Fuel distribution by vehicle class" }).isVisible(), true);
    assert.equal(await page.getByRole("heading", { name: "Possible drivers behind the numbers" }).isVisible(), true);
    assert.match(await page.locator(".rto-factor-card").innerText(), /associated with a higher daily EV run-rate/i);
    assert.equal(
      await page.getByRole("link", { name: "Maharashtra EV policy notice" }).getAttribute("href"),
      "https://transport.maharashtra.gov.in/notices/ev-policy-example",
    );
    assert.equal(await page.locator("#rtoReportBatchDate").getAttribute("data-date"), "2026-07-24");
    assert.equal(await page.locator("#rtoReportPeriodStatus").innerText(), "READY WITH WARNINGS");
    const metricCards = page.locator(".rto-report-metrics article");
    assert.match(await metricCards.nth(0).innerText(), /EV registrations\s+1,253\s*↑ \+91/i);
    assert.match(await metricCards.nth(1).innerText(), /ICE registrations\s+5,908\s*↑ \+422/i);
    await expectMetricCard(metricCards.nth(3), "Daily total", "+513", "Verified vs. previous day");
    assert.equal(await page.getByText("Individual Daily value verified", { exact: true }).count(), 0);
    const dailySort = page.getByRole("group", { name: "Rank RTOs by" });
    assert.equal(await dailySort.getByRole("button", { name: "EV share" }).getAttribute("aria-pressed"), "true");
    assert.match(await page.locator(".rto-report-list-item").first().innerText(), /17.74% EV · Daily EV \+91 of 513 registrations/);
    assert.match(await page.locator(".rto-report-list-item").last().innerText(), /Unranked/);
    assert.match(await page.locator(".rto-report-detail").innerText(), /EV registrations\s+1,253/i);
    assert.equal(await page.getByRole("heading", { name: "OEM distribution unavailable" }).count(), 0, "fixed daily OEM panel replaces conflicting monthly-maker section");
    const customCalendar = page.getByRole("dialog", { name: "Choose report date" });
    const dateButton = page.locator("#rtoReportBatchDate");
    await dateButton.press("Enter");
    assert.equal(await customCalendar.isVisible(), true);
    await customCalendar.getByRole("button", { name: "24 Jul 2026", exact: true }).press("ArrowLeft");
    assert.equal(await page.evaluate(() => document.activeElement.dataset.calendarDate), "2026-07-23");
    await customCalendar.getByRole("button", { name: "Previous month" }).click();
    assert.equal(await customCalendar.locator("#rtoReportCalendarMonth").innerText(), "June 2026");
    await customCalendar.getByRole("button", { name: "Next month" }).click();
    assert.equal(await customCalendar.locator("#rtoReportCalendarMonth").innerText(), "July 2026");
    await page.keyboard.press("Escape");
    assert.equal(await customCalendar.isHidden(), true);
    assert.equal(await page.evaluate(() => document.activeElement.id), "rtoReportBatchDate");
    assert.equal(await page.getByRole("button", { name: "2W OEMs" }).count(), 0, "unverified monthly OEM evidence must not render a maker table");
    assert.equal(await page.locator(".rto-current-fuel-row").count(), 3);
    assert.equal(await page.locator("#rtoReportBatchCsv").getAttribute("href"), "/api/rto-reports/batches/901.csv");
    await assertTabsContained(page);
    await assertFetchHeadingContained(page);
    await assertNoPageOverflow(page);
    await page.screenshot({ path: path.join(OUTPUT_DIR, "rto-reports-desktop.png"), fullPage: true });

    await page.getByRole("tab", { name: "Weekly" }).click();
    await page.waitForFunction(() => document.querySelector("#rtoReportBatchDate")?.dataset.date === "2026-07-26");
    assert.match(await page.locator("#rtoReportListMeta").innerText(), /20 Jul - 26 Jul/);

    await page.getByRole("tab", { name: "Daily" }).click();
    await chooseCalendarDate(page, "2026-07-23");
    await page.getByRole("heading", { name: "Registration trend" }).waitFor({ state: "visible" });
    const evidenceHead = page.locator("#rtoReportDetail .rto-report-detail-head");
    assert.equal(await evidenceHead.locator("p").count(), 0, "keep explanatory source text out of the report heading");
    const evidenceSource = page.locator("#rtoReportDetail .rto-report-total-source");
    assert.equal(await evidenceSource.locator("p").isHidden(), true);
    await evidenceSource.getByText("View source details").click();
    assert.match(await evidenceSource.innerText(), /Fetched:.*23 Jul 2026.*3:42.*IST/);
    assert.match(await evidenceSource.innerText(), /VAHAN refresh time unconfirmed/);
    await evidenceSource.getByText("View source details").click();
    assert.match(await page.locator("#rtoReportDetail .status-pill").innerText(), /Six scopes collected/i);
    assert.match(await page.locator("#rtoReportDetail").innerText(), /Refresh failed; showing saved evidence/);
    const evidenceRows = page.locator("#rtoReportList .rto-report-list-item");
    assert.match(await evidenceRows.first().innerText(), /18.61% EV · Daily EV \+91 of 489 registrations/);
    assert.match(await evidenceRows.last().innerText(), /Unranked/);
    await dailySort.getByRole("button", { name: "EV registrations" }).click();
    assert.match(await evidenceRows.first().innerText(), /Daily EV \+100 of 1,000 registrations/);
    await dailySort.getByRole("button", { name: "EV share" }).click();
    await evidenceRows.filter({ hasText: "No Daily baseline" }).click();
    const dailyWarning = page.locator(".rto-report-quality").filter({ hasText: "Daily value unavailable" });
    assert.equal(await dailyWarning.isVisible(), true);
    await expectMetricCard(metricCards.nth(3), "Daily total", "Unavailable", "Daily comparison unavailable");
    await evidenceRows.filter({ hasText: "Pune Central RTO" }).click();
    await expectMetricCard(metricCards.nth(3), "Daily total", "+489", "Verified vs. previous day");
    assert.equal(await dailyWarning.count(), 0);
    const partialFuel=page.locator(".rto-current-fuel-row").filter({hasText:"4W"});
    assert.match(await partialFuel.innerText(),/Fuel share unavailable · incomplete scopes/);
    assert.equal(await partialFuel.locator(".rto-current-fuel-bar").count(),0);
    assert.match(await page.locator(".rto-report-trend-note").innerText(),/2 of 4 calendar days/);
    const evidencePath=await page.locator(".rto-report-trend path.trend-ev").getAttribute("d");
    assert.equal((evidencePath.match(/M/g)??[]).length,2);
    assert.equal((evidencePath.match(/L/g)??[]).length,0,"missing dates must split the line");

    const trendGrouping = page.getByRole("radiogroup", { name: "Trend grouping" });
    const switchStyle = await trendGrouping.evaluate((group) => ({
      radius: getComputedStyle(group).borderRadius,
      buttonBorder: getComputedStyle(group.querySelector("button")).borderWidth,
      knobWidth: getComputedStyle(group, "::before").width,
    }));
    assert.equal(switchStyle.buttonBorder, "0px", `trend switch buttons must share one track: ${JSON.stringify(switchStyle)}`);
    assert.equal(await trendGrouping.getByRole("radio", { name: "Date" }).getAttribute("aria-checked"), "true");
    await trendGrouping.getByRole("radio", { name: "Vehicle category" }).click();
    assert.equal(await trendGrouping.getByRole("radio", { name: "Vehicle category" }).getAttribute("aria-checked"), "true");
    assert.match(await page.locator(".rto-report-trend").innerText(), /2W/);
    const combinedTooltip = page.locator(".rto-report-trend .trend-point-tooltip.combined").first();
    const tooltipBounds = await combinedTooltip.evaluate((tooltip) => {
      const box = tooltip.querySelector("rect").getBBox();
      const lines = [...tooltip.querySelectorAll("text")];
      const last = lines.at(-1).getBBox();
      return { bottom: box.y + box.height, textBottom: last.y + last.height, heading: lines[0].textContent };
    });
    assert.ok(tooltipBounds.textBottom <= tooltipBounds.bottom - 4, "all registration lines must fit inside the tooltip");
    assert.equal(tooltipBounds.heading, "3W", "category tooltips must show the category label");
    await page.screenshot({ path: path.join(OUTPUT_DIR, "rto-reports-category-switch.png"), fullPage: true });
    await trendGrouping.getByRole("radio", { name: "Vehicle category" }).press("ArrowLeft");
    assert.equal(await trendGrouping.getByRole("radio", { name: "Date" }).getAttribute("aria-checked"), "true");
    await chooseCalendarDate(page, "2026-07-24");
    await page.waitForFunction(() => document.querySelector("#rtoReportBatchCsv")?.getAttribute("href") === "/api/rto-reports/batches/901.csv");
    const search = page.getByPlaceholder("RTO name or state");
    await search.fill("Mumbai");
    await page.waitForFunction(() => document.querySelectorAll(".rto-report-list-item").length === 1);
    await page.getByRole("heading", { name: "Mumbai Central RTO" }).waitFor({ state: "visible" });
    assert.equal(await page.getByRole("heading", { name: "Mumbai Central RTO" }).isVisible(), true);
    await search.fill("");
    await page.locator("#rtoReportStatusFilter").selectOption("needs_review");
    await page.waitForFunction(() => {
      const rows = [...document.querySelectorAll(".rto-report-list-status")];
      return rows.length > 0 && rows.every((row) => row.textContent.trim() === "Review");
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator("#rtoReportStatusFilter").selectOption("");
    await page.waitForFunction(() => document.querySelectorAll(".rto-report-list-item").length === 100);
    await page.waitForLoadState("networkidle");
    await assertFetchHeadingContained(page);
    await assertNoPageOverflow(page);
    const metricColumns = await page.locator('.rto-report-metrics[aria-label="Month-to-date source totals"]').evaluate((element) =>
      getComputedStyle(element).gridTemplateColumns.split(" ").length);
    assert.equal(metricColumns, 1, "headline metrics must stack on narrow mobile screens");
    await page.screenshot({ path: path.join(OUTPUT_DIR, "rto-reports-mobile.png"), fullPage: true });


    await chooseCalendarDate(page, "2026-07-23");
    await page.locator("body.rto-reports-current-evidence").waitFor();
    await page.locator("#rtoReportPeriodStatus").waitFor({ state: "hidden" });
    // Current Daily evidence uses a shorter filter row; its switches still
    // need the full panel width at a tablet-sized viewport or desktop zoom.
    for (const width of [900, 690, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await assertTabsContained(page);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.getByText("Month-to-date snapshot", { exact: true }).count(), 0);
    await dateButton.click();
    assert.equal(await customCalendar.isVisible(), true);
    const calendarBox = await customCalendar.boundingBox();
    assert.ok(calendarBox.x >= 0 && calendarBox.x + calendarBox.width <= 391,
      "the custom calendar must fit the mobile viewport");
    await customCalendar.getByRole("button", { name: "Close calendar" }).click();
    const filters = await page.locator("#rtoReportSearch").boundingBox();
    const workspace = await page.locator("#rtoReportWorkspace").boundingBox();
    const gap = workspace.y - filters.y - filters.height;
    const geometry = await page.locator(".rto-report-toolbar").evaluate((toolbar) => ({
      rowGap: getComputedStyle(toolbar.parentElement).rowGap,
      pad: getComputedStyle(toolbar).paddingBottom,
      bottom: toolbar.getBoundingClientRect().bottom,
      children: [...toolbar.parentElement.children].map((child) => [child.className, child.hidden, child.getBoundingClientRect().height]),
      context: toolbar.querySelector(".rto-report-period-context").getBoundingClientRect().height,
    }));
    assert.ok(gap >= 16 && gap < 42, `leave modest space below the filters (${gap}px): ${JSON.stringify(geometry)}`);
    assert.equal(await page.locator("#rtoReportLastFetched").innerText(), "Last fetched: 24 Jul 2026");
    assert.equal(await page.locator("#rtoReportFetchCoverage").innerText(), "100 of 100 RTOs complete");
    assert.equal(await page.locator(".rto-report-list-item").count(), 3);
    assert.match(await evidenceSource.textContent(), /6\/6 verified monthly-registration scopes/i);
    await page.locator('.rto-annual-oem-result[aria-busy="false"]').waitFor();
    await page.screenshot({ path: path.join(OUTPUT_DIR, "rto-reports-source-evidence.png"), fullPage: true });
    assert.match(await page.locator(".rto-report-detail").innerText(), /Daily total\s+\+489/i);
    assert.match(await page.locator(".rto-report-metrics").innerText(), /EV registrations\s+[\d,]+↑ \+91/i);
    assert.match(await page.locator(".rto-current-daily-change.is-up").first().innerText(), /↑ \+91/);
    await assertFetchHeadingContained(page);
    await assertNoPageOverflow(page);
    const monitoredPage = await browser.newPage({ viewport: { width: 900, height: 800 } });
    await monitoredPage.route("**/api/rto-reports/**", fulfillEmptyReportApi);
    await monitoredPage.route("**/api/me", (route) => json(route, { user: { id: "5", name: "Example" }, csrfToken: "test" }));
    let removedPin = false;
    await monitoredPage.route("**/api/rto-daily/pins/8", (route) => {
      removedPin = true;
      return json(route, { removed: true });
    });
    await monitoredPage.route("**/api/rto-reports/monitored**", (route) => {
      const url = new URL(route.request().url());
      return json(route, url.pathname === "/api/rto-reports/monitored"
        ? { reports: removedPin ? [] : [{ pinId: 8, state: "Maharashtra", rto: "Pune Central RTO", fixed: false,
          reportId: 77, periodEnd: "2026-07-24", status: "ready" }] }
        : { report: { id: 77, state: "Maharashtra", rto: "Pune Central RTO", cadence: "daily",
          periodStart: "2026-07-24", periodEnd: "2026-07-24", status: "ready",
          payload: { summary: "Verified daily registrations.", metrics: { period: { ev: 5, ice: 10, total: 15 } } } } });
    });
    await monitoredPage.goto(`${BASE_URL}/rto-reports.html`, { waitUntil: "networkidle" });
    assert.equal(await monitoredPage.locator("#monitoredRtoList").count(), 0);
    const addPanel = monitoredPage.locator("#monitoredRtoSection");
    assert.equal(await addPanel.isHidden(), true, "Fixed 100 must not offer add controls");
    await monitoredPage.getByRole("button", { name: "My selected RTOs" }).click();
    assert.equal(await addPanel.isVisible(), true, "My selected RTOs must offer add controls");
    await monitoredPage.getByRole("tab", { name: "Weekly", exact: true }).click();
    assert.equal(await monitoredPage.getByRole("tab", { name: "Weekly", exact: true }).getAttribute("aria-selected"), "true");
    assert.equal(await monitoredPage.getByRole("button", { name: "My selected RTOs", exact: true }).getAttribute("aria-pressed"), "true");
    await monitoredPage.getByRole("tab", { name: "Daily", exact: true }).click();
    assert.equal(await monitoredPage.locator("#monitoredRtoSignIn").isHidden(), true);
    assert.equal(await monitoredPage.locator("#rtoReportWorkspace").isVisible(), true);
    assert.equal(await monitoredPage.getByLabel("Search for an RTO", { exact: true }).isEnabled(), true);
    await monitoredPage.locator("[data-monitored-report='77']").click();
    await monitoredPage.locator("#rtoReportDetail").getByText("Verified daily registrations.", { exact: true }).waitFor();
    assert.equal(await monitoredPage.getByRole("heading", { name: "Fuel distribution by vehicle class" }).isVisible(), true);
    assert.equal(await monitoredPage.getByRole("heading", { name: "Registration trend" }).isVisible(), true);
    assert.equal(await monitoredPage.getByRole("link", { name: "CSV", exact: true }).getAttribute("href"), "/api/rto-reports/monitored/77/csv");
    assert.equal(await monitoredPage.getByRole("link", { name: "PDF", exact: true }).getAttribute("href"), "/api/rto-reports/monitored/77/pdf");
    await monitoredPage.getByRole("radio", { name: "Vehicle category", exact: true }).click();
    assert.equal(await monitoredPage.getByRole("radio", { name: "Vehicle category", exact: true }).getAttribute("aria-checked"), "true");
    await monitoredPage.getByRole("button", { name: "Remove Pune Central RTO from My selected RTOs" }).click();
    await monitoredPage.getByText("No RTOs selected yet", { exact: false }).waitFor();
    assert.equal(removedPin, true);
    await monitoredPage.getByRole("button", { name: "Fixed 100", exact: true }).click();
    assert.equal(await addPanel.isHidden(), true, "Switching back to Fixed 100 hides the add controls");
    await monitoredPage.goto(`${BASE_URL}/rto-reports.html#my-rtos`, { waitUntil: "networkidle" });
    await monitoredPage.reload({ waitUntil: "networkidle" });
    assert.equal(await addPanel.isVisible(), true, "Returning from sign-in opens the personal view");
    await monitoredPage.close();

    await page.getByRole("radio", { name: "ICE", exact: true }).click();
    await page.getByRole("radio", { name: "4W", exact: true }).click();
    await page.waitForFunction(() => document.querySelector(".rto-annual-oem-result")?.textContent.includes("Fixture missing ICE/4W"));
    await page.getByRole("radio", { name: "EV", exact: true }).click();
    await page.getByRole("radio", { name: "2W", exact: true }).click();
    assert.match(await page.locator(".rto-annual-oem-result").innerText(), /No OEMs selected in 2025/);
    await page.getByRole("radio", { name: "3W", exact: true }).click();
    assert.equal(await page.locator(".rto-oem-ranking li").count(), 4);
    assert.match(await page.locator(".rto-annual-oem-result").innerText(), /account for the full 2025 source total/);
    assert.match(await page.locator(".rto-daily-oem").innerText(), /2026-07-23 \(IST\)/);
    assert.ok(dailyOemDates.includes("2026-07-23"), "historical OEM observations use selected date");
    const fallbackPage = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await fallbackPage.route("**/api/rto-reports/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/api/rto-reports/readiness") {
        return json(route, { expectedRtos: 100, completeRtos: 68, dailyRegistrationEligible: false,
          run: { snapshotDate: "2026-07-24", completedAt: "2026-07-24T08:00:00Z", succeededRtos: 70 } });
      }
      if (url.pathname === "/api/rto-reports/oem-daily") {
        await json(route, { state: url.searchParams.get("state"), rto: url.searchParams.get("rto"), date: url.searchParams.get("date"), selectionYear: 2025, baselineId: null, segments: [] });
        return;
      }
      await fulfillReportApi(route);
    });
    await fallbackPage.goto(`${BASE_URL}/rto-reports.html`, { waitUntil: "networkidle" });
    assert.equal(await fallbackPage.locator("#rtoReportFetchCoverage").innerText(), "68 of 100 RTOs complete");
    await assertFetchHeadingContained(fallbackPage);
    assert.match(await fallbackPage.locator(".rto-daily-oem").innerText(), /Daily OEM comparison unavailable for this report date/);
    assert.match(await fallbackPage.locator(".rto-daily-oem").innerText(), /Calendar year 2026 · Supporting annual evidence/);
    assert.equal(await fallbackPage.locator(".rto-oem-daily-value").count(), 0, "annual figures must never be rendered as daily changes");
    assert.equal(await fallbackPage.locator(".rto-oem-ranking-label strong").first().innerText(), "9,999");
    await assertNoPageOverflow(fallbackPage);
    await fallbackPage.close();
    assert.deepEqual(consoleErrors, [], `browser console errors: ${consoleErrors.join(" | ")}`);
    console.log("RTO report browser checks passed.");
  } finally {
    await browser?.close().catch(() => {});
    if (server.exitCode === null) server.kill();
    if (serverError.trim()) process.stderr.write(serverError);
  }
}

async function checkWeeklyWithDisabledFactorAgent(browser) {
  const page = await browser.newPage();
  await page.route("https://fonts.googleapis.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/css", body: "" }));
  await page.route("**/api/me", (route) => json(route, { user: { role: "admin" } }));
  await page.route("**/api/rto-reports/**", fulfillReportApi);
  const draftsUrl = "**/api/admin/rto-factor-explanations?*";
  const availableDrafts = (route) => json(route, { explanations: [] });
  await page.route(draftsUrl, availableDrafts);
  await page.goto(`${BASE_URL}/rto-reports.html`);
  await page.getByRole("heading", { name: "Pune Central RTO" }).waitFor();
  await page.unroute(draftsUrl, availableDrafts);
  await page.route(/\/api\/rto-reports\/\d+$/, (route) => {
    const report = fullReport(REPORTS[0]);
    return json(route, { report: {
      ...report,
      cadence: "weekly",
      periodEnd: "2026-07-26",
      explanations: [],
      factorContext: { status: "disabled" },
      payload: { ...report.payload, cadence: "weekly" },
    } });
  });
  await page.getByRole("tab", { name: "Weekly" }).click();
  await page.getByRole("heading", { name: "Observed active stock" }).waitFor({ timeout: 5_000 });
  assert.equal(await page.locator(".rto-report-list-item").count(), 100);
  assert.equal(await page.getByRole("tab", { name: "Daily" }).isEnabled(), true);
  await page.close();
}

async function checkRegistrationPeriodsAndArchive(browser) {
  const page = await browser.newPage();
  const [daily, weeklyArchive, monthlyArchive] = BATCHES;
  const weekly = { ...weeklyArchive, id: 904, isRegistrationPeriod: true };
  const monthly = { ...monthlyArchive, id: 905, isRegistrationPeriod: true };
  await page.route("https://fonts.googleapis.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/css", body: "" }));
  await page.route("**/api/rto-reports/**", (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/rto-reports/batches") {
      return json(route, { batches: [daily, weekly, monthly, weeklyArchive, monthlyArchive] });
    }
    const selected = [weekly, monthly, weeklyArchive, monthlyArchive].find((entry) => pathname.endsWith(`/${entry.id}/reports`));
    if (selected) {
      const primary = { ...REPORTS[0], id: 100_000 + selected.id };
      const reports = selected === monthly ? [
        { ...REPORTS[1], periodEv: null, periodIce: null },
        { ...primary, periodEv: 40, periodIce: 60, source: { coverage: { verifiedDays: 1, expectedDays: 31 },fullMonthSource:"official_vahan",fullMonthReceiptKind:"saved_scope_summaries",fullMonthObservedAt:"2026-08-01T08:00:00Z" } },
        { ...REPORTS[2], periodEv: 100, periodIce: 900,source:{coverage:{verifiedDays:31,expectedDays:31},fullMonthSource:"daily_rollup"} },
      ] : selected === weekly ? [
        { ...REPORTS[1], periodEv: 900, periodIce: 10, source: { coverage: { verifiedDays: 6, expectedDays: 7 } } },
        { ...primary, periodEv: 60, periodIce: 40, source: { coverage: { verifiedDays: 7, expectedDays: 7 } } },
        { ...REPORTS[2], periodEv: 100, periodIce: 900, source: { coverage: { verifiedDays: 7, expectedDays: 7 } } },
      ] : [primary];
      return json(route, { batch: selected, reports });
    }
    const detail = [weekly, monthly, weeklyArchive, monthlyArchive].find((entry) => pathname.endsWith(`/${100_000 + entry.id}`));
    if (!detail) return fulfillReportApi(route);
    const report = fullReport(REPORTS[0]);
    if (!detail.isRegistrationPeriod) return json(route, { report: { ...report, cadence: detail.cadence,
      payload: { ...report.payload, cadence: detail.cadence } } });
    const expectedDays=detail.cadence==="weekly"?7:31;
    const dates=Array.from({length:expectedDays},(_,index)=>new Date(Date.parse(detail.periodStart+"T00:00:00Z")+index*86400000).toISOString().slice(0,10));
    const official=detail===monthly;
    const coverage=detail===weekly?{verifiedDays:7,expectedDays,missingDates:[]}:{verifiedDays:1,expectedDays,missingDates:dates.slice(1)};
    const trend=dates.map((date,index)=>detail===weekly
      ? {date,ev:index===6?12:8,ice:index===6?10:5,total:index===6?22:13,status:"available"}
      : index===0?{date,ev:0,ice:9,total:9,status:"available"}:{date,ev:null,ice:null,total:null,status:"unavailable",reason:"Missing Daily evidence"});
    const payload={cadence:detail.cadence,period:{label:detail.periodEnd,start:detail.periodStart,end:detail.periodEnd},coverage,
      metrics:{period:official?{ev:40,ice:60,total:100}:{ev:60,ice:40,total:100},subtotal:official?{ev:0,ice:9,total:9}:{ev:60,ice:40,total:100}},
      source:official?{validationContract:"verified-daily-registration-rollup-v1",fullMonthSource:"official_vahan",fullMonthReceiptKind:"saved_scope_summaries",fullMonthObservedAt:"2026-08-01T08:00:00Z"}:{validationContract:"verified-daily-registration-rollup-v1"},
      summary:`Verified subtotal of 9 registrations across 1 of ${expectedDays} days verified.`,
      quality:{warnings:official?["The daily breakdown is incomplete."]:[]},trend};
    if (official) payload.evCategoryChange = { priorMonth: "2026-06",
      categories: [{ category: "2W", prior: 25, current: 30, delta: 5 },
        { category: "3W", prior: 3, current: 6, delta: 3 }, { category: "4W", prior: 7, current: 4, delta: -3 }] };
    return json(route, { report: { ...report, id: 100_000 + detail.id, cadence: detail.cadence, payload } });
  });
  await page.goto(`${BASE_URL}/rto-reports.html`);
  await page.getByRole("tab", { name: "Weekly" }).click();
  await page.getByRole("heading", { name: "Weekly registrations" }).waitFor();
  const sort = page.getByRole("group", { name: "Rank RTOs by" });
  const listItems = page.locator("#rtoReportList .rto-report-list-item");
  assert.equal(await sort.getByRole("button", { name: "EV share" }).getAttribute("aria-pressed"), "true");
  assert.match(await listItems.first().innerText(), /60.00% EV · 60 of 100 registrations.*7\/7/);
  assert.match(await listItems.last().innerText(), /Unranked.*6\/7/);
  assert.match(await page.locator("#rtoReportDetail").innerText(), /Full-week EV share\s+60.00%/i);
  await sort.getByRole("button", { name: "EV registrations" }).click();
  assert.match(await listItems.first().innerText(), /100 of 1,000 registrations/);
  await sort.getByRole("button", { name: "EV share" }).click();
  const source = page.getByLabel("Report type");
  await source.selectOption("archive");
  await page.getByRole("heading", { name: "Observed active stock" }).waitFor();
  assert.equal(await sort.isHidden(), true, "stock figures are not ranked with registration EV shares");
  await source.selectOption("registrations");
  await page.getByRole("heading", { name: "Weekly registrations" }).waitFor();
  await page.getByRole("tab", { name: "Monthly" }).click();
  await page.getByRole("heading", { name: "Monthly registrations" }).waitFor();
  assert.match(await page.locator("#rtoReportDetail").innerText(), /1 of 31 days verified/);
  assert.equal(await page.locator(".rto-evidence-day.available").count(),1);
  assert.equal(await page.locator(".rto-evidence-day.unavailable").count(),30);
  await page.locator('button[data-period-day="2026-07-02"]').click();
  assert.equal(await page.locator('tr[data-period-row="2026-07-02"]').evaluate(el=>document.activeElement===el),true);
  assert.match(await page.locator('tr[data-period-row="2026-07-02"]').innerText(),/Missing Daily evidence/);
  await page.getByText("View Daily registration trend",{exact:true}).click();
  assert.match(await page.locator(".rto-report-trend-note").innerText(),/1 of 31 calendar days/);
  await page.getByText("View Daily registration trend",{exact:true}).click();
  const total = page.locator(".rto-report-metrics article").first();
  assert.match(await total.innerText(), /Total registrations\s+100\s+Source: VAHAN monthly total/i);
  await total.getByText("View source details").click();
  assert.match(await total.innerText(), /Daily coverage is shown separately/);
  const periodDate = page.locator("#rtoReportBatchDate");
  const searchField = page.locator("#rtoReportSearch");
  const dateBox = await periodDate.boundingBox();
  const searchBox = await searchField.boundingBox();
  assert.ok(Math.abs(dateBox.y - searchBox.y) <= 2, "date and search stay on the same desktop row");
  assert.ok(searchBox.x - dateBox.x - dateBox.width <= 20, "date and search are adjacent");
  assert.ok(searchBox.width <= 261, "desktop search is compact");
  await total.getByText("View source details").click();
  if (process.env.RTO_REPORT_CAPTURE_PREVIEW === "1") {
    await page.screenshot({ path: path.join(OUTPUT_DIR, "vahan-compact-monthly-preview.png") });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const mobileDate = await periodDate.boundingBox();
  const mobileSearch = await searchField.boundingBox();
  assert.ok(mobileSearch.y >= mobileDate.y + mobileDate.height, "search stacks below date on a phone");
  await assertNoPageOverflow(page);
  await page.setViewportSize({ width: 1440, height: 960 });
  assert.match(await page.locator("#rtoReportDetail").innerText(), /40.00%/);
  assert.equal(await page.getByRole("heading", { name: "What drove the EV change?" }).isVisible(), true);
  assert.match(await page.getByRole("row", { name: /2W.*25.*30/ }).innerText(), /\+5/);
  assert.equal(await sort.getByRole("button", { name: "EV share" }).getAttribute("aria-pressed"), "true");
  assert.match(await listItems.first().innerText(), /40.00% EV · 40 of 100 registrations/);
  assert.match(await listItems.last().innerText(), /Unranked/);
  await sort.getByRole("button", { name: "EV registrations" }).click();
  assert.match(await listItems.first().innerText(), /100 of 1,000 registrations/);
  assert.equal(await sort.getByRole("button").count(), 2);
  assert.equal(await sort.getByRole("button", { name: "Total registrations" }).count(), 0);
  await page.getByRole("tab", { name: "Daily" }).click();
  assert.equal(await source.isHidden(), true);
  await page.close();
}

async function fulfillReportApi(route) {
  const url = new URL(route.request().url());
  if (url.pathname === "/api/rto-reports/oem-rankings") {
    const segments = ["EV", "ICE"].flatMap((fuelGroup) => ["2W", "3W", "4W"].map((vehicleCategory) => ({
      fuelGroup, vehicleCategory, status: "verified", rankingComplete: true, observationDate: url.searchParams.get("date"),
      makers: Array.from({ length: 5 }, (_, index) => ({ rank: index + 1, name: `Annual supporting maker ${index + 1}`, count: 9999 - index })),
    })));
    await json(route, { state: url.searchParams.get("state"), rto: url.searchParams.get("rto"), date: url.searchParams.get("date"), year: 2026, segments });
    return;
  }
  if (url.pathname === "/api/rto-reports/oem-daily") {
    dailyOemRequests++;
    const date = url.searchParams.get("date");
    dailyOemDates.push(date);
    const rto = url.searchParams.get("rto");
    const partial = date === "2026-07-23";
    const segments = ["EV","ICE"].flatMap((fuelGroup, fuelIndex) => ["2W","3W","4W"].map((vehicleCategory, categoryIndex) => {
      const unavailable = partial && fuelGroup === "ICE" && vehicleCategory === "4W";
      const explicitZero = partial && fuelGroup === "EV" && vehicleCategory === "2W";
      const count = partial && vehicleCategory === "3W" ? 4 : 5;
      return { fuelGroup,vehicleCategory,status:unavailable ? "unavailable" : "partial",reason:unavailable ? "Fixture missing ICE/4W" : null,
        explicitZero,rankingComplete:count === 5 || explicitZero,sourceAccountedRanking:count<5,
        selectionDate: !partial && fuelGroup==="EV" && vehicleCategory==="2W" ? "2026-07-15" : null,
        refresh: {status:'failed',attemptedAt:`${date}T10:10:00Z`,reason:'Fixture source timeout; saved counts retained.'},
        makers:unavailable || explicitZero ? [] : Array.from({length:count},(_,index)=>({
          id:String(index+1),rank:index+1,name:`${fuelGroup} ${vehicleCategory} maker ${index+1} · ${rto}${vehicleCategory === "4W" ? " · Manufacturer with a very long complete official company name" : ""}`,
          baselineCount:200+fuelIndex*100+categoryIndex*10-index*3,currentCount:index === 1 ? 997 : index === 4 ? 1000 : 1012,
          previousCount:1000,dailyChange:index === 1 ? -3 : index === 4 ? 0 : 12,
          status:index === 1 ? "correction" : index === 4 ? "unconfirmed_no_change" : "available",
          reason:index === 1 ? "Source correction preserved" : index === 4 ? "No observed change; freshness unconfirmed" : null,
          observedAt:`${date}T10:00:00Z`,previousObservedAt:`${new Date(Date.parse(`${date}T00:00:00Z`)-86400000).toISOString().slice(0,10)}T09:50:00Z`,
        })) };
    }));
    await json(route,{state:url.searchParams.get("state"),rto,date,selectionYear:2025,baselineId:1,metricKind:"registration_observed_daily_change",timezone:"Asia/Kolkata",segments});
    return;
  }
  if (url.pathname === "/api/rto-reports/top-makers") {
    await json(route, { observedAt: "2026-09-30T08:00:00.000Z", metricKind: "active_stock", rankingComplete: false, makers: [{ maker: "Example Motors", count: 25, rank: 1 }] });
    return;
  }
  if (url.pathname === "/api/rto-reports/readiness") {
    await json(route, {
      eligible: true,
      reason: null,
      expectedRtos: 100,
      cohortSize: 100,
      completeRtos: 100,
      dailyRegistrationEligible: true,
      comparisonEligibleRtos: 100,
      dailyRegistrationReason: null,
      missingRtos: [],
      run: { id: 77, snapshotDate: "2026-07-24", completedAt: "2026-07-23T22:00:00Z", reportCohortSize: 100 },
    });
    return;
  }
  if (url.pathname === "/api/rto-reports/batches") {
    await json(route, { batches: BATCHES });
    return;
  }
  if (url.pathname === "/api/rto-reports/evidence" && url.searchParams.get("date") === "2026-07-23") {
    await json(route, {
      eligible: false,
      reason: "collection_incomplete",
      expectedRtos: 100,
      cohortSize: 100,
      completeRtos: 1,
      dailyRegistrationEligible: false,
      comparisonEligibleRtos: 0,
      dailyRegistrationReason: "Collection is incomplete.",
      missingRtos: [],
      currentCycleEvidence: [{
        state: "Delhi", rto: "No Daily baseline", verifiedScopes: 6, totalMonthToDate: 99000,
        daily: { ev: null, ice: null, total: null, status: "unavailable" },
      }, {
        state: "Delhi", rto: "Larger Daily count", verifiedScopes: 6, totalMonthToDate: 88000,
        daily: { ev: 100, ice: 900, total: 1000, status: "available" },
      }, {
        state: "Maharashtra",
        rto: "Pune Central RTO",
        verifiedScopes: 6,
        observedAt: "2026-07-22T22:12:12Z",
        refreshStatus: "failed",
        evMonthToDate: 1253,
        iceMonthToDate: 984,
        totalMonthToDate: 2237,
        daily: { ev: 91, ice: 398, total: 489, status: "available" },
        scopes: [
          { fuelGroup: "EV", vehicleCategory: "2W", total: 80 },
          { fuelGroup: "ICE", vehicleCategory: "2W", total: 220 },
          { fuelGroup: "EV", vehicleCategory: "3W", total: 12 },
          { fuelGroup: "ICE", vehicleCategory: "3W", total: 35 },
          { fuelGroup: "EV", vehicleCategory: "4W", total: 7 },
        ],
        trend: [
          { date: "2026-07-20", ev: 20, ice: 45, total: 65 },
          { date: "2026-07-23", ev: 22, ice: 43, total: 65 },
        ],
      }],
      run: { id: 76, snapshotDate: "2026-07-23", reportCohortSize: 100 },
    });
    return;
  }
  const reportsMatch = url.pathname.match(/^\/api\/rto-reports\/batches\/(\d+)\/reports$/);
  if (reportsMatch) {
    const batchId = Number(reportsMatch[1]);
    const query = url.searchParams.get("q")?.toLowerCase() ?? "";
    const status = url.searchParams.get("status") ?? "";
    const reports = REPORTS
      .map((report) => ({ ...report, batchId }))
      .filter((report) => !query || `${report.state} ${report.rto}`.toLowerCase().includes(query))
      .filter((report) => !status || report.status === status);
    await json(route, { batch: BATCHES.find((entry) => entry.id === batchId), reports });
    return;
  }
  const reportMatch = url.pathname.match(/^\/api\/rto-reports\/(\d+)$/);
  if (reportMatch) {
    const id = Number(reportMatch[1]);
    const summary = REPORTS.find((entry) => entry.id === id) ?? REPORTS[0];
    await json(route, { report: fullReport(summary) });
    return;
  }
  await route.continue();
}

async function fulfillEmptyReportApi(route) {
  const url = new URL(route.request().url());
  if (url.pathname === "/api/rto-reports/readiness") {
    await json(route, {
      eligible: false,
      reason: "no_frozen_cohort",
      expectedRtos: 100,
      cohortSize: 0,
      completeRtos: 0,
      missingRtos: [],
      run: null,
    });
    return;
  }
  if (url.pathname === "/api/rto-reports/batches") {
    await json(route, { batches: [] });
    return;
  }
  await route.continue();
}

async function json(route, body) {
  await route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
}

async function chooseCalendarDate(page, date) {
  await page.locator("#rtoReportBatchDate").click();
  const calendar = page.getByRole("dialog", { name: "Choose report date" });
  await calendar.locator(`[data-calendar-date="${date}"]`).click();
  assert.equal(await calendar.isHidden(), true);
  await page.waitForFunction((expected) => document.querySelector("#rtoReportBatchDate")?.dataset.date === expected, date);
}

async function assertNoPageOverflow(page) {
  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    page: document.documentElement.scrollWidth,
  }));
  assert.ok(
    dimensions.page <= dimensions.viewport + 1,
    `page width ${dimensions.page}px exceeds viewport ${dimensions.viewport}px`,
  );
}

async function assertTabsContained(page) {
  await page.mouse.move(0, 0);
  await page.locator(".rto-report-view-switches").evaluate((rail) =>
    Promise.all(rail.getAnimations({ subtree: true }).map((animation) => animation.finished.catch(() => {}))));
  const switches = await page.locator(".rto-report-view-switches").evaluate((rail) => {
    const scope = rail.querySelector(".rto-report-scope-control").getBoundingClientRect();
    const cadence = rail.querySelector(".rto-report-cadence-control").getBoundingClientRect();
    const selected = rail.querySelector('[role="tab"][aria-selected="true"]');
    const idle = rail.querySelector('[role="tab"][aria-selected="false"]');
    const tone = (button) => {
      const style = getComputedStyle(button);
      return [style.backgroundColor, style.color, style.borderRadius, button.getBoundingClientRect().height];
    };
    const scopeSelected = rail.querySelector('[data-rto-scope][aria-pressed="true"]');
    const scopeIdle = rail.querySelector('[data-rto-scope][aria-pressed="false"]');
    const panel = rail.getBoundingClientRect();
    const toolbar = rail.closest(".rto-report-toolbar").getBoundingClientRect();
    const fullWidth = Math.abs(panel.left - toolbar.left) <= 1 && Math.abs(panel.right - toolbar.right) <= 1;
    const panelStyle = getComputedStyle(rail);
    const scale = panel.width / rail.offsetWidth;
    const leftInset = scale * (parseFloat(panelStyle.paddingLeft) + parseFloat(panelStyle.borderLeftWidth));
    const rightInset = scale * (parseFloat(panelStyle.paddingRight) + parseFloat(panelStyle.borderRightWidth));
    const alignedToEnds = Math.abs(scope.left - panel.left - leftInset) <= 1
      && Math.abs(panel.right - cadence.right - rightInset) <= 1;
    const rank = rail.querySelector(".rto-report-rank-control");
    const rankRect = rank.hidden ? null : rank.getBoundingClientRect();
    const stacked = panelStyle.display === "grid";
    const rankBetween = !rankRect || (stacked ? scope.bottom <= rankRect.top && rankRect.bottom <= cadence.top
      : scope.right <= rankRect.left && rankRect.right <= cadence.left);
    const tracks = [...rail.querySelectorAll(".rto-report-scope-switch, .rto-report-tabs")]
      .filter((node) => node.getBoundingClientRect().width > 0);
    const tracksContained = tracks.every((track) => {
      const rect = track.getBoundingClientRect();
      return rect.left >= panel.left && rect.right <= panel.right + 1;
    });
    const labelsFit = tracks.every((track) => [...track.querySelectorAll("button")].every((button) => {
      const range = document.createRange();
      range.selectNodeContents(button);
      const fragments = [...range.getClientRects()];
      const bounds = button.getBoundingClientRect();
      return fragments.length === 1 && fragments[0].left >= bounds.left - 1 && fragments[0].right <= bounds.right + 1;
    }));
    return { fullWidth, alignedToEnds, tracksContained, labelsFit, rankBetween, viewport: innerWidth,
      scopeBottom: scope.bottom, scopeRight: scope.right, cadenceLeft: cadence.left, cadenceTop: cadence.top,
      narrow: stacked,
      selectedTone: tone(selected), idleTone: tone(idle), scopeSelectedTone: tone(scopeSelected), scopeIdleTone: tone(scopeIdle) };
  });
  assert.ok(switches.fullWidth, `switch panel must span the report toolbar at ${switches.viewport}px`);
  assert.ok(switches.alignedToEnds, `switch groups must align to the panel edges at ${switches.viewport}px`);
  assert.ok(switches.tracksContained, `both switch tracks must fit in the panel at ${switches.viewport}px`);
  assert.ok(switches.rankBetween, "the ranking controls must stay between RTO set and View by");
  assert.ok(switches.labelsFit, `switch labels must fit on one line at ${switches.viewport}px`);
  assert.ok(switches.narrow ? switches.scopeBottom <= switches.cadenceTop : switches.scopeRight <= switches.cadenceLeft,
    "scope and cadence should stack on phones and sit side by side otherwise");
  assert.notEqual(switches.selectedTone[0], switches.idleTone[0], "the active date cadence should be visibly distinct");
  assert.deepEqual(switches.scopeSelectedTone, switches.selectedTone, "selected controls should match across the two switch groups");
  assert.deepEqual(switches.scopeIdleTone, switches.idleTone, "unselected controls should match across the two switch groups");
  const geometry = await page.locator(".rto-report-tabs").evaluate((container) => {
    const track = container.getBoundingClientRect();
    const tabs = [...container.querySelectorAll(".rto-report-tab")].map((tab) => {
      const rect = tab.getBoundingClientRect();
      return { top: rect.top, right: rect.right, bottom: rect.bottom, left: rect.left };
    });
    return {
      track: { top: track.top, right: track.right, bottom: track.bottom, left: track.left },
      tabs,
    };
  });
  for (const tab of geometry.tabs) {
    assert.ok(tab.top >= geometry.track.top, "report tab must not overflow above its track");
    assert.ok(tab.right <= geometry.track.right, "report tab must not overflow past the track's right edge");
    assert.ok(tab.bottom <= geometry.track.bottom, "report tab must not overflow below its track");
    assert.ok(tab.left >= geometry.track.left, "report tab must not overflow past the track's left edge");
  }
}

async function assertFetchHeadingContained(page) {
  const layout = await page.locator(".rto-report-title-row").evaluate((row) => {
    const heading = row.querySelector("h1").getBoundingClientRect();
    const summary = row.querySelector("#rtoReportFetchSummary");
    const rect = summary.getBoundingClientRect();
    const bounds = row.getBoundingClientRect();
    const style = getComputedStyle(summary);
    return {
      contained: rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1,
      positioned: innerWidth <= 780 ? rect.top >= heading.bottom : rect.left >= heading.right,
      borderless: style.borderTopWidth === "0px" && style.backgroundColor === "rgba(0, 0, 0, 0)", diagnostic: { heading: heading.toJSON(), rect: rect.toJSON(), row: getComputedStyle(row).display, width: innerWidth, grid: getComputedStyle(row).gridTemplateColumns },
    };
  });
  assert.equal(layout.contained && layout.positioned && layout.borderless, true, JSON.stringify(layout));
}

function batch(id, cadence, periodStart, periodEnd) {
  return {
    id,
    cadence,
    periodStart,
    periodEnd,
    sourceSnapshotDate: periodEnd,
    sourceRunId: 77,
    cohortHash: "100-rto-browser-fixture",
    cohortSize: 100,
    status: "ready_with_warnings",
    revision: 2,
    coverageCount: 100,
    reportCount: 100,
    warningCount: 7,
    reviewCount: 2,
    lateFill: false,
    generatedAt: "2026-07-24T18:00:00.000Z",
  };
}

function reportSummary(rank) {
  const names = rank === 1
    ? ["Maharashtra", "Pune Central RTO"]
    : rank === 2
      ? ["Maharashtra", "Mumbai Central RTO"]
      : [`State ${String(Math.ceil(rank / 4)).padStart(2, "0")}`, `Regional RTO ${String(rank).padStart(3, "0")}`];
  const status = rank % 37 === 0 ? "needs_review" : rank % 13 === 0 ? "ready_with_warnings" : "ready";
  const periodEv = rank === 99 ? 0 : rank === 100 ? -2 : 90 + rank;
  const periodIce = rank === 1 ? 422 : rank === 99 ? 0 : 420 + rank * 10;
  const mtdEv = 1_250 + rank * 3;
  const mtdIce = 5_900 + rank * 8;
  return {
    id: 10_000 + rank,
    batchId: 901,
    state: names[0],
    rto: names[1],
    selectionRank: rank,
    cohortRank: rank,
    previousRank: rank === 1 ? 2 : rank - 1,
    status,
    periodEv,
    periodIce,
    mtdEv,
    mtdIce,
    evShare: periodEv / (periodEv + periodIce) * 100,
    summary: `${names[1]} recorded ${periodEv} EV and ${periodIce} ICE registrations on 2026-07-24.`,
    generatedAt: "2026-07-24T18:00:00.000Z",
  };
}

function fullReport(summary) {
  const categories = [
    { vehicleCategory: "2W", period: { ev: 64, ice: 290, total: 354 }, stock: { ev: 880, ice: 4_050, total: 4_930 } },
    { vehicleCategory: "3W", period: { ev: 18, ice: 42, total: 60 }, stock: { ev: 220, ice: 590, total: 810 } },
    { vehicleCategory: "4W", period: { ev: 9, ice: 90, total: 99 }, stock: { ev: 153, ice: 1_268, total: 1_421 } },
  ];
  const prior = { ev: 82, ice: 407, total: 489, evShare: 82 / 489 * 100 };
  const dateField = (value, date) => ({ value, date, timezone: "Asia/Kolkata", status: "available", reason: null });
  const oemReason = "Maker chart lacks an exact target-month contract; Daily headline registrations remain available from the six verified monthly totals.";
  return {
    ...summary,
    cadence: "daily",
    periodStart: "2026-07-24",
    periodEnd: "2026-07-24",
    sourceSnapshotDate: "2026-07-24",
    sourceRunId: 77,
    cohortHash: "100-rto-browser-fixture",
    cohortSize: 100,
    revision: 2,
    explanations: [
      {
        id: 8001,
        status: "approved",
        heading: "State EV incentive timing",
        body: "The policy window was associated with a higher daily EV run-rate after comparison with five frozen-cohort controls. This is an association, not proof of causation.",
        confidenceLabel: "supported",
        limitations: ["The post-event window is short and other local influences may remain."],
        citations: [
          {
            documentId: 91,
            citationLabel: "Maharashtra EV policy notice",
            document: {
              id: 91,
              title: "Maharashtra EV policy notice",
              canonicalUrl: "https://transport.maharashtra.gov.in/notices/ev-policy-example",
              source: {
                publisher: "Maharashtra Transport Department",
                sourceTier: "A",
              },
            },
          },
        ],
      },
    ],
    payload: {
      schemaVersion: 1,
      kind: "rto-daily-registration-report",
      metricKind: "registration_month_to_date",
      cadence: "daily",
      period: { label: "24 July 2026", start: "2026-07-24", end: "2026-07-24", comparisonStart: "2026-07-23", comparisonEnd: "2026-07-23" },
      rto: {
        state: summary.state,
        name: summary.rto,
        selectionRank: summary.selectionRank,
        cohortRank: summary.cohortRank,
        previousRank: summary.previousRank,
      },
      metrics: {
        period: {
          ev: summary.periodEv,
          ice: summary.periodIce,
          total: sumMetric(summary.periodEv, summary.periodIce),
          evShare: summary.evShare,
        },
        previousPeriod: prior,
        sourceMonthToDate: { ev: summary.mtdEv, ice: summary.mtdIce, total: summary.mtdEv + summary.mtdIce, evShare: summary.mtdEv / (summary.mtdEv + summary.mtdIce) * 100 },
        activeStock: { ev: null, ice: null, total: null, evShare: null, status: "not_collected_by_daily_registration_run" },
      },
      dailyRegistration: {
        status: "available",
        reason: null,
        date: "2026-07-24",
        timezone: "Asia/Kolkata",
        baselineEligible: true,
        sourceScopes: categories.flatMap(category => ["EV", "ICE"].map(fuelGroup => ({fuelGroup, vehicleCategory: category.vehicleCategory, total: category.stock[fuelGroup.toLowerCase()]}))),
        previousDayEligible: true,
        previousDayRegistrations: dateField(prior.total, "2026-07-23"),
        evRegistrations: dateField(summary.periodEv, "2026-07-24"),
        iceRegistrations: dateField(summary.periodIce, "2026-07-24"),
        evShare: dateField(summary.evShare, "2026-07-24"),
        rank: dateField(summary.cohortRank, "2026-07-24"),
      },
      categories,
      oems: [],
      oemEvidence: { status: "unavailable", reason: oemReason, segments: [] },
      trend: Array.from({ length: 14 }, (_, index) => ({
        date: `2026-07-${String(11 + index).padStart(2, "0")}`,
        ev: 70 + index * 2 + (index % 3),
        ice: 360 + index * 5 - (index % 4) * 4,
        complete: true,
      })),
      quality: {
        status: summary.status,
        lateFill: false,
        currentCoverage: true,
        registrationCoverage: 6,
        comparisonEligible: true,
        previousDayEligible: true,
        warnings: [oemReason],
      },
      source: {
        validationContract: "public-registration-mtd-v1",
        registrationFlowAvailable: true,
        dailyBaselineEligible: true,
        limitation: null,
        totalsTable: "rto_registration_observations.month_to_date_total",
        oemTable: null,
        metricKind: "registration_month_to_date",
        sourceSystem: "vahan-public-dashboard",
        targetMonth: "2026-07",
        requestHashes: ["1".repeat(64)],
        responseHashes: ["2".repeat(64)],
        freshnessStatus: "comparison_verified",
        freshnessReason: "The source does not publish a refresh timestamp; distinct consecutive response hashes establish only comparison freshness.",
        oemContract: { status: "unavailable", reason: oemReason },
      },
    },
  };
}

function sumMetric(...values) {
  return values.every(Number.isFinite) ? values.reduce((total, value) => total + value, 0) : null;
}

async function expectMetricCard(locator, label, value, note) {
  const text = await locator.innerText();
  assert.match(text, new RegExp(`^${escapeRegExp(label)}\\s+${escapeRegExp(value)}\\s+${escapeRegExp(note)}$`, "i"));
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
