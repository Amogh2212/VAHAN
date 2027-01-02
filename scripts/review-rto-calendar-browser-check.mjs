import assert from "node:assert/strict";
import {chromium} from "playwright";
import {createFixtureServer} from "./fixtures/e-dashboard.mjs";
const server=createFixtureServer({reviewMode:true,reviewRevision:"b".repeat(40)});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const base="http://127.0.0.1:"+server.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
try{
 const page=await browser.newPage({viewport:{width:1360,height:900}}),external=[],mutations=[],errors=[];
 page.on("pageerror",e=>errors.push(e.message));
 await page.route("**/*",route=>{
  const req=route.request(),u=new URL(req.url());
  if(u.origin!==base){external.push(u.origin);return route.abort();}
  if(req.method()!=="GET")mutations.push(req.method()+" "+u.pathname);
  return route.continue();
 });
 const direct=await fetch(base+"/api/rto-reports/batches").then(r=>r.json());
 assert.deepEqual(direct.batches,[]);
 await page.goto(base+"/__review-guide");
 await page.getByRole("link",{name:"Try simulated monthly calendar"}).click();
 await page.getByRole("region",{name:"Synthetic RTO calendar demonstration"}).waitFor();
 await page.getByRole("heading",{name:"Fictional RTO · simulation",exact:true}).waitFor();
 assert.equal(await page.getByRole("tab",{name:"Monthly",exact:true}).getAttribute("aria-selected"),"true");
 assert.match(await page.locator("#rtoReportDetail").innerText(),/260 registrations across 8 of 31 verified days/);
 assert.equal(await page.locator(".rto-evidence-day.available").count(),7);
 assert.equal(await page.locator(".rto-evidence-day.correction").count(),1);
 assert.equal(await page.locator(".rto-evidence-day.unavailable").count(),23);
 const wrap=page.getByRole('region',{name:'Daily registration evidence table'});await wrap.focus();assert.equal(await wrap.evaluate(e=>document.activeElement===e),true);
 await page.locator('button[data-period-day="2024-01-18"]').click();
 assert.match(await page.locator('tr[data-period-row="2024-01-18"]').innerText(),/0.*0.*0.*Verified/s);
 await page.getByText("View Daily registration trend",{exact:true}).click();
 const path=await page.locator(".rto-report-trend path.trend-ev").getAttribute("d");
 assert.ok((path.match(/M/g)??[]).length>=4);
 const series=page.locator('.rto-report-trend path.trend-ev');await series.focus();await page.keyboard.press('Enter');
 assert.equal(await page.locator('button[data-trend-focus=ev]').getAttribute('aria-pressed'),'true');
 assert.equal(await page.locator('button[data-trend-focus=ev]').evaluate(e=>document.activeElement===e),true);
 await page.getByRole('button',{name:'Show all',exact:true}).click();
 assert.equal(await page.locator('button[data-trend-focus=ev]').getAttribute('aria-pressed'),'false');
 assert.equal(await page.getByRole("link",{name:"CSV",exact:true}).isVisible(),false);
 await page.setViewportSize({width:390,height:844});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
 await page.goto(base+"/rto-reports.html");
 await page.locator("#rtoReportFetchCoverage").filter({hasText:"2 of 100"}).waitFor();
 assert.equal(await page.getByRole("region",{name:"Synthetic RTO calendar demonstration"}).count(),0);
 assert.deepEqual(external,[]);assert.deepEqual(mutations,[]);assert.deepEqual(errors,[]);
 console.log("Private RTO calendar demonstration: explicitly fictional 8/31 days, signed correction and numeric zero, missing days, gap trend, mobile, real captured readiness isolated and no writes.");
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
