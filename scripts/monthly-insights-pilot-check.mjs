import assert from "node:assert/strict";
import {editionMonths,validateSnapshot,collectSaved,buildEdition,writeNarrative,selectNarrative} from "../lib/monthly-insights-pilot.mjs";
const names=["Andaman and Nicobar Islands","Andhra Pradesh","Arunachal Pradesh","Assam","Bihar","Chandigarh","Chhattisgarh","Dadra and Nagar Haveli","Delhi","Goa","Gujarat","Haryana","Himachal Pradesh","Jammu & Kashmir","Jharkhand","Karnataka","Kerala","Ladakh","Lakshadweep","Madhya Pradesh","Maharashtra","Manipur","Meghalaya","Mizoram","Nagaland","Odisha","Puducherry","Punjab","Rajasthan","Sikkim","Tamil Nadu","Telangana","Tripura","Uttar Pradesh","Uttarakhand","West Bengal"];
const now=new Date("2026-12-22T12:00:00Z");
const periods=editionMonths("2026-11",now);
assert.deepEqual(periods,{current:"2026-11",previous:"2026-10",priorYear:"2025-11"});
assert.throws(()=>editionMonths("2026-12",now));
assert.throws(()=>editionMonths("2026-13",now));
const scopeCategories={all:[],"2w":["TWO WHEELER(NT)","TWO WHEELER(T)"],"3w":["THREE WHEELER(NT)","THREE WHEELER(T)"],"4w":["LIGHT MOTOR VEHICLE","LIGHT PASSENGER VEHICLE"]};
function payload(month,scope,count=10000,ev=1000){
  return {filters:{from:month,to:month,metric:"ev_share",vehicleCategories:scopeCategories[scope]},
    coverage:{availableStates:36,totalStates:36},states:names.map(state=>({state,status:"complete",total:count,evTotal:ev,missingMonths:[]}))};
}
const full=payload("2026-11","all");
assert.equal(validateSnapshot(full,"2026-11","all").total,360000);
assert.equal(validateSnapshot(full,"2026-10","all").complete,false);
assert.equal(validateSnapshot(full,"2026-11","2w").complete,false);
const missing=structuredClone(full);missing.states.pop();
assert.equal(validateSnapshot(missing,"2026-11","all").total,null);
const duplicate=structuredClone(full);duplicate.states[1]=duplicate.states[0];
assert.equal(validateSnapshot(duplicate,"2026-11","all").issue,"duplicate_or_unknown_state");
const invalid=structuredClone(full);invalid.states[0].evTotal=10001;
assert.equal(validateSnapshot(invalid,"2026-11","all").complete,false);
const mismatched=structuredClone(full);mismatched.filters.fuelFilters=["DIESEL"];
assert.equal(validateSnapshot(mismatched,"2026-11","all").complete,false);
const snapshots={};
for(const [m,total] of [["2026-11",10000],["2026-10",8000],["2025-11",5000]])for(const scope of Object.keys(scopeCategories)){
  const count=scope==="all"?total:total/5;
  snapshots[m+"/"+scope]=validateSnapshot(payload(m,scope,count,count/10),m,scope);
}
const edition=buildEdition({periods,snapshots});
assert.equal(edition.brief.total,360000);
assert.equal(edition.brief.mom.pct,25);
assert.equal(edition.brief.yoy.pct,100);
assert.equal(edition.categories[0].evShare,10);
assert.equal(edition.status,"draft-only");
assert.equal(edition.publishable,false);
assert.equal(edition.outlook,null);
assert.equal(edition.manufacturers.available,false);
const evChange=buildEdition({periods,snapshots:{...snapshots,
  "2026-11/all":validateSnapshot(payload("2026-11","all",12000,800),"2026-11","all"),
  "2026-10/all":validateSnapshot(payload("2026-10","all",10000,1000),"2026-10","all"),
}});
assert.equal(evChange.electricMom.change,-7200);
assert.equal(evChange.electricMom.pct,-20);
assert.equal(evChange.electricMom.shareChangePoints,-3.33);
assert.equal(evChange.electricMom.otherChange,79200);
assert.equal(evChange.electricMom.change+evChange.electricMom.otherChange,evChange.brief.mom.delta);
assert.ok(evChange.facts.some(f=>f.id==="mom-ev"&&f.text.includes("fell")));
assert.ok(evChange.facts.some(f=>f.id==="next"&&f.text.includes("battery-electric share falls")));
const noBaseline=buildEdition({periods,snapshots:{...snapshots,"2026-10/all":validateSnapshot(missing,"2026-10","all")}});
assert.equal(noBaseline.electricMom,null);
assert.ok(!noBaseline.facts.some(f=>f.id==="mom-ev"));

delete snapshots["2025-11/all"];
snapshots["2026-11/2w"]=validateSnapshot(missing,"2026-11","2w");
const partial=buildEdition({periods,snapshots});
assert.equal(partial.brief.yoy,null);
assert.equal(partial.categories[0].available,false);
assert.ok(partial.blockers.includes("Prior-year month incomplete"));
const ids=edition.facts.filter(f=>f.section==="brief").map(f=>f.id);
const brief=edition.facts.filter(f=>f.section==="brief");
assert.equal(selectNarrative(brief,["fabricated"]),null);
assert.equal(selectNarrative(brief,[ids[0],ids[0]]),null);
assert.equal(selectNarrative(brief,ids.reverse()),brief.slice().reverse().map(f=>f.text).join(" "));
let called=0;
const rejected=await writeNarrative(edition,{env:{GROQ_API_KEY:"fixture"},fetchImpl:async()=>{called++;return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({ids:["fabricated"]})}}]})}}});
assert.ok(called>0);
assert.equal(rejected.narrative.brief.source,"rules");
const accepted=await writeNarrative(edition,{env:{GROQ_API_KEY:"fixture"},fetchImpl:async(url,req)=>{const facts=JSON.parse(JSON.parse(req.body).messages[1].content);return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({ids:facts.map(f=>f.id).reverse()})}}]})}}});
assert.equal(accepted.narrative.brief.source,"groq-selected");
assert.equal(accepted.narrative.brief.text,brief.slice().reverse().map(f=>f.text).join(" "));
let reads=0;
const gathered=await collectSaved("2026-11",{now,includeHistory:false,fetchImpl:async(url,opts)=>{assert.equal(opts.method,"GET");reads++;const m=url.searchParams.get("from"),scope=url.searchParams.get("vehicleSegment")??"all";return {ok:true,json:async()=>payload(m,scope)}}});
assert.equal(reads,12);
assert.equal(gathered.snapshots["2026-11/all"].complete,true);
console.log("Monthly Insights: coverage, scope, calculations, no-write collector and Groq guard tests passed.");
