import assert from "node:assert/strict";
import fs from "node:fs";
import { RTO_DAILY_FUEL_FILTERS } from "../lib/rto-registration-scopes.mjs";
import {
  buildRtoReportPayloads,
  buildPeriodRegistrationPayload,
  presentRtoPeriodPayload,
  completedRegistrationPeriods,
  evaluateRtoReportReadinessGates,
  periodValueForSeries,
  RTO_REPORT_EXPECTED_OEM_ROWS_PER_RTO,
  RTO_REPORT_EXPECTED_OEMS,
  reportHistoryStartDate,
  reportPeriod,
  reportPeriodsForSnapshotDate,
  renderRtoReportCsv,
  renderMonitoredRtoReportCsv,
  renderMonitoredRtoReportHtml,
  renderRtoReportHtml,
  rtoReportExportRevision,
  quarantineUnverifiedRtoReport,
} from "../lib/rto-reports.mjs";
import { loadRtoReportWithOptionalFactorContext } from "../lib/rto-report-context.mjs";
import { presentDailyRegistrationReport } from "../lib/rto-daily-registration-contract.mjs";
import { getRtoTopMakers } from "../lib/rto-top-makers.mjs";

const makerScope = await getRtoTopMakers({
  state: "Test State",
  rto: "Test RTO - ZZ1",
  fetchSegment: async (filters) => {
    assert.equal(filters.vehicleCategories.length, 6);
    assert.ok(filters.fuels.includes("PURE EV") && filters.fuels.includes("PETROL"));
    return { metricKind: "active_stock", source: "vahan-public-dashboard", scrapedAt: "2026-09-30T08:00:00.000Z", validation: { contract: "public-stock-v2" }, makers: [{ maker: "Example Motors", count: 25, rank: 1 }] };
  },
});
assert.deepEqual(makerScope.makers, [{ maker: "Example Motors", count: 25, rank: 1 }]);
assert.equal(makerScope.metricKind, "active_stock", "current maker rankings must not be labeled as Daily registrations");
assert.equal(makerScope.rankingComplete, false);
const withoutAggregate = await getRtoTopMakers({
  state: "Aggregate State",
  rto: "Aggregate RTO - ZZ3",
  fetchSegment: async () => ({
    metricKind: "active_stock", source: "vahan-public-dashboard", scrapedAt: "2026-09-30T08:00:00.000Z",
    validation: { contract: "public-stock-v2" }, total: 500,
    makers: [
      { maker: "Others", count: 100, rank: 1 },
      { maker: "Maker A", count: 90, rank: 2 },
      { maker: "Maker B", count: 80, rank: 3 },
      { maker: "Maker C", count: 70, rank: 4 },
      { maker: "Maker D", count: 60, rank: 5 },
    ],
  }),
});
assert.deepEqual(withoutAggregate.makers.map(({ maker, rank }) => [maker, rank]), [
  ["Maker A", 1], ["Maker B", 2], ["Maker C", 3], ["Maker D", 4],
]);
assert.equal(withoutAggregate.rankingComplete, false, "a fifth maker must not be invented when the source returns an aggregate row");
const completeMakers = await getRtoTopMakers({
  state: "Complete State",
  rto: "Complete RTO - ZZ4",
  fetchSegment: async () => ({
    metricKind: "active_stock", validation: { contract: "public-stock-v2" },
    makers: [90, 80, 70, 60, 50].map((count, index) => ({ maker: `Maker ${index + 1}`, count, rank: index + 1 })),
  }),
});
assert.equal(completeMakers.rankingComplete, true);
assert.equal(completeMakers.makers.length, 5);
await assert.rejects(getRtoTopMakers({ state: "Invalid State", rto: "Invalid RTO - ZZ2", fetchSegment: async () => ({ metricKind: "registration_month_to_date", validation: { contract: "public-registration-mtd-v1" } }) }), /unverified/);

assert.equal(RTO_REPORT_EXPECTED_OEMS, 5);
assert.equal(RTO_REPORT_EXPECTED_OEM_ROWS_PER_RTO, 30);
assert.deepEqual(
  evaluateRtoReportReadinessGates({
    run: { status: "success", succeeded_rtos: 99, total_rtos: 100 },
    cohortSize: 100,
    completeRtos: 100,
    comparisonEligibleRtos: 100,
  }),
  {
    reason: "collection_incomplete",
    collectionCompletion: false,
    collectionEligible: false,
    comparisonEligible: true,
    dailyRegistrationEligible: false,
  },
  "complete-looking evidence must not make an unfinished collection usable",
);
assert.equal(
  evaluateRtoReportReadinessGates({
    run: { status: "success", succeeded_rtos: 100, total_rtos: 100 },
    cohortSize: 100,
    completeRtos: 100,
    comparisonEligibleRtos: 99,
  }).dailyRegistrationEligible,
  false,
  "warning-only comparison coverage must not make Daily reports usable",
);
assert.equal(
  evaluateRtoReportReadinessGates({
    run: { status: "running", total_rtos: 125, succeeded_rtos: 100,
      fixed_total_rtos: 100, fixed_succeeded_rtos: 100 },
    cohortSize: 100, completeRtos: 100, comparisonEligibleRtos: 100,
  }).dailyRegistrationEligible,
  true,
  "pending extra RTOs must not block the complete fixed cohort",
);
assert.ok(rtoReportExportRevision({ revision: 3 }, "csv") > 3, "old CSV caches must not bypass source quarantine");
assert.ok(rtoReportExportRevision({ revision: 3 }, "pdf") > 3);
const weeklySeries = new Map([
  ["2026-06-28", { value: 90 }],
  ["2026-06-30", { value: 110 }],
  ["2026-07-05", { value: 25 }],
]);
assert.equal(
  periodValueForSeries(weeklySeries, reportPeriod("weekly", "2026-07-05")),
  45,
  "a week crossing month-end must add month-segment boundary differences",
);
assert.deepEqual(
  reportPeriodsForSnapshotDate("2026-05-31").map((period) => period.cadence),
  ["daily", "weekly", "monthly"],
  "a Sunday month-end must generate all three cadences",
);
assert.deepEqual(
  reportPeriodsForSnapshotDate("2026-07-24").map((period) => period.cadence),
  ["daily"],
);
assert.equal(reportHistoryStartDate("2026-07-24"), "2026-07-10");

