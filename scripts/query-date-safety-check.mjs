import assert from 'node:assert/strict';

process.env.DATABASE_URL="";
process.env.GEMINI_API_KEY="";
process.env.GROQ_API_KEY="";
process.env.VAHAN_DISABLE_LIVE_REFRESH="1";
process.env.NODE_ENV="test";
process.env.TEST_CURRENT_MONTH="2027-01";
const {interpretDashboardQuery, classifyDashboardQueryRouting,queryData,mapFiltersFromQuery}=await import("../server.mjs");
const prefix="Vehicle registrations in Delhi ";
const local=[
 ["in 2026-11","2026-11","2026-11"],["in 11/2026","2026-11","2026-11"],["in November 2026","2026-11","2026-11"],
 ["in November of 2026","2026-11","2026-11"],["in 2026 November","2026-11","2026-11"],["in 2026 in November","2026-11","2026-11"],
 ["from January to November 2026","2026-01","2026-11"],["between January and November 2026","2026-01","2026-11"],
 ["between January 2025 and November 2026","2025-01","2026-11"],["November 2026 to December","2026-11","2026-12"],
 ["2026 November to December","2026-11","2026-12"],["October and November 2026","2026-10","2026-11"],
 ["January to November of 2026","2026-01","2026-11"],["from Nov 2026 to Jan 2027","2026-11","2027-01"],
 ["2026","2026-01","2026-12"],["2025 and 2026","2025-01","2026-12"],["between 2023 and 2026","2023-01","2026-12"],
 ["FY 2025-26","2025-04","2026-03"],["Q4 2026","2026-10","2026-12"],
 ["last 3 months","2026-11","2027-01"],["last 3 completed months","2026-10","2026-12"],
 ["last 3 full calendar months","2026-10","2026-12"],["previous 2 closed months","2026-11","2026-12"],
 ["last completed month","2026-12","2026-12"],["last month","2026-12","2026-12"],
 ["last year","2026-01","2026-12"],["previous calendar year","2026-01","2026-12"],
 ["last 3 months of 2026","2026-10","2026-12"],["last month of 2026","2026-12","2026-12"],
 ["first 3 full calendar months of 2026","2026-01","2026-03"],["first month of 2026","2026-01","2026-01"],
 ["this month","2027-01","2027-01"],["year to date","2027-01","2027-01"]
];
for(const [text,from,to] of local){
 const q=prefix+text,interpreted=interpretDashboardQuery(q),route=classifyDashboardQueryRouting(q,interpreted);
 assert.equal(route.state,"local",q+" "+JSON.stringify(interpreted.unknownTokens));assert.equal(interpreted.filters.from,from,q);assert.equal(interpreted.filters.to,to,q);
 assert.equal(interpreted.filters.state,"Delhi",q);
}
const exactDays=["on 2026-11-15","on 2026/11/15","on 15/11/2026","on 15-11-26","on 15-Nov-2026","on 15th of November 2026","on November 15, 2026","for Nov 15 2026","on 15 November 2026","today","yesterday","last 7 days","first 10 days of November 2026","last week"];
for(const suffix of exactDays){
 const q=prefix+suffix,route=classifyDashboardQueryRouting(q);
 assert.equal(route.state,"reject",q);assert.equal(route.reason,"unsupported_exact_day",q);
 assert.throws(()=>mapFiltersFromQuery("EV share across India "+suffix),e=>e.statusCode===400&&/whole calendar months/.test(e.message),suffix);
}
const conflicts=[
 "January 2026, March 2026 and May 2026","January, March and May 2026","Jan 2026 and Nov 2026","January and November 2026","November 2026 and March","November 2026, March and May",
 "2023 and 2026","2024, 2025 and 2026","January 2026 to 2027","last 0 months","last 99 months","last 1000 months","last -3 months","last 2.5 months",
 "last 13 months of 2026","in November 2026 and last month","last month and this month","last month in November","last year 2026","year to date 2026","Q1 2026 and Q2 2026","FY 2024-25 and FY 2025-26"
];
for(const suffix of conflicts){
 const q=prefix+suffix,interp=interpretDashboardQuery(q),route=classifyDashboardQueryRouting(q,interp);
 assert.equal(route.state,"reject",q);assert.equal(route.reason,"date_conflict",q);
 assert.equal(interp.filters.from,null,q);assert.equal(interp.filters.to,null,q);
 assert.throws(()=>mapFiltersFromQuery("EV share across India "+suffix),e=>e.statusCode===400,suffix);
}
const modalMay=interpretDashboardQuery("May I see registrations in Delhi in November 2026?");
assert.equal(modalMay.filters.from,"2026-11");assert.notEqual(classifyDashboardQueryRouting("May I see registrations in Delhi in November 2026?",modalMay).state,"reject");
process.env.TEST_CURRENT_MONTH="2026-03";
assert.equal(interpretDashboardQuery(prefix+"last completed month").filters.from,"2026-02");
assert.equal(interpretDashboardQuery(prefix+"last 3 completed months").filters.from,"2025-12");
assert.equal(mapFiltersFromQuery("EV share across India last 3 completed months").from,"2025-12");
process.env.TEST_CURRENT_MONTH="2027-01";
let calls=0;
const deps={aiProvider:()=>"groq",decodeAi:async()=>{calls++;throw Error("Date safety must not invoke AI.");}};
for(const suffix of [exactDays[0],exactDays[1],exactDays[5],exactDays[9]]){
 await assert.rejects(()=>queryData({query:prefix+suffix},deps),e=>e.statusCode===422&&e.details?.unsupportedIntent==="exact_day",suffix);
}
for(const suffix of [conflicts[0],conflicts[7],conflicts[9],conflicts[16]]){
 await assert.rejects(()=>queryData({query:prefix+suffix},deps),e=>e.statusCode===400&&e.details?.code==="date_conflict",suffix);
}
for(const [suffix,from,to] of [["last 3 completed months","2026-10","2026-12"],["last 3 months of 2026","2026-10","2026-12"],["November of 2026","2026-11","2026-11"]]){
 const result=await queryData({query:"EV registrations in Delhi "+suffix},deps);
 assert.equal(result.filters.from,from);assert.equal(result.filters.to,to);assert.equal(result.filters.fuelSegment,"EV");
}
assert.equal(calls,0);
console.log("Date safety passed: "+local.length+" exact local periods, "+exactDays.length+" daily rejects, "+conflicts.length+" ambiguous/invalid rejects, Map parity, calendar rollover and API no-AI guards.");
