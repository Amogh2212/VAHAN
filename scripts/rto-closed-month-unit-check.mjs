import assert from "node:assert/strict";
import { verifyStoredClosedRtoMonth } from "../lib/rto-closed-month-evidence.mjs";
import { closedRegistrationMonth, fetchClosedRtoMonth } from "../lib/rto-monthly-registrations.mjs";
import { RTO_DAILY_FUEL_FILTERS } from "../lib/rto-daily-snapshots.mjs";
import { buildPeriodRegistrationPayload, renderRtoReportHtml, renderRtoReportCsv, presentRtoPeriodPayload, reportPeriod } from "../lib/rto-reports.mjs";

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
const officialMonth = {...member,target_month:month+"-01",ev:"40",ice:"60",evidence:ok.scopes,observed_at:"2025-12-01T02:00:00.000Z"};
const monthly = buildPeriodRegistrationPayload({ period, member, officialMonth });
assert.deepEqual(monthly.metrics.period, ok.totals);
assert.deepEqual(monthly.metrics.subtotal, { ev: null, ice: null, total: null });
assert.equal(monthly.source.fullMonthSource, "official_vahan");
assert.equal(monthly.coverage.verifiedDays, 0);
assert.equal(monthly.trend.length, 30);
assert.ok(monthly.trend.every(({ total }) => total === null));
assert.equal(monthly.status, "ready_with_warnings");
assert.match(renderRtoReportHtml(monthly), /official VAHAN Public Dashboard/);
assert.match(renderRtoReportCsv({payload:monthly,cadence:"monthly"}),/official_vahan,2025-12-01T02:00:00.000Z,40,full_receipts/);
const stalePublished=structuredClone(monthly);delete stalePublished.source.fullMonthReceiptKind;
const heldPublished=presentRtoPeriodPayload(stalePublished);
assert.equal(heldPublished.metrics.period.total,null);
assert.equal(heldPublished.source.fullMonthSource,null);
assert.match(renderRtoReportHtml(stalePublished),/Full period total: N\/A/);
assert.doesNotMatch(renderRtoReportCsv({payload:stalePublished,cadence:"monthly"}),/official_vahan,/);
assert.match(renderRtoReportHtml(stalePublished),/official monthly total lacks reconciled/);

const beforeClose = buildPeriodRegistrationPayload({ period, member, officialMonth: { ...officialMonth, observed_at: "2025-11-30T12:00:00Z" } });
assert.equal(beforeClose.metrics.period.total, null);
const weekly = buildPeriodRegistrationPayload({ period: reportPeriod("weekly", "2025-11-30"), member, officialMonth });
assert.equal(weekly.metrics.period.total, null);
assert.equal(weekly.source.fullMonthSource, undefined);
const previousEvidence = ok.scopes.map((scope) => {
 const total=scope.fuelGroup==="EV"&&scope.total>0?scope.total-5:scope.total;
 return {...scope,total,filters:{...scope.filters,targetMonth:"2025-10"},
  validation:{...scope.validation,targetMonth:"2025-10",monthToDateTotal:total,zeroConfirmed:total===0}};
});
const priorOfficialMonth = {...member,target_month:"2025-10-01",ev:30,ice:60,evidence:previousEvidence,observed_at:"2025-12-01T02:00:00.000Z"};
const currentOfficialMonth = officialMonth;
assert.equal(verifyStoredClosedRtoMonth(officialMonth,{member,month}).receiptKind,"full_receipts");
const legacy={...officialMonth,evidence:ok.scopes.map(({validation,...scope})=>scope)};
assert.equal(verifyStoredClosedRtoMonth(legacy,{member,month}).receiptKind,"saved_scope_summaries");
assert.deepEqual(buildPeriodRegistrationPayload({period,member,officialMonth:legacy}).metrics.period,ok.totals);
for(const mutate of [
 row=>row.ev=" ",row=>row.ice=61,row=>row.target_month="2025-10-01",row=>row.rto="Another RTO",
 row=>row.evidence[0].total=null,row=>row.evidence[0].total=99,row=>row.evidence[1]=row.evidence[0],
 row=>row.evidence[0].vehicleCategory="__proto__",row=>row.evidence[0].fuelGroup="constructor",
 row=>row.evidence[0].requestHash=row.evidence[1].requestHash,row=>row.evidence[0].responseHash="",
 row=>row.evidence[0].filters.fuels=["PURE EV"],row=>row.evidence[0].filters.rtoCode="MH99",
 row=>row.evidence[0].filters.archiveScope="ARCHIVED",row=>row.evidence[0].filters.targetMonth="2025-10",
 row=>row.evidence[0].observedAt="2025-11-30T10:00:00Z",row=>row.observed_at="2025-12-02T02:00:00Z",
 row=>row.evidence[0].validation.monthToDateTotal=-1,row=>row.evidence[0].validation.mapping.rto="Another RTO",
]){
 const row=structuredClone(officialMonth);mutate(row);
 assert.equal(verifyStoredClosedRtoMonth(row,{member,month}),null,mutate.toString());
 const held=buildPeriodRegistrationPayload({period,member,officialMonth:row});
 assert.equal(held.metrics.period.total,null,mutate.toString());
 assert.match(held.quality.warnings.join(" "),/closed-month source evidence did not reconcile/);
}

const withChange = buildPeriodRegistrationPayload({ period, member, officialMonth: currentOfficialMonth, priorOfficialMonth });
assert.equal(withChange.evCategoryChange.priorMonth, "2025-10");
assert.deepEqual(withChange.evCategoryChange.categories.map(({ delta }) => delta), [5, 0, 5]);
const wrongScope = { ...priorOfficialMonth, evidence: previousEvidence.map((scope, index) =>
  index === 0 ? { ...scope, filters: { ...scope.filters, rtoCode: "MH14" } } : scope) };
assert.equal(buildPeriodRegistrationPayload({ period, member, officialMonth: currentOfficialMonth, priorOfficialMonth: wrongScope }).evCategoryChange, undefined);
console.log("Closed monthly RTO evidence checks passed.");
