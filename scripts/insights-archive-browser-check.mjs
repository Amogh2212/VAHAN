import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import {spawnSync} from "node:child_process";
import {chromium} from "playwright";
const temp=await fs.mkdtemp(path.join(os.tmpdir(),"insights-archive-check-")),root=path.join(temp,"preview");
const created=spawnSync(process.execPath,["scripts/insights-monthly-runner-check.mjs","--stage-fixture",root],{encoding:"utf8"});
assert.equal(created.status,0,created.stderr||created.stdout);
const server=http.createServer(async(req,res)=>{
 const u=new URL(req.url,"http://127.0.0.1"),file=path.resolve(root,"."+u.pathname);
 if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return}
 try{res.writeHead(200,{"content-type":({".html":"text/html",".js":"text/javascript",".json":"application/json",".css":"text/css",".svg":"image/svg+xml",".ttf":"font/ttf"})[path.extname(file)]??"application/octet-stream"}).end(await fs.readFile(file));}
 catch{res.end();}
});
let browser;
try{
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));const origin="http://127.0.0.1:"+server.address().port;
 browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
 const context=await browser.newContext({viewport:{width:1440,height:1000}}),external=[],errors=[];
 await context.route("**/*",route=>{if(route.request().url().startsWith(origin+"/"))return route.continue();external.push(route.request().url());return route.abort()});
 const page=await context.newPage();page.on("pageerror",e=>errors.push(e.message));
 const picker=page.getByRole("button",{name:/Browse reports/}),dialog=page.getByRole("dialog",{name:"Report archive"});
 const open=async()=>{await picker.click();await dialog.waitFor();assert.equal(await dialog.locator(".archive-month").count(),12);};
 await page.goto(origin+"/insights.html");await picker.waitFor();assert.match(await picker.innerText(),/November 2026/);assert.match(await page.locator("main").innerText(),/42,06,820/);
 await open();assert.equal(await dialog.locator(".is-available").count(),2);assert.equal(await dialog.locator(".is-unavailable a").count(),0);
 assert.equal(await dialog.locator(".is-current").getAttribute("aria-current"),"page");assert.match(await dialog.innerText(),/Latest edition/);
 await page.keyboard.press("Escape");assert(!(await dialog.isVisible()));assert(await picker.evaluate(e=>document.activeElement===e));
 await open();await dialog.getByRole("link",{name:/October Published/}).click();await page.waitForURL("**/insights-2026-10.html");await picker.waitFor();
 assert.match(await page.locator("main").innerText(),/Oct 2026 · Verified edition/);assert.match(await page.locator("main").innerText(),/32,16,113/);assert.match(await picker.innerText(),/October 2026/);
 assert.equal(await page.getByRole("link",{name:"Insights",exact:true}).getAttribute("aria-current"),"page");
 await page.locator("#ev [data-ev-mode=pie]").click();await page.locator("#ev-group-more").click();assert.equal(await page.locator("#ev-group-dialog .ev-group-row").count(),11);await page.keyboard.press("Escape");
 for(const width of [390,320]){await page.setViewportSize({width,height:844});await open();assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert(await dialog.evaluate(e=>e.getBoundingClientRect().width<=innerWidth&&e.scrollWidth<=e.clientWidth+1));await dialog.getByLabel("Report year").selectOption("2025");assert.equal(await dialog.locator(".is-available").count(),1);assert.match(await dialog.innerText(),/October\s+Preview/);await dialog.getByRole("button",{name:"Close report archive"}).click();}
 await open();await dialog.getByLabel("Report year").selectOption("2025");await dialog.getByRole("link",{name:/October\s+Preview/}).click();await page.waitForURL("**/insights-2025-10.html");await picker.waitFor();assert.match(await page.locator("main").innerText(),/Oct 2025 · VAHAN data draft/);
 await open();await dialog.getByLabel("Report year").selectOption("2026");await dialog.getByRole("link",{name:/November Latest edition/}).click();await page.waitForURL("**/insights.html");await picker.waitFor();assert.match(await page.locator("main").innerText(),/42,06,820/);
 await open();await dialog.locator(".is-current").click();assert(!(await dialog.isVisible()));
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 console.log("Archive browser: November ↔ October published, private prior-year fixture, mobile 320/390, focus and reset, no external calls.");
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));await fs.rm(temp,{recursive:true,force:true})}

