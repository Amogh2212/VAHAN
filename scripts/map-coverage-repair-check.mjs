import assert from "node:assert/strict";
import { planMapCoverageRepair } from "../lib/map-coverage-repair.mjs";

const row = (state, status, months, evShare = null) => ({
  state, status, evShare, missingMonths: months.map(month => ({ month, issues: ["missing_total"] })),
});
const current = { filters: { from: "2025-11", to: "2025-12" }, states: [
  row("Delhi", "complete", [], .09), row("Goa", "incomplete", ["2025-12"]),
  row("Zero registrations", "complete", [], null),
  row("Unknown", "incomplete", ["2025-12"]),
] };
const prior = { filters: { from: "2024-11", to: "2024-12" }, states: [
  row("Delhi", "incomplete", ["2024-11", "2024-11", "2024-10"]),
  row("Goa", "incomplete", ["2024-12"]),
  row("Zero registrations", "complete", [], null),
] };
const allowed = ["Delhi", "Goa", "Zero registrations"];
assert.deepEqual(planMapCoverageRepair([current, prior], allowed, 1), {
  missing: 3, queued: 1, groups: [
    { year: 2024, months: [11], states: ["Delhi"], label: "Delhi total" },
    { year: 2024, months: [11], states: ["Delhi"], label: "Delhi battery EV", filters: { fuelFilters: ["ELECTRIC(BOV)", "PURE EV"] } },
  ],
});
const full = planMapCoverageRepair([current, prior], allowed);
assert.equal(full.queued, 3);
assert.ok(!full.groups.some(group => group.states.includes("Zero registrations") || group.states.includes("Unknown")));
assert.deepEqual(planMapCoverageRepair([], allowed), { groups: [], queued: 0, missing: 0 });
console.log("Targeted Map repair checks passed: audited pairs only, prioritization, duplicate removal and batch bound.");
