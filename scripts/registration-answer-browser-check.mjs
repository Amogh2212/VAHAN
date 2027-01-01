import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright";
import { dashboardPayload } from "../server.mjs";

const root = path.resolve("public");
const filters = { state: "Uttar Pradesh", rto: "Noida - UP16", from: "2026-01", to: "2026-10" };
const counts = [17615, 13474, 14302, 14614, 14696, 14179, 16241, 15592, 17289, 963];
const base = { state: filters.state, rto: filters.rto, year: 2026, fuel_segment: "NON_EV", fuel_filter: "ALL", vehicle_category_filter: "ALL", norms_filter: "ALL", vehicle_class_filter: "ALL" };
const fresh = counts.map((vehicle_count, index) => ({ ...base, month: index + 1, fuel_type: "ALL", vehicle_count, scraped_at: "2026-10-04T12:58:25.174Z" }));
const old = { ...base, month: 1, fuel_type: "PETROL", vehicle_count: 17602, scraped_at: "2026-05-17T06:37:33.390Z" };
const final = dashboardPayload({ filters, rows: [...fresh, old], preFiltered: true, missingMonths: [], liveRefresh: { jobId: "fixture", status: "complete", requiredMonths: ["2026-10"] } });
const initial = dashboardPayload({ filters, rows: [old], preFiltered: true, missingMonths: [], freshnessInfo: { source: "VAHAN", latestMonth: "2026-01", lastFetchedAt: old.scraped_at }, liveRefresh: { jobId: "fixture", status: "pending", rolling: true, requiredMonths: ["2026-10"] } });
let releaseRefresh;
let alternate;
const archiveMonth = [{ year: 2026, months: [1] }];
const archiveFixture = ({ rows, status }) => dashboardPayload({
  filters: { ...filters, to: filters.from }, rows, preFiltered: true,
  missingMonths: rows.length ? [] : archiveMonth,
  freshnessInfo: { source: "VAHAN", latestMonth: rows.length ? "2026-01" : null, lastFetchedAt: rows[0]?.scraped_at ?? null },
  liveRefresh: { jobId: "fixture", status, rolling: true, requiredMonths: ["2026-01"], error: status === "failed" ? "Fixture timeout" : null },
});
const refreshGate = new Promise((resolve) => { releaseRefresh = resolve; });
const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, "http://localhost");
  if (url.pathname === "/api/me") { response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ authenticated: false })); return; }
  if (url.pathname === "/favicon.ico") { response.writeHead(204).end(); return; }
  if (url.pathname === "/api/query" || url.pathname === "/api/query-refresh/fixture") {
    request.resume();
    const isRefresh = url.pathname === "/api/query-refresh/fixture";
    const scenario = alternate;
    if (isRefresh) await (scenario?.gate ?? refreshGate);
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify(scenario?.[isRefresh ? "final" : "initial"] ?? (isRefresh ? final : initial)));
    return;
  }
  const relative = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
  const file = path.resolve(root, relative);
  if (!file.startsWith(`${root}${path.sep}`)) { response.writeHead(403).end(); return; }
  try {
    const body = await fs.readFile(file);
    const type = file.endsWith(".js") ? "text/javascript" : file.endsWith(".css") ? "text/css" : file.endsWith(".svg") ? "image/svg+xml" : "text/html";
    response.writeHead(200, { "content-type": type });
    response.end(body);
  } catch { response.writeHead(404).end(); }
});
let browser;
try {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  browser = await chromium.launch({ headless: true, executablePath: process.env.VAHAN_TEST_CHROMIUM });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 }, acceptDownloads: true });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/?query=${encodeURIComponent("registrations in noida in 2026")}`);
  await page.waitForFunction(() => document.querySelector("#fuelBreakdown")?.textContent.includes("PETROL"));
  assert.match(await page.locator("#freshness").textContent(), /Last fetched/);
  releaseRefresh();
  await page.waitForFunction(() => document.querySelector("#total")?.textContent.replace(/\D/g, "") === "138965", null, { timeout: 20000 });
  assert.match(await page.locator("#peakCount").textContent(), /17,615/);
  assert.match(await page.locator("#fuelBreakdown").textContent(), /unavailable/);
  assert.doesNotMatch(await page.locator("#fuelBreakdown").textContent(), /PETROL|ALL|17,602/);
  await page.locator('.trend-month-hit[data-month="2026-01"]').click();
  assert.match(await page.locator("#fuelBreakdown").textContent(), /unavailable/);
  const downloadPromise = page.waitForEvent("download");
  await page.locator("#downloadCsvBtn").evaluate((button) => button.click());
  const download = await downloadPromise;
  const stream = await download.createReadStream();
  let csv = "";
  for await (const chunk of stream) csv += chunk.toString();
  assert.match(csv, /Total registrations,138965/);
  assert.match(csv, /Last fetched \(oldest snapshot\),/);
  assert.match(csv, /Refresh status,complete/);
  assert.match(csv, /Months in answer,10/);
  const guard = await page.evaluate(() => ({
    formula: csvCell('=1+1'), at: csvCell(' @SUM(1,2)'), plus: csvCell('+cmd'),
    tab: csvCell('\tunsafe'), minus: csvCell('-2+4'), numeric: csvCell(-4),
    quote: csvCell('A,"B"'), zero: csvCell(0),
    missing: buildReportCsv({summary:{}, filters:{}, rows:[]}, '=unsafe'),
    zeroReport: buildReportCsv({summary:{total:0,monthlyAverage:0,peakMonthCount:0},filters:{},rows:[]}, 'safe')
  }));
  assert.equal(guard.formula, `"'=1+1"`);
  assert.equal(guard.at, `"' @SUM(1,2)"`);
  assert.equal(guard.plus, `"'+cmd"`);
  assert.equal(guard.tab, `"'\tunsafe"`);
  assert.equal(guard.minus, `"'-2+4"`);
  assert.equal(guard.numeric, '-4');
  assert.equal(guard.quote, '"A,""B"""');
  assert.equal(guard.zero, '0');
  assert.match(guard.missing, /Total registrations,\r\n/);
  assert.match(guard.zeroReport, /Total registrations,0\r\n/);

  assert.doesNotMatch(csv, /228127|35217|PETROL/);
  const popupPromise = page.waitForEvent("popup");
  await page.locator("#downloadPdfBtn").evaluate(button => button.click());
  const printable = await popupPromise;
  await printable.getByRole("heading", {name:"VAHAN Registration Report"}).waitFor();
  assert.match(await printable.locator(".source").textContent(), /Last fetched \(oldest snapshot\):/);
  assert.match(await printable.locator(".source").textContent(), /Refresh: complete/);
  assert.match(await printable.locator(".summary").textContent(), /1,38,965/);
  await printable.close();
  assert.deepEqual(errors, []);
  await fs.mkdir("outputs", { recursive: true });
  await page.screenshot({ path: "outputs/noida-registration-total-fixed-2026-10-04.png", fullPage: true });
  const restored = await browser.newPage();
  await restored.addInitScript(({ initial }) => {
    sessionStorage.setItem("vahan-dashboard:last-answer:v1", JSON.stringify({
      query: "registrations in noida in 2026", data: { ...initial, liveRefresh: null, summary: { ...initial.summary, total: 228127 } }, savedAt: Date.now(),
    }));
  }, { initial });
  await restored.goto(`http://127.0.0.1:${server.address().port}/`);
  assert.doesNotMatch(await restored.locator("#total").textContent(), /2,28,127|228127/, "old saved answers must not resurrect the incorrect total");
  for (const rows of [[], [old]]) {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    alternate = { gate, release, initial: archiveFixture({ rows, status: "pending" }),
      final: archiveFixture({ rows, status: "failed" }) };
    const archive = await browser.newPage({ reducedMotion: "reduce" });
    archive.on("pageerror", (error) => errors.push(error.message));
    await archive.goto(`http://127.0.0.1:${server.address().port}/?query=${encodeURIComponent("registrations in noida in January 2026")}`);
    await archive.waitForFunction(() => document.querySelector("#sourceStatusPill")?.textContent === "Refreshing");
    const expected = rows.length ? "17602" : "";
    await archive.waitForFunction((digits) => document.querySelector("#total")?.textContent.replace(/\D/g, "") === digits, expected);
    release();
    await archive.waitForFunction((label) => document.querySelector("#sourceStatusPill")?.textContent === label, rows.length ? "Stale" : "Fetch failed");
    await archive.waitForFunction((digits) => document.querySelector("#total")?.textContent.replace(/\D/g, "") === digits, expected);
    assert.equal(await archive.locator("#downloadCsvBtn").isEnabled(), false);
    await archive.close();
  }
  assert.deepEqual(errors, []);
  console.log("Browser checks passed: totals, month drill-down, CSV export, and failed archive refresh with and without a saved count.");
} finally {
  releaseRefresh();
  alternate?.release();
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
}
