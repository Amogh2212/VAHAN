import assert from "node:assert/strict";
import {
  fetchPublicDashboardRows,
  fetchPublicFuelDistribution,
  fetchPublicRtoStockSegment,
  parsePublicCategoryDistribution,
  parsePublicFuelDistribution,
  parsePublicMonthlyCounts,
  parsePublicTopMakers,
  publicChartQueryString,
  publicMonthlyQueryString,
  publicRtoCode,
  publicStateCode,
  publicVehicleClassValue,
} from "../lib/public-dashboard-client.mjs";

assert.equal(publicStateCode("Uttar Pradesh", "Noida - UP16 (13-NOV-2017)"), "UP");
assert.equal(publicStateCode("Maharashtra"), "MH");
const officialStateCodes = new Map([
  ["Andaman & Nicobar Island", "AN"], ["Andhra Pradesh", "AP"], ["Arunachal Pradesh", "AR"],
  ["Assam", "AS"], ["Bihar", "BR"], ["Chandigarh", "CH"], ["Chhattisgarh", "CG"],
  ["Delhi", "DL"], ["Goa", "GA"], ["Gujarat", "GJ"], ["Haryana", "HR"],
  ["Himachal Pradesh", "HP"], ["Jammu & Kashmir", "JK"], ["Jharkhand", "JH"],
  ["Karnataka", "KA"], ["Kerala", "KL"], ["Ladakh", "LA"], ["Lakshadweep", "LD"],
  ["Madhya Pradesh", "MP"], ["Maharashtra", "MH"], ["Manipur", "MN"], ["Meghalaya", "ML"],
  ["Mizoram", "MZ"], ["Nagaland", "NL"], ["Odisha", "OR"], ["Puducherry", "PY"],
  ["Punjab", "PB"], ["Rajasthan", "RJ"], ["Sikkim", "SK"], ["Tamil Nadu", "TN"],
  ["Telangana", "TG"], ["Tripura", "TR"], ["UT of DNH and DD", "DD"],
  ["Uttar Pradesh", "UP"], ["Uttarakhand", "UK"], ["West Bengal", "WB"],
]);
for (const [state, code] of officialStateCodes) {
  assert.equal(publicStateCode(state), code, `${state} should use the official Public Dashboard code`);
}
assert.equal(publicRtoCode("Noida - UP16 (13-NOV-2017)"), "16");
assert.equal(publicRtoCode("All Vahan4 Running Office"), "0");
assert.match(publicMonthlyQueryString({ vehicleSubCategories: ["LMV", "LPV"] }), /vehicleSubCategories%5B%5D=LMV.*vehicleSubCategories%5B%5D=LPV/);
assert.match(publicMonthlyQueryString({ vehicleFuels: ["PURE EV"] }), /vehicleFuels%5B%5D=PURE\+EV/);
assert.match(publicMonthlyQueryString({ vehicleType: "", archiveTypePA: "" }), /vehicleType=&archiveTypePA=/);
assert.match(publicChartQueryString({ vehicleSubCategories: ["LMV", "LPV"] }), /vehicleSubCategories=LMV%2CLPV/);
assert.equal(publicVehicleClassValue("MOTOR CAR"), "Motor Car");
assert.equal(publicVehicleClassValue("BUS"), "Bus");
assert.equal(publicVehicleClassValue("GOODS CARRIER"), "Goods Carrier");
assert.equal(publicVehicleClassValue("E-RICKSHAW(P)"), "e-Rickshaw(P)");
assert.equal(publicVehicleClassValue("M-CYCLE/SCOOTER"), "M-Cycle/Scooter");

const monthlyResponse = [
  { yearAsString: "2026-August", registeredVehicleCount: 3329 },
  { yearAsString: "2026-February", registeredVehicleCount: "3,914" },
];
assert.deepEqual([...parsePublicMonthlyCounts(monthlyResponse, 2026)], [[8, 3329], [2, 3914]]);
assert.deepEqual(parsePublicTopMakers({ labels: ["Maker A", "Maker B"], datasets: [{ data: [90, "10"] }] }), [
  { maker: "Maker A", count: 90, rank: 1 },
  { maker: "Maker B", count: 10, rank: 2 },
]);
assert.deepEqual(parsePublicTopMakers({ labels: [], datasets: [{ data: [] }] }), []);
assert.deepEqual(parsePublicCategoryDistribution({ labels: ["TWO WHEELER(NT)"], data: [125] }), [
  { category: "TWO WHEELER(NT)", count: 125 },
]);
assert.throws(() => parsePublicTopMakers({ labels: ["A"], datasets: [{ data: [] }] }), /invalid top-maker response/);
assert.throws(() => parsePublicTopMakers({ labels: ["A", "A"], datasets: [{ data: [1, 1] }] }), /invalid top-maker value/);
assert.throws(() => parsePublicTopMakers({ labels: ["A", "B"], datasets: [{ data: [1, 2] }] }), /ranking order/);
assert.throws(() => parsePublicCategoryDistribution({ labels: ["2W", "2W"], data: [1, 2] }), /category-distribution value/);

