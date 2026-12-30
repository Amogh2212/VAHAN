import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import {spawn} from "node:child_process";
import EmbeddedPostgres from "embedded-postgres";
import {query, closePool} from "../lib/db.mjs";
import {queryRegistrationRows, queryAvailableMonths, queryAvailableMonthFuelTypes, upsertRegistrationRows} from "../lib/registrations.mjs";
import {MAP_EV_FUELS, MAP_EV_FUEL_CONTEXT} from "../lib/map-evidence.mjs";
// No production credentials, external requests or live refresh.
delete process.env.DATABASE_URL;
delete process.env.TELEGRAM_BOT_TOKEN;
process.env.NODE_ENV="test";
process.env.VAHAN_DISABLE_LIVE_REFRESH="1";
process.env.QUERY_AGENT_MODE="off";
process.env.AI_QUERY_PROVIDER="none";
process.env.TEST_CURRENT_MONTH="2026-12";
process.env.DASHBOARD_QUERY_RATE_LIMIT_MAX="50";
const freePort=async()=>{const probe=net.createServer();await new Promise(resolve=>probe.listen(0,"127.0.0.1",resolve));const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));return port;};
const port=await freePort(), httpPort=await freePort(), password=randomBytes(24).toString("hex");
const dir=await fs.mkdtemp(path.join(os.tmpdir(),"vahan-state-alias-"));
const pg=new EmbeddedPostgres({databaseDir:dir,user:"testuser",password,port,persistent:false,postgresFlags:["-h","127.0.0.1","-k",""],initdbFlags:["--locale=C"],onLog:()=>{}});
const cases=[
 ["Andaman and Nicobar Islands","Andaman & Nicobar Island",691,0,24],
 ["Dadra and Nagar Haveli","UT of DNH and DD",1827,0,30],
 ["Jammu & Kashmir","Jammu and Kashmir",12704,7,402],
];
const categories=["TWO WHEELER(NT)","TWO WHEELER(T)"], rto="All Vahan4 Running Office",time="2026-12-07T14:44:42.968Z";
const row=(state,fuel,count,extra={})=>({year:2026,month:11,state,rto,fuel_segment:fuel==="ALL"||fuel==="PETROL"?"NON_EV":"EV",fuel_type:fuel,fuel_filter:fuel==="ALL"?"ALL":fuel==="PETROL"?"PETROL":MAP_EV_FUEL_CONTEXT,vehicle_category_filter:categories.join("|"),norms_filter:"ALL",vehicle_class_filter:"ALL",vehicle_count:count,scraped_at:time,source_url:"https://example.invalid/fixture",...extra});
const queryFilters={from:"2026-11",to:"2026-11",vehicleCategories:categories};
const origin=`http://127.0.0.1:${httpPort}`;
const get=async (route,params)=>{const r=await fetch(origin+route+"?"+params,{signal:AbortSignal.timeout(20000)});const body=await r.json();assert.equal(r.status,200,JSON.stringify(body));return body};
const add=(state,fuelFilters=[])=>{const q=new URLSearchParams({from:"2026-11",to:"2026-11",state});for(const c of categories)q.append("vehicleCategories",c);for(const f of fuelFilters)q.append("fuelFilters",f);return q;};
let child, failure, logs="";
try {
 await pg.initialise();await pg.start();await pg.createDatabase("alias_test");
 const url=new URL(`postgresql://127.0.0.1:${port}/alias_test?sslmode=disable`);url.username="testuser";url.password=password;
 process.env.DATABASE_URL=url.toString();process.env.PGSSL="false";
 const schema=await fs.readFile(new URL("../db/schema.sql",import.meta.url),"utf8");
 await query(schema.slice(0,schema.indexOf("create table if not exists",1)));
 const auditStart=schema.indexOf("create table if not exists query_refresh_audits");
 const auditEnd=schema.indexOf("create table if not exists",auditStart+1);
 await query(schema.slice(auditStart,auditEnd<0?undefined:auditEnd));
 const seed=cases.flatMap(([c,a,n,b,e])=>[row(a,"ALL",n),row(a,"ELECTRIC(BOV)",b),row(a,"PURE EV",e),row(a,"PETROL",10)]);
 seed.push(row("Daman and Diu","PETROL",999),row("Delhi","PETROL",3),row("Delhi","ALL",50),row("INDIA TOTAL","ALL",20000),row(cases[0][1],"ALL",29,{rto:"Andaman fixture RTO"}));
 await upsertRegistrationRows(seed);
 const snapshot=async()=> (await query("select * from registrations order by id")).rows;
 const before=await snapshot();
 child=spawn(process.execPath,["server.mjs"],{cwd:process.cwd(),env:{...process.env,PORT:String(httpPort),BIND_HOST:"127.0.0.1"},stdio:["ignore","pipe","pipe"]});
 child.stdout.on("data",b=>logs+=b);child.stderr.on("data",b=>logs+=b);
 for(let i=0;i<100;i++){try {if((await fetch(origin+"/health",{signal:AbortSignal.timeout(500)})).ok)break;}catch{} if(child.exitCode!==null)throw Error(logs); await new Promise(r=>setTimeout(r,100));}
 for(const [c,a,total,bov,ev] of cases){
  for(const state of [c,a]){
   const rows=await queryRegistrationRows({...queryFilters,state});
   assert.equal(rows.length,1);assert.equal(rows[0].vehicle_count,total);assert.equal(rows[0].state,c);
   assert.equal((await get("/api/registrations",add(state))).summary.total,total);
   assert.equal((await get("/api/registrations",add(state,MAP_EV_FUELS))).summary.total,bov+ev);
   assert.equal((await queryAvailableMonths({...queryFilters,state})).length,1);
   assert.equal((await queryAvailableMonthFuelTypes({...queryFilters,state,fuelFilters:MAP_EV_FUELS})).length,2);
  }
  // Exercise the Dashboard/Compare shared query endpoint with live refresh forbidden.
  for(const input of [{filters:{state:c,from:"2026-11",to:"2026-11",selectedVehicleCategories:categories}},{filters:{state:a,from:"2026-11",to:"2026-11",selectedVehicleCategories:categories}},{query:`two wheeler registrations in ${c} in November 2026`},{query:`two wheeler registrations in ${a} in November 2026`}]) {
   const response=await fetch(origin+"/api/query",{method:"POST",headers:{"content-type":"application/json","origin":origin},body:JSON.stringify(input)});
   const body=await response.json();assert.equal(response.status,200,JSON.stringify(body));assert.equal(body.summary.total,total,JSON.stringify({input,filters:body.filters}));assert.ok(!body.liveRefresh?.jobId);
  }
 }
 const p=new URLSearchParams({from:"2026-11",to:"2026-11",vehicleSegment:"2w"});
 let m=await get("/api/map/summary",p);
 assert.equal(m.coverage.totalStates,36);assert.equal(m.coverage.availableStates,3);
 for(const [c,a,n,b,e] of cases){const r=m.states.find(s=>s.state===c);assert.equal(r.total,n);assert.equal(r.evTotal,b+e);}
 const pf=new URLSearchParams({from:"2026-11",to:"2026-11",query:"vehicle registrations across India in November 2026",vehicleSegment:"2w",fuelFilters:"PETROL"});
 m=await get("/api/map/summary",pf);assert.equal(m.filters.metric,"registrations");assert.equal(m.coverage.totalStates,36);assert.equal(m.coverage.availableStates,4);assert.equal(m.coverage.rowCount,4);assert.equal(m.states.find(s=>s.state==="Daman and Diu"),undefined);
 assert.deepEqual(await snapshot(),before,"public reads must not mutate raw labels or evidence");
 console.log("PASS live local HTTP registration, Dashboard/Compare and Map endpoints for exact audited aliases; 36-state fuel coverage; raw storage unchanged");
 // Create canonical/legacy duplicates and confirm newest exact scope wins.
 const [c,a,n,b,e]=cases[0];
 await upsertRegistrationRows([row(c,"ALL",n+1,{scraped_at:"2026-12-09T00:00:00Z"}),row(c,"ELECTRIC(BOV)",b,{scraped_at:"2026-12-09T00:00:00Z"}),row(c,"PURE EV",e+1,{scraped_at:"2026-12-09T00:00:00Z"})]);
 assert.equal((await get("/api/registrations",add(a))).summary.total,n+1);
 m=await get("/api/map/summary",p);assert.equal(m.states.find(s=>s.state===c).total,n+1);assert.equal(m.states.find(s=>s.state===c).evTotal,b+e+1);
 assert.equal(m.coverage.availableStates,3);
 const [cc,aa,nn]=cases[1];
 await upsertRegistrationRows([row(cc,"ALL",nn+1)]);
 assert.equal((await get("/api/registrations",add(cc))).rows.length,0);
 m=await get("/api/map/summary",p);assert.equal(m.states.find(s=>s.state===cc).status,"incomplete");assert.equal(m.states.find(s=>s.state===cc).total,null);
 assert.equal((await queryAvailableMonths({...queryFilters,state:cc})).length,0);
 assert.equal((await get("/api/registrations",add("INDIA TOTAL"))).summary.total,20000);
 console.log("PASS dual-name observations never sum; conflicts stay unavailable; national scope unchanged");
} catch(e){failure=e;console.error(e,logs.slice(-2000));}
finally {
 if(child){child.kill();await new Promise(resolve=>{if(child.exitCode!==null)return resolve();child.once("exit",resolve);setTimeout(resolve,1500);});}
 await closePool();await new Promise(resolve=>setTimeout(resolve,250));await pg.stop().catch(()=>{});await fs.rm(dir,{recursive:true,force:true});
}
if(failure)throw failure;
