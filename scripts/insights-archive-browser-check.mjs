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
 await page.goto(origin+"/insights.html");const picker=page.getByLabel("Monthly edition");
 await picker.waitFor();assert.equal(await picker.inputValue(),"/insights.html");assert.match(await page.locator("main").innerText(),/42,05,593/);
 await picker.selectOption("/insights-2026-10.html");await page.waitForURL("**/insights-2026-10.html");await picker.waitFor();
 assert.match(await page.locator("main").innerText(),/Oct 2026 · VAHAN data draft/);assert.equal(await picker.inputValue(),"/insights-2026-10.html");
 assert.equal(await page.getByRole("link",{name:"Insights",exact:true}).getAttribute("aria-current"),"page");
 await page.locator("#ev [data-ev-mode=pie]").click();await page.locator("#ev-group-more").click();assert.equal(await page.locator("#ev-group-dialog .ev-group-row").count(),11);await page.keyboard.press("Escape");
 await page.setViewportSize({width:390,height:844});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 await picker.selectOption("/insights.html");await page.waitForURL("**/insights.html");await picker.waitFor();assert.match(await page.locator("main").innerText(),/42,05,593/);
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 console.log("Archive browser: November → October draft → November, mobile, national values preserved and no external calls.");
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));await fs.rm(temp,{recursive:true,force:true})}
