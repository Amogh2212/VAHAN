import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

class Element {
  constructor(tag, ownerDocument) { this.tag = tag; this.ownerDocument = ownerDocument; this.children = []; this.attributes = {}; }
  set textContent(value) { this.value = value; }
  get textContent() { return [this.value, ...this.children.map(child => child.textContent)].filter(value => value != null).join(" "); }
  append(child) { this.children.push(child); }
  replaceChildren() { this.children = []; }
  setAttribute(name, value) { this.attributes[name] = value; }
}
const doc = { createElement: tag => new Element(tag, doc) };
const panel = doc.createElement("section");
panel.id = "compareEv";
const window = {};
runInNewContext(readFileSync(new URL("../public/compare-ev.js", import.meta.url), "utf8"), { window });
const render = window.CompareEV.render;
const data = (ev, other, overrides = {}) => ({
  filters: { from:"2024-01", to:"2024-12" }, dataStatus: "complete", summary: { total: ev + other },
  fuelBreakdown: [{fuelType:"ELECTRIC(BOV)",count:ev},{fuelType:"PETROL",count:other}], ...overrides,
});
const byTag = (element, tag) => element.children.flatMap(child => [...(child.tag === tag ? [child] : []), ...byTag(child, tag)]);
const table = () => byTag(panel, "table")[0];
render(panel, null, null);
assert.equal(panel.hidden, true);
assert.equal(panel.children.length, 0);

render(panel, data(100,900), data(90,510));
assert.equal(panel.hidden, false);
assert.equal(panel.attributes["aria-labelledby"], "compareEvHeading");
assert.match(panel.textContent, /non-EV registrations fell faster, so EV share still rose/);
assert.match(panel.textContent, /EV share 10\.0% 15\.0% \+5\.0 pp/);
assert.match(panel.textContent, /Battery EV registrations 100 90 -10/);
assert.match(panel.textContent, /Non-EV registrations 900 510 -390/);
assert.equal(byTag(table(), "th")[0].scope, "col");
assert.equal(byTag(table(), "th")[4].scope, "row");

render(panel, data(100,900), data(110,1090));
assert.match(panel.textContent, /EV registrations grew, but non-EV registrations grew faster/);
assert.match(panel.textContent, /−0\.8 pp/);
render(panel, data(100,900), data(200,1800));
assert.match(panel.textContent, /same proportion/);
assert.match(panel.textContent, /EV share 10\.0% 10\.0% 0\.0 pp/);
render(panel, data(1000,9000), data(1001,9000));
assert.match(panel.textContent, /\+<0\.1 pp/);
render(panel, data(10,90), data(0,100,{fuelBreakdown:[{fuelType:"HYBRID",count:100}],filters:{from:"2025-01",to:"2025-11"}}));
assert.match(panel.textContent, /Battery EV registrations 10 0 -10/);
assert.match(panel.textContent, /periods differ in length/);
render(panel, data(100,900), data(100,900,{fuelBreakdown:[{fuelType:"PURE EV",count:40},{fuelType:" electric(bov) ",count:60},{fuelType:"HYBRID",count:900}]}));
assert.match(panel.textContent, /Battery EV registrations 100 100 0/);

for (const incompatible of [
  data(100,900,{dataStatus:"partial"}),
  data(100,900,{liveRefresh:{status:"pending"}}),
  data(100,900,{filters:{selectedFuelTypes:["PETROL"]}}),
  data(100,900,{filters:{excludedFuelTypes:["PETROL"]}}),
  data(100,900,{filters:{fuelSegment:"EV"}}),
  data(100,900,{filters:{ambiguousRtos:["A","B"]}}),
  data(100,900,{fuelBreakdown:[{fuelType:"ALL",count:1000}]}),
  data(100,900,{fuelBreakdown:[{fuelType:"PURE EV",count:150}]}),
  data(100,900,{fuelBreakdown:[{fuelType:"PURE EV",count:500},{fuelType:" pure ev ",count:500}]}),
  data(0,0),
]) {
  render(panel, data(100,900), incompatible);
  assert.match(panel.textContent, /verified fuel breakdowns/);
  assert.equal(table(), undefined);
}
assert.doesNotThrow(() => render(null, null, null));
console.log("EV comparison checks passed.");

if (process.argv.includes("--browser")) {
  const { chromium } = await import("playwright");
  const { createFixtureServer } = await import("./fixtures/e-dashboard.mjs");
  const { comparisonQuery, comparisonPriorQuery } = await import("./fixtures/dashboard-comparison-data.mjs");
  const server = createFixtureServer();
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  let browser;
  try {
    browser = await chromium.launch({ headless:true, executablePath:process.env.VAHAN_TEST_CHROMIUM });
    const page = await browser.newPage({ viewport:{ width:390,height:850 } });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => route.request().url().startsWith(base) ? route.continue() : route.abort());
    await page.goto(base + "/compare.html");
    await page.locator("#leftQuery").fill(comparisonQuery);
    await page.locator("#rightQuery").fill(comparisonPriorQuery);
    await page.locator("#compareBtn").click();
    const summary = page.getByRole("table", {name:"Battery-electric registration counts and share"});
    await summary.waitFor({state:"visible"});
    assert.match(await summary.getByRole("row",{name:/EV share/}).innerText(), /10\.0%.*6\.0%.*−4\.0 pp/s);
    assert.match(await summary.getByRole("row",{name:/Battery EV registrations/}).innerText(), /12,000.*6,000/s);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth),390);
    assert.deepEqual(errors, []);
    console.log("EV comparison verified through the mobile Compare page using fixture data.");
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
}
