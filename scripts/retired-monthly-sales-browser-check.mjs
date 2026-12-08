import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";

const probe = http.createServer();
await new Promise(resolve => probe.listen(0, "127.0.0.1", resolve));
const { port } = probe.address();
await new Promise(resolve => probe.close(resolve));
const origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ["server.mjs"], {
  env: {
    PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "test",
    BIND_HOST: "127.0.0.1", PORT: String(port), VAHAN_DISABLE_LIVE_REFRESH: "1",
    QUERY_AGENT_MODE: "off", TELEGRAM_ENABLE_POLLING: "0",
  },
  stdio: "inherit",
});

let browser;
try {
  let ready = false;
  for (let i = 0; i < 50; i++) {
    if (await fetch(origin).then(res => res.ok).catch(() => false)) { ready = true; break; }
    await delay(100);
  }
  assert.ok(ready, "Isolated VAHAN server is ready.");
  for (const method of ["GET", "HEAD"]) {
    const response = await fetch(origin + "/reports/monthly-sales.html?month=2026-11", { method, redirect: "manual" });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), "/rto-reports.html");
  }
  browser = await chromium.launch({ executablePath: process.env.VAHAN_TEST_CHROMIUM });
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/rto-reports/readiness") return route.fulfill({ json: { ready: false } });
    if (url.pathname === "/api/rto-reports/batches") return route.fulfill({ json: { batches: [] } });
    return route.continue();
  });
  for (const path of ["/", "/compare.html", "/map.html", "/rto-reports.html"]) {
    await page.goto(origin + path);
    const nav = page.getByRole("navigation", { name: "Main navigation" });
    for (const name of ["Overview", "Compare", "Map", "RTO reports"]) {
      await nav.getByRole("link", { name, exact: true }).waitFor();
    }
    assert.equal(await nav.getByRole("link", { name: "Monthly sales", exact: true }).count(), 0);
  }
  await page.goto(origin + "/reports/monthly-sales.html");
  assert.equal(new URL(page.url()).pathname, "/rto-reports.html");
  const monthly = page.getByRole("tab", { name: "Monthly", exact: true });
  await monthly.click();
  assert.equal(await monthly.getAttribute("aria-selected"), "true");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "RTO reports" }).waitFor();
  assert.equal(await page.getByRole("link", { name: "Monthly sales", exact: true }).count(), 0);
  console.log("Retired Monthly Sales page redirects; desktop/mobile navigation and RTO Reports Monthly passed.");
} finally {
  await browser?.close();
  server.kill();
}