const cohort = [{ state: "Alpha", rto: "Alpha RTO", cohort_rank: 1 }];
const totalsByDate = {
  "2026-07-22": [90, 20, 10, 560, 90, 70],
  "2026-07-23": [100, 25, 15, 580, 95, 75],
  "2026-07-24": [120, 30, 20, 600, 100, 80],
};
const responseHashForDate = { "2026-07-22": "a", "2026-07-23": "b", "2026-07-24": "c" };
function registrationEvidence(snapshotDate, fuelGroup, vehicleCategory, { oemStatus = "unavailable", total, state="Alpha", rto="Alpha RTO", rtoCode="1" } = {}) {
  const vehicleCategories = vehicleCategory === "2W"
    ? ["TWO WHEELER(NT)", "TWO WHEELER(T)"]
    : vehicleCategory === "3W"
      ? ["THREE WHEELER(NT)", "THREE WHEELER(T)"]
      : ["LIGHT MOTOR VEHICLE", "LIGHT PASSENGER VEHICLE"];
  return {
    validation: {
      contract: "public-registration-mtd-v1",
      targetMonth: "2026-07",
      monthToDateTotal:total,zeroConfirmed:total===0,calendarType:"3",timePeriod:"0",
      observedAt:`${snapshotDate}T08:00:00.000Z`,
      mapping:{state,rto,stateCode:"AA",rtoCode,catalogHash:"a".repeat(64)},
      requestHash: "1".repeat(64),
      responseHash: (responseHashForDate[snapshotDate]??"d").repeat(64),
    },
    filters: {
      stateCode: "AA", rtoCode, vehicleCategories, vehicleClasses: [],
      fuels: RTO_DAILY_FUEL_FILTERS[fuelGroup], archiveScope: "ACTIVE_ONLY",
      calendarType: "3", timePeriod: "0", targetMonth: "2026-07",
    },
    oem: { status: oemStatus, reason: oemStatus === "verified" ? null : "Maker chart lacks an exact target-month contract." },
  };
}
const totalRows = Object.entries(totalsByDate).flatMap(([snapshotDate, values]) =>
  [
    ["EV", "2W"],
    ["EV", "3W"],
    ["EV", "4W"],
    ["ICE", "2W"],
    ["ICE", "3W"],
    ["ICE", "4W"],
  ].map(([fuelGroup, vehicleCategory], index) => ({
    snapshot_date: snapshotDate,
    target_month: "2026-07",
    state: "Alpha",
    rto: "Alpha RTO",
    fuel_group: fuelGroup,
    vehicle_category: vehicleCategory,
    report_total: values[index],
    tracked_oem_total: Math.max(0, values[index] - 5),
    untracked_total: 5,
    scrape_status: "success",
    quality_status: "ready",
    metric_kind: "registration_month_to_date",
    source: "vahan-public-dashboard",
    scraped_at: `${snapshotDate}T08:00:00.000Z`,
    quality_flags: { sourceEvidence: registrationEvidence(snapshotDate, fuelGroup, vehicleCategory,{total:values[index]}) },
  })));

const oemRows = ["2026-07-22", "2026-07-23", "2026-07-24"].flatMap((snapshotDate, dateIndex) =>
  [
    ["EV", "2W", 40 + dateIndex * 5],
    ["EV", "3W", 5 + dateIndex],
    ["EV", "4W", 3 + dateIndex],
    ["ICE", "2W", 200 + dateIndex * 10],
    ["ICE", "3W", 30 + dateIndex * 2],
    ["ICE", "4W", 20 + dateIndex * 2],
  ].map(([fuelGroup, vehicleCategory, vehicleCount]) => ({
    snapshot_date: snapshotDate,
    target_month: "2026-07",
    state: "Alpha",
    rto: "Alpha RTO",
    fuel_group: fuelGroup,
    vehicle_category: vehicleCategory,
    oem: "Example Motors",
    vehicle_count: vehicleCount,
    scrape_status: "success",
  })));

const [daily] = buildRtoReportPayloads({
  period: reportPeriod("daily", "2026-07-24"),
  cohort,
  totalRows,
  oemRows,
  generatedAt: new Date("2026-07-24T18:00:00.000Z"),
});
const monitoredWeekly = buildPeriodRegistrationPayload({
  period: reportPeriod("weekly", "2026-07-26"),
  member: { state: "Alpha", rto: "Alpha RTO" }, totalRows,
});
assert.equal(monitoredWeekly.status, "ready_with_warnings");
assert.equal(monitoredWeekly.metrics.period.total, null, "missing dates must never become zero registrations");
assert.ok(monitoredWeekly.metrics.subtotal.total > 0);
assert.equal(monitoredWeekly.coverage.expectedDays, 7);
assert.equal(monitoredWeekly.coverage.verifiedDays + monitoredWeekly.coverage.missingDates.length, 7);
assert.equal(monitoredWeekly.rto.cohortRank, null);
const monitoredMonthEnd = buildPeriodRegistrationPayload({
  period: reportPeriod("monthly", "2026-07-31"),
  member: { state: "Alpha", rto: "Alpha RTO" }, totalRows,
});
assert.equal(monitoredMonthEnd.status, "ready_with_warnings");
assert.equal(monitoredMonthEnd.metrics.period.ev, null);
assert.equal(monitoredMonthEnd.coverage.expectedDays, 31);
assert.equal(monitoredMonthEnd.rto.cohortRank, null);
const monitoredExport = { state: "Alpha", rto: "Alpha RTO", cadence: "weekly",
  periodStart: "2026-07-20", periodEnd: "2026-07-26", status: monitoredWeekly.status,
  payload: monitoredWeekly };
