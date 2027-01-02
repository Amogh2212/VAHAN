// Disposable synthetic PostgreSQL and real HTTP server, never an existing DB.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import EmbeddedPostgres from 'embedded-postgres';
import pgClient from 'pg';
import {STATE_EVIDENCE_NAMES,checkNationalConsistency} from '../public/consistency-evidence.js';
import {groups,fuels,checkStateScope,normalStateScope,buildStateAuditPaths} from '../public/state-consistency-evidence.js';
const reserve=async()=>{const server=net.createServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const port=server.address().port;await new Promise(resolve=>server.close(resolve));return port;};
const databasePort=await reserve(),webPort=await reserve(),password=randomBytes(24).toString('hex');
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'vahan-state-consistency-rehearsal-'));
const pg=new EmbeddedPostgres({databaseDir:dir,user:'testuser',password,port:databasePort,persistent:false,postgresFlags:['-h','127.0.0.1','-k',''],initdbFlags:['--locale=C'],onLog:()=>{}});
const base='http://127.0.0.1:'+webPort,office='All Vahan4 Running Office',month='2026-11',time='2026-12-31T09:50:22.000Z',later='2026-12-31T09:50:23.000Z';
let client,child,log='';
async function read(relative){
 assert.ok(relative.startsWith('/')&&!relative.startsWith('//'));
 const response=await fetch(base+relative,{method:'GET',redirect:'error'});
 assert.equal(response.status,200,relative);
 return response.json();
}
try{
 await pg.initialise();await pg.start();await pg.createDatabase('state_audit');
 const db=new URL('postgresql://127.0.0.1:'+databasePort+'/state_audit?sslmode=disable');db.username='testuser';db.password=password;
 client=new pgClient.Client({connectionString:db.href,ssl:false});await client.connect();
 await client.query(await fs.readFile(new URL('../db/schema.sql',import.meta.url),'utf8'));
 const context=labels=>labels.length?[...labels].sort((a,b)=>a.localeCompare(b)).join('|'):'ALL';
 async function insert({state='Delhi',rto=office,m=11,fuel,category,scope,count,capture=time}){
   await client.query('insert into registrations(year,month,state,rto,fuel_segment,fuel_type,fuel_filter,vehicle_category_filter,vehicle_count,source_url,scraped_at) values(2026,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[m,state,rto,['ELECTRIC(BOV)','PURE EV'].includes(fuel)?'EV':'NON_EV',fuel,context(scope),context(category),count,'https://example.invalid/synthetic-fixture',capture]);
 }
 // A separate closed month has a completely synthetic national/36-state
 // snapshot, so the strict national audit can be exercised over actual HTTP.
 for(const state of [...STATE_EVIDENCE_NAMES,'INDIA TOTAL']){
   const multiplier=state==='INDIA TOTAL'?36:1;
   for(const [fuel,count] of [['ALL',100],['ELECTRIC(BOV)',2],['PURE EV',8]])await insert({state,m:9,fuel,category:[],scope:fuel==='ALL'?[]:['ELECTRIC(BOV)','PURE EV'],count:count*multiplier});
 }
 const expected=new Map();
 for(const [g,{categories}] of Object.entries(groups)){
  for(const [f,{labels}] of Object.entries(fuels)){
   const values=(labels.length?labels:['ALL']).map((fuel,i)=>({fuel,count:g==='2w'&&f==='battery'&&!i?0:100+Object.keys(groups).indexOf(g)*10+Object.keys(fuels).indexOf(f)+i}));
   for(const {fuel,count} of values)await insert({fuel,category:categories,scope:labels,count,capture:fuel==='PURE EV'?later:time});
   expected.set(g+':'+f,values.reduce((sum,r)=>sum+r.count,0));
  }
 }
 // Decoys: never part of the requested state aggregate, month, category or fuel.
 for(const spec of [{state:'Goa'},{rto:'RTO DL1'},{m:10}])await insert({...spec,fuel:'ALL',category:[],scope:[],count:999});
 child=spawn(process.execPath,['server.mjs'],{env:{PATH:process.env.PATH,HOME:process.env.HOME,SystemRoot:process.env.SystemRoot,NODE_OPTIONS:process.env.NODE_OPTIONS,
  PORT:String(webPort),BIND_HOST:'127.0.0.1',NODE_ENV:'test',DATABASE_URL:db.href,PGSSL:'false',OEM_DATABASE_URL:'',COMMIT_SHA:'synthetic-db-rehearsal',
  REQUIRE_DATABASE_FOR_READINESS:'0',...(process.argv.includes('--concurrent')?{PUBLIC_RATE_LIMIT_MAX:'1200'}:{}),VAHAN_DISABLE_LIVE_REFRESH:'1',AI_QUERY_PROVIDER:'none',FACTOR_AGENT_PROVIDER:'none',QUERY_AGENT_MODE:'off',
  GEMINI_API_KEY:'',GROQ_API_KEY:'',TELEGRAM_BOT_TOKEN:'',TELEGRAM_ENABLE_POLLING:'0'},stdio:['ignore','pipe','pipe']});
 child.stdout.on('data',c=>log+=String(c));child.stderr.on('data',c=>log+=String(c));
 let health;
 for(let i=0;i<80;i++){try{health=await read('/health');if(health.storage==='postgres')break;}catch{}if(child.exitCode!==null)break;await new Promise(r=>setTimeout(r,250));}
 assert.equal(health?.storage,'postgres',log.slice(-2000));
 const rowSnapshot=async()=>JSON.stringify((await client.query('select * from registrations order by id')).rows);
 const initial=await rowSnapshot();
 for(const [key,count] of expected){
  const [group,fuel]=key.split(':');const selection={state:'Delhi',month,group,fuel};
  const result=await checkStateScope(selection,read,{now:new Date()});
  assert.equal(result.status,'match',key+': '+result.issues.join('; '));
  assert.equal(result.sources.dashboard.total,count);assert.equal(result.sources.map.total,count);
 }
 if(process.argv.includes('--concurrent')){
  // Rehearse overlapping evidence reads from six independent users.
  const scenarios=[...expected].flatMap(([key,count])=>Array.from({length:4},(_,i)=>({key,count,round:i})));
  const measurements=[];
  async function checkOne({key,count,round}){
    const [group,fuel]=key.split(':');const selection={state:'Delhi',month,group,fuel};
    const started=performance.now();const result=await checkStateScope(selection,read,{now:new Date()});
    measurements.push(performance.now()-started);
    assert.equal(result.status,'match',key+' concurrent '+round+': '+result.issues.join('; '));
    assert.equal(result.sources.dashboard.total,count);
    assert.equal(result.sources.map.total,count);
  }
  const started=performance.now();
  // Bounded 6-way workload, no external traffic, no source refresh.
  for(let i=0;i<scenarios.length;i+=6)await Promise.all(scenarios.slice(i,i+6).map(checkOne));
  measurements.sort((a,b)=>a-b);
  const percentile=p=>Math.round(measurements[Math.ceil(measurements.length*p)-1]);
  console.log(JSON.stringify({kind:'synthetic local HTTP+PG evidence load',checks:measurements.length,maxConcurrent:6,totalMs:Math.round(performance.now()-started),p50Ms:percentile(.5),p95Ms:percentile(.95),maxMs:Math.round(measurements.at(-1))}));
 }
 // Static article/manifest are explicitly synthetic; all DB and health
 // observations below use the real read-only loopback API.
 const nationalRead=async (relative,type)=>{
   if(relative==='/insights-editions.json')return {version:1,latest:'2026-09',editions:[{month:'2026-09',path:'/insights.html',status:'published'}]};
   if(relative==='/insights.html'){assert.equal(type,'html');return '<p>National data last verified: 31 Dec 2026, 3:20 pm IST</p><span>Sept 2026 · Verified edition</span><article class="hero">Monthly market brief · India Reported registrations<br><b>3600</b> Battery-electric registrations<br><b>360</b></article>';}
   if(relative.startsWith('/api/'))assert.match(relative,/savedStorage=postgres/);
   return read(relative);
 };
 const national=(await checkNationalConsistency(nationalRead)).results[0];
 assert.equal(national.status,'match',national.issues.join('; '));
 assert.equal(national.sources.dashboardCompare.total,3600);
 assert.equal(national.sources.map.ev,360);
 const fallback=(await checkNationalConsistency(async(p,t)=>p.startsWith('/api/map/')?{...await nationalRead(p,t),storage:'csv'}:nationalRead(p,t))).results[0];
 assert.equal(fallback.status,'not_comparable');
 assert.match(fallback.issues.join('; '),/Authoritative PostgreSQL evidence is unavailable/);
 assert.equal(await rowSnapshot(),initial,'read-only audit must not modify saved evidence');
 // A deliberately absent fuel component is never treated as zero.
 await client.query("delete from registrations where state='Delhi' and month=11 and vehicle_category_filter=$1 and fuel_type='PURE EV'",[context(groups['2w'].categories)]);
 const held=await checkStateScope({state:'Delhi',month,group:'2w',fuel:'battery'},read,{now:new Date()});
 assert.equal(held.status,'not_comparable');assert.equal(held.sources.dashboard,undefined);assert.equal(held.sources.map,undefined);
 // Emulate a mid-check database read failure. Strict Map evidence must
 // not silently serve a fallback cache even if the preceding health was OK.
 const queryPaths=buildStateAuditPaths(normalStateScope({state:'Delhi',month,group:'all',fuel:'all'}));
 assert.equal((await read('/health')).storage,'postgres');
 await client.query('alter table registrations rename to registrations_disposable_unavailable');
 try{
   const strict=await fetch(base+queryPaths.map);
   assert.equal(strict.status,503);assert.match((await strict.json()).error,/Saved PostgreSQL evidence unavailable/);
   const all=await fetch(base+queryPaths.dashboard);
   assert.ok(all.status>=500);assert.notEqual((await all.json()).storage,'postgres');
 }finally{await client.query('alter table registrations_disposable_unavailable rename to registrations');}
 assert.equal((await read('/health')).storage,'postgres');
 console.log('Disposable real HTTP/Postgres audit: all 16 category/fuel scopes match exactly, unrelated RTO/state/month excluded, explicit zero accepted, missing component withheld, no read-only writes, mid-check DB failure cannot masquerade as authoritative evidence, and a separate strict national audit reconciles 36/36 synthetic states.');
}finally{
 if(child&&child.exitCode===null){child.kill('SIGTERM');await new Promise(resolve=>{if(child.exitCode!==null||child.signalCode!==null)resolve();else child.once('exit',resolve);});}
 await client?.end().catch(()=>{});await pg.stop().catch(()=>{});await fs.rm(dir,{recursive:true,force:true});
}
