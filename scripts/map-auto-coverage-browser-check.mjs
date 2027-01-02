import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createMapFixtureServer } from "./fixtures/map-workspace.mjs";

const server = createMapFixtureServer();
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const base = "http://127.0.0.1:" + server.address().port;
let browser;
let releaseRepair;
let releaseSegment;
let releaseFinish;
let releaseApply;
try {
  browser = await chromium.launch({ headless: true, executablePath: process.env.VAHAN_TEST_CHROMIUM });
  const page = await browser.newPage({ viewport: { width: 1360, height: 960 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(8000);
  const settleRepair = new Promise(resolve => { releaseRepair = resolve; });
  const settleSegment = new Promise(resolve => { releaseSegment = resolve; });
  const settleApply = new Promise(resolve => { releaseApply = resolve; });
  const datedQuery = "EV share across all states in Nov 2026";
  const settleFinish = new Promise(resolve => { releaseFinish = resolve; });
  let savedComparison;
  let finishedRepair;
  let fullCoverage;
  let polls = 0;
  const repairs = [];
  const fullFetches = [];
  await page.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== base) return route.abort();
    if (url.pathname === "/api/map/query") fullFetches.push(url.href);
    if (url.pathname === "/api/map/summary" && url.searchParams.get("query") === datedQuery) {
      if (!url.searchParams.has("compare")) {
        await (url.searchParams.get("vehicleSegment") === "2w" ? settleSegment : settleApply);
      }
      url.searchParams.set("from", "2026-11"); // Fixture's parsed effective dates.
      url.searchParams.set("to", "2026-11");
      const response = await route.fetch({ url: url.href });
      if (url.searchParams.get("compare") === "prior-year") savedComparison = await response.json();
      return route.fulfill({ response });
    }
    if (url.pathname === "/api/map/summary" && url.searchParams.get("vehicleSegment") === "2w"
      && url.searchParams.get("compare") === "prior-year") {
      const response = await route.fetch();
      savedComparison = await response.json();
      return route.fulfill({ response });
    }
    const pending = { status: "pending", jobId: "preview-coverage-job" };
    if (url.pathname === "/api/map-refresh/preview-coverage-job") {
      if (++polls === 1) {
        return route.fulfill({ json: { ...finishedRepair, liveRefresh: pending } });
      }
      await settleFinish;
      return route.fulfill({ json: {...fullCoverage,liveRefresh:{status:"complete",jobId:"preview-coverage-job"}} });
    }
    if (url.pathname === "/api/map/coverage-repair") {
      const body = request.postDataJSON();
      repairs.push({ url, body });
      if (body.automatic) {
        await settleRepair;
        finishedRepair = await (await route.fetch()).json();
        const complete = result => ({
          ...result,
          states: result.states.map(state => state.status === "complete" ? state : {
            ...state, status: "complete", missingMonths: [], rowCount: 3, total: 100, evTotal: 10, evShare: .1,
          }),
          coverage: { ...result.coverage, availableStates: result.coverage.totalStates },
        });
        fullCoverage = { ...complete(finishedRepair), prior: complete(finishedRepair.prior) };
        return route.fulfill({ status: 202, json: {
          ...savedComparison, repair: finishedRepair.repair, liveRefresh: pending,
        } });
      }
    }
    return route.continue();
  });
  await page.goto(base + "/map.html");
  await page.locator("#coverageText").filter({ hasText: "9 / 36" }).waitFor();
  const change = page.getByRole("button", { name: "Change", exact: true });
  const byValue = page.getByRole("button", { name: "By value", exact: true });
  const twoWheeler = page.getByRole("button", { name: "2W", exact: true });
  const status = page.locator("#mapFetchStatus");
  const matches = n => page.getByRole("button", { name: new RegExp(n + "/36 matched") });

  await change.click();
  await matches(8).waitFor();
  assert.equal(repairs.length, 0, "unsegmented Change should show saved rows without starting work");
  await byValue.click();
  await page.getByLabel("What to show").fill(datedQuery);
  const oldApply = page.waitForRequest(req => new URL(req.url()).searchParams.get("query") === datedQuery);
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await oldApply;

  const oldSegment = page.waitForRequest(req => req.url().includes("/api/map/summary")
    && req.url().includes("vehicleSegment=2w") && !req.url().includes("compare="));
  await twoWheeler.click();
  await oldSegment;
  const scopedComparison = page.waitForRequest(req => req.url().includes("/api/map/summary")
    && req.url().includes("vehicleSegment=2w") && req.url().includes("compare=prior-year"));
  const automaticRequest = page.waitForRequest(req => req.url().includes("/api/map/coverage-repair") &&
    req.postDataJSON()?.automatic);
  await change.click();
  await scopedComparison;
  const automaticRepair = await automaticRequest;
  const scope = new URL(automaticRepair.url()).searchParams;
  assert.equal(scope.get("vehicleSegment"), "2w");
  assert.equal(scope.get("query"), datedQuery);
  assert.equal(scope.get("from"), "2026-11");
  assert.equal(scope.get("to"), "2026-11");
  assert.equal(await page.getByLabel("From month").inputValue(), "2026-11");
  assert.equal(await page.getByLabel("To month").inputValue(), "2026-11");
  await status.filter({ hasText: /8 of 36 states matched/ }).waitFor();
  assert.match(await twoWheeler.getAttribute("aria-pressed"), /^true$/);
  await matches(8).waitFor();
  releaseApply();
  releaseSegment();
  releaseRepair();
  await matches(9).waitFor();
  await status.filter({ hasText: /Fetching missing data.*9 of 36 states matched/ }).waitFor();
  releaseFinish();
  await status.filter({ hasText: /All 36 state comparisons are now covered/ }).waitFor();
  await matches(36).waitFor();

  await byValue.click();
  await change.click();
  await matches(8).waitFor();
  await page.waitForTimeout(750); // Longer than the scheduled retry debounce.
  assert.equal(repairs.filter(item => item.body.automatic).length, 1, "same scope must not auto-retry after toggling");
  await matches(8).click();
  await page.getByRole("button", { name: "Fetch missing data" }).click();
  await matches(9).waitFor();
  assert.equal(repairs.filter(item => !item.body.automatic).length, 1, "manual retry remains available");
  assert.deepEqual(fullFetches, []);
  console.log("Map browser verified rapid 2W → Change, automatic scoped repair, stale requests, no duplicate and manual retry.");
} finally {
  releaseRepair?.();
  releaseSegment?.();
  releaseFinish?.();
  releaseApply?.();
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