assert.match(renderMonitoredRtoReportCsv(monitoredExport), /verified_days,expected_days,missing_dates/);
assert.match(renderMonitoredRtoReportHtml(monitoredExport), /Full period total: N\/A/);
assert.deepEqual(completedRegistrationPeriods("2026-11-25").map(({ periodEnd }) => periodEnd), ["2026-11-22", "2026-10-31"]);
assert.deepEqual(completedRegistrationPeriods("2026-09-30", "2026-09-16").map(({ periodEnd }) => periodEnd),
  ["2026-09-20", "2026-09-27", "2026-09-30"]);
assert.deepEqual(completedRegistrationPeriods("2026-12-31", null, "2026-11-29").map(({ periodEnd }) => periodEnd),
  ["2026-11-29", "2026-11-30", "2026-12-06"]);
const completeWeekRows = Array.from({ length: 11 }, (_, index) => {
  const date = new Date(Date.UTC(2026, 6, index + 26)).toISOString().slice(0, 10);
  const month = date.slice(0, 7);
  const count = index === 2 ? 1 : 0;
  return totalRows.slice(0,6).map(row=>{
    const evidence=registrationEvidence(date,row.fuel_group,row.vehicle_category,{total:count});
    evidence.filters.targetMonth=month;
    Object.assign(evidence.validation,{targetMonth:month,requestHash:month.endsWith("07")?"a".repeat(64):"b".repeat(64),responseHash:index.toString(16).repeat(64)});
    return {...row,snapshot_date:date,target_month:month,report_total:count,scraped_at:`${date}T08:00:00.000Z`,quality_flags:{},evidence};
  });
}).flat();
const completeWeek = buildPeriodRegistrationPayload({
  period: reportPeriod("weekly", "2026-08-02"), member: cohort[0], totalRows: completeWeekRows,
});
assert.equal(completeWeek.coverage.verifiedDays, 7);
assert.equal(completeWeek.metrics.period.total, 0, "verified zero is included and signed corrections stay signed");
assert.ok(completeWeek.trend.some(({ status }) => status === "correction"));
assert.equal(quarantineUnverifiedRtoReport({ payload: completeWeek }).payload, completeWeek);
assert.equal(presentRtoPeriodPayload(completeWeek).metrics.period.total,0);
const corruptWeek=structuredClone(completeWeek);corruptWeek.metrics.period.total=999;
const safeWeek=presentRtoPeriodPayload(corruptWeek);
assert.equal(safeWeek.metrics.period.total,null);
assert.equal(safeWeek.metrics.subtotal.total,0);
assert.deepEqual(presentRtoPeriodPayload(safeWeek),safeWeek);
assert.match(renderRtoReportHtml(corruptWeek),/Full period total: N\/A. Verified daily subtotal: 0/);
assert.doesNotMatch(renderRtoReportCsv({payload:corruptWeek,cadence:"weekly"}),/,999,/);


