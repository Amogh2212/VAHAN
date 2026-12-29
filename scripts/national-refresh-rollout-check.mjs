import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import EmbeddedPostgres from "embedded-postgres";
import {collectNationalEvidence,STATE_CODES} from "../lib/national-consistency.mjs";
import {GROUPS} from "../lib/insights-category-collector.mjs";
import {MAP_EV_FUELS,MAP_EV_FUEL_CONTEXT,MAP_ALL_RTO} from "../lib/map-evidence.mjs";
import {buildNationalRefreshPlan,verifyPublicMap,verifySavedNational,applyNationalRefresh,TARGET_PERIODS} from "../lib/national-refresh-rollout.mjs";
import {upsertRegistrationRows,readSavedRegistrationContexts,RegistrationFreshnessConflict} from "../lib/registrations.mjs";
import {query,closePool} from "../lib/db.mjs";
delete process.env.DATABASE_URL;
const select=(name,labels)=>'<select id="'+name+'">'+labels.map(v=>'<option value="'+v+'">'+v+'</option>').join("")+'</select>';
const html=select("vehicleCategoryGroup",GROUPS)+select("vehicleFuel",MAP_EV_FUELS)+select("stateCode",STATE_CODES);
let tick=0;const clock=()=>new Date(Date.UTC(2026,11,29,10,0,tick++));
const evidence=await collectNationalEvidence(TARGET_PERIODS,{now:clock,client:{page:async()=>html,table:async p=>{
 const f=p.vehicleFuels,value=f.length===0?1000:f.length===2?100:f[0]===MAP_EV_FUELS[0]?75:25,factor=p.stateCode?1:36;
 return [{yearAsString:"2026-Oct",registeredVehicleCount:value*factor},{yearAsString:"2026-Nov",registeredVehicleCount:value*factor*2}];
}}});
const now=()=>clock().getTime();
const plan=buildNationalRefreshPlan(evidence,now());
let checks=0;const check=async(name,fn)=>{await fn();checks++;console.log("PASS "+name)};
const filters=period=>({from:period,to:period,metric:"ev_share",state:null,rto:null,fuelFilters:[],vehicleCategories:[],norms:[],vehicleClasses:[]});
const map=Object.fromEntries(plan.months.map(m=>[m.period,{filters:filters(m.period),coverage:{availableStates:36,totalStates:36},states:m.states.map(s=>({state:s.state,total:s.total,evTotal:s.ev,status:"complete"}))}]));
await check("complete 72 state-months match public Map",()=>verifyPublicMap(plan,map));
await check("same aggregate but two differing states held",()=>{const p=structuredClone(map);p["2026-10"].states[0].total++;p["2026-10"].states[1].total--;assert.throws(()=>verifyPublicMap(plan,p),/Map mismatch/)});
await check("partial coverage, wrong filters held",()=>{const p=structuredClone(map);p["2026-10"].coverage.availableStates=35;assert.throws(()=>verifyPublicMap(plan,p));p["2026-10"].coverage.availableStates=36;p["2026-10"].filters.vehicleCategories=["OTHER"];assert.throws(()=>verifyPublicMap(plan,p))});
await check("stale or future evidence cannot be applied",()=>{assert.throws(()=>buildNationalRefreshPlan(evidence,Date.parse(plan.verifiedAt)+300001),/expired/);assert.throws(()=>buildNationalRefreshPlan(evidence,Date.parse(plan.verifiedAt)-1),/future/)});
await check("wrong months cannot be applied",()=>{assert.throws(()=>buildNationalRefreshPlan({...evidence,periods:["2026-09","2026-10"]},now()),/limited/)});
const nationalPayloads=Object.fromEntries(plan.months.map(m=>[m.period,Object.fromEntries(["all","ev"].map(scope=>{
 const ev=scope==="ev";return [scope,{filters:{...filters(m.period),state:"INDIA TOTAL",fuelFilters:ev?MAP_EV_FUELS:[]},summary:{total:ev?m.ev:m.total},rows:plan.rows.filter(r=>r.month===Number(m.period.slice(5))&&r.fuel_filter===(ev?MAP_EV_FUEL_CONTEXT:"ALL"))}]}))]));