assert.deepEqual(parsePublicFuelDistribution({labels:["PETROL","PURE EV"],data:["1,000",0]}),[{fuelType:"PETROL",count:1000},{fuelType:"PURE EV",count:0}]);
for(const data of [[100,""],[100,null],[100,"0 unavailable"],[100,0.5],[100,-1]]){
 assert.throws(()=>parsePublicFuelDistribution({labels:["PETROL","PURE EV"],data}),/invalid fuel-distribution value/);
}
assert.throws(()=>parsePublicFuelDistribution({labels:["PETROL","petrol"],data:[100,0]}),/invalid fuel-distribution value/);
const requests = [];
const fetchImpl = async (url, options) => {
  requests.push({ url, options });
  if (url.includes("fueltypedonutchart")) {
    return new Response(JSON.stringify({ labels: ["PETROL", "PURE EV"], data: [100, 25] }), { status: 200 });
  }
  return new Response(JSON.stringify(monthlyResponse), { status: 200 });
};

const rows = await fetchPublicDashboardRows({
  state: "Uttar Pradesh",
  rto: "Noida - UP16 (13-NOV-2017)",
  year: 2026,
  months: [8],
  fuels: ["PURE EV"],
  vehicleCategories: ["LIGHT MOTOR VEHICLE", "LIGHT PASSENGER VEHICLE"],
  vehicleClasses: ["MOTOR CAR"],
  fetchImpl,
});
assert.equal(rows.length, 1);
assert.equal(rows[0].vehicle_count, 3329);
assert.equal(rows[0].vehicle_category_filter, "LIGHT MOTOR VEHICLE|LIGHT PASSENGER VEHICLE");
assert.match(requests[0].url, /stateCode=UP/);
assert.match(requests[0].url, /rtoCode=16/);
assert.match(requests[0].url, /vehicleSubCategories%5B%5D=LIGHT\+MOTOR\+VEHICLE/);
assert.match(requests[0].url, /vehicleClasses%5B%5D=Motor\+Car/);
assert.match(requests[0].url, /vehicleFuels%5B%5D=PURE\+EV/);
assert.match(requests[0].url, /calendarType=3/);
assert.match(requests[0].url, /vehicleType=&/);
assert.match(requests[0].url, /archiveTypePA=&archiveTypeTA=&archiveTypeNA=/);
assert.deepEqual(requests[0].options.headers, {
  accept: "*/*",
  "x-requested-with": "XMLHttpRequest",
  referer: "https://analytics.parivahan.gov.in/analytics/publicdashboard/vahan?lang=en",
});

await assert.rejects(fetchPublicDashboardRows({
  state: "Uttar Pradesh",
  rto: "Noida - UP16 (13-NOV-2017)",
  year: 2026,
  months: [8],
  fuels: ["PLUG-IN HYBRID EV"],
  fetchImpl: async () => new Response(JSON.stringify([]), { status: 200 }),
}), /missing evidence is not zero/);

const sourceZeroRows = await fetchPublicDashboardRows({
  state: "Uttar Pradesh",
  rto: "Noida - UP16 (13-NOV-2017)",
  year: 2026,
  months: [8],
  fuels: ["PLUG-IN HYBRID EV"],
  fetchImpl: async () => new Response(JSON.stringify([{ yearAsString: "2026-August", registeredVehicleCount: 0 }]), { status: 200 }),
});
assert.equal(sourceZeroRows[0].vehicle_count, 0);
assert.equal(sourceZeroRows[0].archive_scope, "ACTIVE_ONLY");

await assert.rejects(fetchPublicDashboardRows({
  state: "Karnataka", year: 2025, months: [8],
  fuels: ["PLUG-IN HYBRID EV"], vehicleClasses: ["MOTOR CAR"],
  fetchImpl: async () => new Response(JSON.stringify([
    { yearAsString: "2025-May", registeredVehicleCount: 1 },
    { yearAsString: "2025-April", registeredVehicleCount: 0 },
  ]), { status: 200 }),
}), /missing evidence is not zero/);
assert.deepEqual([...parsePublicMonthlyCounts([
 {yearAsString:"2026-January",registeredVehicleCount:0},
 {yearAsString:"2026-February",registeredVehicleCount:"0"},
 {yearAsString:"2026-March",registeredVehicleCount:"1,23,456"}
],2026)],[[1,0],[2,0],[3,123456]]);
for(const count of [null,undefined,"","—",true,-1,"-1",1.2,"1.2","3 unavailable","1,2,3",Number.MAX_SAFE_INTEGER+1]){
 assert.throws(()=>parsePublicMonthlyCounts([{yearAsString:"2026-January",registeredVehicleCount:count}],2026),/invalid monthly registration count/);
}
assert.throws(()=>parsePublicMonthlyCounts([
 {yearAsString:"2026-January",registeredVehicleCount:0},
 {yearAsString:"2026-January",registeredVehicleCount:10}
],2026),/duplicate monthly/);
let multipleRequests=0;
await assert.rejects(fetchPublicDashboardRows({
 state:"Delhi",year:2026,months:[1],fuels:["PURE EV","ELECTRIC(BOV)"],
 fetchImpl:async()=>new Response(JSON.stringify(++multipleRequests===1?[{yearAsString:"2026-January",registeredVehicleCount:9}]:[]),{status:200}),
}),/missing evidence is not zero/);
let archiveRequest = 0;
const archivedFallbackRows = await fetchPublicDashboardRows({
  state: "Punjab",
  year: 2025,
  months: [6],
  vehicleClasses: ["E-RICKSHAW(P)"],
  fetchImpl: async (url) => {
    archiveRequest += 1;
    if (archiveRequest === 1) return new Response(JSON.stringify([]), { status: 200 });
    assert.match(url, /archiveTypePA=PERMANENT_ARCHIVE/);
    assert.match(url, /archiveTypeTA=TEMPORARY_ARCHIVE/);
    return new Response(JSON.stringify([{ yearAsString: "2025-June", registeredVehicleCount: 965 }]), { status: 200 });
  },
});
assert.equal(archivedFallbackRows[0].vehicle_count, 965);
assert.equal(archivedFallbackRows[0].archive_scope, "ACTIVE_AND_ARCHIVED");