assert.equal(daily.periodEv, 30, "Daily EV registrations must use consecutive month-to-date registration observations");
assert.equal(daily.periodIce, 30);
assert.equal(daily.cohortRank, null);
assert.equal(daily.evShare, 50);
assert.equal(daily.status, "ready_with_warnings");
assert.equal(daily.payload.dailyRegistration.previousDayRegistrations.date, "2026-07-23");
assert.equal(daily.payload.dailyRegistration.previousDayRegistrations.value, 50);
assert.equal(daily.payload.dailyRegistration.evRegistrations.date, "2026-07-24");
assert.equal(daily.payload.dailyRegistration.evRegistrations.value, 30);
assert.equal(daily.payload.dailyRegistration.baselineEligible, true);
assert.equal(daily.payload.categories[0].period.ev, 20);
assert.equal(daily.payload.metrics.sourceMonthToDate.ev, 170);
assert.equal(daily.payload.metrics.activeStock.ev, null, "active stock must remain a separately labelled, unavailable metric");
assert.deepEqual(daily.payload.oems, []);
assert.equal(daily.payload.trend.filter((row) => row.complete).length, 2);
assert.match(daily.summary, /30 EV and 30 ICE registrations/);
const dailyHtml = renderRtoReportHtml(daily.payload);
assert.match(dailyHtml, /Previous-day registrations/);
assert.match(dailyHtml, />30</);
const dailyCsv = renderRtoReportCsv(daily);
assert.match(dailyCsv, /previousDayRegistrations/);
assert.match(dailyCsv, /evRegistrations,30,available/);
assert.match(dailyCsv, /sourceMonthToDate.ev,170,source_observation/);
assert.doesNotMatch(dailyCsv, /Example Motors/);
const presentedDaily=presentDailyRegistrationReport(daily);
assert.equal(presentedDaily.periodEv,30);
assert.equal(presentedDaily.mtdEv,170);
assert.equal(presentedDaily.dailyRegistration.previousDayRegistrations.value,50);
assert.deepEqual(presentDailyRegistrationReport(presentedDaily),presentedDaily);
for(const mutate of [
 report=>report.payload.quality.sourceFlags[0].sourceEvidence.validation.monthToDateTotal=999999,
 report=>report.payload.quality.sourceFlags[0].sourceEvidence.filters.fuels=["PETROL"],
 report=>report.payload.quality.sourceFlags[0].sourceEvidence.validation.observedAt="2026-07-23T12:00:00Z",
 report=>report.payload.dailyRegistration.sourceScopes[0].total=999999,
 report=>report.payload.metrics.sourceMonthToDate.total=999999,
 report=>report.payload.source.targetMonth="2026-06",
]){
 const corrupt=structuredClone(daily);mutate(corrupt);
 const held=presentDailyRegistrationReport(corrupt);
 assert.equal(held.periodEv,null,mutate.toString());
 assert.equal(held.mtdEv,null,mutate.toString());
 assert.doesNotMatch(renderRtoReportCsv(corrupt),/999999/);
}
for(const mutate of [
 report=>report.payload.dailyRegistration.todayBreakdown.total=999999,
 report=>report.payload.metrics.period.ev=999999,
 report=>report.payload.dailyRegistration.categories[0].period.ev=999999,
 report=>report.payload.dailyRegistration.comparisonScopes[0].prior=999999,
 report=>report.payload.dailyRegistration.evRegistrations.value=999999,
]){
 const corrupt=structuredClone(daily);mutate(corrupt);
 const held=presentDailyRegistrationReport(corrupt);
 assert.equal(held.periodEv,null,mutate.toString());
 assert.equal(held.mtdEv,170,"independent source total is retained");
 assert.equal(held.payload.dailyRegistration.baselineEligible,false);
 assert.doesNotMatch(renderRtoReportCsv(corrupt),/999999/);
 assert.equal(presentDailyRegistrationReport(held).mtdEv,170);
}
const wrongIndex=structuredClone(daily);wrongIndex.periodEv=999999;wrongIndex.insightSummary={text:"999999"};
assert.equal(presentDailyRegistrationReport(wrongIndex).periodEv,30);
assert.equal(presentDailyRegistrationReport(wrongIndex).insightSummary,null);
const oldVerified=structuredClone(daily);delete oldVerified.payload.dailyRegistration.comparisonScopes;
delete oldVerified.payload.dailyRegistration.sourceScopes;
assert.equal(presentDailyRegistrationReport(oldVerified).periodEv,30);
assert.equal(presentDailyRegistrationReport(oldVerified).dailyRegistration.sourceScopes.length,6);
const previousMismatch=structuredClone(daily);previousMismatch.payload.dailyRegistration.previousDayRegistrations.value=999999;
assert.equal(presentDailyRegistrationReport(previousMismatch).periodEv,30);
assert.equal(presentDailyRegistrationReport(previousMismatch).dailyRegistration.previousDayRegistrations.value,null);

const trackedOemReport = {
  ...daily,
  annualOem: { year: 2026, segments: [{ fuelGroup: "EV", vehicleCategory: "2W", makers: [{ name: "Annual-only maker", rank: 1, count: 999999 }], rankingComplete: true }] },
  dailyOem: {
    state: daily.state, rto: daily.rto, date: "2026-07-24", selectionYear: 2025, baselineId: 7,
    metricKind: "registration_observed_daily_change", timezone: "Asia/Kolkata",
    segments: [{ fuelGroup: "EV", vehicleCategory: "2W", rankingComplete: true, status: "verified", reason: null, makers: [
      { id: "1", name: "Tracked & Motors", rank: 1, baselineCount: 400, currentCount: 112, previousCount: 100,
        dailyChange: 12, status: "available", reason: null, observedAt: "2026-07-24T10:00:00Z", previousObservedAt: "2026-07-23T10:00:00Z" },
      { id: "2", name: "Correction Motors", rank: 2, baselineCount: 300, currentCount: 95, previousCount: 100,
        dailyChange: -5, status: "correction", reason: "Source correction preserved", observedAt: "2026-07-24T10:00:00Z", previousObservedAt: "2026-07-23T10:00:00Z" },
      { id: "3", name: "Unchanged Motors", rank: 3, baselineCount: 250, currentCount: 100, previousCount: 100,
        dailyChange: null, status: "unconfirmed_no_change", reason: "No observed change; freshness unconfirmed", observedAt: "2026-07-24T10:00:00Z", previousObservedAt: "2026-07-23T10:00:00Z" },
    ] }],
  },
};
const trackedCsv = renderRtoReportCsv(trackedOemReport);
assert.match(trackedCsv, /Tracked & Motors/);
assert.match(trackedCsv, /current_ytd,previous_ytd,daily_change,status/);
assert.match(trackedCsv, /Correction Motors[^\n]*-5/);
assert.match(trackedCsv, /unconfirmed_no_change/);
assert.doesNotMatch(trackedCsv, /Annual-only maker/);
const trackedHtml = renderRtoReportHtml(trackedOemReport);
assert.match(trackedHtml, /Tracked &amp; Motors/);
assert.match(trackedHtml, /2025/);
assert.match(trackedHtml, /No observed change; freshness unconfirmed/);
assert.doesNotMatch(trackedHtml, /Annual-only maker/);
const independentlyTrackedHtml = renderRtoReportHtml({ ...trackedOemReport,
  payload: { ...daily.payload, dailyRegistration: { ...daily.payload.dailyRegistration, baselineEligible: false,
    reason: "Headline scopes incomplete" } } });
assert.match(independentlyTrackedHtml, /Tracked &amp; Motors/, "OEM export is independent of headline eligibility");
assert.equal(daily.payload.source.requestHashes.length, 6);
assert.equal(daily.payload.source.responseHashes.length, 6);
assert.equal(daily.payload.oemEvidence.status, "unavailable");
assert.match(daily.payload.oemEvidence.reason, /exact target-month contract/i);

