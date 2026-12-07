import assert from "node:assert/strict";
import { priorMapFilters, withMapVehicleSegment } from "../lib/map-comparison.mjs";

const baseline = { metric: "ev_share", from: "2025-12", to: "2026-02", norms: ["BHARAT STAGE VI"], vehicleClasses: ["MOTOR CAR"] };
const current = withMapVehicleSegment(baseline, "2w");
assert.deepEqual(current.vehicleCategories, ["TWO WHEELER(NT)", "TWO WHEELER(T)"]);
assert.deepEqual(current.vehicleClasses, []);
assert.deepEqual(current.norms, baseline.norms);
assert.deepEqual(withMapVehicleSegment(baseline, "3w").vehicleCategories, ["THREE WHEELER(NT)", "THREE WHEELER(T)"]);
assert.deepEqual(withMapVehicleSegment(baseline, "4w").vehicleCategories, ["LIGHT MOTOR VEHICLE", "LIGHT PASSENGER VEHICLE"]);
assert.equal(withMapVehicleSegment(baseline, "constructor"), baseline);
assert.equal(withMapVehicleSegment(baseline, {}), baseline);
assert.deepEqual(priorMapFilters(current, "2026-12"), { ...current, from: "2024-12", to: "2025-02" });
for (const change of [
  { to: "2026-12" }, { to: "2025-11" }, { from: "2024-01" }, { from: "2025-13" },
  { metric: "registrations" }, { cappedFutureDateRange: true }, { state: "Delhi" },
  { rto: "Office" }, { rtoSearch: "Office" }, { from: null },
]) assert.equal(priorMapFilters({ ...current, ...change }, "2026-12"), null);
console.log("Map comparison filters passed: closed same months, exact segments, and unsupported scopes.");
