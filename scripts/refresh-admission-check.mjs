import assert from 'node:assert/strict';
import {activeRefreshJob,reserveRefreshSlot,estimateRefreshWork} from '../lib/refresh-admission.mjs';
const job=(status,createdAt,payload={})=>({status,createdAt,payload});
assert.equal(activeRefreshJob(job('pending',1)),true);
assert.equal(activeRefreshJob(job('complete',1,null)),true,'finalizing payload must occupy a slot');
assert.equal(activeRefreshJob({...job('failed',1,null),finishedAt:2}),false);
const limits={maxActive:2,maxRetained:4};
const jobs=new Map([['pending',job('pending',1)],['finalizing',job('complete',2,null)],['finished',job('complete',3)]]);
assert.deepEqual(reserveRefreshSlot(jobs,limits),{admitted:false,reason:'active_capacity',active:2,evicted:[]});
assert.equal(jobs.size,3);
jobs.set('finalizing',{...jobs.get('finalizing'),payload:{},finishedAt:4});
jobs.set('finished-old',job('failed',0));
const admitted=reserveRefreshSlot(jobs,limits);
assert.deepEqual(admitted.evicted,['finished-old']);assert.equal(admitted.admitted,true);
assert.equal(jobs.has('pending'),true);assert.equal(jobs.size,3);
jobs.set('new',job('pending',5));
assert.equal(reserveRefreshSlot(jobs,limits).admitted,false);
// Completion order, not launch order, determines oldest finished evidence.
const reordered=new Map([
 ['launched-first',{...job('complete',1),finishedAt:8}],
 ['launched-second',{...job('complete',2),finishedAt:4}],
 ['later',{...job('complete',3),finishedAt:9}],
]);
assert.deepEqual(reserveRefreshSlot(reordered,{maxActive:1,maxRetained:3}).evicted,['launched-second']);
assert.equal(reordered.has('launched-first'),true);
const cooldown=new Map([['protected-old',{...job('complete',1),repair:true}],['protected-new',{...job('complete',2),repair:true}]]);
assert.equal(reserveRefreshSlot(cooldown,{maxActive:1,maxRetained:2,evictable:j=>!j.repair}).reason,'retention_capacity');
assert.equal(cooldown.size,2);
assert.throws(()=>reserveRefreshSlot(jobs,{maxActive:2,maxRetained:2}),/Invalid/);
assert.deepEqual(estimateRefreshWork([{months:[1,2,3],fuels:2},{months:[5],fuels:0}],g=>g.fuels),{sourceScopes:3,contextMonths:7});
assert.deepEqual(estimateRefreshWork([]),{sourceScopes:0,contextMonths:0});
assert.throws(()=>estimateRefreshWork([{months:[1,1]}]),/Invalid/);
console.log('Refresh registry: active + finalizing cap, no active eviction, oldest completed pruning, protected cooldown and invalid settings passed.');
