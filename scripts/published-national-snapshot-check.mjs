import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {spawn,spawnSync} from "node:child_process";
import {createHash,randomBytes} from "node:crypto";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import {once} from "node:events";
import net from "node:net";
import {collectNationalEvidence,reconcileNationalEvidence,STATE_CODES} from "../lib/national-consistency.mjs";
import {GROUPS} from "../lib/insights-category-collector.mjs";
import {MAP_EV_FUELS,MAP_ALL_RTO} from "../lib/map-evidence.mjs";
import {verifiedCandidate,createPublishedBundle,validatePublishedBundle,projectPublishedRows,withoutPublishedMonths,publishedMonths,SNAPSHOT_STATES,NATIONAL,snapshotTotals,validateEntry,planSharedRevision,observedCandidateStatus} from "../lib/published-national-snapshot.mjs";
import {useSharedCandidate,verifySharedOfficial,verifyReviewedSharedEdition} from "../lib/insights-shared-snapshot.mjs";
import {buildEdition,writeNarrative,editionMonths} from "../lib/monthly-insights-pilot.mjs";
import {fuelBuckets,DETAIL_CATEGORIES} from "../lib/insights-official-direct.mjs";
import {runMonthlyDraft} from "../lib/insights-monthly-runner.mjs";
import {run as checkPages} from "./check-cross-page-consistency.mjs";
import {REGISTRATION_HEADERS} from "../lib/registrations.mjs";
const sha=s=>createHash("sha256").update(s).digest("hex");
let checks=0;
const check=(name,fn)=>{fn();checks++;console.log("PASS "+name)};
const select=(name,labels)=>'<select id="'+name+'"><option value="0">All</option>'+labels.map(([code,label])=>'<option value="'+code+'">'+label+'</option>').join("")+'</select>';
const catalog=select("vehicleCategoryGroup",GROUPS.map(g=>[g,g]))+select("vehicleFuel",[...MAP_EV_FUELS,"PETROL"].map(g=>[g,g]))+select("stateCode",STATE_CODES.map((code,i)=>[code,SNAPSHOT_STATES[i]]));
let tick=0;
const client={page:async()=>catalog,table:async params=>{
 const value=!params.vehicleFuels.length?1000:params.vehicleFuels.length===2?100:params.vehicleFuels[0]===MAP_EV_FUELS[0]?75:25;
 return ["Sep","Oct","Nov"].map((m,i)=>({yearAsString:"2026-"+m,registeredVehicleCount:value*(params.stateCode?1:36)*(i+1)}));
}};
const evidence=await collectNationalEvidence(["2026-09","2026-10","2026-11"],{client,includeStateComponents:true,now:()=>new Date(Date.UTC(2026,11,30,5,0,tick++))});
const entries=verifiedCandidate(evidence),selected=entries.slice(1);
const manifest={version:1,latest:"2026-11",editions:[{month:"2026-10",path:"/insights-2026-10.html",status:"published"},{month:"2026-11",path:"/insights.html",status:"published"}]};
const report=(entry,label)=>{const n=snapshotTotals(entry.rows.filter(r=>r.state===NATIONAL));return '<html><head><meta name="vahan-published-snapshot" content="'+sha(JSON.stringify(entry))+'"></head><body>'+label+' · Verified edition<p>National data last verified: 30 Dec 2026, 10:30 am IST</p><article class="hero">Monthly market brief · India Reported registrations<br><b>'+n.total+'</b> Battery-electric registrations<br><b>'+n.ev+'</b></article></body></html>'};
const html={"/insights-2026-10.html":report(selected[0],"Oct 2026"),"/insights.html":report(selected[1],"Nov 2026")};
const bundle=createPublishedBundle(selected,manifest,p=>html[p]);
for(const p of manifest.editions)p.snapshotId=bundle.editions.find(e=>e.month===p.month).id;
const published=validatePublishedBundle(bundle,manifest,p=>html[p]);
check("complete national and individually reconciled 36-state fuel components",()=>assert.equal(entries.length,3));
check("missing fuel observation fails instead of inventing zero",()=>{const e=structuredClone(evidence);delete e.states.DL["PURE EV"];assert.throws(()=>verifiedCandidate(e),/Incomplete state scopes/);});
const rewriteReceipt=(receipt,apply)=>{
 const body=JSON.parse(receipt.responseJson);apply(body);receipt.responseJson=JSON.stringify(body);receipt.responseHash=sha(receipt.responseJson);
};
const zeroFixture=()=>{
 const e=structuredClone(evidence),s=e.states.DL;
 // September BOV really absent. Direct union explicitly equals the
 // separately observed PURE EV count. Independent national components
 // and national union sum remove exactly 75.
 rewriteReceipt(s[MAP_EV_FUELS[0]],rows=>rows.shift());
 rewriteReceipt(s.ev,rows=>rows[0].registeredVehicleCount=25);
 for(const k of ["before","after"]){
  rewriteReceipt(e[k][MAP_EV_FUELS[0]],rows=>rows[0].registeredVehicleCount-=75);
  rewriteReceipt(e[k].ev,rows=>rows[0].registeredVehicleCount-=75);
 }
 return e;
};
check("sparse exact component recovered only by direct union and explicit other",()=>{
 const entries=verifiedCandidate(zeroFixture()),sept=entries[0];assert.equal(sept.zeroProofs.length,1);
 const row=sept.rows.find(r=>r.evidenceKind==="verified_zero_residual");assert.equal(row.vehicle_count,0);assert.equal(sept.zeroProofs[0].unionCount,25);
 assert.equal(sept.zeroProofs[0].otherCount,25);assert.equal(validateEntry(sept),sept);
});
check("missing positive or both missing components withheld",()=>{
 const e=structuredClone(evidence);rewriteReceipt(e.states.DL[MAP_EV_FUELS[0]],rows=>rows.shift());
 assert.throws(()=>verifiedCandidate(e),/without zero residual proof/);
 const both=zeroFixture();rewriteReceipt(both.states.DL[MAP_EV_FUELS[1]],rows=>rows.shift());
 assert.throws(()=>verifiedCandidate(both),/Both state EV components absent/);
});
check("missing union and incorrect scope cannot authorize residual zero",()=>{
 const e=zeroFixture();rewriteReceipt(e.states.DL.ev,rows=>rows.shift());assert.throws(()=>verifiedCandidate(e),/Missing requested monthly row/);
 const wrong=zeroFixture();wrong.states.DL[MAP_EV_FUELS[0]].query+="&wrong=yes";assert.throws(()=>verifiedCandidate(wrong),/Invalid receipt/);
});
check("malformed receipt cannot be mistaken for a missing monthly row",()=>{
 const e=zeroFixture();rewriteReceipt(e.states.DL[MAP_EV_FUELS[0]],rows=>rows.push({yearAsString:"2026-Sep",registeredVehicleCount:null}));assert.throws(()=>verifiedCandidate(e),/Malformed/);
});
check("national component proof must also reconcile",()=>{
 const e=zeroFixture();for(const k of ["before","after"]){rewriteReceipt(e[k][MAP_EV_FUELS[0]],rows=>rows[0].registeredVehicleCount++);rewriteReceipt(e[k][MAP_EV_FUELS[1]],rows=>rows[0].registeredVehicleCount--);}
 assert.throws(()=>verifiedCandidate(e),/State fuel component sum differs from national/);
});
check("missing component receipt outside the bracket is withheld",()=>{
 const e=zeroFixture();e.states.DL[MAP_EV_FUELS[0]].observedAt="2026-12-30T04:00:00Z";assert.throws(()=>verifiedCandidate(e),/not bracketed/);
});
check("derived row proof metadata cannot be deleted or misstate the residual",()=>{
 const e=verifiedCandidate(zeroFixture())[0];delete e.zeroProofs;assert.throws(()=>validateEntry(e),/zero proof/);
 const invalid=verifiedCandidate(zeroFixture())[0];invalid.zeroProofs[0].otherCount=24;assert.throws(()=>validateEntry(invalid),/Invalid verified zero proof/);
});
check("component total wrong fails even if EV union same",()=>{const e=structuredClone(evidence);const r=e.states.DL["PURE EV"];const x=JSON.parse(r.responseJson);x[0].registeredVehicleCount++;r.responseJson=JSON.stringify(x);r.responseHash=sha(r.responseJson);assert.throws(()=>verifiedCandidate(e),/State EV components differ/);});
check("one unpublished month cannot silently displace another",()=>assert.throws(()=>createPublishedBundle(entries.slice(2),manifest,p=>html[p]),/Every published edition/));
check("tampered snapshot row rejected",()=>{const b=structuredClone(bundle);b.editions[0].rows[0].vehicle_count++;assert.throws(()=>validatePublishedBundle(b,manifest,p=>html[p]));});
check("same counts with changed report text rejected by fingerprint",()=>assert.throws(()=>validatePublishedBundle(bundle,manifest,p=>html[p]+"changed"),/fingerprint/));
check("wrong snapshot marker rejected even if national counts match",()=>assert.throws(()=>validatePublishedBundle(bundle,manifest,p=>html[p].replace(/content="[a-f0-9]{64}"/,'content="wrong"')),/identifier/));
check("unchanged data does not require another report or change its ID",()=>{
 const newer=structuredClone(selected);for(const e of newer){e.verifiedFrom="2026-12-31T00:00:00Z";e.verifiedAt=e.verifiedFrom;for(const r of e.rows)r.scraped_at=e.verifiedFrom;}
 const plan=planSharedRevision(bundle,newer,manifest);
 assert.deepEqual(plan.draftMonths,[]);assert.deepEqual(plan.entries,selected);
});
check("October correction requires October and dependent November reports",()=>{
 const changed=structuredClone(selected[0]);changed.verifiedFrom="2026-12-31T00:00:00Z";changed.verifiedAt=changed.verifiedFrom;
 for(const r of changed.rows){r.scraped_at=changed.verifiedFrom;if(r.fuel_type==="ALL"&&(r.state===NATIONAL||r.state==="Delhi"))r.vehicle_count++;}
 assert.deepEqual(planSharedRevision(bundle,[changed],manifest).draftMonths,["2026-10","2026-11"]);
});
check("archive removal and stale correction both fail closed",()=>{
 assert.throws(()=>planSharedRevision(bundle,[],{...manifest,editions:manifest.editions.slice(1)}),/archive/);
 const changed=structuredClone(selected[0]);for(const r of changed.rows)if(r.fuel_type==="ALL"&&(r.state===NATIONAL||r.state==="Delhi"))r.vehicle_count++;
 assert.throws(()=>planSharedRevision(bundle,[changed],manifest),/older/);
});
const n={state:NATIONAL,from:"2026-10",to:"2026-11"};
const stale=selected.flatMap(e=>e.rows.map(r=>({...r,vehicle_count:r.vehicle_count+(r.fuel_type==="ALL"?567:5),scraped_at:"2026-12-31T04:00:00Z"})));
check("newer unreviewed raw data cannot replace approved national counts",()=>assert.equal(snapshotTotals(projectPublishedRows(published,stale,n)).total,180000));
check("EV distinct components remain exact",()=>assert.equal(snapshotTotals(projectPublishedRows(published,stale,{...n,fuelFilters:MAP_EV_FUELS})).ev,18000));
check("Map state totals reproduce same published national sums",()=>assert.deepEqual(snapshotTotals(projectPublishedRows(published,stale,{...n,state:null,metric:"ev_share"},{map:true})),{total:180000,ev:18000}));
check("2026-09 remains fresh outside reviewed range",()=>{const f={...n,from:"2026-09"};const raw=[...stale,...entries[0].rows.filter(r=>r.state===NATIONAL)];assert.equal(snapshotTotals(projectPublishedRows(published,raw,f)).total,216000);});
check("category, other fuel, excluded class, RTO and unresolved inputs are untouched",()=>{for(const f of [{vehicleCategories:["2W"]},{fuelFilters:["PETROL"]},{excludedVehicleClasses:["CAR"]},{rto:"NOIDA"},{ambiguousRtos:["A","B"]}])assert.equal(projectPublishedRows(published,stale,{...n,...f}),stale);});
check("skip pinned months only, retain ordinary background refresh",()=>assert.deepEqual(withoutPublishedMonths([{year:2026,months:[9,10,11,12],filters:n}],publishedMonths(published,{...n,from:"2026-09",to:"2026-12"})),[{year:2026,months:[9,12],filters:n}]));
check("state RTO drill-down preserves raw offices",()=>{const r={...stale[3],rto:"DL1",state:"Delhi"};const rows=projectPublishedRows(published,[r],{...n,state:"Delhi",metric:"ev_share"},{map:true,preserveRtos:true});assert.equal(rows.filter(x=>x.rto==="DL1").length,1);assert.equal(rows.filter(x=>x.rto===MAP_ALL_RTO).length,6);});
const saved=useSharedCandidate({periods:{current:"2026-11",previous:"2026-10",priorYear:"2025-11"},snapshots:{}},entries);
const official={current:{total:108000,ev:10800,previousMonth:72000,previousMonthEV:7200}};
check("raw drift classified separately from publication",()=>{const entry=published.get("2026-10"),old=entry.rows.filter(r=>r.state!==NATIONAL);assert.equal(observedCandidateStatus(entry,old).status,"candidate_unchanged");const bad=structuredClone(old);bad.pop();assert.equal(observedCandidateStatus(entry,bad).status,"candidate_incomplete");});
check("report uses same state cohort and both national months",()=>{verifySharedOfficial(saved,official);verifyReviewedSharedEdition(buildEdition(saved),entries);});
check("hold release if direct data changes mid-generation",()=>assert.throws(()=>verifySharedOfficial(saved,{current:{...official.current,total:108001}}),/changed since shared collection/));
check("hold report whose state rankings drifted",()=>{const b=buildEdition(saved);b.regional.leaders[0].total++;assert.throws(()=>verifyReviewedSharedEdition(b,entries),/rankings differ/);});
check("reject wrong country row or duplicate state scope",()=>{const e=structuredClone(selected[0]);e.rows[3].state="Fake";assert.throws(()=>validateEntry(e));});