const verifiedOemTotals = structuredClone(totalRows);
for (const row of verifiedOemTotals.filter((item) => item.snapshot_date === "2026-07-24")) {
  row.quality_flags.sourceEvidence.oem = { status: "verified", reason: null };
}
const dynamicOemRows = verifiedOemTotals
  .filter((row) => row.snapshot_date === "2026-07-24")
  .flatMap((row) => [
    { maker: `${row.fuel_group} ${row.vehicle_category} Maker A`, count: 2, rank: 1 },
    { maker: `${row.fuel_group} ${row.vehicle_category} Maker B`, count: 1, rank: 2 },
  ].map((maker) => ({
    snapshot_date: row.snapshot_date,
    target_month: row.target_month,
    state: row.state,
    rto: row.rto,
    fuel_group: row.fuel_group,
    vehicle_category: row.vehicle_category,
    oem: maker.maker,
    vehicle_count: maker.count,
    source_rank: maker.rank,
    scrape_status: "success",
  })));
const [verifiedOemDaily] = buildRtoReportPayloads({
  period: reportPeriod("daily", "2026-07-24"),
  cohort,
  totalRows: verifiedOemTotals,
  oemRows: dynamicOemRows,
});
assert.equal(verifiedOemDaily.payload.oemEvidence.status, "verified");
assert.equal(verifiedOemDaily.payload.oemEvidence.segments.length, 6);
assert.ok(verifiedOemDaily.payload.oemEvidence.segments.every((segment) => segment.topFive.length === 2));
assert.ok(verifiedOemDaily.payload.oemEvidence.segments.every((segment) => segment.topFiveTotal === 3));
for (const segment of verifiedOemDaily.payload.oemEvidence.segments) {
  const headline = verifiedOemTotals.find((row) => row.snapshot_date === "2026-07-24"
    && row.fuel_group === segment.fuelGroup && row.vehicle_category === segment.vehicleCategory);
  assert.equal(segment.otherUntracked + segment.topFiveTotal, headline.report_total, "Other / untracked must reconcile to the segment headline");
}
assert.equal(dynamicOemRows.length, 12, "missing maker positions must stay absent rather than being zero-filled to 30 rows");

const identicalRows = structuredClone(totalRows);
for (const row of identicalRows.filter((item) => item.snapshot_date === "2026-07-24")) {
  row.quality_flags.sourceEvidence.validation.responseHash = "b".repeat(64);
}
const [identicalDaily] = buildRtoReportPayloads({
  period: reportPeriod("daily", "2026-07-24"), cohort, totalRows: identicalRows,
});
assert.equal(identicalDaily.periodEv, null, "identical cross-day response hashes must never become a zero Daily value");
assert.equal(identicalDaily.payload.dailyRegistration.baselineEligible, false);
assert.match(identicalDaily.payload.dailyRegistration.reason, /changed without a changed source response/i);

const unchangedTargetRows = structuredClone(totalRows);
const priorTargetByScope = new Map(unchangedTargetRows
  .filter((row) => row.snapshot_date === "2026-07-23")
  .map((row) => [`${row.fuel_group}|${row.vehicle_category}`, row.report_total]));
for (const row of unchangedTargetRows.filter((item) => item.snapshot_date === "2026-07-24")) {
  row.report_total = priorTargetByScope.get(`${row.fuel_group}|${row.vehicle_category}`);
  row.quality_flags.sourceEvidence.validation.monthToDateTotal=row.report_total;
}
const [unchangedTargetDaily] = buildRtoReportPayloads({
  period: reportPeriod("daily", "2026-07-24"), cohort, totalRows: unchangedTargetRows,
});
assert.equal(unchangedTargetDaily.periodEv, 0, "successful compatible observations expose zero observed change");
assert.equal(unchangedTargetDaily.periodIce, 0);
assert.equal(unchangedTargetDaily.payload.dailyRegistration.baselineEligible, true);

const unchangedResponses = structuredClone(unchangedTargetRows);
for (const row of unchangedResponses.filter(item => item.snapshot_date === "2026-07-24")) {
  row.quality_flags.sourceEvidence.validation.responseHash = "b".repeat(64);
}
const [zeroDaily] = buildRtoReportPayloads({ period: reportPeriod("daily", "2026-07-24"), cohort, totalRows: unchangedResponses });
assert.equal(zeroDaily.periodEv, 0);
assert.equal(zeroDaily.periodIce, 0);
assert.equal(zeroDaily.payload.metrics.period.total, 0);
assert.equal(zeroDaily.payload.dailyRegistration.baselineEligible, true);
const zeroEvRows = structuredClone(totalRows);
for (const row of zeroEvRows.filter(item => item.snapshot_date === "2026-07-24" && item.fuel_group === "EV")) {
  row.report_total = priorTargetByScope.get(`${row.fuel_group}|${row.vehicle_category}`);
  row.quality_flags.sourceEvidence.validation.monthToDateTotal=row.report_total;
}
const [zeroEvDaily] = buildRtoReportPayloads({ period: reportPeriod("daily", "2026-07-24"), cohort, totalRows: zeroEvRows });
assert.equal(zeroEvDaily.periodEv, 0);
assert.equal(zeroEvDaily.periodIce, 30);
assert.equal(zeroEvDaily.payload.dailyRegistration.baselineEligible, true);

