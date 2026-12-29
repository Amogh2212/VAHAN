import assert from "node:assert/strict";
import {aggregateStateLabels, canonicalAggregateState, matchesRegistrationState, reconcileAggregateStateAliases} from "../lib/state-aggregate-aliases.mjs";
import {auditMapStateEvidence, MAP_EV_FUEL_CONTEXT} from "../lib/map-evidence.mjs";
const groups=[
 ["Andaman and Nicobar Islands","Andaman & Nicobar Island",691,0,24],
 ["Dadra and Nagar Haveli","UT of DNH and DD",1827,0,30],
 ["Jammu & Kashmir","Jammu and Kashmir",12704,7,402],
];
const old="2026-12-07T12:00:00.000Z",fresh="2026-12-08T12:00:00.000Z";
const rto="All Vahan4 Running Office", category="TWO WHEELER(NT)|TWO WHEELER(T)";
const row=(state,fuel,count,time=old,extra={})=>({year:2026,month:11,state,rto,
 fuel_type:fuel,fuel_filter:fuel==="ALL"?"ALL":MAP_EV_FUEL_CONTEXT,
 vehicle_category_filter:category,norms_filter:"ALL",vehicle_class_filter:"ALL",
 vehicle_count:count,scraped_at:time,...extra});
const mapOpts={from:"2026-11",to:"2026-11",now:new Date("2026-12-30T00:00:00Z"),context:{vehicle_category_filter:category}};
for(const [canonical,alias,total,bov,pure] of groups){
 assert.deepEqual(aggregateStateLabels(canonical),[canonical,alias]);assert.equal(canonicalAggregateState(alias),canonical);
 const original=[row(alias,"ALL",total),row(alias,"ELECTRIC(BOV)",bov),row(alias,"PURE EV",pure)];
 assert.ok(original.every(x=>matchesRegistrationState(x,canonical)));
 const resolved=reconcileAggregateStateAliases(original);
 assert.equal(resolved.length,3);assert.ok(resolved.every(x=>x.state===canonical));assert.ok(original.every(x=>x.state===alias));
 const [map]=auditMapStateEvidence(original,{...mapOpts,states:[canonical,alias]});
 assert.equal(map.status,"complete");assert.equal(map.total,total);assert.equal(map.evTotal,bov+pure);assert.equal(auditMapStateEvidence(original,{...mapOpts,states:[canonical,alias]}).length,1);
 const newer=original.map(r=>({...r,state:canonical,scraped_at:fresh,vehicle_count:r.vehicle_count+1}));
 assert.deepEqual(reconcileAggregateStateAliases(original.concat(newer)).sort((a,b)=>a.fuel_type.localeCompare(b.fuel_type)),newer.sort((a,b)=>a.fuel_type.localeCompare(b.fuel_type)));
 const equalConflict=original.map(r=>({...r,state:canonical,vehicle_count:r.vehicle_count+1}));
 assert.equal(reconcileAggregateStateAliases(original.concat(equalConflict)).length,0);
 const same=original.map(r=>({...r,state:canonical}));assert.equal(reconcileAggregateStateAliases(original.concat(same)).length,3);
 const partialNew=[{...newer.find(r=>r.fuel_type==="ELECTRIC(BOV)")}];
 const evPair=reconcileAggregateStateAliases(original.filter(r=>r.fuel_type!=="ALL").concat(partialNew));
 assert.equal(evPair.length,2);assert.equal(evPair.reduce((s,r)=>s+r.vehicle_count,0),bov+pure);
 const split=[row(alias,"ELECTRIC(BOV)",bov),row(canonical,"PURE EV",pure)];
 assert.equal(reconcileAggregateStateAliases(split).length,0,"never reconstruct a fuel split from different labels");
 const office=row(alias,"ALL",100,old,{rto:"Test RTO"});
 assert.equal(matchesRegistrationState(office,canonical),false);assert.deepEqual(reconcileAggregateStateAliases([office]),[office]);
}
assert.deepEqual(aggregateStateLabels("Daman and Diu"),["Daman and Diu"],"do not merge historically separate Daman");
assert.deepEqual(aggregateStateLabels("INDIA TOTAL"),["INDIA TOTAL"]);
const delhi=row("Delhi","ALL",42);assert.deepEqual(reconcileAggregateStateAliases([delhi]),[delhi]);
console.log("State alias checks passed: all audited names, zero EV, latest coherent bundle, conflict withholding, no duplicate geography, RTO and national isolation.");