// Exercise the actual HTTP routes in a throwaway application copy. Neither
// production DB nor source may be accessed; no source fetch is expected.
const tmp=await fs.mkdtemp(path.join(os.tmpdir(),"vahan-snapshot-http-"));
let proc,database,pool,closing=false;
try{
 const src=path.resolve(".");
 const reviews={};
 const now=new Date("2026-12-30T05:10:00Z");
 const source="https://analytics.parivahan.gov.in/analytics/publicdashboard/vahan?lang=en",scope="India direct national, active compliant and active non-compliant";
 const fuelCatalog=["ELECTRIC(BOV)","PURE EV","PETROL","DIESEL","CNG ONLY","PETROL/HYBRID","NOT APPLICABLE"].map(label=>({label,value:label,batteryElectric:/EV|BOV/.test(label)}));
 const buckets=fuelBuckets(fuelCatalog),labels=Object.keys(buckets);
 const split=(n,i)=>Math.floor(n/GROUPS.length)+(i<n%GROUPS.length?1:0);
 for(const p of manifest.editions){
   const periods=editionMonths(p.month,now);
   const n=snapshotTotals(entries.find(e=>e.month===p.month).rows.filter(r=>r.state===NATIONAL));
   const b=snapshotTotals(entries.find(e=>e.month===periods.previous).rows.filter(r=>r.state===NATIONAL));
   const prior=Math.floor(n.total*0.8);
   const groups=GROUPS.map((group,i)=>{const total=split(n.total,i),ev=split(n.ev,i);return {group,total,ev,previous:split(prior,i),previousMonth:split(b.total,i),fuelCoverageComplete:true,fuels:labels.map((label,j)=>({label,count:j===0?ev:j===1?total-ev:0,batteryElectric:j===0}))}});
   const official={source,scope,period:p.month,periods,collectedAt:now.toISOString(),current:{total:n.total,ev:n.ev,previousMonth:b.total,previousMonthEV:b.ev,previousYear:prior},groups,overlap:{currentSum:n.total,priorSum:prior,currentUnion:n.total,priorUnion:prior},topFourUnion:[...groups].sort((a,b)=>b.total-a.total).slice(0,4).reduce((sum,g)=>sum+g.total,0),history:[2025,2024,2023].map(y=>({from:y+"-"+p.month.slice(5),to:new Date(Date.UTC(y,+p.month.slice(5),1)).toISOString().slice(0,7),totalFrom:8000,totalTo:8500,complete:true})),fuelCatalog,fuelBuckets:buckets,evFuelLabels:MAP_EV_FUELS};
   const makers={source,scope,period:p.month,collectedAt:now.toISOString(),detailCategories:DETAIL_CATEGORIES,editions:[{period:p.month,total:n.total},{period:periods.priorYear,total:prior}].map(e=>({...e,rows:Array.from({length:6},(_,i)=>({name:"Fixture maker "+i,total:100,complete:true,counts:[100,0,0,0,0]})),union:600}))};
   const dir=path.join(tmp,"draft-"+p.month);
   const result=await runMonthlyDraft({month:p.month,dir,now,sharedCandidate:entries,collectSnapshots:async()=>({periods,snapshots:{}}),collectOfficial:async()=>official,collectMakers:async()=>makers,narrate:e=>writeNarrative(e,{env:{}}),log:()=>{}});
   assert.equal(result.status,"ready-for-review",JSON.stringify(result));
   reviews[p.month]={file:path.join(dir,"edition.json"),sha256:result.editionSha256};
 }
 const raw=path.join(tmp,"receipt.json"),manifestFile=path.join(tmp,"manifest.json"),reviewFile=path.join(tmp,"reviews.json"),out=path.join(tmp,"release");
 await fs.writeFile(raw,JSON.stringify(evidence));await fs.writeFile(manifestFile,JSON.stringify(manifest));await fs.writeFile(reviewFile,JSON.stringify(reviews));
 const packaged=spawnSync(process.execPath,["scripts/prepare-shared-national-release.mjs",raw,manifestFile,reviewFile,out,"--owner-approved-release-candidate"],{encoding:"utf8"});
 assert.equal(packaged.status,0,packaged.stderr||packaged.stdout);
 const releaseBundle=JSON.parse(await fs.readFile(path.join(out,"published-national-snapshots.json"),"utf8"));
 assert.deepEqual(releaseBundle.editions.map(e=>e.id),bundle.editions.map(e=>e.id));
 const noChange=structuredClone(evidence);noChange.periods=["2026-10","2026-11"];
 const sameRaw=path.join(tmp,"same-receipt.json"),none=path.join(tmp,"no-review.json"),unchanged=path.join(tmp,"unchanged");
 await fs.writeFile(sameRaw,JSON.stringify(noChange));await fs.writeFile(none,"{}");
 const reused=spawnSync(process.execPath,["scripts/prepare-shared-national-release.mjs",sameRaw,manifestFile,none,unchanged,"--owner-approved-release-candidate",out],{encoding:"utf8"});
 assert.equal(reused.status,0,reused.stderr||reused.stdout);
 for(const file of await fs.readdir(out))assert.deepEqual(await fs.readFile(path.join(unchanged,file)),await fs.readFile(path.join(out,file)));
 checks++;console.log("PASS unchanged reviewed releases reused byte-for-byte without drafting again");

 checks++;console.log("PASS both actual monthly drafts, reviewed hashes and release rendering packaged from identical reconciled evidence");

 for(const dir of ["lib","routes","config","templates","public"]) await fs.cp(path.join(src,dir),path.join(tmp,dir),{recursive:true});
 await fs.copyFile("server.mjs",path.join(tmp,"server.mjs"));
 await fs.copyFile("package.json",path.join(tmp,"package.json"));
 await fs.symlink(path.join(src,"node_modules"),path.join(tmp,"node_modules"),"junction");
 for(const name of await fs.readdir(out))await fs.copyFile(path.join(out,name),path.join(tmp,"public",name));
 await fs.mkdir(path.join(tmp,"data","vahan"),{recursive:true});
 const csv=[REGISTRATION_HEADERS.join(","),...stale.map(r=>REGISTRATION_HEADERS.map(k=>'"'+String(r[k]??"").replaceAll('"','""')+'"').join(","))].join("\n");
 await fs.writeFile(path.join(tmp,"data","vahan","vahan_fuel_monthly.csv"),csv);
 const reserve=net.createServer();await new Promise(resolve=>reserve.listen(0,"127.0.0.1",resolve));const port=reserve.address().port;await new Promise(resolve=>reserve.close(resolve));
 const probe=net.createServer();await new Promise(resolve=>probe.listen(0,"127.0.0.1",resolve));const dbPort=probe.address().port;await new Promise(resolve=>probe.close(resolve));
 const password=randomBytes(24).toString("hex");
 database=new EmbeddedPostgres({databaseDir:path.join(tmp,"postgres"),user:"fixture",password,port:dbPort,persistent:false,postgresFlags:["-h","127.0.0.1","-k",""],initdbFlags:["--locale=C"],onLog:()=>{}});
 await database.initialise();await database.start();await database.createDatabase("snapshot_test");
 const url=new URL("postgresql://127.0.0.1:"+dbPort+"/snapshot_test?sslmode=disable");url.username="fixture";url.password=password;
 pool=new pg.Pool({connectionString:url.toString()});
 pool.on("error",error=>{if(!closing||error.code!=="57P01")throw Error("Fixture database connection failed: "+error.code)});
 await pool.query(await fs.readFile("db/schema.sql","utf8"));
 for(const row of stale)await pool.query("insert into registrations ("+REGISTRATION_HEADERS.join(",")+") values ("+REGISTRATION_HEADERS.map((_,i)=>"$"+(i+1)).join(",")+")",REGISTRATION_HEADERS.map(k=>row[k]));
 const env={PATH:process.env.PATH,HOME:process.env.HOME,NODE_ENV:"test",PORT:String(port),BIND_HOST:"127.0.0.1",VAHAN_DISABLE_LIVE_REFRESH:"false",AI_QUERY_PROVIDER:"none",QUERY_AGENT_MODE:"off",COMMIT_SHA:"fixture",DATABASE_URL:url.toString(),OEM_DATABASE_URL:"",PGSSL:"false"};
 proc=spawn(process.execPath,["server.mjs"],{cwd:tmp,env,stdio:["ignore","pipe","pipe"]});
 let log="";proc.stdout.on("data",x=>log+=x);proc.stderr.on("data",x=>log+=x);
 const base="http://127.0.0.1:"+port;
 let ready=false;for(let i=0;i<100;i++){if(proc.exitCode!==null)break;try{ready=(await fetch(base+"/health")).ok;if(ready)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 assert.ok(ready,log);
 const get=async(p,type)=>{const r=await fetch(base+p);assert.ok(r.ok,p+" "+r.status+" "+log);return type==="html"?r.text():r.json();};
 const post=async(p,body)=>{const r=await fetch(base+p,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});assert.ok(r.ok,p+" "+r.status+" "+await r.clone().text());return r.json();};
 for(const p of manifest.editions){
  const scope={state:null,from:p.month,to:p.month};
  const entry=published.get(p.month),expected=snapshotTotals(entry.rows.filter(r=>r.state===NATIONAL));
  const a=await post("/api/query",{query:"Vehicle registrations in India in "+(p.month==="2026-10"?"October":"November")+" 2026"});
  const compare=await post("/api/query",{filters:{...scope,selectedFuelTypes:MAP_EV_FUELS}});
  assert.equal(a.summary.total,expected.total);assert.equal(compare.summary.total,expected.ev);
  assert.equal(a.liveRefresh,null);assert.equal(compare.liveRefresh,null);
  assert.ok(a.warnings.some(w=>w.includes("Published verified snapshot")));
  assert.ok(a.publishedSnapshots.some(s=>s.id===p.snapshotId));
  const map=await post("/api/map/query",{from:p.month,to:p.month,query:"EV share across India"});
  assert.equal(map.coverage.availableStates,36);assert.equal(map.states.reduce((sum,s)=>sum+s.total,0),expected.total);assert.equal(map.states.reduce((sum,s)=>sum+s.evTotal,0),expected.ev);
  assert.equal(map.liveRefresh.source,"saved");
  checks++;console.log("PASS real Dashboard/Compare query + Map POST for "+p.month+" use one immutable snapshot, no new fetch");
 }
 // Simulate an independent fresh database write while the same app serves its release.
 // Checker uses actual health, API and HTML routes in a throwaway Postgres app.
 await pool.query("update registrations set vehicle_count=vehicle_count+case when fuel_type='ALL' then 999 else 7 end, scraped_at=now()");
 const audit=await checkPages(get);
 assert.ok(audit.results.every(x=>x.status==="match"),JSON.stringify(audit));
 assert.ok(audit.candidates.every(x=>x.status==="candidate_changed"&&x.changedStates===36),JSON.stringify(audit.candidates));
 checks++;console.log("PASS production consistency checker matches all four real local routes");
 assert.ok(!(log.includes("[refresh:")||log.includes("[map-refresh:")),log);
}finally{
 if(proc&&proc.exitCode===null){proc.kill();await once(proc,"exit").catch(()=>{});}
 closing=true;await pool?.end();await new Promise(r=>setTimeout(r,250));await database?.stop().catch(()=>{});
 await fs.rm(tmp,{recursive:true,force:true});
}
console.log("TOTAL SHARED SNAPSHOT CHECKS: "+checks);