const partlyUnchangedRows = structuredClone(totalRows);
for (const row of partlyUnchangedRows.filter((item) => item.snapshot_date === "2026-07-24"
  && ((item.fuel_group === "EV" && item.vehicle_category === "4W")
    || (item.fuel_group === "ICE" && item.vehicle_category === "3W")))) {
  row.report_total = priorTargetByScope.get(`${row.fuel_group}|${row.vehicle_category}`);
  row.quality_flags.sourceEvidence.validation.monthToDateTotal=row.report_total;
  row.quality_flags.sourceEvidence.validation.responseHash = "b".repeat(64);
}
const [partlyUnchangedDaily] = buildRtoReportPayloads({
  period: reportPeriod("daily", "2026-07-24"), cohort, totalRows: partlyUnchangedRows,
});
assert.equal(partlyUnchangedDaily.periodEv, 25, "an unchanged EV scope must not erase the changed EV group");
assert.equal(partlyUnchangedDaily.periodIce, 25, "an unchanged ICE scope must not erase the changed ICE group");
assert.equal(partlyUnchangedDaily.payload.metrics.period.total, 50);
assert.equal(partlyUnchangedDaily.payload.dailyRegistration.baselineEligible, true);

const negativeRows = structuredClone(totalRows);
const priorByScope = new Map(negativeRows
  .filter((row) => row.snapshot_date === "2026-07-23")
  .map((row) => [`${row.fuel_group}|${row.vehicle_category}`, row.report_total]));
for (const row of negativeRows.filter((item) => item.snapshot_date === "2026-07-24")) {
  row.report_total = priorByScope.get(`${row.fuel_group}|${row.vehicle_category}`) - (row.fuel_group === "EV" ? 2 : 3);
  row.quality_flags.sourceEvidence.validation.monthToDateTotal=row.report_total;
}
const [negativeDaily] = buildRtoReportPayloads({
  period: reportPeriod("daily", "2026-07-24"), cohort, totalRows: negativeRows,
});
assert.equal(negativeDaily.periodEv, -6);
assert.equal(negativeDaily.periodIce, -9);
assert.equal(negativeDaily.payload.dailyRegistration.status, "correction");
assert.equal(negativeDaily.payload.dailyRegistration.evRegistrations.status, "correction");
assert.equal(negativeDaily.payload.dailyRegistration.evShare.value,null);
assert.match(negativeDaily.payload.quality.warnings.join(" "), /negative Daily value.*preserved/i);

const missingScopeRows = totalRows.filter((row) => !(row.snapshot_date === "2026-07-23" && row.fuel_group === "EV" && row.vehicle_category === "2W"));
const [missingScopeDaily] = buildRtoReportPayloads({
  period: reportPeriod("daily", "2026-07-24"), cohort, totalRows: missingScopeRows,
});
assert.equal(missingScopeDaily.periodEv, null);
assert.match(missingScopeDaily.payload.dailyRegistration.reason, /Six accepted registration scopes/);

const duplicateScopeRows = [...totalRows, structuredClone(totalRows.find((row) => row.snapshot_date === "2026-07-24"))];
const [duplicateScopeDaily] = buildRtoReportPayloads({
  period: reportPeriod("daily", "2026-07-24"), cohort, totalRows: duplicateScopeRows,
});
assert.equal(duplicateScopeDaily.periodEv, null, "duplicate same-date scopes must be unavailable rather than double counted");

const mixedMonthRows = structuredClone(totalRows);
const mixed = mixedMonthRows.find((row) => row.snapshot_date === "2026-07-24" && row.fuel_group === "EV" && row.vehicle_category === "2W");
mixed.target_month = "2026-06";
mixed.quality_flags.sourceEvidence.validation.targetMonth = "2026-06";
mixed.quality_flags.sourceEvidence.filters.targetMonth = "2026-06";
const [mixedMonthDaily] = buildRtoReportPayloads({
  period: reportPeriod("daily", "2026-07-24"), cohort, totalRows: mixedMonthRows,
});
assert.equal(mixedMonthDaily.periodEv, null);
assert.match(mixedMonthDaily.payload.dailyRegistration.reason, /Invalid or mixed monthly-registration evidence/);

const rolloverRows = totalRows
  .filter((row) => ["2026-07-23", "2026-07-24"].includes(row.snapshot_date))
  .map((source) => {
    const row = structuredClone(source);
    const current = row.snapshot_date === "2026-07-24";
    row.snapshot_date = current ? "2026-08-01" : "2026-07-31";
    row.target_month = current ? "2026-08" : "2026-07";
    row.scraped_at = `${row.snapshot_date}T08:00:00.000Z`;
    row.quality_flags.sourceEvidence.validation.targetMonth = row.target_month;
    row.quality_flags.sourceEvidence.validation.observedAt=row.scraped_at;
    row.quality_flags.sourceEvidence.filters.targetMonth = row.target_month;
    row.quality_flags.sourceEvidence.validation.responseHash = (current ? "d" : "e").repeat(64);
    return row;
  });
const [rolloverDaily] = buildRtoReportPayloads({
  period: reportPeriod("daily", "2026-08-01"), cohort, totalRows: rolloverRows,
});
const firstDayRows = rolloverRows.filter((row) => row.snapshot_date === "2026-08-01");
assert.equal(rolloverDaily.periodEv, firstDayRows.filter((row) => row.fuel_group === "EV").reduce((sum, row) => sum + Number(row.report_total), 0),
  "first-day registrations equal the explicit current-month totals, without subtracting July");
