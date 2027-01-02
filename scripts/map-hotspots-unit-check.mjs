import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const browser = await chromium.launch({ headless: true, executablePath: process.env.VAHAN_TEST_CHROMIUM });
try {
  const page = await browser.newPage();
  await page.setContent("<main id='test'></main>");
  await page.addScriptTag({ path: fileURLToPath(new URL("../public/map-hotspots.js", import.meta.url)) });
  const range = { from: "2026-01", to: "2026-02" };
  const months = ["2026-01", "2026-02"];
  const complete = (rto, total, evTotal) => ({ rto, total, evTotal, months, status: "complete" });
  const rows = [
    complete("Volume RTO", 1000, 90),
    complete("Share RTO", 300, 60),
    complete("Small RTO", 3, 2),
    complete("Zero EV RTO", 100, 0),
    complete("Zero total RTO", 0, 0),
    { ...complete("Partial RTO", 400, 0), months: ["2026-01"], status: "incomplete" },
    { ...complete("Duplicate month RTO", 400, 0), months: ["2026-01", "2026-01"] },
    { ...complete("Unaudited RTO", 500, 0), status: undefined },
    { ...complete("Extra month RTO", 9999, 9999), months: ["2026-01","2026-02","2026-03"] },
    complete("Duplicate office - MH203", 9999, 9999),
    complete("Duplicate office - MH203( 13-NOV-2017 )", 10, 10),
    complete("<img src=x onerror=alert(1)>", 600, 10),
  ];
  await page.evaluate(({ rows, range }) => {
    window.VahanMapHotspots.render(document.querySelector("main"), rows, {
      range,
      queryFor: rto => `State RTO ${rto}`,
    });
  }, { rows, range });
  const cards = page.locator(".rto-card");
  const card = name => cards.filter({ has: page.locator("strong").filter({ hasText: name }) });
  assert.match(await cards.first().textContent(), /^1\. Volume RTO/);
  assert.match(await card(/^.*Small RTO$/).textContent(), /Small sample.*66.7% EV share.*2 EV registrations \/ 3 total/);
  assert.match(await card(/Partial RTO/).textContent(), /Saved rows in 1 of 2 months.*EV registrations unavailable/);
  assert.match(await card(/Duplicate month RTO/).textContent(), /Saved rows in 1 of 2 months/);
  assert.match(await card(/Unaudited RTO/).textContent(), /EV evidence not verified.*EV registrations unavailable/);
  assert.match(await card(/Extra month RTO/).textContent(), /EV registrations unavailable/);
  assert.match(await card(/Duplicate office/).textContent(), /Conflicting duplicate office rows.*EV registrations unavailable/);
  assert.equal(await card(/Duplicate office/).count(),1);
  assert.match(await card(/Zero EV RTO/).textContent(), /0% EV share.*0 EV registrations \/ 100 total/);
  assert.match(await card(/Zero total RTO/).textContent(), /EV share unavailable.*0 EV registrations \/ 0 total/);
  assert.equal(await page.locator("img").count(), 0);
  const unsafeLabel = card(/onerror/).locator("a");
  assert.equal(new URL(await unsafeLabel.getAttribute("href"), "https://example.test").searchParams.get("query"),
    "State RTO <img src=x onerror=alert(1)>");

  await page.getByLabel("Rank by").selectOption("share");
  assert.match(await cards.first().textContent(), /^1\. Share RTO/);
  assert.match(await card(/Small RTO/).textContent(), /^Small RTO/);
  assert.match(await card(/Zero total RTO/).textContent(), /^Zero total RTO/);
  await page.evaluate(({ rows, range }) => window.VahanMapHotspots.render(document.querySelector("main"), rows, { range }), { rows, range });
  assert.equal(await page.getByLabel("Rank by").inputValue(), "share");
  assert.match(await cards.first().textContent(), /^1\. Share RTO/);
  console.log("Map RTO hotspots checks passed: both metrics, exact coverage, small samples, verified zero, sorting persistence and safe labels.");
} finally {
  await browser.close();
}
