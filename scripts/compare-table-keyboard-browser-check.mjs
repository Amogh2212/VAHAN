import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createFixtureServer } from "./fixtures/e-dashboard.mjs";
import { comparisonQuery, comparisonPriorQuery } from "./fixtures/dashboard-comparison-data.mjs";

const server = createFixtureServer();
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const base = "http://127.0.0.1:" + server.address().port;
let browser;
try {
  browser = await chromium.launch({ headless: true, executablePath: process.env.VAHAN_TEST_CHROMIUM });
  const page = await browser.newPage({ viewport: { width: 390, height: 850 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(10_000);
  await page.route("**/*", route => route.request().url().startsWith(base) ? route.continue() : route.abort());
  await page.goto(base + "/compare.html");
  await page.locator("#leftQuery").fill(comparisonQuery);
  await page.locator("#rightQuery").fill(comparisonPriorQuery);
  await page.getByRole("button", { name: "Compare", exact: true }).press("Enter");
  const region = name => page.getByRole("region", { name, exact: true });
  assert.equal(await region("Scroll vehicle breakdown").count(), 0);
  assert.equal(await region("Scroll maker comparison").count(), 0);
  await page.getByRole("button", { name: "Load vehicle breakdown" }).press("Enter");
  await region("Scroll vehicle breakdown").waitFor();
  await page.getByRole("button", { name: /^A: 2024-02; B: 2023-02/ }).press("Enter");
  await page.getByRole("button", { name: "Load monthly breakdown" }).press("Enter");
  await region("Scroll monthly vehicle breakdown").waitFor();
  await page.getByText("Fuel mix comparison", { exact: true }).press("Enter");
  await page.getByText("Monthly values", { exact: true }).press("Enter");

  async function assertScroll(name) {
    const scroller = region(name);
    assert.equal(await scroller.getAttribute("tabindex"), "0");
    assert.equal(await scroller.evaluate(el => el.scrollWidth > el.clientWidth), true, name + " must overflow in this case");
    await scroller.focus();
    await page.keyboard.press("ArrowRight");
    await page.waitForFunction(label => document.querySelector('[aria-label="' + label + '"]').scrollLeft > 0, name);
    assert.equal(await scroller.evaluate(el => el.matches(":focus-visible")), true);
  }
  for (const name of ["Scroll EV share breakdown", "Scroll monthly vehicle breakdown", "Scroll vehicle breakdown", "Scroll fuel mix"]) {
    await assertScroll(name);
  }

  await page.getByText("Monthly values", { exact: true }).focus();
  await page.keyboard.press("Tab");
  assert.equal(await region("Scroll monthly values").evaluate(el => el === document.activeElement), true);

  await page.getByRole("searchbox", { name: "Maker name" }).fill("BMW");
  await page.getByRole("button", { name: "Search makers" }).press("Enter");
  await page.getByRole("button", { name: "Add maker" }).press("Enter");
  await page.getByRole("status").filter({ hasText: "Updated BMW INDIA PVT LTD." }).waitFor();
  assert.equal(await region("Scroll maker comparison").getAttribute("tabindex"), "0");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  if (process.env.VAHAN_TEST_AXE) {
    await page.addScriptTag({ path: process.env.VAHAN_TEST_AXE });
    for (const width of [390,1280]) {
      await page.setViewportSize({ width, height: 850 });
      const violations = await page.evaluate(async () => (await window.axe.run({
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] },
      })).violations.map(({id,nodes}) => ({ id, targets: nodes.map(node => node.target) })));
      assert.deepEqual(violations, [], `Accessibility findings at ${width}px`);
    }
    console.log("Expanded Compare accessibility scan passed at mobile and desktop widths.");
  }
  console.log("Compare table keyboard checks passed: named tab stops, arrow-key scrolling, focus visibility, and hidden tables skipped.");
} finally {
  if (browser) await browser.close();
  await new Promise(resolve => server.close(resolve));
}
