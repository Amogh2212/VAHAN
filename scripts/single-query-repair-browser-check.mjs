import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import { chromium } from "playwright";

const probe = http.createServer();
await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
const { port } = probe.address();
await new Promise((resolve) => probe.close(resolve));
const url = `http://127.0.0.1:${port}`;
const preload = `globalThis.fetch = async (url) => {
  if (String(url) !== "https://api.groq.com/openai/v1/chat/completions") throw Error("External fetch disabled in this test");
  return Response.json({ choices: [{ message: { content: JSON.stringify({
    supported: true, semanticConfidence: 0.95, state: "Uttar Pradesh", locationType: "rto",
    rtoText: "Noida", selectedVehicleCategories: ["LIGHT MOTOR VEHICLE", "LIGHT PASSENGER VEHICLE"],
  }) } }] });
};`;
const server = spawn(process.execPath, [
  "--import", `data:text/javascript;base64,${Buffer.from(preload).toString("base64")}`, "server.mjs",
], {
  env: { ...process.env, NODE_ENV: "test", TEST_CURRENT_MONTH: "2026-11", PORT: String(port),
    BIND_HOST: "127.0.0.1", DATABASE_URL: "", VAHAN_DISABLE_LIVE_REFRESH: "1",
    AI_QUERY_PROVIDER: "groq", GROQ_API_KEY: "fixture-only", GROQ_AI_MIN_INTERVAL_MS: "0",
    QUERY_AGENT_MODE: "off", TELEGRAM_ENABLE_POLLING: "0" },
  stdio: "inherit",
});

let browser;
try {
  let ready = false;
  for (let i = 0; i < 50; i++) {
    ready = await fetch(url).then((response) => response.ok).catch(() => false);
    if (ready) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(ready, "Local dashboard server did not start.");
  const post = (payload) => fetch(`${url}/api/query`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
  });
  const httpTypo = await post({ query: "4w reg in noda in 2026" });
  assert.equal(httpTypo.status, 422);
  const noidaChoice = (await httpTypo.json()).rtoChoices.find(({ label }) => label === "Noida - UP16");
  assert.ok(noidaChoice);
  const httpSelection = await post({ query: "4w reg in noda in 2026", rtoChoice: noidaChoice });
  assert.equal(httpSelection.status, 200);
  const selectedBody = await httpSelection.json();
  assert.equal(selectedBody.filters.rto, noidaChoice.label);
  assert.deepEqual([selectedBody.filters.from, selectedBody.filters.to], ["2026-01", "2026-11"]);
  assert.deepEqual(selectedBody.filters.selectedVehicleCategories, ["LIGHT MOTOR VEHICLE", "LIGHT PASSENGER VEHICLE"]);
  console.log("HTTP: mocked Groq clarification and Noida selection passed.");

  if (!process.argv.includes("--http-only")) {
    const executablePath = process.env.VAHAN_TEST_CHROMIUM;
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
    const route = (response) => new URL(response.url()).pathname === "/api/query";
    await page.goto(url);

    async function ask(text) {
      await page.locator("#queryInput").fill(text);
      const response = page.waitForResponse(route);
      await page.locator("#submitBtn").click();
      return response;
    }
    const typo = await ask("4w reg in noda in 2026");
    assert.equal(typo.status(), 422);
    const panel = page.locator("#queryClarification");
    const noida = panel.getByRole("button", { name: /Noida - UP16/ });
    await noida.waitFor();
    assert.match(await panel.innerText(), /Did you mean Noida/);
    const next = page.waitForResponse(route);
    await noida.click();
    const answer = await next;
    assert.equal(answer.status(), 200);
    const body = await answer.json();
    assert.equal(body.filters.rto, "Noida - UP16");
    assert.deepEqual([body.filters.from, body.filters.to], ["2026-01", "2026-11"]);
    await panel.waitFor({ state: "hidden" });
    assert.match(await page.locator("#scopeSummary").innerText(), /Noida/i);

    await page.locator(".dock-heading label").click();
    const response = await ask("Two-wheeler registrations in Mumbai RTO in October 2026");
    assert.equal(response.status(), 422);
    await panel.getByRole("button", { name: /Mumbai.*central/i }).waitFor();
    assert.ok((await panel.getByRole("button").count()) >= 3);
    console.log("Mobile Chromium: typo clarification, user selection, verified scope, and Mumbai office picker passed.");
  }
} finally {
  await browser?.close();
  server.kill();
}