const distribution = await fetchPublicFuelDistribution({
  state: "Uttar Pradesh",
  rto: "Noida - UP16 (13-NOV-2017)",
  year: 2026,
  vehicleCategories: ["LIGHT MOTOR VEHICLE", "LIGHT PASSENGER VEHICLE"],
  fetchImpl,
});
assert.deepEqual(distribution, [{ fuelType: "PETROL", count: 100 }, { fuelType: "PURE EV", count: 25 }]);
assert.match(requests[1].url, /vehicleSubCategories=LIGHT\+MOTOR\+VEHICLE%2CLIGHT\+PASSENGER\+VEHICLE/);

// This older contract fixture now uses the exact catalog and explicit
// headline required by the newer stock-source adapter.
const stockScope = {
  state: "Uttar Pradesh", rto: "Noida - UP16 (13-NOV-2017)",
  vehicleCategories: ["TWO WHEELER(NT)", "TWO WHEELER(T)"],
  vehicleClasses: [], fuels: ["PURE EV", "ELECTRIC(BOV)"],
};
const stockHtml = `<select id="stateCode"><option value="UP">Uttar Pradesh</option></select>
<select id="vehicleSubCategory"><option value="TWO WHEELER(NT)">TWO WHEELER(NT)</option><option value="TWO WHEELER(T)">TWO WHEELER(T)</option></select>
<select id="vehicleClass"><option value="">All</option></select>
<select id="vehicleFuel"><option value="PURE EV">PURE EV</option><option value="ELECTRIC(BOV)">ELECTRIC(BOV)</option></select>`;
function stockSource({counts=[80,40],makers=[70,20],headline=String(counts.reduce((a,b)=>a+b,0))}={}){
  const requests=[];
  return {requests,fetchImpl: async url=>{
    requests.push(url);
    const pathname=new URL(url).pathname;
    if(pathname.endsWith("/vahan"))return new Response(stockHtml);
    if(pathname.endsWith("/json_rtos"))return Response.json([{stateCode:"UP",rtoCode:16,rtoName:"Noida - UP16"}]);
    if(pathname.endsWith("dashboardcount"))return Response.json(headline===null?{}:{totalTransactions:headline});
    if(pathname.endsWith("top5Makerchart"))return Response.json({labels:makers.map((_,i)=>`Maker ${i}`),datasets:[{data:makers}]});
    if(pathname.endsWith("categoriesdonutchart"))return Response.json({labels:stockScope.vehicleCategories.slice(0,counts.length),data:counts});
    throw new Error("Unexpected fixture request");
  }};
}
const stockMock=stockSource(),stockPacing=[];
const stockSegment=await fetchPublicRtoStockSegment({...stockScope,fetchImpl:stockMock.fetchImpl,beforeRequest:async()=>stockPacing.push("paced")});
assert.equal(stockSegment.total,120);
assert.equal(stockSegment.topFiveTotal,90);
assert.equal(stockSegment.metricKind,"active_stock");
assert.equal(stockSegment.filters.archiveScope,"ACTIVE_ONLY");
assert.equal(stockPacing.length,5,"catalog and three verification requests must be paced");
assert.match(stockMock.requests.find(url=>url.includes("top5Makerchart")),/rtoCode=16/);
assert.match(stockMock.requests.find(url=>url.includes("top5Makerchart")),/vehicleFuels=PURE\+EV%2CELECTRIC%28BOV%29/);
const zeroStock=await fetchPublicRtoStockSegment({...stockScope,fetchImpl:stockSource({counts:[],makers:[]}).fetchImpl});
assert.equal(zeroStock.explicitZero,true);
assert.equal(zeroStock.makers.length,0);
await assert.rejects(fetchPublicRtoStockSegment({...stockScope,fetchImpl:stockSource({counts:[10],makers:[11]}).fetchImpl}),/top-maker total exceeds/);
await assert.rejects(fetchPublicRtoStockSegment({...stockScope,fetchImpl:stockSource({counts:[],makers:[],headline:null}).fetchImpl}),/explicitly confirm/);

console.log("public-dashboard-client-unit-check: ok");
