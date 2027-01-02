import assert from "node:assert/strict";
import fs from "node:fs";
import { hasRequestedSideFilters, matchPublicRto, monthsAvailableForYears, parsePublicMonthlyRows, parseVisibleReportTables, publicDirectMonthlyQueryString, publicMonthlyQueryString, resolveMakerReportTotal } from "./vahan-scraper.mjs";

const source = fs.readFileSync(new URL("./vahan-scraper.mjs", import.meta.url), "utf8");

assert.equal(hasRequestedSideFilters(), false, "an unfiltered report should not trigger the side-filter refresh");
assert.deepEqual(
  monthsAvailableForYears([2026], [6, 7, 8, 9, 10, 11, 12], new Date("2026-09-07T00:00:00+05:30")),
  [6, 7, 8, 9],
  "current-year requests must stop at the present calendar month",
);
assert.deepEqual(
  monthsAvailableForYears([2025], [1, 12], new Date("2026-09-07T00:00:00+05:30")),
  [1, 12],
  "completed years must retain all requested months",
);
assert.equal(hasRequestedSideFilters({ vehicleCategories: ["LIGHT MOTOR VEHICLE"] }), true, "an LMV filter must trigger the side-filter refresh even when already checked");
assert.equal(hasRequestedSideFilters({ fuels: ["PETROL"], norms: ["BHARAT STAGE VI"] }), true, "any requested side filter must trigger the side-filter refresh");
assert.equal(
  matchPublicRto([{ rtoName: "Noida - UP16", rtoCode: 16 }], "Noida - UP16( 13-NOV-2017 )")?.rtoCode,
  16,
  "the direct adapter must match catalog RTO labels after removing legacy date suffixes",
);
assert.equal(
  resolveMakerReportTotal({
    metricTotal: 998,
    rows: [
      { maker: "MARUTI SUZUKI INDIA LTD", vehicle_count: 444 },
      { maker: "MAHINDRA & MAHINDRA LIMITED", vehicle_count: 403 },
      { maker: "HYUNDAI MOTOR INDIA LTD", vehicle_count: 171 },
      { maker: "TATA MOTORS LTD", vehicle_count: 98 },
      { maker: "JSW MG MOTOR INDIA PVT LTD", vehicle_count: 7 },
    ],
  }),
  1123,
  "maker reports must not store a metric total lower than the extracted maker rows",
);

assert.deepEqual(
  parsePublicMonthlyRows([
    { yearAsString: "2024-March", registeredVehicleCount: 154 },
    { yearAsString: "2024-April", registeredVehicleCount: "355" },
  ], { year: 2024, label: "PURE EV" }),
  { label: "PURE EV", counts: { 3: 154, 4: 355 } },
  "public dashboard calendar-month rows must retain their original month keys",
);
assert.throws(() => parsePublicMonthlyRows([], { year: 2026, label: "ALL" }), /missing evidence is not zero/);
assert.throws(() => parsePublicMonthlyRows([
    { yearAsString: "2026-January", registeredVehicleCount: 3 },
    { yearAsString: "2026-March", registeredVehicleCount: 19 },
  ], { year: 2026, label: "ELECTRIC(BOV)", months: [1, 2, 3] }), /no explicit monthly registration value.*2026-02/);
assert.deepEqual(parsePublicMonthlyRows([
    { yearAsString: "2026-January", registeredVehicleCount: 0 },
    { yearAsString: "2026-February", registeredVehicleCount: "0" },
    { yearAsString: "2026-March", registeredVehicleCount: "1,23,456" },
  ], { year: 2026, label: "ALL", months: [1,2,3] }),
  { label: "ALL", counts: {1:0,2:0,3:123456} });
