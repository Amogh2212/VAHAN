import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import net from 'node:net';
import {spawn} from 'node:child_process';
import EmbeddedPostgres from 'embedded-postgres';
import {query, closePool} from '../lib/db.mjs';
import {upsertRegistrationRows,queryRegistrationRows,queryRegistrationFreshness} from '../lib/registrations.mjs';
import {upsertGoogleUser,createSession,currentUser,exportUserData,destroySession} from '../lib/auth.mjs';
import {createRtoDailyPin,listRtoDailyPins,enqueueRtoDailyJob,claimRtoDailyJob,upsertRtoDailyConfigs,previewRtoDailyCycle,rtoDailyCycleSummary} from '../lib/rto-daily-snapshots.mjs';

// Never use the caller's database URLs. All fixture accounts and data are disposable.
for(const k of ['DATABASE_URL','DATABASE_URL_UNPOOLED','OEM_DATABASE_URL','OEM_DATABASE_URL_UNPOOLED','GROQ_API_KEY','GEMINI_API_KEY','TELEGRAM_BOT_TOKEN']) delete process.env[k];
process.env.PGSSL='false';
process.env.NODE_ENV='test';
process.env.VAHAN_DISABLE_LIVE_REFRESH='1';
process.env.AI_QUERY_PROVIDER='none';
process.env.TELEGRAM_ENABLE_POLLING='0';
const freePort=async()=>{const s=net.createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const p=s.address().port;await new Promise(r=>s.close(r));return p};
const pgPort=await freePort(), httpPort=await freePort();
const pw=()=>crypto.randomBytes(24).toString('hex');
const ownerPassword=pw(), dir=await fs.mkdtemp(path.join(os.tmpdir(),'vahan-role-pilot-'));
const pg=new EmbeddedPostgres({databaseDir:dir,user:'pilot_owner',password:ownerPassword,port:pgPort,persistent:false,postgresFlags:['-h','127.0.0.1','-k',''],initdbFlags:['--locale=C'],onLog:()=>{}});
let child, fail, pass=0;
const url=(name,pass)=>{const u=new URL('postgresql://127.0.0.1:'+pgPort+'/role_fixture?sslmode=disable'); u.username=name;u.password=pass;return u.toString()};
const setRole=async(dsn)=>{await closePool();process.env.DATABASE_URL=dsn};
const ok=(label)=>{pass++;console.log('PASS '+label)};
const denied=async(label,sql)=>{await assert.rejects(()=>query(sql),e=>e.code==='42501');ok(label)};
const schema=await fs.readFile(new URL('../db/schema.sql',import.meta.url),'utf8');
const grants=await fs.readFile(new URL('../db/security-role-pilot.sql',import.meta.url),'utf8');
try{
 await pg.initialise();await pg.start();await pg.createDatabase('role_fixture');
 const admin=url('pilot_owner',ownerPassword);
 await setRole(admin);
 await query(schema);
 await query(grants);
 await query(grants);
 ok('role groups created and grants idempotent; no production connection');
 const dsns={};
 for(const [key,group] of Object.entries({web:'vahan_web_runtime',map:'vahan_map_collector',daily:'vahan_daily_collector',reader:'vahan_analytics_reader'})){
   const role='fixture_'+key, password=pw();
   // hard-coded role names and generated hex passwords, only disposable cluster
   await query("create role "+role+" login password '"+password+"' nosuperuser nocreatedb nocreaterole noreplication nobypassrls");
   await query('grant '+group+' to '+role);
   dsns[key]=url(role,password);
 }
 const record={year:2026,month:11,state:'Delhi',rto:'All Vahan4 Running Office',fuel_segment:'NON_EV',fuel_type:'ALL',fuel_filter:'ALL',vehicle_category_filter:'ALL',norms_filter:'ALL',vehicle_class_filter:'ALL',vehicle_count:123,scraped_at:'2026-12-02T00:00:00Z',source_url:'https://example.invalid/fixture'};
 await setRole(dsns.map);
 await upsertRegistrationRows([record]);ok('map collector can save via guarded registration writer');
 await denied('map collector cannot read users','select email from users');
 await denied('map collector cannot read sessions','select id from sessions');
 await denied('map collector cannot change daily jobs','update rto_daily_jobs set status=\'failed\'');
 await denied('map collector cannot truncate registrations','truncate registrations');
 await denied('map collector cannot change table schema','alter table registrations add column unauthorized text');
 await setRole(dsns.reader);
 assert.equal((await queryRegistrationRows({state:'Delhi',from:'2026-11',to:'2026-11'}))[0].vehicle_count,123);ok('reader can read existing aggregate through application query');
 await denied('reader cannot write registrations','update registrations set vehicle_count=0');
 await denied('reader cannot read account details','select email from users');
 await denied('reader cannot read sessions','select id from sessions');
 await denied('reader cannot read operational errors','select errors from rto_daily_collection_runs');
 await denied('reader cannot read user pins','select user_id from rto_daily_pins');
 await setRole(dsns.web);
 const user=await upsertGoogleUser({sub:'synthetic-user',email:'fixture@example.invalid',name:'Fixture'});
 const session=await createSession(user.id);
 assert.equal((await currentUser({headers:{cookie:'vahan_session='+session.id}})).id,user.id);
 assert.equal((await exportUserData(user.id)).user.email,'fixture@example.invalid');
 ok('web role can perform normal account/session operations');
 const pin=await createRtoDailyPin({userId:user.id,state:'Delhi',rto:'fixture office'});
 assert(pin.created); assert.equal((await listRtoDailyPins({userId:user.id})).length,1);ok('web role can save user pin');
 const job=await enqueueRtoDailyJob({state:'Delhi',rto:'fixture office',snapshotDate:'2026-12-30',targetMonth:'2026-12'});
 assert.equal(job.status,'queued');ok('web role can enqueue existing admin collection flow');
 await upsertRegistrationRows([{...record,vehicle_count:124,scraped_at:'2026-12-03T00:00:00Z'}]);ok('web role retains on-demand refresh save permission');
 await denied('web runtime cannot create schema objects','create table unauthorized_runtime_table (id int)');
 await denied('web runtime cannot change table schema','alter table registrations add column unauthorized text');
 await denied('web runtime cannot truncate historical data','truncate registrations');
 await denied('web runtime cannot change daily observation history','update rto_registration_observations set month_to_date_total=0');
 await denied('web runtime cannot create database roles','create role unauthorized_runtime_role');
 // Exercise the live entry point with restricted credentials and no external requests.
 const origin='http://127.0.0.1:'+httpPort;
 assert.equal(JSON.parse(await fs.readFile(new URL('../package.json',import.meta.url),'utf8')).scripts['start:runtime'],'node server.mjs');
 child=spawn(process.execPath,['server.mjs'],{cwd:process.cwd(),env:{PATH:process.env.PATH,HOME:process.env.HOME,PORT:String(httpPort),BIND_HOST:'127.0.0.1',NODE_ENV:'production',DATABASE_URL:dsns.web,PGSSL:'false',APP_BASE_URL:'https://example.invalid',CSRF_SECRET:pw(),RATE_LIMIT_STORE:'database',REQUIRE_DATABASE_FOR_READINESS:'1',VAHAN_DISABLE_LIVE_REFRESH:'1',AI_QUERY_PROVIDER:'none',FACTOR_AGENT_ENABLED:'0',TELEGRAM_ENABLE_POLLING:'0'},stdio:'ignore'});
 let ready=false; for(let i=0;i<100;i++){try{if((await fetch(origin+'/ready',{signal:AbortSignal.timeout(500)})).ok){ready=true;break}}catch{}if(child.exitCode!==null)break;await new Promise(r=>setTimeout(r,100))}
 assert(ready,'restricted runtime readiness');ok('restricted runtime starts with pre-applied schema and DB rate-limit store');
 const response=await fetch(origin+'/api/registrations?state=Delhi&from=2026-11&to=2026-11');
 assert.equal(response.status,200);assert.equal((await response.json()).summary.total,124);ok('live HTTP registration lookup works with restricted credentials');
 const privateResponse=await fetch(origin+'/api/account/export',{headers:{cookie:'vahan_session='+session.id}});
 assert.equal(privateResponse.status,200);assert.equal((await privateResponse.json()).account.user.email,'fixture@example.invalid');ok('authenticated HTTP account works with restricted credentials');
 await destroySession(session.id);ok('web can revoke session');
 await setRole(dsns.daily);
 await upsertRtoDailyConfigs([{state:'Delhi',rto:'fixture office',enabled:true,priority:1}]);
 const cycle=await previewRtoDailyCycle({state:'Delhi'});assert(cycle);ok('daily role can prioritize monitored RTO config');
 const claimed=await claimRtoDailyJob({runId:job.runId,workerId:'fixture-worker'});assert.equal(claimed.id,job.id);ok('daily role can claim queued collection job');
 assert(await rtoDailyCycleSummary(job.runId));ok('daily role can summarize collection queue');
 await denied('daily role cannot read emails','select email from users');
 await denied('daily role cannot read sessions','select id from sessions');
 await denied('daily role cannot read Telegram codes','select code from telegram_link_codes');
 await denied('daily role cannot change national aggregate totals','update registrations set vehicle_count=0');
 await denied('daily role cannot alter database schema','alter table rto_daily_jobs add column unauthorized text');
 await setRole(admin);
 await query(schema);ok('schema owner can still rerun migrations');
 console.log('TOTAL SECURITY ROLE PILOT CHECKS:',pass);
}catch(e){fail=e;console.error('PILOT STOPPED:',e.message)}
finally{if(child){child.kill();await new Promise(r=>{if(child.exitCode!==null)return r();child.once('exit',r);setTimeout(r,1500)})}await closePool();await pg.stop().catch(()=>{});await fs.rm(dir,{recursive:true,force:true})}
if(fail)process.exitCode=1;
