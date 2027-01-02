import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import EmbeddedPostgres from "embedded-postgres";
import { upsertRegistrationRows, replaceRegistrationRows, RegistrationFreshnessConflict, queryRegistrationRows } from "../lib/registrations.mjs";
import { query, getPool, closePool } from "../lib/db.mjs";
import { createQueryRefreshAudit, updateQueryRefreshAudit } from "../lib/query-refresh-audit.mjs";
// Environment is isolated before importing the server. No real VAHAN, AI,
 // notifications or production connections are used.
delete process.env.DATABASE_URL;
delete process.env.TELEGRAM_BOT_TOKEN;
process.env.NODE_ENV="test";
process.env.TEST_CURRENT_MONTH="2026-11";
process.env.VAHAN_ROLLING_QUERY_REFRESH="1";
process.env.VAHAN_DISABLE_LIVE_REFRESH="0";
process.env.QUERY_AGENT_MODE="off";
const { dashboardPayload, queryData, waitForQueryRefresh, persistScrapedRows,startMapRefreshJob,mapFiltersFromQuery }=await import("../server.mjs");

const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const directory=await fs.mkdtemp(path.join(os.tmpdir(),"vahan-freshness-"));
const probe=net.createServer();await new Promise(resolve=>probe.listen(0,"127.0.0.1",resolve));
const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
const password=randomBytes(24).toString("hex");
const pg=new EmbeddedPostgres({databaseDir:directory,user:"testuser",password,port,persistent:false,postgresFlags:["-h","127.0.0.1","-k",""],initdbFlags:["--locale=C"],onLog:()=>{}});
const oldTime="2026-12-29T05:00:00.000Z",newTime="2026-12-29T06:00:00.000Z";
const india="INDIA TOTAL",rto="All Vahan4 Running Office",evs=["ELECTRIC(BOV)","PURE EV"];
const row=(month,fuel,count,time,state=india)=>({year:2026,month,state,rto,fuel_type:fuel,fuel_segment:fuel==="ALL"?"NON_EV":"EV",fuel_filter:fuel==="ALL"?"ALL":evs.join("|"),vehicle_category_filter:"ALL",norms_filter:"ALL",vehicle_class_filter:"ALL",vehicle_count:count,scraped_at:time,source_url:"https://example.invalid/fixture"});
const old=[row(10,"ALL",1000,oldTime),row(10,evs[0],50,oldTime),row(10,evs[1],50,oldTime),row(11,"ALL",1500,oldTime),row(11,evs[0],60,oldTime),row(11,evs[1],60,oldTime)];
const newer=old.map(r=>({...r,scraped_at:newTime,vehicle_count:r.vehicle_count+10}));
const delhi=row(10,"ALL",100,oldTime,"Delhi");
const select=async()=> (await query("select * from registrations order by state,month,fuel_filter,fuel_type")).rows;
const fields=rows=>rows.map(({state,month,fuel_type,vehicle_count,scraped_at})=>[state,month,fuel_type,vehicle_count,new Date(scraped_at).toISOString()]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
let count=0;
const check=async(name,fn)=>{await fn();console.log("PASS "+name);count++;};
const rejected=p=>assert.rejects(p,RegistrationFreshnessConflict);
async function reset(rows=[]){await query("delete from registrations");await upsertRegistrationRows([delhi,...rows]);}
async function exact(rows){assert.deepEqual(fields(await select()),fields([delhi,...rows]));}
async function waitBlocked(n) {
  for(let i=0;i<100;i++){
    const {rows}=await query("select count(*)::int as n from pg_locks where locktype='advisory' and classid=618374 and objid=1 and not granted");
    if(rows[0].n>=n)return;
    await sleep(20);
  }
  throw Error("Expected concurrent writers waiting on shared lock");
}
async function concurrent(first,second) {
  const gate=await getPool().connect();
  const settled=[];
  try{
    await gate.query("begin");
    await gate.query("select pg_advisory_xact_lock(618374,1)");
    settled.push(first().then(value=>({value}),error=>({error})));await waitBlocked(1);
    settled.push(second().then(value=>({value}),error=>({error})));await waitBlocked(2);
    await gate.query("commit");
    return await Promise.all(settled);
  }finally{await gate.query("rollback").catch(()=>{});gate.release();await Promise.allSettled(settled);}
}
let failure;
try {
  await pg.initialise();await pg.start();await pg.createDatabase("freshness_test");
  // Set the database URL only to this freshly created loopback database.
  const localUrl = new URL(`postgresql://127.0.0.1:${port}/freshness_test?sslmode=disable`);
  localUrl.username="testuser";localUrl.password=password;
  process.env.DATABASE_URL=localUrl.toString();
  process.env.PGSSL="false";
  const schema=await fs.readFile(new URL("../db/schema.sql",import.meta.url),"utf8");
  await query(schema.slice(0,schema.indexOf("create table if not exists",1)));
  const auditStart=schema.indexOf("create table if not exists query_refresh_audits");
  const auditEnd=schema.indexOf("create table if not exists",auditStart+1);
  await query(schema.slice(auditStart,auditEnd<0?undefined:auditEnd));
  await check("late job association preserves final outcome, error and coverage",async()=>{
    const filters={state:"Delhi",from:"2026-10",to:"2026-10"};
    const audit=await createQueryRefreshAudit({canonicalKey:"audit-race-fixture",filters,requestedMonths:[{year:2026,months:[10]}],coverage:{complete:false},outcome:"fetching"});
    const id="bfe0a1a2-34e5-4981-8a26-c1c624d59750";
    await updateQueryRefreshAudit(audit.id,{outcome:"failed",error:"fixture failure",coverage:{complete:false,reason:"source_missing"}});
    await updateQueryRefreshAudit(audit.id,{refreshJobId:id});
    const result=(await query("select outcome,error_message,coverage_json,refresh_job_id from query_refresh_audits where id=$1",[audit.id])).rows[0];
    assert.equal(result.outcome,"failed");assert.equal(result.error_message,"fixture failure");
    assert.deepEqual(result.coverage_json,{complete:false,reason:"source_missing"});assert.equal(result.refresh_job_id,id);
    await updateQueryRefreshAudit(audit.id,{outcome:"complete",error:null,coverage:{complete:true}});
    const completed=(await query("select outcome,error_message from query_refresh_audits where id=$1",[audit.id])).rows[0];
    assert.equal(completed.outcome,"complete");assert.equal(completed.error_message,null);
  });
  await check("older batch after newer replacement held atomically",async()=>{await reset(newer);await rejected(replaceRegistrationRows(old));await exact(newer)});
  await check("newer replacement succeeds",async()=>{await reset(old);await replaceRegistrationRows(newer);await exact(newer)});
  await check("upsert cannot overwrite newer replacement",async()=>{await reset(newer);await rejected(upsertRegistrationRows(old));await exact(newer)});
  await check("replacement cannot overwrite newer upsert",async()=>{await reset(old);await upsertRegistrationRows(newer);await rejected(replaceRegistrationRows(old));await exact(newer)});
  await check("missing EV context is not partly filled by rejected batch",async()=>{const only=newer.filter(r=>r.fuel_type==="ALL");await reset(only);await rejected(replaceRegistrationRows(old));await exact(only)});
  await check("concurrent newer replacement then stale upsert",async()=>{await reset(old);const [a,b]=await concurrent(()=>replaceRegistrationRows(newer),()=>upsertRegistrationRows(old));assert.ok(a.value);assert.ok(b.error instanceof RegistrationFreshnessConflict);await exact(newer)});
  await check("concurrent stale replacement then newer upsert",async()=>{await reset();const [a,b]=await concurrent(()=>replaceRegistrationRows(old),()=>upsertRegistrationRows(newer));assert.ok(a.value&&b.value);await exact(newer)});
  await check("concurrent missing EV insertion then stale replacement",async()=>{await reset();const [a,b]=await concurrent(()=>upsertRegistrationRows(newer),()=>replaceRegistrationRows(old));assert.ok(a.value);assert.ok(b.error instanceof RegistrationFreshnessConflict);await exact(newer)});
  await check("concurrent stale upsert then newer replacement",async()=>{await reset();const [a,b]=await concurrent(()=>upsertRegistrationRows(old),()=>replaceRegistrationRows(newer));assert.ok(a.value&&b.value);await exact(newer)});
  await check("equal timestamp conflicting count rejected",async()=>{await reset(newer);await rejected(replaceRegistrationRows(newer.map(r=>({...r,vehicle_count:r.vehicle_count+1}))));await exact(newer)});
  await check("identical repeat leaves IDs and values unchanged",async()=>{await reset(newer);const before=await select();await replaceRegistrationRows(newer);await upsertRegistrationRows(newer);assert.deepEqual(await select(),before)});
  await check("missing timestamp and duplicate row held",async()=>{await reset(newer);await rejected(upsertRegistrationRows([{...old[0],scraped_at:null}]));await rejected(replaceRegistrationRows([newer[0],newer[0]]));await exact(newer)});
  await check("malformed or inferred counts cannot enter the authoritative table",async()=>{
    await reset(newer);
    for(const value of [null,undefined,"","—","12 malformed",-1,1.5]){
      await rejected(replaceRegistrationRows([{...newer[0],vehicle_count:value,scraped_at:"2026-12-29T07:00:00Z"}]));
    }
    await rejected(upsertRegistrationRows([{...newer[0],vehicle_count:0,explicit_zero:true,scraped_at:"2026-12-29T07:00:00Z"}]));
    await exact(newer);
  });
  await check("unrelated Delhi untouched and new context accepted",async()=>{await reset(newer);const extra=row(12,"ALL",42,oldTime);await replaceRegistrationRows([extra]);await exact([...newer,extra])});
  await check("Dashboard/Compare readers see newest complete month and EV",async()=>{await reset(newer);const filters={state:india,from:"2026-10",to:"2026-10"};const all=await queryRegistrationRows(filters);const ev=await queryRegistrationRows({...filters,selectedFuelTypes:evs,fuelFilters:evs});const a=dashboardPayload({filters,rows:all,preFiltered:true,missingMonths:[]});const b=dashboardPayload({filters:{...filters,selectedFuelTypes:evs,fuelFilters:evs},rows:ev,preFiltered:true,missingMonths:[]});assert.equal(a.summary.total,1010);assert.equal(b.summary.total,120);assert.equal(new Date(a.freshness.lastFetchedAt).toISOString(),newTime)});
  await check("live refresh conflict returns newest saved answer, not stale successful fetch",async()=>{
    await reset(old);
    const filters={state:"Delhi",from:"2026-10",to:"2026-10"};
    const newerDelhi={...delhi,vehicle_count:222,scraped_at:newTime};
    const lateDelhi={...delhi,vehicle_count:999,scraped_at:oldTime};
    let saveCalls=0;
    const fixture={readRegistrationCache:async()=>[delhi],
      scrape:async()=>[{success:true,rows:[lateDelhi]}],
      save:async rows=>{saveCalls++;await replaceRegistrationRows([newerDelhi]);return replaceRegistrationRows(rows)}};
    const initial=await queryData({filters},fixture);
    assert.equal(initial.summary.total,100);
    assert.ok(initial.liveRefresh?.jobId);
    const final=await waitForQueryRefresh(initial.liveRefresh.jobId,{pollMs:10,timeoutMs:5000});
    assert.equal(saveCalls,1);assert.equal(final.summary.total,222);
    assert.equal(final.dataStatus,"stale");assert.equal(new Date(final.freshness.lastFetchedAt).toISOString(),newTime);
    assert.equal((await queryRegistrationRows(filters))[0].vehicle_count,222);
  });
  await check("rejected DB save leaves fallback CSV unchanged",async()=>{
    await reset(newer);
    const cacheFile=path.join(directory,"cache-fixture.csv");
    await persistScrapedRows(newer,{replaceContexts:true,cacheFile});
    const before=await fs.readFile(cacheFile);
    await rejected(persistScrapedRows(old,{replaceContexts:true,cacheFile}));
    assert.deepEqual(await fs.readFile(cacheFile),before);
    await exact(newer);
  });
  await check("Map EV-share total and battery components share one guarded transaction",async()=>{
    const priorComponents=[row(10,evs[0],10,oldTime,"Delhi"),row(10,evs[1],5,oldTime,"Delhi")];
    await reset([...old,...priorComponents]);
    const cacheFile=path.join(directory,"map-pair-cache.csv");
    const scope=mapFiltersFromQuery("EV share in Delhi in October 2026");
    const totalGroup={year:2026,months:[10],states:["Delhi"]};
    const evGroup={...totalGroup,filters:{fuelFilters:evs}};
    const fresh=[row(10,"ALL",120,newTime,"Delhi"),row(10,evs[0],12,newTime,"Delhi"),row(10,evs[1],8,newTime,"Delhi")];
    const source=rows=>({state:"Delhi",year:2026,months:[10],dimension:"fuel",success:true,rows});
    let release,saveCalls=0;
    const gate=new Promise(resolve=>release=resolve);
    const job=startMapRefreshJob({filters:scope,baseRows:[delhi,...priorComponents],groups:[totalGroup,evGroup],
      runScraper:async(_f,_g,_p,emit)=>{emit(source(fresh.slice(0,1)));await gate;emit(source(fresh.slice(1)));},
      saveRows:async rows=>{saveCalls++;return persistScrapedRows(rows,{cacheFile});}
    });
    try{
      await sleep(20);
      assert.equal(saveCalls,0);await exact([...old,...priorComponents]);
    } finally {release();}
    await job.promise;assert.equal(job.status,"complete");assert.equal(saveCalls,1);
    assert.deepEqual(fields(await select()),fields([...old,...fresh]));
    const savedCache=await fs.readFile(cacheFile);
    const invalid=fresh.map((r,i)=>({...r,vehicle_count:i===1?500:r.vehicle_count,scraped_at:"2026-12-30T06:00:00.000Z"}));
    const failed=startMapRefreshJob({filters:scope,baseRows:fresh,groups:[totalGroup,evGroup],
      runScraper:async(_f,_g,_p,emit)=>{emit(source(invalid.slice(0,1)));emit(source(invalid.slice(1)));},
      saveRows:async rows=>{saveCalls++;return persistScrapedRows(rows,{cacheFile});}
    });
    await failed.promise;assert.equal(failed.status,"failed");assert.equal(saveCalls,1);
    assert.deepEqual(fields(await select()),fields([...old,...fresh]));
    assert.deepEqual(await fs.readFile(cacheFile),savedCache);
  });
  console.log(`${count} guarded registration DB checks passed`);
} catch(error){failure=error;console.error(error);}
finally{await closePool();await sleep(250);await pg.stop().catch(()=>{});await fs.rm(directory,{recursive:true,force:true});}
if(failure)throw failure;