for(const count of [null, undefined, "", " ", "—", true, -1, "-1", 1.2, "1.2", "123 unavailable", "1,2,3", Number.MAX_SAFE_INTEGER+1]){
  assert.throws(() => parsePublicMonthlyRows([{yearAsString:"2026-January",registeredVehicleCount:count}],{year:2026,label:"ALL",months:[1]}), /invalid monthly registration count/);
}
assert.throws(() => parsePublicMonthlyRows([
 {yearAsString:"2026-January",registeredVehicleCount:0},
 {yearAsString:"2026-January",registeredVehicleCount:1}
],{year:2026,label:"ALL",months:[1]}), /duplicate monthly rows/);
assert.deepEqual(parseVisibleReportTables([[["Maker","Month wise"],["Jan","Feb","Mar"],["Manufacturer A","20","","30"],["Manufacturer B","0","11","22"]]],"maker"),[
 {label:"Manufacturer A",counts:{1:20,2:null,3:30}},
 {label:"Manufacturer B",counts:{1:0,2:11,3:22}},
]);
assert.throws(()=>parseVisibleReportTables([[["Fuel","Jan","Jan"],["PETROL","5","6"]]]),/duplicate monthly/);
assert.deepEqual(parsePublicMonthlyRows([{yearAsString:"2026-Nov",registeredVehicleCount:" 1,234 "}],{year:2026,label:"ALL",months:[11]}),{label:"ALL",counts:{11:1234}});
assert.throws(()=>parsePublicMonthlyRows([{yearAsString:"Invalid 2026-Nov",registeredVehicleCount:99}],{year:2026,label:"ALL",months:[11]}),/no monthly values/);
const fourWheelerQuery = publicMonthlyQueryString({
  stateCode: "UP",
  vehicleSubCategories: ["LIGHT MOTOR VEHICLE", "LIGHT PASSENGER VEHICLE"],
  vehicleFuels: ["PETROL"],
  vehicleClasses: ["Motor Car", "Motor Caravan"],
  vehicleEmissions: ["BHARAT STAGE IV", "BHARAT STAGE VI"],
});
const twoWheelerQuery = publicMonthlyQueryString({
  vehicleSubCategories: ["TWO WHEELER(NT)", "TWO WHEELER(T)"],
});
const threeWheelerQuery = publicMonthlyQueryString({
  vehicleSubCategories: ["THREE WHEELER(NT)", "THREE WHEELER(T)"],
});
const directQuery = publicDirectMonthlyQueryString({
  vehicleFuels: ["PETROL", "DIESEL"],
  vehicleSubCategories: ["LIGHT MOTOR VEHICLE", "LIGHT PASSENGER VEHICLE"],
});
assert.match(fourWheelerQuery, /vehicleSubCategories%5B%5D=LIGHT\+MOTOR\+VEHICLE/);
assert.match(fourWheelerQuery, /vehicleSubCategories%5B%5D=LIGHT\+PASSENGER\+VEHICLE/);
assert.match(fourWheelerQuery, /vehicleFuels%5B%5D=PETROL/);
assert.match(fourWheelerQuery, /vehicleClasses%5B%5D=Motor\+Car/);
assert.match(fourWheelerQuery, /vehicleClasses%5B%5D=Motor\+Caravan/);
assert.match(fourWheelerQuery, /vehicleEmissions%5B%5D=BHARAT\+STAGE\+IV/);
assert.match(fourWheelerQuery, /vehicleEmissions%5B%5D=BHARAT\+STAGE\+VI/);
assert.doesNotMatch(fourWheelerQuery, /vehicleCategoryGroup/);
assert.match(twoWheelerQuery, /vehicleSubCategories%5B%5D=TWO\+WHEELER%28NT%29/);
assert.match(twoWheelerQuery, /vehicleSubCategories%5B%5D=TWO\+WHEELER%28T%29/);
assert.match(threeWheelerQuery, /vehicleSubCategories%5B%5D=THREE\+WHEELER%28NT%29/);
assert.match(threeWheelerQuery, /vehicleSubCategories%5B%5D=THREE\+WHEELER%28T%29/);
assert.match(directQuery, /vehicleFuels=PETROL/);
assert.match(directQuery, /vehicleFuels=DIESEL/);
assert.match(directQuery, /vehicleSubCategories=LIGHT\+MOTOR\+VEHICLE/);
assert.doesNotMatch(directQuery, /%5B%5D/);
assert.doesNotMatch(twoWheelerQuery, /vehicleCategoryGroup/);
assert.doesNotMatch(threeWheelerQuery, /vehicleCategoryGroup/);
assert.throws(
  () => parsePublicMonthlyRows([{ yearAsString: "2023-January", registeredVehicleCount: 1 }], { year: 2024, label: "PURE EV" }),
  /no monthly values/i,
  "a response outside the requested year must never be persisted under that year",
);
assert.equal(
  resolveMakerReportTotal({ metricTotal: 1200, rows: [{ maker: "A", vehicle_count: 5 }] }),
  1200,
  "a larger VAHAN metric total should still be preserved",
);
assert.equal(
  resolveMakerReportTotal({ metricTotal: 44, rows: [{ maker: "A", vehicle_count: 5 }], explicitZero: true }),
  0,
  "explicit zero evidence should force a zero total",
);

assert.match(
  source,
  /const shouldRefreshSideFilters = hasRequestedSideFilters\([\s\S]*?if \(shouldRefreshSideFilters\) \{\s*await applySideFilters\(page\);/,
  "requested side filters must refresh VAHAN even when their checkboxes were already selected",
);
assert.match(
  source,
  /const replacementContexts = new Set\(reportItem\.items\.map\(\(item\) => keyForItem\(item\)\)\);[\s\S]*?replacementContexts\.has\(existingKey\)/,
  "a refreshed report context must remove fuel rows absent from the new VAHAN table",
);
assert.match(
  source,
  /if \(reportItem\.rto && !isAllRtoScope\(reportItem\.rto\)\) \{/,
  "the all-RTO UI sentinel must keep the public dashboard request at rtoCode=0",
);
assert.match(
  source,
  /if \(!reportItem\.fuels\?\.length\) \{\s*const response = await fetchPublicMonthlyTableDirect\(client, monthlyParams\);\s*return \[parsePublicMonthlyRows\(response, \{ year: reportItem\.year, label: "ALL", months: reportItem\.items\.map\(\(item\) => item\.month\) \}\)\];/,
  "an unfiltered aggregate must use one official aggregate request rather than fail on missing rare-fuel rows",
);
assert.match(
  source,
  /timePeriod: "0",\s*calendarType: "3"/,
  "the collector must use the Public Dashboard monthly-registration request mode",
);
assert.match(
  source,
  /if \(!reportRow\.label \|\| \/total\/i\.test\(reportRow\.label\)\) continue;/,
  "an explicit empty official table must be emitted as a zero row for the query refresh",
);

console.log("vahan scraper unit checks passed");
