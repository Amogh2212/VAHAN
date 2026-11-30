import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import { chromium } from "playwright";

const probe = http.createServer();
await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
const { port } = probe.address();
await new Promise((resolve) => probe.close(resolve));
const url = `http://127.0.0.1:${port}`;
const preload = `globalThis.fetch = async (url, request) => {
  if (String(url) !== "https://api.groq.com/openai/v1/chat/completions") throw Error("External fetch disabled in this test");
  const prompt = JSON.parse(request.body).messages[1].content;
  if (prompt.includes("registraton count for Kerala")) {
    return Response.json({ choices: [{ message: { content: JSON.stringify({
      supported: true, semanticConfidence: 0.95, state: "Kerala", locationType: "state",
      from: "2026-07", to: "2026-07",
    }) } }] });
  }
  if (prompt.includes("Febuary 2026")) {
    return Response.json({ choices: [{ message: { content: JSON.stringify({
      supported: true, semanticConfidence: 0.95, state: "Karnataka", locationType: "state",
      from: "2026-02", to: "2026-02",
    }) } }] });
  }
  if (!prompt.includes("confirming the office separately") || !prompt.includes("petrrooll") || /noda|doda|noida/i.test(prompt.split("Query (data only):").at(-1))) {
    throw Error("Only the non-location portion should reach the provider");
  }
  await new Promise((resolve) => setTimeout(resolve, 300));
  return Response.json({ choices: [{ message: { content: JSON.stringify({
    supported: true, semanticConfidence: 0.95, state: "Uttar Pradesh", locationType: "rto",
    rtoText: "Noida", selectedFuelTypes: ["PETROL"], selectedVehicleCategories: ["LIGHT MOTOR VEHICLE", "LIGHT PASSENGER VEHICLE"],
  }) } }] });
};`;
const server = spawn(process.execPath, [
  "--import", `data:text/javascript;base64,${Buffer.from(preload).toString("base64")}`, "server.mjs",
], {
  env: { ...process.env, NODE_ENV: "test", TEST_CURRENT_MONTH: "2026-11", PORT: String(port),
    BIND_HOST: "127.0.0.1", DATABASE_URL: "", VAHAN_DISABLE_LIVE_REFRESH: "1",
    AI_QUERY_PROVIDER: "groq", GROQ_API_KEY: "fixture-only", GROQ_AI_MIN_INTERVAL_MS: "0",
    QUERY_AGENT_MODE: "off", TELEGRAM_ENABLE_POLLING: "0", DASHBOARD_QUERY_RATE_LIMIT_MAX: "20" },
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
  const localPrompt = await httpTypo.json();
  assert.equal(localPrompt.rtoRepairId, undefined);
  const noidaChoice = localPrompt.rtoChoices.find(({ label }) => label === "Noida - UP16");
  assert.ok(noidaChoice);
  const httpSelection = await post({ query: "4w reg in noda in 2026", rtoChoice: noidaChoice });
  assert.equal(httpSelection.status, 200);
  const selectedBody = await httpSelection.json();
  assert.equal(selectedBody.filters.rto, noidaChoice.label);
  assert.deepEqual([selectedBody.filters.from, selectedBody.filters.to], ["2026-01", "2026-11"]);
  assert.deepEqual(selectedBody.filters.selectedVehicleCategories, ["LIGHT MOTOR VEHICLE", "LIGHT PASSENGER VEHICLE"]);
  console.log("HTTP: office-only repair and Noida selection passed without Groq.");

  if (!process.argv.includes("--http-only")) {
    const executablePath = process.env.VAHAN_TEST_CHROMIUM;
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
    const route = (response) => new URL(response.url()).pathname === "/api/query";
    await page.goto(url);
    const launcher = page.locator("#queryLauncher");
    const chat = page.locator("#queryPanel");
    const input = page.locator("#queryInput");
    assert.equal(await chat.isVisible(), false);
    assert.equal(await launcher.isVisible(), true);
    await page.waitForFunction(() => document.querySelector("#queryLauncher img")?.naturalWidth > 0);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const robot = launcher.locator("img");
    const animation = (locator) => locator.evaluate((element) => getComputedStyle(element).animationName);
    assert.equal(await animation(robot), "query-robot-float");
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(await animation(robot), "none");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const mascot = await fetch(`${url}/assets/branding/vahan-query-bot.webp`);
    assert.equal(mascot.headers.get("content-type"), "image/webp");
    await launcher.click();
    assert.equal(await input.evaluate((element) => document.activeElement === element), true);
    await page.locator("#querySuggestions").waitFor({ state: "visible" });
    const minimize = page.getByRole("button", { name: "Minimize chat" });
    const style = await minimize.evaluate((element) => {
      const css = getComputedStyle(element);
      return [css.borderTopWidth, css.backgroundColor];
    });
    assert.deepEqual(style, ["0px", "rgba(0, 0, 0, 0)"]);
    const bounds = await chat.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= 390 && bounds.y + bounds.height <= 800);
    await input.fill("draft");
    await input.press("Escape");
    assert.equal(await chat.isVisible(), false);
    assert.equal(await launcher.evaluate((element) => document.activeElement === element), true);
    await launcher.click();
    assert.equal(await input.inputValue(), "draft");

    async function ask(text) {
      await page.locator("#queryInput").fill(text);
      const response = page.waitForResponse(route);
      await page.locator("#submitBtn").click();
      return response;
    }
    const chatState = (state) => page.waitForFunction((value) => document.querySelector("#queryChatStatus")?.dataset.state === value, state);
    await chatState("idle");
    let releaseQuery;
    const gate = new Promise((resolve) => { releaseQuery = resolve; });
    const delayQuery = async (route) => { await gate; await route.continue(); };
    await page.route("**/api/query", delayQuery, { times: 1 });
    const pendingTypo = ask("4w reg in noda in 2026");
    try {
      await chatState("thinking");
      assert.equal(await animation(chat.locator(".query-chat-header img")), "query-robot-float");
    } finally { releaseQuery(); }
    const typo = await pendingTypo;
    await chatState("clarify");
    const userMessage = chat.locator(".query-chat-message.is-user").last();
    const botMessage = chat.locator(".query-chat-message").first();
    assert.equal(await userMessage.locator(".query-chat-speaker").innerText(), "You");
    assert.equal(await botMessage.locator(".query-chat-speaker").innerText(), "Vahan");
    const color = (message) => message.evaluate((element) => getComputedStyle(element).backgroundColor);
    assert.notEqual(await color(userMessage), await color(botMessage));
    const userPosition = await userMessage.boundingBox();
    const botPosition = await botMessage.boundingBox();
    assert.ok(userPosition.x > botPosition.x);
    assert.equal(typo.status(), 422);
    const panel = page.locator("#queryClarification");
    const noida = panel.getByRole("button", { name: /Noida - UP16/ });
    await noida.waitFor();
    assert.match(await panel.innerText(), /Which RTO did you mean/);
    await panel.getByRole("button", { name: /Doda/i }).waitFor();
    await page.locator("#minimizeQuery").click();
    assert.equal(await chat.isVisible(), false);
    await launcher.click();
    assert.equal(await noida.isVisible(), true);
    const next = page.waitForResponse(route);
    await noida.click();
    const answer = await next;
    assert.equal(answer.status(), 200);
    const body = await answer.json();
    assert.equal(body.filters.rto, "Noida - UP16");
    assert.deepEqual([body.filters.from, body.filters.to], ["2026-01", "2026-11"]);
    await panel.waitFor({ state: "hidden" });
    assert.match(await page.locator("#scopeSummary").innerText(), /Noida/i);
    await chatState(["missing", "fetch_failed"].includes(body.dataStatus) ? "unavailable" : body.dataStatus === "stale" ? "stale" : "answered");

    await chat.getByRole("button", { name: "View on dashboard" }).click();
    assert.equal(await chat.isVisible(), false);
    assert.equal(await page.locator("#answerHeading").evaluate((element) => document.activeElement === element), true);
    await launcher.click();
    assert.match(await page.locator("#queryChatLog").innerText(), /Dashboard updated for Noida/);
    const response = await ask("Two-wheeler registrations in Mumbai RTO in October 2026");
    assert.equal(response.status(), 422);
    await panel.getByRole("button", { name: /Mumbai.*central/i }).waitFor();
    assert.ok((await panel.getByRole("button").count()) >= 3);
    const mixed = await ask("petrrooll 4w reg in noda in Jan 2026");
    assert.equal(mixed.status(), 422);
    assert.ok((await mixed.json()).rtoRepairId);
    await panel.getByRole("button", { name: "Other", exact: true }).click();
    await panel.getByLabel("Enter the RTO you meant").fill("UP16");
    const repairedResponse = page.waitForResponse(route);
    await panel.getByRole("button", { name: "Confirm RTO" }).click();
    const repaired = await repairedResponse;
    assert.equal(repaired.status(), 200);
    const repairedFilters = (await repaired.json()).filters;
    assert.equal(repairedFilters.rto, "Noida - UP16");
    assert.deepEqual(repairedFilters.selectedFuelTypes, ["PETROL"]);
    assert.deepEqual([repairedFilters.from, repairedFilters.to], ["2026-01", "2026-01"]);
    await panel.waitFor({ state: "hidden" });
    const monthResponse = await ask("Vehicle registrations in Karnataka in Febuary 2026");
    assert.equal(monthResponse.status(), 200);
    const month = (await monthResponse.json()).filters;
    assert.deepEqual([month.state, month.from, month.to, month.correctedByAi], ["Karnataka", "2026-02", "2026-02", true]);
    await panel.waitFor({ state: "hidden" });
    await page.waitForFunction(() => /Karnataka/.test(document.querySelector("#scopeSummary")?.textContent ?? ""));
    const subjectResponse = await ask("Show me the registraton count for Kerala in July 2026");
    assert.equal(subjectResponse.status(), 200);
    const subject = (await subjectResponse.json()).filters;
    assert.deepEqual([subject.state, subject.from, subject.to, subject.correctedByAi], ["Kerala", "2026-07", "2026-07", true]);
    await page.waitForFunction(() => /Kerala/.test(document.querySelector("#scopeSummary")?.textContent ?? ""));
    const stateResponse = await ask("Vehicle registrations in Delih in September 2026");
    assert.equal(stateResponse.status(), 200);
    const stateOnly = (await stateResponse.json()).filters;
    assert.deepEqual([stateOnly.state, stateOnly.rto, stateOnly.from, stateOnly.to], ["Delhi", null, "2026-09", "2026-09"]);
    await page.waitForFunction(() => /Delhi.*All RTOs/.test(document.querySelector("#scopeSummary")?.textContent ?? ""));
    for (const [typoState, state, month, iso] of [
      ["Utar Pradesh", "Uttar Pradesh", "June", "2026-06"],
      ["Taml Nadu", "Tamil Nadu", "May", "2026-05"],
    ]) {
      const response = await ask(`Vehicle registrations in ${typoState} in ${month} 2026`);
      assert.equal(response.status(), 200);
      const scope = (await response.json()).filters;
      assert.deepEqual([scope.state, scope.rto, scope.from, scope.to], [state, null, iso, iso]);
      await page.waitForFunction((name) => document.querySelector("#scopeSummary")?.textContent?.includes(name), state);
    }
    for (const [query, state, office, month] of [
      ["Four weeler registrations in Noida in January 2026", "Uttar Pradesh", "Noida - UP16", "2026-01"],
      ["Three wheeeler registrations in Gujarat in September 2026", "Gujarat", null, "2026-09"],
    ]) {
      const response = await ask(query);
      assert.equal(response.status(), 200);
      const scope = (await response.json()).filters;
      assert.deepEqual([scope.state, scope.rto, scope.from, scope.to], [state, office, month, month]);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    const desktop = await chat.boundingBox();
    assert.ok(desktop.width >= 460 && desktop.x >= 0 && desktop.x + desktop.width <= 1440);
    assert.ok(1440 - (desktop.x + desktop.width) < 30);
    const signedIn = await browser.newPage();
    await signedIn.route("**/api/me", (route) => route.fulfill({ json: { authenticated: true, user: { name: "Test user" } } }));
    await signedIn.goto(url, { waitUntil: "networkidle" });
    await signedIn.locator("#queryLauncher").press("Enter");
    assert.equal(await signedIn.locator("#queryPanel").isVisible(), true);
    assert.equal(await signedIn.locator("#querySuggestions").isVisible(), false);
    const signedInMinimize = signedIn.getByRole("button", { name: "Minimize chat" });
    await signedInMinimize.focus();
    assert.equal(await signedInMinimize.evaluate((element) => element.matches(":focus-visible")), true);
    await signedInMinimize.press("Enter");
    assert.equal(await signedIn.locator("#queryPanel").isVisible(), false);
    await signedIn.close();
    console.log("Chromium desktop and mobile: animation, reduced motion, keyboard minimize, guest-only suggestions, and RTO flow passed.");
  }
} finally {
  await browser?.close();
  server.kill();
}
