import assert from "node:assert/strict";
import {formatDashboardTelegramResult as dashboard,formatMapTopStates as top,formatMapStateDetail as detail,formatMapComparison as compare,telegramMapRequest} from "../server.mjs";
const filters={state:"Delhi",from:"2026-11",to:"2026-11"};
const data={filters,dataStatus:"complete",summary:{total:100},trend:[{month:"2026-11",count:100}],fuelBreakdown:[{fuelType:"ELECTRIC(BOV)",count:2},{fuelType:"PURE EV",count:8},{fuelType:"PETROL",count:80},{fuelType:"PETROL/HYBRID",count:10}]};
assert.match(dashboard(data),/Total registrations: 100/);
assert.match(dashboard(data),/Battery-EV registrations: 10/);
assert.match(dashboard(data),/EV share: 10%/);
assert.match(dashboard({...data,fuelBreakdown:[]}),/EV share unavailable/);
assert.doesNotMatch(dashboard({...data,fuelBreakdown:[]}),/Battery-EV registrations: 0/);
assert.match(dashboard({...data,trend:[],summary:{total:0}}),/Registration count unavailable/);
assert.match(dashboard({...data,summary:{total:null}}),/Registration count unavailable/);
assert.match(dashboard({...data,summary:{total:0},trend:[{month:"2026-11",count:0}],fuelBreakdown:[]}),/Total registrations: 0/);
assert.match(dashboard({...data,dataStatus:"partial"}),/not a verified full-period total/);
assert.match(dashboard({...data,dataStatus:"refreshing"}),/not a verified full-period total/);
assert.match(dashboard({...data,filters:{...filters,from:"2026-10"}}),/not a verified full-period total/);
assert.match(dashboard({...data,filters:{...filters,selectedFuelTypes:["ELECTRIC(BOV)","PURE EV"]}}),/restricted fuel scope; adoption share unavailable/);
assert.doesNotMatch(dashboard({...data,filters:{...filters,selectedFuelTypes:["PETROL/HYBRID"]}}),/EV share:|Battery-EV registrations:/);
assert.match(dashboard({...data,fuelBreakdown:[...data.fuelBreakdown,{fuelType:"PURE EV",count:0}]}),/EV share unavailable/);
assert.match(dashboard({...data,fuelBreakdown:[{fuelType:"PETROL",count:100}]}),/EV share unavailable/);
const all = {filters:{...filters,state:null,metric:"ev_share"},states:[
  {state:"Delhi",status:"complete",total:100,evTotal:10,evShare:0.99},
  {state:"Goa",status:"complete",total:50,evTotal:5,evShare:0.1},
  {state:"Bihar",status:"complete",total:0,evTotal:0,evShare:0},
  {state:"Kerala",status:"incomplete",total:20,evTotal:20,evShare:1},
  {state:"Punjab",status:"complete",total:20,evTotal:null,evShare:0},
]};
assert.match(top(all),/Delhi: 10%/);
assert.doesNotMatch(top(all),/Kerala:|Punjab:|Bihar:/);
assert.match(detail(all,"Bihar"),/undefined \(zero registrations\)/);
assert.match(detail(all,"Punjab"),/unavailable/);
assert.match(compare(all,["Delhi","Goa"]),/Tie/);
assert.match(compare(all,["Delhi","Kerala"]),/Could not compare/);
const duplicate={...all,states:[...all.states,all.states[0]]};
assert.match(detail(duplicate,"Delhi"),/unavailable/);
const registration={filters:{...all.filters,metric:"registrations",selectedFuelTypes:["PURE EV"]},states:all.states.map(item=>({...item,registrationEvidence:true,evTotal:null}))};
assert.match(top(registration),/Delhi: 100 matching registrations/);
assert.match(detail(registration,"Bihar"),/0 matching registrations/);
assert.doesNotMatch(detail(registration,"Delhi"),/EV share/);
assert.match(compare(registration,["Delhi","Goa"]),/Difference: \+50 registrations/);
assert.match(detail({...registration,states:registration.states.map(r=>({...r,registrationEvidence:false}))},"Delhi"),/unavailable/);
const pair=telegramMapRequest("Compare Delhi and Maharashtra EV share in November 2026");
assert.deepEqual(pair.states,["Delhi","Maharashtra"]);
assert.equal(pair.filters.metric,"ev_share");
assert.equal(pair.filters.from,"2026-11");
assert.equal(pair.filters.state,null);
const fuels=telegramMapRequest("Delhi vs Maharashtra petrol and diesel registrations in November 2026");
assert.deepEqual(fuels.filters.selectedFuelTypes,["DIESEL","PETROL"]);
assert.throws(()=>telegramMapRequest("Delhi vs Delhi EV share November 2026"));
assert.throws(()=>telegramMapRequest("Delhi vs noida EV share November 2026"));
assert.throws(()=>telegramMapRequest("Delhi vs Maharashtra EV share"));
console.log("Manual bot evidence formatting and exact pair scope: passed");