assert.equal(rolloverDaily.payload.dailyRegistration.baselineEligible, true);
assert.equal(rolloverDaily.payload.dailyRegistration.freshness.status, "month_start_observation_verified");
const [firstDayOnly] = buildRtoReportPayloads({ period: reportPeriod("daily", "2026-08-01"), cohort, totalRows: firstDayRows });
assert.equal(firstDayOnly.periodEv, rolloverDaily.periodEv, "a first-day observation needs no prior-month baseline");
const explicitFirstDayZeroRows = firstDayRows.map((row) => {
  const zero = structuredClone(row);
  zero.report_total = 0;
  zero.explicit_zero = true;
  zero.quality_flags.sourceEvidence.validation.monthToDateTotal = 0;
  zero.quality_flags.sourceEvidence.validation.zeroConfirmed = true;
  return zero;
});
const [explicitFirstDayZero] = buildRtoReportPayloads({ period: reportPeriod("daily", "2026-08-01"), cohort, totalRows: explicitFirstDayZeroRows });
assert.equal(explicitFirstDayZero.periodEv, 0, "six explicit source zeros are valid first-day counts");
assert.equal(explicitFirstDayZero.payload.dailyRegistration.baselineEligible, true);
const [missingFirstDayScope] = buildRtoReportPayloads({ period: reportPeriod("daily", "2026-08-01"), cohort, totalRows: firstDayRows.slice(1) });
assert.equal(missingFirstDayScope.periodEv, null, "missing first-day evidence must never become zero");
const [secondDayOnly] = buildRtoReportPayloads({ period: reportPeriod("daily", "2026-08-02"), cohort,
  totalRows: firstDayRows.map((row) => {
    const changed = structuredClone(row);
    changed.snapshot_date = "2026-08-02";
    return changed;
  }) });
assert.equal(secondDayOnly.periodEv, null, "later days still require a compatible previous-day observation");
// Stock rendering remains independently supported for the weekly cadence.
const [weeklyStock] = buildRtoReportPayloads({
  period: reportPeriod("weekly", "2026-07-24"), cohort,
  totalRows: totalRows.map(row => ({ ...row, snapshot_date: row.snapshot_date === "2026-07-23" ? "2026-07-17" : row.snapshot_date })),
  oemRows: oemRows.map(row => ({ ...row, snapshot_date: row.snapshot_date === "2026-07-23" ? "2026-07-17" : row.snapshot_date })),
});
assert.equal(weeklyStock.periodEv, 30);
assert.equal(weeklyStock.mtdEv, 170);

const rankingCohort = Array.from({ length: 100 }, (_, index) => ({ state: `State ${index + 1}`, rto: `RTO ${index + 1}`, cohort_rank: index + 1 }));
const rankingRows = rankingCohort.flatMap((member, memberIndex) =>
  ["2026-07-23", "2026-07-24"].flatMap((snapshotDate, dateIndex) =>
    ["EV", "ICE"].flatMap((fuelGroup) => ["2W", "3W", "4W"].map((vehicleCategory) => ({
      snapshot_date: snapshotDate,
      target_month: "2026-07",
      state: member.state,
      rto: member.rto,
      fuel_group: fuelGroup,
      vehicle_category: vehicleCategory,
      report_total: 1_000 + memberIndex + dateIndex * (fuelGroup === "EV" ? 100 - memberIndex : 10),
      tracked_oem_total: 0,
      untracked_total: 0,
      scrape_status: "success",
      quality_status: "ready",
      metric_kind: "registration_month_to_date",
      source: "vahan-public-dashboard",
      scraped_at: `${snapshotDate}T08:00:00.000Z`,
      quality_flags: { sourceEvidence: registrationEvidence(snapshotDate, fuelGroup, vehicleCategory,{total:1_000+memberIndex+dateIndex*(fuelGroup==="EV"?100-memberIndex:10),state:member.state,rto:member.rto,rtoCode:String(memberIndex+1)}) },
    })))),
);
const dailyRanking = buildRtoReportPayloads({
  period: reportPeriod("daily", "2026-07-24"),
  cohort: rankingCohort,
  totalRows: rankingRows,
});
assert.equal(rankingRows.length, 1_200, "100 RTOs × six scopes × two consecutive observations must be validated");
assert.equal(dailyRanking.length, 100);
assert.ok(dailyRanking.every((report) => report.payload.dailyRegistration.baselineEligible));
assert.equal(dailyRanking.find((report) => report.rto === "RTO 1").cohortRank, 1, "Daily rank must use today's EV registration change across all 100 RTOs");
assert.equal(dailyRanking.find((report) => report.rto === "RTO 100").cohortRank, 100);
const topRank=structuredClone(dailyRanking.find(report=>report.rto==="RTO 1"));
assert.equal(presentDailyRegistrationReport(topRank).cohortRank,1);
topRank.payload.dailyRegistration.rank.value=99;
assert.equal(presentDailyRegistrationReport(topRank).cohortRank,null);


const csv = renderRtoReportCsv({ ...weeklyStock, cadence: "weekly", periodStart: "2026-07-24", periodEnd: "2026-07-24" });
assert.match(csv, /Example Motors/);
assert.doesNotMatch(csv, /Other \/ untracked/);

const html = renderRtoReportHtml(weeklyStock.payload);
assert.match(html, /Dynamic top-maker stock/);
assert.match(html, /VAHAN Public Dashboard/);
assert.match(html, /trend-chart-bg/);
const gapHtml=renderRtoReportHtml({...weeklyStock.payload,trend:[
  {date:"2026-07-20",ev:20,ice:45,total:65},
  {date:"2026-07-21",ev:null,ice:null,total:null},
  {date:"2026-07-23",ev:22,ice:43,total:65},
]});
assert.match(gapHtml,/Gaps indicate unavailable saved evidence, not zero/);
const evPath=gapHtml.match(/<path class="trend-ev" d="([^"]+)"/)?.[1];
assert.equal((evPath?.match(/M/g)??[]).length,2);
assert.equal((evPath?.match(/L/g)??[]).length,0);

