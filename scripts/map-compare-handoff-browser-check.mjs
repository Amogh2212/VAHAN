import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createFixtureServer } from "./fixtures/e-dashboard.mjs";

const server = createFixtureServer();
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const base = "http://127.0.0.1:" + server.address().port;
let browser;
try {
  browser = await chromium.launch({ headless: true, executablePath: process.env.VAHAN_TEST_CHROMIUM });
  const page = await browser.newPage({ viewport: { width: 960, height: 800 } });
  page.setDefaultTimeout(8000);
  await page.route("**/*", route => route.request().url().startsWith(base) ? route.continue() : route.abort());
  const requests = [];
  page.on("request", req => {
    if (req.url() === base + "/api/query" && req.method() === "POST") requests.push(req.postDataJSON());
  });

  // Exercise the Map component's real DOM without depending on any live or saved Map rows.
  await page.goto(base + "/map-compare-handoff.js");
  await page.evaluate(() => {
    document.body.replaceChildren();
    const container = document.createElement("div");
    container.id = "testPins";
    document.body.append(container);
  });
  await page.addScriptTag({ url: base + "/map-compare-handoff.js" });
  const mapFilters = {
    metric: "ev_share", from: "2025-09", to: "2025-11",
    vehicleCategories: ["LIGHT MOTOR VEHICLE", "LIGHT PASSENGER VEHICLE"],
    vehicleClasses: ["MOTOR CAR"], norms: ["BHARAT STAGE VI"], vehicleSegment: "4w",
  };
  const render = (state, filters = mapFilters) => page.evaluate(({ state, filters }) =>
    window.VahanMapCompareHandoff.render(document.querySelector("#testPins"), state, filters), { state, filters });
  await render("Maharashtra");
  await page.getByRole("button", { name: "Pin Maharashtra for Compare" }).press("Enter");
  await render(null);
  await page.getByRole("button", { name: "Remove Maharashtra from Compare" }).waitFor();
  assert.equal(await page.getByRole("link", { name: "Open in Compare" }).count(), 0);
  await render("Karnataka");
  await page.getByRole("button", { name: "Pin Karnataka for Compare" }).press("Enter");
  const open = page.getByRole("link", { name: "Open in Compare" });
  await open.focus();
  const link = await open.getAttribute("href");
  const query = new URL(link, base).searchParams;
  assert.equal(query.get("a"), "Maharashtra");
  assert.equal(query.get("b"), "Karnataka");
  assert.deepEqual(query.getAll("category"), mapFilters.vehicleCategories);
  assert.deepEqual(query.getAll("class"), mapFilters.vehicleClasses);
  assert.deepEqual(query.getAll("norm"), mapFilters.norms);
  await render("Karnataka", { ...mapFilters, from: "2025-10" });
  assert.equal(await open.count(), 0);
  await render("Delhi", { ...mapFilters, rto: "DL01" });
  assert.equal(await page.getByRole("button", { name: "Pin Delhi for Compare" }).count(), 0);
  assert.equal(requests.length, 0);

  await page.goto(base + link);
  assert.equal(await page.getByRole("button", { name: "By location" }).getAttribute("aria-pressed"), "true");
  await page.getByText("States and filters are set from the map. Press Compare to run.").waitFor();
  assert.match(await page.locator("#leftQuery").inputValue(), /Maharashtra.*2025-09.*2025-11.*LIGHT MOTOR VEHICLE.*LIGHT PASSENGER VEHICLE/);
  assert.match(await page.locator("#rightQuery").inputValue(), /Karnataka.*2025-09.*2025-11.*LIGHT MOTOR VEHICLE.*LIGHT PASSENGER VEHICLE/);
  await page.getByRole("button", { name: "Swap A and B" }).press("Enter");
  await page.getByText("States swapped. Press Compare to run.").waitFor();
  assert.equal(requests.length, 0);
  await page.getByRole("button", { name: "Compare", exact: true }).press("Enter");
  await page.waitForFunction(() => document.querySelector("#compareBtn").textContent === "Compare");
  assert.equal(requests.length, 2);
  const scopes = requests.map(req => req.filters).sort((a, b) => a.state.localeCompare(b.state));
  assert.deepEqual(scopes.map(scope => scope.state), ["Karnataka", "Maharashtra"]);
  for (const scope of scopes) {
    assert.equal(scope.from, mapFilters.from);
    assert.equal(scope.to, mapFilters.to);
    assert.deepEqual(scope.selectedVehicleCategories, mapFilters.vehicleCategories);
    assert.deepEqual(scope.selectedVehicleClasses, mapFilters.vehicleClasses);
    assert.deepEqual(scope.selectedNorms, mapFilters.norms);
  }

  for (const invalid of [
    link + "&a=Delhi",
    link.replace("a=Maharashtra", "a=Karnataka"),
    link.replace("a=Maharashtra", "a=Nowhere"),
    link.replace("start=2025-09", "start=2025-12"),
    link + "&fuel=EV",
  ]) {
    await page.goto(base + invalid);
    await page.getByText("This map selection is unavailable. Edit both filters or return to the map.").waitFor();
    assert.equal(await page.getByRole("button", { name: "Compare", exact: true }).isEnabled(), false);
    assert.equal(requests.length, 2);
  }
  console.log("Map-to-Compare handoff: validated pins, exact structured context, no auto-run, and invalid links blocked.");
} finally {
  if (browser) await browser.close();
  await new Promise(resolve => server.close(resolve));
}
