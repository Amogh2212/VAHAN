import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createFixtureServer } from "./fixtures/e-dashboard.mjs";
import { comparisonQuery, comparisonPriorQuery, comparisonPriorFixture } from "./fixtures/dashboard-comparison-data.mjs";

const server = createFixtureServer();
await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({headless:true, executablePath:process.env.VAHAN_TEST_CHROMIUM});
const page = await browser.newPage({viewport:{width:1280,height:920}});
page.setDefaultTimeout(10000);
const errors = [], requests = [];
page.on("pageerror", error => errors.push(error.message));
await page.route("**/*", route => route.request().url().startsWith(base) ? route.continue() : route.abort());
let forcedResponse = null, pending = null;
await page.route("**/api/compare/segment-drivers", async route => {
  const request = route.request().postDataJSON();
  requests.push(request);
  if (pending) { await pending; return route.abort().catch(() => {}); }
  const [a,b] = request.sides.map(side => side.total);
  await route.fulfill({json:forcedResponse ?? {status:"ready",basis:"fixture",rows:[
    {label:"2-wheelers",a:a-100,b:b-100},{label:"3-wheelers",a:100,b:100},
    {label:"4-wheelers (light)",a:0,b:0},{label:"Other",a:0,b:0},
  ]}});
});
await page.route("**/api/query", async route => {
  const query = route.request().postDataJSON().query;
  if (query !== "Noida short fixture" && query !== "Noida filtered fixture") return route.continue();
  const fixture = structuredClone(comparisonPriorFixture);
  if (query.includes("short")) {
    fixture.filters.to = "2023-01";
    fixture.trend = fixture.trend.slice(0,1);
    fixture.summary.total = fixture.trend[0].count;
  } else fixture.filters.selectedVehicleCategories = ["TWO WHEELER(NT)"];
  return route.fulfill({json:fixture});
});
const month = n => page.locator(".comparison-month").nth(n-1);
const panel = page.locator("#compareMonthZoom");
const load = panel.getByRole("button",{name:"Load monthly breakdown"});
const table = panel.getByRole("table",{name:"Selected month changes by vehicle segment"});
async function compare(right) {
  await page.locator("#leftQuery").fill(comparisonQuery);
  await page.locator("#rightQuery").fill(right);
  await page.getByRole("button",{name:"Compare",exact:true}).click();
  await page.getByText("1,20,000",{exact:true}).waitFor();
  await month(2).waitFor();
}
try {
  await page.goto(base+"/compare.html");
  await compare(comparisonPriorQuery);
  await month(1).hover();
  assert.equal(await panel.isVisible(), false);
  await month(1).press("Enter");
  assert.equal(await load.isVisible(), true);
  assert.equal(requests.length, 0);
  assert.match(await panel.innerText(), /A · Jan 2024: 10,000 · B · Jan 2023: 7,000 · Difference: -3,000/);
  await load.click();
  await table.waitFor();
  assert.deepEqual(requests[0].sides.map(s => [s.scope.state,s.scope.rto,s.scope.from,s.scope.to,s.total,s.trend]), [
    ["Uttar Pradesh","Noida - UP16","2024-01","2024-01",10000,[{month:"2024-01",count:10000}]],
    ["Uttar Pradesh","Noida - UP16","2023-01","2023-01",7000,[{month:"2023-01",count:7000}]],
  ]);
  assert.match(await table.locator("tfoot").innerText(), /10,000.*7,000.*-3,000/s);
  await page.getByRole("button",{name:"Line",exact:true}).click();
  assert.equal(await table.isVisible(), true);
  assert.equal(requests.length, 1);
  await month(2).press("Space");
  assert.equal(await table.isVisible(), false);
  let release;
  pending = new Promise(resolve => { release = resolve; });
  const started = page.waitForRequest(req => req.url().endsWith("/segment-drivers"));
  await load.click();
  await started;
  await month(3).press("Enter");
  release();
  pending = null;
  assert.equal(await table.isVisible(), false);
  assert.match(await panel.innerText(), /Mar 2024/);
  forcedResponse = {status:"ready",rows:[{label:"Unexpected",a:1,b:2}]};
  await load.click();
  await panel.getByText(/No saved segment breakdown/).waitFor();
  assert.equal(await table.isVisible(), false);
  await compare("Noida short fixture");
  assert.equal(await panel.isVisible(), false);
  await month(2).press("Enter");
  await panel.getByText(/needs counts from both sides/).waitFor();
  assert.equal(await load.isVisible(), false);
  await compare("Noida filtered fixture");
  await month(1).press("Enter");
  await panel.getByText(/without vehicle segment filters/).waitFor();
  assert.match(await panel.innerText(),/Jan 2023: 7,000/);
  assert.equal(await load.isVisible(), false);
  assert.equal(requests.length,3);
  await page.unroute("**/api/compare/segment-drivers");
  await compare(comparisonPriorQuery);
  await month(1).click();
  await load.click();
  await table.waitFor();
  assert.match(await table.locator("tfoot").innerText(), /10,000.*7,000.*-3,000/s);
  assert.match(await table.getByRole("row",{name:/4-wheelers/}).innerText(),/3,500.*1,400.*-2,100/s);
  assert.equal(await panel.getByText("Sample data",{exact:true}).isVisible(),true);
  assert.deepEqual(errors,[]);
  console.log("Compare month zoom browser checks passed (on demand, exact scope, keyboard, race, invalid split, unpaired, filtered).");
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