await check("saved readback requires exact totals, EV rows and timestamps",()=>{verifySavedNational(plan,nationalPayloads);const p=structuredClone(nationalPayloads);p["2026-10"].ev.rows[0].scraped_at="2026-01-01Z";assert.throws(()=>verifySavedNational(plan,p),/freshness/);});
const dir=await fs.mkdtemp(path.join(os.tmpdir(),"vahan-rollout-"));
const probe=net.createServer();await new Promise(resolve=>probe.listen(0,"127.0.0.1",resolve));const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
const password=randomBytes(24).toString("hex");
const pg=new EmbeddedPostgres({databaseDir:dir,user:"testuser",password,port,persistent:false,postgresFlags:["-h","127.0.0.1","-k",""],initdbFlags:["--locale=C"],onLog:()=>{}});
let failure;
try{
 await pg.initialise();await pg.start();await pg.createDatabase("rollout_test");
 const localUrl = new URL(`postgresql://127.0.0.1:${port}/rollout_test?sslmode=disable`);
  localUrl.username="testuser";localUrl.password=password;
  process.env.DATABASE_URL=localUrl.toString();process.env.PGSSL="false";
 const schema=await fs.readFile(new URL("../db/schema.sql",import.meta.url),"utf8");await query(schema.slice(0,schema.indexOf("create table if not exists",1)));
 const old=plan.rows.map(r=>({...r,vehicle_count:1,scraped_at:"2026-12-28T00:00:00Z"}));
 const stateRows=plan.months.flatMap(m=>m.states.flatMap(s=>{
   const base={year:2026,month:Number(m.period.slice(5)),state:s.state,rto:MAP_ALL_RTO,vehicle_category_filter:"ALL",norms_filter:"ALL",vehicle_class_filter:"ALL",source_url:"https://example.invalid/synthetic",scraped_at:"2026-12-28T00:00:00Z"};
   return [{...base,fuel_type:"ALL",fuel_segment:"NON_EV",fuel_filter:"ALL",vehicle_count:s.total},
    {...base,fuel_type:MAP_EV_FUELS[0],fuel_segment:"EV",fuel_filter:MAP_EV_FUEL_CONTEXT,vehicle_count:s.ev*0.75},
    {...base,fuel_type:MAP_EV_FUELS[1],fuel_segment:"EV",fuel_filter:MAP_EV_FUEL_CONTEXT,vehicle_count:s.ev*0.25}];
 }));
 await upsertRegistrationRows([...old,...stateRows]);
 const byState=async()=> (await query("select * from registrations where state<>'INDIA TOTAL' order by id")).rows;
 const allNational=async()=> (await query("select * from registrations where state='INDIA TOTAL' order by id")).rows;
 const untouched=await byState(), before=await allNational();
 await check("database state mismatch holds all six national rows",async()=>{await query("update registrations set vehicle_count=vehicle_count+1 where state='DL' and month=10 and fuel_type='ALL'");await assert.rejects(applyNationalRefresh(evidence,{now}),/Map mismatch/);assert.deepEqual(await allNational(),before);await query("update registrations set vehicle_count=vehicle_count-1 where state='DL' and month=10 and fuel_type='ALL'")});
 await check("expired while waiting for write lock holds batch",async()=>{
   let call=0;await assert.rejects(applyNationalRefresh(evidence,{now:()=>++call===1?Date.parse(plan.verifiedAt)+1000:Date.parse(plan.verifiedAt)+300001}),/expired/);assert.deepEqual(await allNational(),before);
 });
 await check("verified batch changes only intended national rows",async()=>{const result=await applyNationalRefresh(evidence,{now});assert.equal(result.count,6);assert.deepEqual(await byState(),untouched);const stored=await readSavedRegistrationContexts(plan.rows);assert.deepEqual(stored.sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))),plan.rows.slice().sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))))});
 await check("newer conflicting national batch blocks whole refresh",async()=>{
   await upsertRegistrationRows([{...plan.rows[0],vehicle_count:999,scraped_at:"2026-12-29T11:00:00Z"}]);
   const before=await allNational();await assert.rejects(applyNationalRefresh(evidence,{now}),RegistrationFreshnessConflict);assert.deepEqual(await allNational(),before);
 });
}catch(error){failure=error;console.error(error)}
finally{await closePool();await new Promise(r=>setTimeout(r,250));await pg.stop().catch(()=>{});await fs.rm(dir,{recursive:true,force:true});}
if(failure)throw failure;
console.log(checks+" controlled rollout checks passed");
