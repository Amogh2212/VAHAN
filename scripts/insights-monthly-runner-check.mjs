import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import {spawnSync} from "node:child_process";
import path from "node:path";
import {GROUPS} from "../lib/insights-category-collector.mjs";
import {fuelBuckets,DETAIL_CATEGORIES} from "../lib/insights-official-direct.mjs";
import {lastClosedMonth,retryTransient,runMonthlyDraft,reviewGate} from "../lib/insights-monthly-runner.mjs";
import {writeNarrative,editionMonths} from "../lib/monthly-insights-pilot.mjs";

const now=new Date("2026-11-15T00:00:00Z"),month="2026-10",periods=editionMonths(month,now);
assert.equal(lastClosedMonth(new Date("2026-11-30T18:29:00Z")),"2026-10");
assert.equal(lastClosedMonth(new Date("2026-11-30T18:30:00Z")),"2026-11");
let attempts=0;assert.equal(await retryTransient(async()=>{if(++attempts===1)throw Error("HTTP 503");return 7},{wait:async()=>{}}),7);assert.equal(attempts,2);
attempts=0;await assert.rejects(retryTransient(async()=>{attempts++;throw Error("Bad reconciliation")},{wait:async()=>{}}),/reconciliation/);assert.equal(attempts,1);
const source="https://analytics.parivahan.gov.in/analytics/publicdashboard/vahan?lang=en",scope="India direct national, active compliant and active non-compliant";
const catalog=["ELECTRIC(BOV)","PURE EV","PETROL","DIESEL","CNG ONLY","PETROL/HYBRID","NOT APPLICABLE"].map(label=>({label,value:label,batteryElectric:/EV|BOV/.test(label)}));
const buckets=fuelBuckets(catalog),labels=Object.keys(buckets);
const groups=GROUPS.map(group=>({group,total:1000,ev:100,previous:800,previousMonth:900,fuelCoverageComplete:true,fuels:labels.map((label,i)=>({label,count:i===0?100:i===1?500:i===2?250:i===3?100:i===4?30:20,batteryElectric:i===0}))}));
const official={source,scope,period:month,periods,collectedAt:now.toISOString(),current:{total:11000,ev:1100,previousMonth:9900,previousMonthEV:990,previousYear:8800},groups,overlap:{currentSum:11000,priorSum:8800,currentUnion:11000,priorUnion:8800},topFourUnion:4000,history:[2025,2024,2023].map(y=>({from:y+"-10",to:y+"-11",totalFrom:8000,totalTo:8500,complete:true})),fuelCatalog:catalog,fuelBuckets:buckets,evFuelLabels:["ELECTRIC(BOV)","PURE EV"]};
const state=(p,total)=>({month:p,scope:"all",complete:true,available:36,expected:36,total:36*total,evTotal:36,rows:Array.from({length:36},(_,i)=>({state:"Fixture state "+i,total,evTotal:1})),readAt:now.toISOString()});
const snapshots={periods,snapshots:{[month+"/all"]:state(month,1000),[periods.previous+"/all"]:state(periods.previous,950)}};
const makers={source,scope,period:month,collectedAt:now.toISOString(),detailCategories:DETAIL_CATEGORIES,editions:[{period:month,total:11000},{period:periods.priorYear,total:8800}].map(e=>({...e,rows:Array.from({length:6},(_,i)=>({name:"Fixture maker "+i,total:100,complete:true,counts:[100,0,0,0,0]})),union:600}))};
const temp=await fs.mkdtemp(path.join(os.tmpdir(),"insights-month-test-")),dir=path.join(temp,"complete");
let calls=0;
const opts={now,month,dir,collectSnapshots:async()=>{calls++;return snapshots},collectOfficial:async()=>{calls++;return official},collectMakers:async()=>{calls++;return makers},narrate:e=>writeNarrative(e,{env:{}}),log:()=>{}};
try{
 const result=await runMonthlyDraft(opts);assert.equal(result.status,"ready-for-review");assert.equal(result.publishable,false);assert.equal(calls,3);
 assert.equal((await runMonthlyDraft({...opts,resume:true})).editionSha256,result.editionSha256);assert.equal(calls,3);
 assert.match(await fs.readFile(path.join(dir,"draft.html"),"utf8"),/Draft only/);
 if(process.argv[2]==="--stage-fixture"){
   const staged=spawnSync(process.execPath,["scripts/stage-insights-archive-preview.mjs",dir,process.argv[3]],{encoding:"utf8"});
   assert.equal(staged.status,0,staged.stderr||staged.stdout);
 }
 const bad=JSON.parse(await fs.readFile(path.join(dir,"edition.json"),"utf8"));bad.narrative.brief.text="invented claim";assert.equal(reviewGate(bad).status,"held-for-review");
 await assert.rejects(runMonthlyDraft({...opts,month:"2026-11",dir:path.join(temp,"open")}),/closed calendar month/);await assert.rejects(fs.access(path.join(temp,"open")),/ENOENT/);
 await assert.rejects(runMonthlyDraft({...opts,dir:path.resolve("public","unsafe-insights-run")}),/outside public/);
 const held=await runMonthlyDraft({...opts,dir:path.join(temp,"held"),collectMakers:async()=>{throw Error("HTTP 503")}});assert.equal(held.status,"held-for-review");assert(held.reasons.some(x=>x.includes("maker")));
 const broken=path.join(temp,"broken");let fetched=0;
 await assert.rejects(runMonthlyDraft({...opts,dir:broken,collectOfficial:async()=>{throw Error("HTTP 503")},collectSnapshots:async()=>{fetched++;return snapshots}}),/503/);
 assert.equal(fetched,1);await assert.rejects(fs.access(path.join(broken,"receipt.json")),/ENOENT/);
 const recovered=await runMonthlyDraft({...opts,dir:broken,resume:true,collectSnapshots:async()=>{throw Error("States must not be recollected")}});assert.equal(recovered.status,"ready-for-review");
 // Interrupted finalization resumes from the exact evidence and draft, no collection.
 await fs.unlink(path.join(broken,"receipt.json"));const repaired=await runMonthlyDraft({...opts,dir:broken,resume:true});assert.equal(repaired.editionSha256,recovered.editionSha256);
 await fs.appendFile(path.join(dir,"draft.html"),"tampered");await assert.rejects(runMonthlyDraft({...opts,resume:true}),/hash/);
 const manifest=JSON.parse(await fs.readFile("public/insights-editions.json","utf8"));assert.equal(manifest.preview,undefined);assert(manifest.editions.every(e=>e.status==="published"&&e.month!=="2026-10"));
 console.log("Monthly runner: IST rollover, transient-only retry, verified draft, held data, private paths, resume, immutable receipt and published-only archive passed.");
}finally{await fs.rm(temp,{recursive:true,force:true})}
