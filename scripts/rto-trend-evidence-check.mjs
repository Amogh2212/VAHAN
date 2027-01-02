import assert from "node:assert/strict";
import {prepareRtoTrend,rtoTrendSegments,prepareRtoFuelScopes} from "../public/rto-trend-evidence.js";
const rows=prepareRtoTrend([
 {date:"2026-07-05",ev:0,ice:10,total:10},
 {date:"2026-07-01",ev:10,ice:20,total:30},
 {date:"2026-07-02",ev:11,ice:21,total:32},
 {date:"2026-07-04",ev:-4,ice:7,total:3,status:"correction"},
 {date:"2026-07-06",ev:999,ice:0,total:999,status:"unavailable"},
 {date:"2026-07-06",ev:1,ice:2,total:3},
 {date:"2026-07-07",ev:2,ice:3,total:999},
 {date:"2026-07-08",ev:null,ice:5,total:null},
 {date:"2026-02-30",ev:999,ice:999,total:1998},
]);
assert.equal(rows.length,8);
assert.deepEqual(rows[2],{date:"2026-07-03",ev:null,ice:null,total:null});
assert.equal(rows[3].ev,-4);
assert.equal(rows[4].ev,0);
assert.deepEqual(rows[5],{date:"2026-07-06",ev:null,ice:null,total:null});
assert.equal(rows[6].total,null);
assert.equal(rows[7].ev,null);
assert.equal(rows[7].ice,5);
const path=rtoTrendSegments(rows,"ev",i=>10*i,value=>100-value);
assert.equal(path,"M0.0,90.0 L10.0,89.0 M30.0,104.0 L40.0,100.0 M60.0,98.0");
assert.deepEqual(prepareRtoTrend([{date:"2025-01-01",ev:1},{date:"2026-12-31",ev:2}]),[]);
const scopes=prepareRtoFuelScopes([
 {vehicleCategory:"2W",fuelGroup:"EV",total:0},{vehicleCategory:"2W",fuelGroup:"ICE",total:0},
 {vehicleCategory:"3W",fuelGroup:"EV",total:200},
 {vehicleCategory:"4W",fuelGroup:"EV",total:50},{vehicleCategory:"4W",fuelGroup:"EV",total:51},
 {vehicleCategory:"4W",fuelGroup:"ICE",total:"25"},
]);
assert.deepEqual(scopes,[{label:"2W",ev:0,ice:0,total:0},{label:"3W",ev:200,ice:null,total:null},{label:"4W",ev:null,ice:null,total:null}]);
assert.deepEqual(prepareRtoTrend(scopes,{categoryMode:true}),scopes);
assert.equal(prepareRtoTrend([{label:"4W",ev:3},{label:"2W",ev:1}],{categoryMode:true})[1].ev,null);
console.log("RTO chart evidence: calendar gaps, duplicate dates/scopes withheld, source corrections, true zero, conflicting total and partial fuel scopes passed.");
