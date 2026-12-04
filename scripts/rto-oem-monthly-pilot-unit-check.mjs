import assert from "node:assert/strict";
import {
  addSavedDailyToPilotShortlist, certifyMonthlyOemRanking, fetchPuneOemMonthlyPilot, previousTwoOemMonths, PUNE_OEM_PILOT_SCOPE,
  selectRollingOemShortlist,
} from "../lib/rto-oem-monthly-pilot.mjs";

const scope = PUNE_OEM_PILOT_SCOPE;
const date = "2026-12-04";
const counts = (rows) => rows.map(([id, count]) => ({ id, name: id, count }));
const rank = (month, order, remainder = 0) => {
  const makerCounts = counts(order.map((id, index) => [id, 100 - 10 * index]));
  const subsetTotal = makerCounts.reduce((sum, row) => sum + row.count, 0);
  return certifyMonthlyOemRanking({ month, scope, total: subsetTotal + remainder, subsetTotal, makerCounts });
};

assert.deepEqual(previousTwoOemMonths(date), ["2026-10", "2026-11"]);
assert.deepEqual(previousTwoOemMonths("2027-01-01"), ["2026-11", "2026-12"]);
assert.throws(() => previousTwoOemMonths("2026-02-30"), /valid IST/);
const october = rank("2026-10", ["Company 1", "Company 2", "Company 4", "Company 5", "Company 3"]);
const november = rank("2026-11", ["Company 1", "Company 2", "Company 3", "Company 4", "Company 5"]);
const draft = selectRollingOemShortlist({ date, scope, rankings: [november, october] });
assert.equal(draft.method, "two_month_points");
assert.deepEqual(draft.makers.map(({ id, points }) => [id, points]),
  [["Company 1", 10], ["Company 2", 8], ["Company 4", 5], ["Company 3", 4], ["Company 5", 3]]);
const fallbackMakers = [{ id: "old", name: "Old maker" }];
for (const rankings of [
  [october], [october, { ...november, status: "unavailable" }],
  [october, { ...november, scope: { ...scope, fuelGroup: "ICE" } }],
  [october, november, november], [october, { ...november, month: "2026-12" }],
]) {
  const fallback = selectRollingOemShortlist({ date, scope, rankings, fallbackMakers });
  assert.equal(fallback.method, "2025_fallback");
  assert.deepEqual(fallback.makers, fallbackMakers);
}

const withNewEntrant = rank("2026-11", ["New maker", "Company 1", "Company 2", "Company 3", "Company 4"]);
const newResult = selectRollingOemShortlist({ date, scope, rankings: [october, withNewEntrant] });
const newMaker = newResult.makers.find((row) => row.id === "New maker");
assert.deepEqual(newMaker.ranks, [null, 1]);
assert.equal(newMaker.points, 5);
assert.equal(newResult.makers[2].id, "New maker", "newer month breaks a points tie");
const savedDaily = { state: scope.state, rto: scope.rto, date, metricKind: "registration_observed_daily_change",
  segments: [{ fuelGroup: scope.fuelGroup, vehicleCategory: scope.vehicleCategory, makers: [
    { id: "Company 1", status: "available", currentCount: 107, previousCount: 100, dailyChange: 7 },
    { id: "Company 2", status: "correction", currentCount: 98, previousCount: 100, dailyChange: -2 },
    { id: "Company 3", status: "available", currentCount: 42, previousCount: null, dailyChange: 42 },
  ] }] };
const joined = addSavedDailyToPilotShortlist({ scope, date, shortlist: newResult, savedDaily });
assert.deepEqual(joined.makers.slice(0, 3).map((row) => [row.dailyStatus, row.dailyChange]),
  [["available", 7], ["correction", -2], ["unavailable", null]]);
assert.equal(addSavedDailyToPilotShortlist({ scope, date: "2026-12-05", shortlist: newResult, savedDaily }).makers[0].dailyChange, null);


const nameOrder = ["A", "B", "C", "D", "E"];
assert.equal(rank("2026-10", nameOrder, 59).status, "verified");
assert.equal(rank("2026-10", nameOrder, 60).status, "unavailable", "an untracked maker could tie fifth place");
assert.equal(rank("2026-10", nameOrder.slice(0, 3), 1).status, "unavailable");
assert.equal(rank("2026-10", nameOrder.slice(0, 3)).status, "verified", "a short list can account for the total");
assert.equal(certifyMonthlyOemRanking({
  month: "2026-10", scope, total: 50, subsetTotal: 50, makerCounts: counts([["A", 30], ["A", 20]]),
}).status, "unavailable");
assert.equal(certifyMonthlyOemRanking({
  month: "2026-10", scope, total: 50, subsetTotal: 49, makerCounts: counts([["A", 30], ["B", 20]]),
}).status, "unavailable");
assert.equal(certifyMonthlyOemRanking({
  month: "2026-10", scope, total: null, subsetTotal: 0, makerCounts: [],
}).status, "unavailable");
assert.equal(certifyMonthlyOemRanking({
  month: "2026-10", scope, total: 0, subsetTotal: 0, makerCounts: [],
}).status, "verified");

const monthlyRequests = [];
const sourceCounts = Object.fromEntries(nameOrder.map((id, index) => [id, 100 - index * 10]));
const sourceResponse = await fetchPuneOemMonthlyPilot({
  date,
  fetchAnnual: async () => ({
    makers: nameOrder.map((name) => ({ name, count: 100 })),
    filters: { stateCode: "MH", rtoCode: "12", vehicleFuels: ["PURE EV", "ELECTRIC(BOV)"],
      vehicleSubCategories: ["TWO WHEELER(T)", "TWO WHEELER(NT)"] },
  }),
  resolveMaker: async (name) => ({ id: name, name }),
  fetchImpl: async (url) => {
    const request = new URL(url);
    monthlyRequests.push(request);
    const makers = request.searchParams.getAll("vehicleMakers[]");
    const total = makers.length ? makers.reduce((sum, maker) => sum + sourceCounts[maker], 0) : 450;
    return Response.json([
      { yearAsString: "2026 October", registeredVehicleCount: total },
      { yearAsString: "2026 November", registeredVehicleCount: total },
    ]);
  },
});
assert.equal(sourceResponse.shortlist.method, "two_month_points");
assert.equal(monthlyRequests.length, 8, "both months reuse the same year series");
assert.ok(monthlyRequests.every((request) => request.searchParams.get("calendarType") === "3"
  && request.searchParams.get("stateCode") === "MH" && request.searchParams.get("rtoCode") === "12"));
assert.equal(sourceResponse.rankings[0].remainder, 50);
console.log("Monthly OEM shortlist pilot checks passed.");
