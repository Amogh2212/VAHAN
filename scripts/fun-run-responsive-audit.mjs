// Offline smoke audit: report overflow, horizontal scroll, and visible interactive controls.
// The fixture server makes no production calls; browser network is limited to loopback.
import {chromium} from 'playwright';
import {createFixtureServer} from './fixtures/e-dashboard.mjs';
import fs from 'node:fs/promises';
const map=process.env.VAHAN_TEST_REVIEW_MAP?JSON.parse(await fs.readFile(process.env.VAHAN_TEST_REVIEW_MAP,'utf8')):null;
const server=createFixtureServer({reviewMode:Boolean(map),reviewMapData:map});
const paths=['/','/compare.html','/map.html','/rto-reports.html','/insights.html','/insights-2026-10.html','/data-health.html','/account.html','/rto-trends.html','/rto-insights.html'];
const widths=[320,360,390,760,1280];
let browser;
const report=[];
try{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
 for(const width of widths){
  const page=await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce'});
  await page.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  let errors=[];page.on('pageerror',e=>errors.push(e.message));
  for(const path of paths){
   errors=[];await page.goto(base+path,{waitUntil:'domcontentloaded'});await page.waitForTimeout(200);
   const sample=await page.evaluate(()=>{
    const root=document.documentElement,vw=root.clientWidth;
    const off=[...document.querySelectorAll('body *')].flatMap(e=>{
     if(!(e instanceof HTMLElement)||e.closest('[hidden],script,style,dialog:not([open])')||e.closest('details:not([open])')&&!e.closest('summary'))return [];
     const c=getComputedStyle(e),r=e.getBoundingClientRect();
     if(c.display==='none'||c.visibility==='hidden'||!r.width||!r.height)return [];
     if(r.right<=vw+2&&r.left>=-2)return [];
     // A scroll region intentionally clips its descendants.
     let p=e.parentElement;
     while(p&&p!==document.body){if(['auto','scroll','hidden','clip'].includes(getComputedStyle(p).overflowX)&&p.clientWidth>0)return [];p=p.parentElement;}
     return [{tag:e.tagName,id:e.id||undefined,cls:typeof e.className==='string'?e.className.slice(0,70):'',x:Math.round(r.x),right:Math.round(r.right),width:Math.round(r.width),text:e.innerText?.trim().replace(/\s+/g,' ').slice(0,65)}];
    }).slice(0,18);
    return {viewport:vw,scrollWidth:root.scrollWidth,bodyScroll:document.body.scrollWidth,off};
   });
   report.push({width,path,...sample,errors});
  }
  await page.close();
 }
 console.log(JSON.stringify(report,null,2));
 if(report.some(x=>x.scrollWidth>x.viewport+2||x.errors.length))process.exitCode=1;
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
