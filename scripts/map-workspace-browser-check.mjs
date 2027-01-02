import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createMapFixtureServer } from "./fixtures/map-workspace.mjs";

const server = createMapFixtureServer();
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const base = "http://127.0.0.1:" + server.address().port;
let browser;
try {
  browser = await chromium.launch({ headless: true, executablePath: process.env.VAHAN_TEST_CHROMIUM });
  const page = await browser.newPage({ viewport: { width: 1360, height: 960 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.setDefaultTimeout(8000);
  await page.route("**/*", route => route.request().url().startsWith(base) ? route.continue() : route.abort());
  await page.goto(base + "/map.html?from=report-period&month=2025-12");

  const headings = name => page.getByRole("heading", { name, exact: true });
  const ranks = page.locator(".map-rankings button");
  await ranks.first().waitFor();
  assert.equal(await ranks.count(), 5);
  assert.match(await ranks.first().textContent(), /Delhi\s*20%/);
  assert.match(await page.locator("#coverageText").textContent(), /9 \/ 36 states & UTs/);
  assert.equal(await page.locator("#fetchAllStatesBtn").isVisible(), false);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 1360);
  if (process.env.VAHAN_MAP_DESKTOP_SHOT) {
    const bottom = Math.ceil((await page.locator("#mapApp").boundingBox()).height + (await page.locator("#mapApp").boundingBox()).y + 18);
    await page.setViewportSize({ width: 1360, height: bottom });
    await page.screenshot({ path: process.env.VAHAN_MAP_DESKTOP_SHOT, animations: "disabled" });
    await page.setViewportSize({ width: 1360, height: 960 });
  }

  const mapStage = page.locator("#mapStage");
  const stageBeforeHover = await mapStage.boundingBox();
  const east = page.getByRole("button", { name: "West Bengal: EV share 8%", exact: true });
  const point = await east.evaluate(path => {
    const box = path.getBBox();
    for (let ix = 3; ix < 8; ix++) for (let iy = 3; iy < 8; iy++) {
      const point = path.ownerSVGElement.createSVGPoint();
      point.x = box.x + box.width * ix / 10;
      point.y = box.y + box.height * iy / 10;
      if (path.isPointInFill(point)) {
        const screen = point.matrixTransform(path.getScreenCTM());
        return { x: screen.x, y: screen.y };
      }
    }
    return null;
  });
  assert.ok(point);
  await page.mouse.move(point.x, point.y);
  const tooltip = page.locator("#mapTooltip");
  await tooltip.waitFor();
  assert.match(await tooltip.textContent(), /West Bengal/);
  assert.match(await tooltip.textContent(), /4,080 EVs \/ 51,000 registrations/);
  const [tipBox, stageBox] = await Promise.all([tooltip.boundingBox(), mapStage.boundingBox()]);
  assert.ok(tipBox.y + tipBox.height < stageBox.y, "Hover details are completely outside the map");
  assert.deepEqual(stageBox, stageBeforeHover, "Hover does not move the map under the pointer");
  await page.mouse.move(10, 10);
  await tooltip.waitFor({ state: "hidden" });

  const select = page.getByLabel("Find a state or UT");
  const query = page.locator("#mapQueryInput");
  const apply = page.getByRole("button", { name: "Apply", exact: true });
  await query.fill("matching registrations");
  const request = page.waitForRequest(req => req.url().includes("/api/map/state/Delhi/rtos"));
  await ranks.first().press("Enter");
  assert.equal(new URL((await request).url()).searchParams.get("query"), "EV share across all states");
  await page.getByText("Sample Delhi RTO").waitFor();
  assert.equal(await headings("Delhi").evaluate(el => el === document.activeElement), true);
  await page.getByRole("button", { name: "Reset selection" }).click();
  await headings("State rankings").waitFor();

  await page.getByRole("button", { name: "Vs average" }).click();
  assert.match(await page.locator(".map-legend small").textContent(), /Covered-state EV share: 8.1%/);
  const noData = page.getByRole("button", { name: "No data", exact: true });
  await noData.press("Enter");
  assert.equal(await noData.getAttribute("aria-pressed"), "true");
  await page.locator("#mapBucketList").getByRole("button", { name: /Ladakh/ }).press("Enter");
  await page.getByText(/EV fuel counts missing/).waitFor();
  await page.getByRole("button", { name: "Reset selection" }).click();
  await noData.press("Enter");
  await page.getByRole("button", { name: "By value" }).click();

  const delhiShape = page.getByRole("button", { name: "Delhi: EV share 20%", exact: true });
  await delhiShape.press("Enter");
  await page.getByText("Sample Delhi RTO").waitFor();
  assert.equal(await delhiShape.getAttribute("aria-pressed"), "true");
  await page.getByRole("button", { name: "Reset selection" }).click();

  const slowResponse = page.waitForResponse(res => new URL(res.url()).searchParams.get("query") === "slow EV share");
  await query.fill("slow EV share");
  await apply.click();
  await query.fill("matching registrations");
  await apply.click();
  await headings("Matching registrations by state").waitFor();
  assert.match(await ranks.first().textContent(), /Uttar Pradesh\s*2,50,000/);
  await (await slowResponse).finished();
  assert.equal(await headings("Matching registrations by state").count(), 1);

  await query.fill("failed");
  await apply.click();
  await page.getByRole("status").filter({ hasText: "Map summary failed: 503" }).waitFor();
  assert.equal(await headings("Matching registrations by state").count(), 1);
  await query.fill("empty");
  await apply.click();
  await page.getByText("No states or UTs have a value for these filters.").waitFor();
  assert.equal(await ranks.count(), 0);
  await query.fill("EV share across all states in Dec 2025");
  await apply.click();
  await ranks.first().waitFor();
  await page.locator("summary").filter({ hasText: "Source & coverage" }).click();
  await page.getByText("Interpreted query").waitFor();
  await page.getByRole("button", { name: "Fetch all states" }).click();
  await page.getByRole("status").filter({ hasText: "Saved coverage is incomplete" }).waitFor();

  // The map, picker, and switch must not jump when the legend changes.
  for (const width of [1360, 1050, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 960 });
    async function controls() {
      return page.locator(".map-controls").evaluate(el => {
        const picker = el.querySelector(".map-state-picker").getBoundingClientRect();
        const legend = el.querySelector(".map-legend").getBoundingClientRect();
        const map = document.querySelector("#mapStage").getBoundingClientRect();
        const header = document.querySelector(".map-panel-head").getBoundingClientRect();
        const toggle = document.querySelector(".map-color-toggle").getBoundingClientRect();
        return { pickerX: picker.x, pickerY: picker.y + window.scrollY, pickerRight: picker.right, pickerBottom: picker.bottom + window.scrollY, legendX: legend.x, legendY: legend.y + window.scrollY, legendBottom: legend.bottom + window.scrollY, mapY: map.y + window.scrollY, headerRight: header.right, toggleRight: toggle.right };
      });
    }
    await page.getByRole("button", { name: "By value" }).click();
    const byValue = await controls();
    await page.getByRole("button", { name: "Vs average" }).click();
    const vsAverage = await controls();
    assert.ok(Math.abs(byValue.toggleRight - byValue.headerRight) < 2, `Switch is right-aligned at ${width}px`);
    assert.ok(vsAverage.legendBottom < vsAverage.mapY, `Legend stays above the map at ${width}px`);
    assert.equal(byValue.mapY, vsAverage.mapY, `Map position is stable at ${width}px`);
    assert.equal(byValue.pickerY, vsAverage.pickerY, `Picker position is stable at ${width}px`);
    if (width > 600) {
      assert.equal(vsAverage.legendY, vsAverage.pickerY);
      assert.ok(vsAverage.legendX > vsAverage.pickerRight);
    } else assert.ok(vsAverage.legendY > vsAverage.pickerBottom);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  }
  await page.setViewportSize({ width: 1360, height: 960 });

  await page.getByRole("button", { name: "Change", exact: true }).click();
  await headings("Biggest movers").waitFor();
  await page.getByText("2025-12 vs 2024-12 · 8/36 matched", { exact: true }).waitFor();
  assert.match(await ranks.first().textContent(), /Kerala\s*\+8 pp\s*\+4,400 EVs/);
  const decline = ranks.filter({ hasText: "Maharashtra" });
  assert.match(await decline.textContent(), /-3 pp\s*-6,000 EVs/);
  assert.match(await page.locator('[data-state="West Bengal"] path').getAttribute("class"), /is-empty/);
  await page.getByRole("button", { name: "2W", exact: true }).click();
  await page.getByText("TWO WHEELER(NT), TWO WHEELER(T)", { exact: true }).waitFor();
  assert.match(await ranks.first().textContent(), /Kerala\s*\+8 pp\s*\+2,640 EVs/);
  const drill = page.waitForRequest(req => req.url().includes("/api/map/state/Delhi/rtos"));
  await select.selectOption("Delhi");
  assert.equal(new URL((await drill).url()).searchParams.get("vehicleSegment"), "2w");
  await page.getByText("RTO hotspots", { exact: true }).waitFor();
  await page.getByLabel("Rank by").selectOption({ label: "EV share" });
  assert.match(await page.locator("#rtoList .rto-card").first().textContent(), /Sample South Delhi RTO/);
  await page.getByText(/Small sample/i).first().waitFor();
  await page.getByRole("button", { name: "Reset selection" }).click();
  await page.getByRole("button", { name: "From query", exact: true }).click();
  await page.getByText("2025-12 vs 2024-12 · 8/36 matched", { exact: true }).waitFor();
  await query.fill("matching registrations");
  await apply.click();
  await page.getByText("Year-over-year change needs an all-states EV-share query for up to 12 closed months.", { exact: true }).first().waitFor();
  assert.equal(await ranks.count(), 0);
  await page.getByRole("button", { name: "By value" }).click();
  await headings("Matching registrations by state").waitFor();

  await query.fill("EV share across all states in Dec 2025");
  await apply.click();
  await headings("EV share by state").waitFor();
  await page.getByRole("button", { name: "Change", exact: true }).click();
  const coverage = page.getByRole("button", { name: /8\/36 matched/ });
  await coverage.click();
  await headings("Comparison coverage").waitFor();
  await page.getByText("Only prior period missing (1)", { exact: true }).click();
  await page.getByText("West Bengal (prior: 2024-12)", { exact: true }).waitFor();
  await page.getByText(/Both periods missing/).click();
  await page.getByText(/Ladakh \(selected: 2025-12; prior: 2024-12\)/).waitFor();
  await page.getByRole("button", { name: "Fetch missing data" }).click();
  await page.getByRole("button", { name: /9\/36 matched/ }).waitFor();
  await page.getByRole("status").filter({ hasText: "Fetch finished. Any data" }).waitFor();
  await page.getByRole("button", { name: /9\/36 matched/ }).click();

  await page.getByRole("button", { name: "Light 4W", exact: true }).click();
  await page.locator('button[data-map-vehicle="4w"][aria-pressed="true"]').waitFor();
  await select.selectOption("Delhi");
  await page.getByText("12-month EV share trend", { exact: true }).click();
  await page.locator("#mapTrendSlot svg").waitFor();
  await page.getByRole("button", { name: "Pin Delhi for Compare" }).press("Enter");
  await page.getByRole("button", { name: "Remove Delhi from Compare" }).waitFor();
  await select.selectOption("Kerala");
  await page.getByRole("button", { name: "Pin Kerala for Compare" }).press("Enter");
  await page.getByRole("button", { name: "Remove Delhi from Compare" }).waitFor();
  await page.getByRole("button", { name: "Remove Kerala from Compare" }).waitFor();
  const handoff = page.getByRole("link", { name: "Open in Compare", exact: true });
  const compareUrl = new URL(await handoff.getAttribute("href"), base);
  assert.deepEqual(compareUrl.searchParams.getAll("category"), ["LIGHT MOTOR VEHICLE", "LIGHT PASSENGER VEHICLE"]);
  assert.equal(compareUrl.searchParams.get("start"), "2025-12");
  const compare = await browser.newPage();
  compare.setDefaultTimeout(8000);
  let compared = 0;
  await compare.route("**/api/query", route => { compared++; return route.continue(); });
  await compare.goto(compareUrl.href);
  assert.match(await compare.locator("#leftQuery").inputValue(), /Delhi/);
  assert.match(await compare.locator("#rightQuery").inputValue(), /Kerala/);
  assert.equal(compared, 0);
  await compare.getByRole("button", { name: "Compare", exact: true }).click();
  await compare.locator("#leftTotal").getByText("5,280", { exact: true }).or(compare.getByText("5,280", { exact: true })).first().waitFor();
  assert.equal(await compare.locator("#rightTotal").textContent(), "12,100");
  assert.equal(compared, 2);
  await compare.close();

  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await mobile.route("**/*", route => route.request().url().startsWith(base) ? route.continue() : route.abort());
  await mobile.goto(base + "/map.html?from=report-period&month=2025-12");
  await mobile.locator(".map-rankings li").first().waitFor();
  async function checkAccessibility(target) {
    if (!process.env.VAHAN_TEST_AXE) return;
    await target.addScriptTag({ path: process.env.VAHAN_TEST_AXE });
    const violations = await target.evaluate(async () => (await window.axe.run({
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] },
    })).violations.map(({ id, nodes }) => [id, nodes.map(node => node.target)]));
    assert.deepEqual(violations, []);
  }
  await checkAccessibility(mobile);
  assert.equal(await mobile.locator(".map-hover-preview").isVisible(), false);
  assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth), 390);
  if (process.env.VAHAN_MAP_MOBILE_SHOT) {
    await mobile.screenshot({ path: process.env.VAHAN_MAP_MOBILE_SHOT, fullPage: true, animations: "disabled" });
  }
  await mobile.getByRole("button", { name: /Delhi.*20%/ }).last().tap();
  await mobile.getByText("Sample Delhi RTO").waitFor();
  await mobile.getByRole("button", { name: "Zoom out" }).tap();
  await mobile.getByRole("heading", { name: "State rankings" }).waitFor();
  await select.selectOption("Ladakh");
  await headings("Ladakh").waitFor();
  await checkAccessibility(page);
  // Stub the server's effective parsed dates, leaving the submitted UI dates unchanged in the request.
  const datePage = await browser.newPage();
  datePage.setDefaultTimeout(8000);
  const start = datePage.getByLabel("From month");
  const end = datePage.getByLabel("To month");
  const dateQuery = datePage.getByLabel("What to show");
  const applyDates = datePage.getByRole("button", { name: "Apply", exact: true });
  const dateCoverage = datePage.locator("#coverageText");
  const applyDateQuery = async text => {
    await dateQuery.fill(text);
    await applyDates.click();
  };
  const november = "EV share across all states in Nov 2026";
  const slowOctober = "slow EV share across all states in Oct 2026";
  const datesWithoutQuery = "EV share across all states";
  const waitForMapRange = range => dateCoverage.filter({ hasText: range }).waitFor();
  await datePage.route("**/api/map/summary?*", async route => {
    const url = new URL(route.request().url());
    const parsed = new Map([[november, "2026-11"], [slowOctober, "2026-10"]]).get(url.searchParams.get("query"));
    if (!parsed) return route.continue();
    url.searchParams.set("from", parsed);
    url.searchParams.set("to", parsed);
    await route.fulfill({ response: await route.fetch({ url: url.href }) });
  });
  await datePage.goto(base + "/map.html?from=report-period&month=2025-12");
  await waitForMapRange("2025-12");
  await applyDateQuery(november);
  await waitForMapRange("2026-11");
  assert.equal(await start.inputValue(), "2026-11");
  assert.equal(await end.inputValue(), "2026-11");

  const followUp = datePage.waitForRequest(req => new URL(req.url()).searchParams.get("vehicleSegment") === "2w");
  const twoWheeler = datePage.getByRole("button", { name: "2W", exact: true });
  await twoWheeler.click();
  const effective = new URL((await followUp).url()).searchParams;
  assert.equal(effective.get("from"), "2026-11");
  assert.equal(effective.get("to"), "2026-11");
  await datePage.locator('[data-map-vehicle="2w"][aria-pressed="true"]').waitFor();

  await start.fill("2026-07");
  await end.fill("2026-08");
  await applyDateQuery(datesWithoutQuery);
  await waitForMapRange("2026-07 to 2026-08");
  assert.equal(await start.inputValue(), "2026-07");
  assert.equal(await end.inputValue(), "2026-08");

  // A valid but slow response may render, but must not overwrite newer unsubmitted edits.
  await applyDateQuery(slowOctober);
  await start.fill("2026-09");
  await end.fill("2026-09");
  await waitForMapRange("2026-10");
  assert.equal(await start.inputValue(), "2026-09");
  assert.equal(await end.inputValue(), "2026-09");

  // An older submission must never override a newer accepted submission.
  const stale = datePage.waitForResponse(res => new URL(res.url()).searchParams.get("query") === slowOctober);
  await applyDateQuery(slowOctober);
  await applyDateQuery(november);
  await waitForMapRange("2026-11");
  await (await stale).finished();
  assert.equal(await start.inputValue(), "2026-11");
  assert.equal(await end.inputValue(), "2026-11");
  await datePage.close();

  assert.deepEqual(errors, []);
  console.log("Map browser checks passed: rankings, staged filters, source coverage, missing values, stale response, keyboard and mobile touch.");
} finally {
  if (browser) await browser.close();
  await new Promise(resolve => server.close(resolve));
}
