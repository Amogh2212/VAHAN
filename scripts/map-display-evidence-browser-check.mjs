import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createMapFixtureServer } from "./fixtures/map-workspace.mjs";
const server=createMapFixtureServer();
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const base="http://127.0.0.1:"+server.address().port;
let browser;
try {
  browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
  const page=await browser.newPage({viewport:{width:1400,height:900}});
  const errors=[];page.on("pageerror",error=>errors.push(error.message));
  await page.route("**/*",async route=>{
    const url=new URL(route.request().url());
    if(!url.href.startsWith(base))return route.abort();
    if(url.pathname==="/api/map/summary"){
      const response=await route.fetch(),data=await response.json();
      const find=name=>data.states.find(row=>row.state===name);
      // Share is a derived quantity, never trust an injected display value.
      find("Delhi").evShare=.99;
      find("Kerala").evTotal=null;
      find("Karnataka").evTotal=-1;
      find("Maharashtra").evTotal=find("Maharashtra").total+1;
      data.states.push({...find("Gujarat")});
      return route.fulfill({response,json:data});
    }
    if(url.pathname==="/api/map/state/Delhi/rtos"){
      const response=await route.fetch(),data=await response.json();
      data.filters={...data.filters,from:"2025-01",to:"2025-01"};
      return route.fulfill({response,json:data});
    }
    return route.continue();
  });
  await page.goto(base+"/map.html?from=report-period&month=2025-12");
  await page.getByRole("button",{name:"Delhi: EV share 20%",exact:true}).waitFor();
  for(const state of ["Kerala","Karnataka","Maharashtra","Gujarat"])
    await page.getByRole("button",{name:state+": no data",exact:true}).waitFor();
  assert.match(await page.locator("#coverageText").textContent(),/5 \/ 36 states & UTs covered/);
  assert.match(await page.locator("#coverageText").textContent(),/Source coverage could not be fully verified/);
  const rankings=await page.locator(".map-rankings").textContent();
  assert.doesNotMatch(rankings,/Kerala|Karnataka|Maharashtra|Gujarat|99%/);
  await page.locator("#openMapStateTable").click();
  // Match the existing explorer's actual rows rather than the chart labels.
  await page.getByRole("dialog").waitFor();
  const delhi=page.locator("tr").filter({has:page.getByRole("button",{name:"Delhi",exact:true})});
  assert.match(await delhi.textContent(),/20%/);
  await page.keyboard.press("Escape");
  await page.getByRole("button",{name:"Delhi: EV share 20%",exact:true}).press("Enter");
  await page.getByText("Saved state detail does not match the selected state and filters.").waitFor();
  assert.deepEqual(errors,[]);
  console.log("Map display evidence: false share derived from counts, invalid and duplicate rows held, corrected coverage and mismatched detail rejected.");
} finally {await browser?.close();await new Promise(resolve=>server.close(resolve));}
