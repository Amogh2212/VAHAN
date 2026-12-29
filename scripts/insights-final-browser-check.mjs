import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import {spawnSync} from "node:child_process";
import {chromium} from "playwright";
const temp=await fs.mkdtemp(path.join(os.tmpdir(),"insights-browser-check-"));
const fixture=path.join(temp,"fixture.html"),root=path.resolve("public");
const created=spawnSync(process.execPath,["scripts/insights-official-direct-check.mjs","--write-fixture",fixture],{encoding:"utf8"});
assert.equal(created.status,0,created.stderr||created.stdout);
let preview=false,browser;
const server=http.createServer(async(req,res)=>{
 const u=new URL(req.url,"http://127.0.0.1");
 if(u.pathname==="/"){
  res.writeHead(200,{"content-type":"text/html"}).end('<html><header id="systemHeader"></header><script src="/system.js"></script></html>');return;
 }
 const file=u.pathname==="/insights.html"&&preview?fixture:path.resolve(root,"."+u.pathname);
 if(file!==fixture&&!file.startsWith(root+path.sep)){res.writeHead(403).end();return;}
 try{const data=await fs.readFile(file);res.writeHead(200,{"content-type":({".html":"text/html",".js":"text/javascript",".css":"text/css",".svg":"image/svg+xml",".ttf":"font/ttf"})[path.extname(file)]??"application/octet-stream"}).end(data);}
 catch{res.writeHead(404).end();}
});
try{
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));const base="http://127.0.0.1:"+server.address().port;
 browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
 const context=await browser.newContext({viewport:{width:1440,height:1000}}),network=[],errors=[];
 await context.route("**/*",route=>{if(route.request().url().startsWith(base+"/"))return route.continue();network.push(route.request().url());return route.abort();});
 const page=await context.newPage();page.on("pageerror",e=>errors.push(e.message));
 await page.goto(base+"/");assert.equal(await page.getByRole("link",{name:"Insights",exact:true}).count(),1);await page.getByRole("link",{name:"Insights",exact:true}).click();
 assert.equal(new URL(page.url()).pathname,"/insights.html");
 const article=await page.locator("main").innerText();assert.match(article,/Nov 2026 · Verified edition/);assert.match(article,/42,06,971/);assert.match(article,/3,48,333/);assert.match(article,/separate saved snapshot of 42,06,971/);assert.match(article,/26.44L/);assert.doesNotMatch(article,/SIMULATED DATA|Draft only|VAHAN data draft|not been published yet/);
 assert.equal(await page.locator(".plot-group button.bar").count(),6);
 await page.locator(".plot-group button.bar").last().click();assert.equal(await page.locator(".hero-chart").getAttribute("data-active-series"),"two");await page.keyboard.press("Escape");
 await page.locator("#segments [data-category-view=pie]").click();assert.equal(await page.locator("#segments .pie-legend strong").count(),5);
 await page.locator("#ev [data-ev-mode=pie]").click();await page.locator("#ev-group-more").click();assert.equal(await page.locator("#ev-group-dialog .ev-group-row").count(),11);
 await page.locator("#ev-group-dialog .ev-group-row").filter({hasText:"Three Wheeler"}).click();assert.equal(await page.locator("#ev-group-dialog .chart-row").count(),6);await page.keyboard.press("Escape");
 await page.locator("#growth-group-more").click();assert.equal(await page.locator("#growth-group-dialog .growth-group-row").count(),11);await page.keyboard.press("Escape");
 await page.locator("#regional [data-category-view=movers]").click();await page.locator("label[for=mover-loss]").click();assert.equal(await page.locator(".mover-ranks.loss .state-rank-row").count(),5);
 await page.locator("#regional [data-category-view=ev]").click();assert(await page.locator("#regional [data-category-panel=ev]").isVisible());
 await page.locator("#makers [data-category-view=pie]").click();assert.equal(await page.locator("#combined-maker-legend button").count(),7);
 await page.locator("#makers [data-maker-year='2025']").click();await page.locator("#combined-maker-legend button").first().click();assert(await page.locator("#maker-mix-dialog").isVisible());assert(await page.locator("#maker-mix-list .fuel-row").count()>0);await page.keyboard.press("Escape");
 assert.equal(await page.locator("#sources details").evaluate(el=>el.open),false);
 await page.locator("#sources summary").click();assert.match(await page.locator("#sources").innerText(),/2026-12-28T18:12:17.515Z/);assert.match(await page.locator("#sources").innerText(),/2026-12-28T18:12:22.189Z/);
 await page.setViewportSize({width:390,height:844});await page.reload();assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 await page.setViewportSize({width:1440,height:1000});

 assert.equal((await context.request.get(base+"/insights-generated.html")).status(),404);assert.equal((await context.request.get(base+"/insights.js")).status(),404);
 preview=true;await page.goto(base+"/insights.html");assert.match(await page.locator("main").innerText(),/SIMULATED DATA/);
 assert.equal(await page.locator(".plot-group button.bar").count(),6);
 await page.locator(".plot-group button.bar").first().click();assert.equal(await page.locator(".hero-chart").getAttribute("data-active-series"),"total");await page.keyboard.press("Escape");assert.equal(await page.locator(".hero-chart").getAttribute("data-active-series"),"");
 await page.locator("#segments [data-category-view=pie]").click();assert(await page.locator("#segments .category-pie").isVisible());assert.equal(await page.locator("#segments .pie-legend strong").count(),5);
 await page.locator("#ev [data-ev-mode=pie]").click();assert.equal(await page.locator("#ev .ev-group-tile").count(),4);
 await page.locator("#ev-group-more").click();assert.equal(await page.locator("#ev-group-dialog .ev-group-row").count(),11);
 await page.locator("#ev-group-dialog .ev-group-row").filter({hasText:"Trailer"}).click();assert.equal(await page.locator("#ev-group-dialog .chart-row").count(),6);await page.keyboard.press("Escape");
 await page.locator("#growth-group-more").click();assert.equal(await page.locator("#growth-group-dialog .growth-group-row").count(),11);await page.keyboard.press("Escape");
 await page.locator("#regional [data-category-view=movers]").click();assert(await page.locator("#regional [data-category-panel=movers]").isVisible());
 assert.equal(await page.locator("#combined-maker-rows button").count(),6);await page.locator("#makers [data-category-view=pie]").click();assert.equal(await page.locator("#combined-maker-legend button").count(),7);
 await page.locator("#makers [data-maker-year='2039']").click();await page.locator("#combined-maker-legend button").first().click();assert(await page.locator("#maker-mix-dialog").isVisible());assert(await page.locator("#maker-mix-list .fuel-row").count()>0);await page.keyboard.press("Escape");
 assert.equal(await page.locator("#sources details").evaluate(el=>el.open),false);
 await page.setViewportSize({width:390,height:844});await page.reload();assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 assert.deepEqual(errors,[]);assert.deepEqual(network,[]);
 console.log("Final browser checks passed: verified public article and navigation, private fixture, all chart interactions, maker year/detail, mobile, no external requests or page errors.");
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));await fs.rm(temp,{recursive:true,force:true});}

