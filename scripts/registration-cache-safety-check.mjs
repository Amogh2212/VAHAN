import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {REGISTRATION_HEADERS,RegistrationFreshnessConflict,normalizeRegistrationRow,readRegistrationsCsv,validateRegistrationSaveRows} from '../lib/registrations.mjs';
delete process.env.DATABASE_URL;delete process.env.TELEGRAM_BOT_TOKEN;
process.env.NODE_ENV='test';process.env.VAHAN_DISABLE_LIVE_REFRESH='1';
const {persistScrapedRows,queryData,startMapRefreshJob,mapFiltersFromQuery}=await import('../server.mjs');
const row=(count,extra={})=>({year:2026,month:11,state:'Delhi',rto:'All Vahan4 Running Office',fuel_type:'ALL',fuel_segment:'NON_EV',
 fuel_filter:'ALL',vehicle_category_filter:'ALL',norms_filter:'ALL',vehicle_class_filter:'ALL',vehicle_count:count,
 scraped_at:'2026-12-31T08:00:00Z',source_url:'https://example.invalid/fixture',...extra});
const csv=rows=>REGISTRATION_HEADERS.join(',')+'\n'+rows.map(row=>REGISTRATION_HEADERS.map(key=>row[key]===null||row[key]===undefined?'':String(row[key])).join(',')).join('\n')+'\n';
const directory=await fs.mkdtemp(path.join(os.tmpdir(),'vahan-cache-check-'));
const file=path.join(directory,'registrations.csv');
const read=()=>readRegistrationsCsv(file);
const reject=p=>assert.rejects(p,RegistrationFreshnessConflict);
const persist=(rows,replaceContexts=true)=>persistScrapedRows(rows,{replaceContexts,cacheFile:file});
try{
 for(const count of [null,undefined,'',false,' ', 'none','—',-1,0.5,'5 invalid']){
  assert.equal(normalizeRegistrationRow(row(count)).vehicle_count,null);
  assert.throws(()=>validateRegistrationSaveRows([row(count)]),RegistrationFreshnessConflict);
 }
 assert.equal(normalizeRegistrationRow(row(0)).vehicle_count,0);
 assert.equal(normalizeRegistrationRow(row('0')).vehicle_count,0);
 for(const stamp of [undefined,null,'invalid']){
  assert.equal(normalizeRegistrationRow(row(0,{scraped_at:stamp})).scraped_at,null);
  assert.throws(()=>validateRegistrationSaveRows([row(0,{scraped_at:stamp})]),RegistrationFreshnessConflict);
 }
 // A malformed row in the same context as a valid sibling holds that context;
 // an unrelated explicit zero and a legacy unknown-time count remain readable.
 const bad=[row(100),row('',{fuel_type:'PETROL'}),row(0,{state:'Goa'}),row(77,{state:'Kerala',scraped_at:null})];
 const damaged=csv(bad);await fs.writeFile(file,damaged);
 const valid=await read();
 assert.deepEqual(valid.map(r=>[r.state,r.vehicle_count,r.scraped_at]),[
  ['Goa',0,'2026-12-31T08:00:00.000Z'],['Kerala',77,null],
 ]);
 const hold=await queryData({filters:{state:'Delhi',from:'2026-11',to:'2026-11'}},{readRegistrationCache:read});
 assert.equal(hold.dataStatus,'missing');assert.equal(hold.rows.length,0);
 await reject(persist([row(10,{state:'Goa',scraped_at:'2027-01-01T00:00:00Z'})]));
 assert.equal(await fs.readFile(file,'utf8'),damaged,'do not rewrite a damaged cache');
 // Local explicit replacement must remove stale component rows; repeated or
 // conflicting equal-time/older jobs must not overwrite the newer observation.
 await fs.writeFile(file,csv([row(100,{fuel_type:'PETROL'}),row(20,{fuel_type:'DIESEL'}),row(9,{state:'Goa'})]));
 const latest=row(130,{scraped_at:'2027-01-01T00:00:00Z'});
 await persist([latest]);assert.deepEqual((await read()).map(r=>[r.state,r.fuel_type,r.vehicle_count]),[['Delhi','ALL',130],['Goa','ALL',9]]);
 const snapshot=await fs.readFile(file,'utf8');
 await reject(persist([row(5)]));
 await reject(persist([{...latest,vehicle_count:131}]));
 await reject(persist([row('')]));
 await reject(persist([latest,latest]));
 await reject(persist([{...latest,explicit_zero:true}]));
 assert.equal(await fs.readFile(file,'utf8'),snapshot);
 await persist([latest]);assert.equal(await fs.readFile(file,'utf8'),snapshot);
 // Concurrent direct calls are serialized per file. Both unrelated writes
 // survive, and the older update cannot clobber the newer count.
 const future=row(140,{scraped_at:'2027-01-01T01:00:00Z'});
 const [first,older,unrelated]=await Promise.allSettled([persist([future]),persist([latest]),persist([row(22,{state:'Assam'})])]);
 assert.equal(first.status,'fulfilled');assert.equal(older.status,'rejected');assert.equal(unrelated.status,'fulfilled');
 assert.deepEqual((await read()).map(r=>[r.state,r.vehicle_count]),[['Assam',22],['Delhi',140],['Goa',9]]);
 assert.deepEqual(await fs.readdir(directory),['registrations.csv'],'temporary atomic write files removed');
 // A known-time acquisition may replace a legacy record with unknown time.
 await fs.writeFile(file,csv([row(7,{scraped_at:null})]));
 await persist([latest]);assert.equal((await read())[0].vehicle_count,130);
 // The Map must not show a raw source row before its save succeeds.
 const mapFilters=mapFiltersFromQuery('Vehicle registrations across India',{from:'2026-11',to:'2026-11'});
 const original=row(130),newer=row(999,{scraped_at:'2027-01-01T02:00:00Z'});
 let release;
 const gate=new Promise(resolve=>{release=resolve;});
 const mapJob=startMapRefreshJob({filters:mapFilters,baseRows:[original],
  groups:[{year:2026,months:[11],states:['Delhi'],label:'Delhi total'}],
  repair:{key:'fixture-cache',priorFilters:{...mapFilters,from:'2025-11',to:'2025-11'},queued:1,missing:[]},runScraper:async(_f,_g,_p,onRun)=>onRun({success:true,state:'Delhi',year:2026,months:[11],rows:[newer]}),
  saveRows:async()=>{await gate;throw new RegistrationFreshnessConflict('Fixture save held');},
 });
 assert.deepEqual(mapJob.liveRows,[],'unsaved raw result must remain hidden');
 release();await mapJob.promise;assert.equal(mapJob.status,'failed');assert.deepEqual(mapJob.liveRows,[]);
 const accepted=startMapRefreshJob({filters:mapFilters,baseRows:[original],
  groups:[{year:2026,months:[11],states:['Delhi'],label:'Delhi total'}],repair:{key:'fixture-accepted',priorFilters:{...mapFilters,from:'2025-11',to:'2025-11'},queued:1,missing:[]},
  runScraper:async(_f,_g,_p,onRun)=>onRun({success:true,state:'Delhi',year:2026,months:[11],rows:[newer]}),
  saveRows:async()=>({skipped:false,count:1,savedRows:[newer]}),
 });
 await accepted.promise;assert.equal(accepted.status,'complete');assert.equal(accepted.liveRows[0].vehicle_count,999);
 console.log('Registration cache safety: blank/malformed counts held, legacy timestamps preserved as unknown, atomic exact replacements, stale/equal/duplicate and concurrent writes verified.');
}finally{await fs.rm(directory,{recursive:true,force:true});}
