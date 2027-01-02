import assert from 'node:assert/strict';
import {states,groups,fuels,normalStateScope,buildStateAuditPaths,stateRegistrationEvidence,stateMapEvidence,checkStateScope,buildStateAuditCsv} from '../public/state-consistency-evidence.js';
process.env.NODE_ENV='test';
const {mapFiltersFromUrl,mapSummaryPayload}=await import('../server.mjs');
const now=new Date('2027-01-01T10:00:00Z'), time='2026-12-31T09:50:22.000Z', later='2026-12-31T09:50:23.000Z';
const defaults={state:'Delhi',month:'2026-11',group:'2w',fuel:'battery'};
const scope=normalStateScope(defaults,now);
const ctx=labels=>labels.length?[...labels].sort((a,b)=>a.localeCompare(b)).join('|'):'ALL';
function fixture(s){
 const paths=buildStateAuditPaths(s),filters=mapFiltersFromUrl(new URL(paths.map,'http://localhost'));
 const rows=(s.fuelLabels.length?s.fuelLabels:['ALL']).map((fuel_type,i)=>({state:s.state,rto:'All Vahan4 Running Office',year:2026,month:11,
   fuel_type,fuel_filter:ctx(s.fuelLabels),vehicle_category_filter:ctx(s.categories),vehicle_class_filter:'ALL',norms_filter:'ALL',
   vehicle_count:i?9:0,source_url:'https://example.invalid/fixture',scraped_at:i?later:time}));
 const total=rows.reduce((s,r)=>s+r.vehicle_count,0);
 const raw={storage:"postgres",filters:{state:s.state,rto:null,from:s.month,to:s.month,vehicleCategories:s.categories,fuelFilters:s.fuelLabels,vehicleClasses:[],norms:[]},
   rows,summary:{total},freshness:{latestMonth:s.month,lastFetchedAt:time}};
 const map={...mapSummaryPayload(rows,filters),storage:"postgres"};
 return {raw,map,paths,total};
}
for(const state of states)for(const group of Object.keys(groups))for(const fuel of Object.keys(fuels)){
 const s=normalStateScope({...defaults,state,group,fuel},now);
 const {raw,map,total}=fixture(s);
 try{assert.equal(stateRegistrationEvidence(s,raw,now).total,total);assert.equal(stateMapEvidence(s,map,now).total,total);}
 catch(e){throw new Error(state+' / '+group+' / '+fuel+': '+e.message+' '+JSON.stringify(map.filters));}
}
const {raw,map,paths}=fixture(scope);
const copy=structuredClone;
for(const mutate of [p=>p.storage="csv",p=>delete p.storage,p=>p.rows.pop(),p=>p.rows[0].state='Goa',p=>p.rows[0].fuel_type='DIESEL',p=>p.rows[0].explicit_zero=true,p=>p.rows[0].derived_from_exclusion=true,p=>p.rows[0].source_url='',p=>p.summary.total=99,p=>p.filters.vehicleCategories=[],p=>p.rows[0].vehicle_count=null,p=>p.rows[0].scraped_at='2026-11-29T00:00:00Z']){
 const bad=copy(raw);mutate(bad);assert.throws(()=>stateRegistrationEvidence(scope,bad,now));
}
for(const mutate of [p=>p.storage="csv",p=>delete p.storage,p=>p.states.pop(),p=>p.coverage.totalStates=36,p=>{p.coverage.observationWindow.to='2026-12-31T11:00:00.000Z';p.states.find(r=>r.state==='Delhi').evidenceThrough=p.coverage.observationWindow.to;},p=>p.filters.state='Goa',p=>p.states.find(r=>r.state==='Delhi').total=null,p=>p.states.find(r=>r.state==='Goa').total=0]){
 const bad=copy(map);mutate(bad);assert.throws(()=>stateMapEvidence(scope,bad,now));
}
const health={status:'ok',storage:'postgres',database:{status:'ok'},buildCommit:'fixture'};
let reads=[],mode='match';
const read=async path=>{
 reads.push(path);
 if(path==='/health')return mode==='race'&&reads.length>1?{...health,buildCommit:'different'}:health;
 if(path===paths.dashboard)return copy(raw);
 assert.equal(path,paths.map);const p=copy(map),r=p.states.find(r=>r.state==='Delhi'),w=p.coverage.observationWindow;
 if(mode==='missing')p.states.pop();
 if(['difference','differentWindow'].includes(mode)){r.total++;r.evTotal++;}
 if(mode==='differentWindow'){r.evidenceFrom=r.evidenceThrough=w.from=w.to='2026-12-31T10:00:00.000Z';}
 return p;
};
for(const [m,status] of [['match','match'],['difference','mismatch_overlapping_windows'],['differentWindow','mismatch_different_windows'],['missing','not_comparable']]){
 mode=m;reads=[];const result=await checkStateScope(defaults,read,{now});
 assert.equal(result.status,status);assert.deepEqual(reads,['/health',paths.dashboard,paths.map,'/health']);
 assert.match(buildStateAuditCsv(result),new RegExp(status));
}
mode='race';reads=[];await assert.rejects(()=>checkStateScope(defaults,read,{now}),/Deployment changed/);
const held=await checkStateScope(defaults,()=>assert.fail('unsupported capture must not read'),{now,captured:true});
assert.equal(held.status,'not_comparable');assert.match(buildStateAuditCsv(held),/No independent captured Dashboard/);
assert.equal(normalStateScope({...defaults,month:'2027-01'},now),null);
console.log('576 exact state/category/fuel parser and evidence combinations plus mismatch, missing/zero, CSV and deployment-race checks passed.');
