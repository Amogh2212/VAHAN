import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import { reconcileNationalEvidence } from "../lib/national-consistency.mjs";
import { upsertRegistrationRows, replaceRegistrationRows, queryRegistrationRows } from "../lib/registrations.mjs";
import { query, closePool } from "../lib/db.mjs";
import { MAP_EV_FUELS } from "../lib/map-evidence.mjs";
import { dashboardPayload } from "../server.mjs";
const [evidenceFile,baselineDirectory]=process.argv.slice(2);
assert.ok(evidenceFile&&baselineDirectory,"Usage: node scripts/national-consistency-local-db-check.mjs VERIFIED_EVIDENCE.json AUDIT_BASELINE_DIR");
const {evidence}=JSON.parse(await fs.readFile(evidenceFile,"utf8"));
const verified=reconcileNationalEvidence(evidence);
assert.ok(verified.eligible,verified.issues.join("; "));
const directory=await fs.mkdtemp(path.join(os.tmpdir(),"vahan-consistency-"));
const port=57426;
const password=randomBytes(24).toString("hex");
const pg=new EmbeddedPostgres({databaseDir:directory,user:"testuser",password,port,persistent:false,postgresFlags:["-h","127.0.0.1","-k",""],initdbFlags:["--locale=C"],onLog:()=>{}});
try {
  await pg.initialise();
  await pg.start();
  await pg.createDatabase("consistency_test");
  const localUrl = new URL(`postgresql://127.0.0.1:${port}/consistency_test?sslmode=disable`);
  localUrl.username="testuser";localUrl.password=password;
  process.env.DATABASE_URL=localUrl.toString();
  process.env.PGSSL="false";
  const schema=await fs.readFile(new URL("../db/schema.sql",import.meta.url),"utf8");
  await query(schema.slice(0,schema.indexOf("create table if not exists",1)));
  const baseline=[];
  for(const p of evidence.periods) {
    for(const scope of ["INDIA_TOTAL-all","Delhi-all","Delhi-ev"]) {
      baseline.push(...JSON.parse(await fs.readFile(path.join(baselineDirectory,p+"-"+scope+".json"),"utf8")).rows);
    }
  }
  await upsertRegistrationRows(baseline);
  const untouched=await query("select * from registrations where state<>'INDIA TOTAL' order by id");
  const old=await queryRegistrationRows({state:"INDIA TOTAL",from:"2026-10",to:"2026-11"});
  assert.equal(old.reduce((s,r)=>s+r.vehicle_count,0),7152272);
  console.log("PASS stale actual saved rows reproduced");
  const broken=structuredClone(evidence);delete broken.states.DL;
  assert.equal(reconcileNationalEvidence(broken).candidateRows.length,0);
  assert.deepEqual(await queryRegistrationRows({state:"INDIA TOTAL",from:"2026-10",to:"2026-11"}),old);
  console.log("PASS failed reconciliation retains previous rows");
  const result=await replaceRegistrationRows(verified.candidateRows);
  assert.equal(result.count,6);
  assert.deepEqual((await query("select * from registrations where state<>'INDIA TOTAL' order by id")).rows,untouched.rows);
  console.log("PASS exact scoped national replacement leaves unrelated Delhi rows byte-equivalent");
  for(const r of verified.results) {
    const filters={state:"INDIA TOTAL",from:r.period,to:r.period};
    const all=await queryRegistrationRows(filters);
    const ev=await queryRegistrationRows({...filters,selectedFuelTypes:MAP_EV_FUELS,fuelFilters:MAP_EV_FUELS});
    const dashboard=dashboardPayload({filters,rows:all,preFiltered:true,missingMonths:[]});
    const evAnswer=dashboardPayload({filters:{...filters,selectedFuelTypes:MAP_EV_FUELS,fuelFilters:MAP_EV_FUELS},rows:ev,preFiltered:true,missingMonths:[]});
    assert.equal(dashboard.summary.total,r.national.total);assert.equal(evAnswer.summary.total,r.national.ev);
    assert.equal(dashboard.summary.total,r.states.total);assert.equal(evAnswer.summary.total,r.states.ev);
    assert.ok(dashboard.freshness.lastFetchedAt);
    console.log("PASS "+r.period+" Database/Dashboard/Compare shared payload matches direct VAHAN and state sum: "+dashboard.summary.total+" / "+evAnswer.summary.total+" EV");
  }
} finally {await closePool();await new Promise(resolve=>setTimeout(resolve,250));await pg.stop().catch(()=>{});await fs.rm(directory,{recursive:true,force:true})}
