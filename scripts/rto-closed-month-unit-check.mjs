import assert from "node:assert/strict";
import { closedRegistrationMonth, fetchClosedRtoMonth } from "../lib/rto-monthly-registrations.mjs";
import { RTO_DAILY_FUEL_FILTERS } from "../lib/rto-daily-snapshots.mjs";
import { buildPeriodRegistrationPayload, renderRtoReportHtml, reportPeriod } from "../lib/rto-reports.mjs";

const member = { state: "Maharashtra", rto: "Pune" };
const month = "2025-11";
const hash = (n) => n.toString(16).padStart(64, "0");
let attempt = 0;
function fakeSegment(args, changes = {}) {
  const observedAt = "2025-12-01T02:00:00.000Z";
  const zero = args.fuels === RTO_DAILY_FUEL_FILTERS.EV && attempt % 2 === 1;
  const total = zero ? 0 : 20;
  const mapping = { ...member, stateCode: "MH", rtoCode: "MH12", catalogHash: hash(10) };
  return { total, source: "vahan-public-dashboard", metricKind: "registration_month_to_date",
    explicitZero: zero, oem: { status: "unavailable", reason: "No matching maker endpoint" },
    filters: { ...mapping, targetMonth: month, calendarType: "3", timePeriod: "0",
      archiveScope: "ACTIVE_ONLY", vehicleCategories: args.vehicleCategories, vehicleClasses: args.vehicleClasses, fuels: args.fuels },
    validation: { contract: "public-registration-mtd-v1", mapping, targetMonth: month,
      calendarType: "3", timePeriod: "0", monthToDateTotal: total, zeroConfirmed: zero, observedAt,
      requestHash: hash(++attempt), responseHash: hash(100 + attempt), ...changes } };
}
assert.equal(closedRegistrationMonth("2025-11", "2025-12-01"), true);
assert.equal(closedRegistrationMonth("2025-12", "2025-12-01"), false);
assert.equal(closedRegistrationMonth("2025-13", "2026-02-01"), false);
const ok = await fetchClosedRtoMonth({ ...member, month, fetchSegment: async (args) => fakeSegment(args) });
assert.deepEqual(ok.totals, { ev: 40, ice: 60, total: 100 });
assert.equal(ok.scopes.length, 6);
for (const invalid of [
  () => { throw new Error("No explicit value"); },
  (args) => fakeSegment(args, { targetMonth: "2025-10" }),
  (args) => fakeSegment(args, { observedAt: "2025-11-30T12:00:00Z" }),
  (args) => ({ ...fakeSegment(args), total: null }),
  (args) => ({ ...fakeSegment(args), filters: { ...fakeSegment(args).filters, archiveScope: "ARCHIVED" } }),
]) {
  let calls = 0;
  const partial = await fetchClosedRtoMonth({ ...member, month,
    fetchSegment: async (args) => ++calls === 1 ? invalid(args) : fakeSegment(args) });
  assert.equal(partial.totals, null);
  assert.equal(partial.scopes.length, 5);
  assert.equal(partial.missing.length, 1);
}
const period = reportPeriod("monthly", "2025-11-30");
const officialMonth = { ev: "40", ice: "60", observed_at: "2025-12-01T02:00:00Z" };
const monthly = buildPeriodRegistrationPayload({ period, member, officialMonth });
assert.deepEqual(monthly.metrics.period, ok.totals);
assert.deepEqual(monthly.metrics.subtotal, { ev: null, ice: null, total: null });
assert.equal(monthly.source.fullMonthSource, "official_vahan");
assert.equal(monthly.coverage.verifiedDays, 0);
assert.equal(monthly.trend.length, 30);
assert.ok(monthly.trend.every(({ total }) => total === null));
assert.equal(monthly.status, "ready_with_warnings");
assert.match(renderRtoReportHtml(monthly), /official VAHAN Public Dashboard/);
const beforeClose = buildPeriodRegistrationPayload({ period, member, officialMonth: { ...officialMonth, observed_at: "2025-11-30T12:00:00Z" } });
assert.equal(beforeClose.metrics.period.total, null);
const weekly = buildPeriodRegistrationPayload({ period: reportPeriod("weekly", "2025-11-30"), member, officialMonth });
assert.equal(weekly.metrics.period.total, null);
assert.equal(weekly.source.fullMonthSource, undefined);
const previousEvidence = ok.scopes.map((scope) => ({
  ...scope, filters: { ...scope.filters, targetMonth: "2025-10" },
  total: scope.fuelGroup === "EV" && scope.total > 0 ? scope.total - 5 : scope.total,
}));
const priorOfficialMonth = { target_month: "2025-10-01", ev: 30, ice: 60, evidence: previousEvidence };
const currentOfficialMonth = { ...officialMonth, target_month: "2025-11-01", evidence: ok.scopes };
const withChange = buildPeriodRegistrationPayload({ period, member, officialMonth: currentOfficialMonth, priorOfficialMonth });
assert.equal(withChange.evCategoryChange.priorMonth, "2025-10");
assert.deepEqual(withChange.evCategoryChange.categories.map(({ delta }) => delta), [5, 0, 5]);
const wrongScope = { ...priorOfficialMonth, evidence: previousEvidence.map((scope, index) =>
  index === 0 ? { ...scope, filters: { ...scope.filters, rtoCode: "MH14" } } : scope) };
assert.equal(buildPeriodRegistrationPayload({ period, member, officialMonth: currentOfficialMonth, priorOfficialMonth: wrongScope }).evCategoryChange, undefined);
console.log("Closed monthly RTO evidence checks passed.");