const categoryOemHtml = renderRtoReportHtml({
  ...weeklyStock.payload,
  oems: [
    {
      oem: "Hero MotoCorp",
      categories: [{
        vehicleCategory: "2W",
        period: { ev: 1, ice: 2, total: 3 },
        previousPeriod: { total: 2 },
        stock: { ev: 10, ice: 20, total: 30 },
        change: { total: { absolute: 1 } },
      }],
    },
    {
      oem: "Maruti Suzuki",
      categories: [{
        vehicleCategory: "4W",
        period: { ev: 4, ice: 5, total: 9 },
        previousPeriod: { total: 7 },
        stock: { ev: 40, ice: 50, total: 90 },
        change: { total: { absolute: 2 } },
      }],
    },
  ],
});
assert.equal((categoryOemHtml.match(/<td>Hero MotoCorp<\/td>/g) ?? []).length, 1);
assert.equal((categoryOemHtml.match(/<td>Maruti Suzuki<\/td>/g) ?? []).length, 1);
assert.doesNotMatch(categoryOemHtml, /<td>Hero MotoCorp<\/td><td>3W<\/td>/);
assert.doesNotMatch(categoryOemHtml, /<td>Maruti Suzuki<\/td><td>2W<\/td>/);
const contextHtml = renderRtoReportHtml({
  payload: weeklyStock.payload,
  explanations: [{
    finalHeading: "Official campaign aligned with the observed movement",
    finalBody: "Registrations moved above the matched peer trend after the cited campaign. This is an association, not proof of causation.",
    validationDecisionStatus: "supported_association",
    limitations: ["A short observation window remains."],
    citations: [{
      documentId: 1,
      citationLabel: "Official source",
      document: {
        id: 1,
        title: "Official source",
        canonicalUrl: "https://example.com/source",
        source: { publisher: "Example Transport Authority", sourceTier: "A" },
      },
    }],
  }],
});
assert.match(contextHtml, /Possible drivers behind the numbers/);
assert.match(contextHtml, /association, not proof of causation/);
assert.match(contextHtml, /https:\/\/example\.com\/source/);

const factOnlyReport = { id: 42, revision: 3, payload: { source: { validationContract: "public-stock-v2" }, metrics: { stock: { ev: 12 } } } };
const contextUnavailable = await loadRtoReportWithOptionalFactorContext({
  reportId: 42,
  factorAgentEnabled: true,
  loadReport: async () => factOnlyReport,
  loadApprovedExplanations: async () => { throw new Error("context store unavailable"); },
});
assert.equal(contextUnavailable.payload.metrics.stock.ev, 12, "factor context failure must not remove validated report facts");
assert.deepEqual(contextUnavailable.explanations, []);
assert.equal(contextUnavailable.factorContext.status, "unavailable");
assert.match(contextUnavailable.factorContext.message, /Active-stock facts remain available/);

const contextDisabled = await loadRtoReportWithOptionalFactorContext({
  reportId: 42,
  factorAgentEnabled: false,
  loadReport: async () => factOnlyReport,
  loadApprovedExplanations: async () => { throw new Error("must not be called"); },
});
assert.equal(contextDisabled.factorContext.status, "disabled");

const reportPageSource = fs.readFileSync(new URL("../public/rto-reports.js", import.meta.url), "utf8");
assert.match(reportPageSource, /mountDailyOemPanel\(report, report\.payload\?\.period\?\.end \?\? report\.periodEnd, report\.dailyOem\)/, "OEM panel uses the selected report date rather than a newer source snapshot");
assert.match(reportPageSource, /Possible-driver context unavailable/);
assert.match(reportPageSource, /Active-stock facts remain available/);
assert.match(reportPageSource, /Active EV stock/);
assert.match(reportPageSource, /Active ICE stock/);
assert.match(reportPageSource, /Observed active stock/);
assert.doesNotMatch(reportPageSource, /registrationMetricValue|Fetched MTD; daily N\/A/);
const invalidHistorical = { status: "ready", mtdEv: 1405015, payload: { metrics: { stock: { ev: 1405015 } }, trend: [{ ev: 1405015 }], oems: [{ oem: "Bogus" }] } };
const quarantined = quarantineUnverifiedRtoReport(invalidHistorical);
assert.equal(quarantined.mtdEv, null);
assert.equal(quarantined.status, "needs_review");
assert.deepEqual(quarantined.payload.metrics, {});
assert.deepEqual(quarantined.payload.trend, []);
assert.deepEqual(quarantined.payload.oems, []);
assert.equal(invalidHistorical.mtdEv, 1405015, "quarantine must not mutate archived evidence");
const historicalContext = await loadRtoReportWithOptionalFactorContext({ reportId: 42, factorAgentEnabled: true,
  loadReport: async () => quarantined, loadApprovedExplanations: async () => { throw new Error("must not load invalid historical explanations"); } });
assert.deepEqual(historicalContext.explanations, []);
assert.match(historicalContext.factorContext.message, /unverified/);
const [partialOem] = buildRtoReportPayloads({ period: reportPeriod("weekly", "2026-07-24"), cohort, totalRows,
  oemRows: oemRows.filter(row => row.fuel_group === "EV") });
const partialCategory = partialOem.payload.oems.find(row => row.oem === "Example Motors").categories[0];
assert.ok(partialCategory.stock.ev > 0);
assert.equal(partialCategory.stock.ice, null);
assert.equal(partialCategory.stock.total, null, "missing top-five membership is unknown, not zero ICE stock");
assert.equal(partialCategory.change.total.absolute, null, "different observed OEM scopes must not produce net movement");
assert.match(reportPageSource, /function reportEvLabel/);

console.log("RTO report system checks passed.");
