import crypto from "node:crypto";
import { prepareRtoTrend, rtoTrendSegments, prepareRtoPeriodEvidence, validMonthlyEvChange } from "../public/rto-trend-evidence.js";
import { verifyStoredClosedRtoMonth } from "./rto-closed-month-evidence.mjs";
import { reportThemeCss } from './report-theme.mjs';
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { query, transaction } from "./db.mjs";
import { getAnnualOemRankings, annualRankingPayload, annualOemCsvRows, annualOemHtml } from "./rto-oem-annual.mjs";
import { getDailyOemTracking, getDailyOemTrackingBatch, dailyOemCsvRows, dailyOemHtml } from "./rto-oem-tracking.mjs";
import { RTO_DAILY_METRIC_KIND, RTO_DAILY_STOCK_METRIC_KIND, snapshotDateKey } from "./rto-daily-snapshots.mjs";

import { strictRegistrationCount } from "./rto-registration-scopes.mjs";
import { verifiedRtoRegistrationSourceSql } from "./public-dashboard-scope.mjs";
import {
  DAILY_REGISTRATION_REASON,
  DAILY_REGISTRATION_SOURCE_CONTRACT,
  buildDailyRegistrationEvidence,
  unavailableDailyRegistrationReport,
  presentDailyRegistrationReport,
} from "./rto-daily-registration-contract.mjs";

export const RTO_REPORT_EXPECTED_COHORT_SIZE = 100;
export const RTO_REPORT_ANOMALY_TOTAL_MAX = 1_000_000;
export const RTO_REPORT_PAYLOAD_VERSION = 9;
export const RTO_REPORT_PDF_RENDERER_VERSION = 12;
export const RTO_REPORT_CADENCES = Object.freeze(["daily", "weekly", "monthly"]);
export const PERIOD_REGISTRATION_CONTRACT = "verified-daily-registration-rollup-v1";
export const RTO_REPORT_COMBOS = Object.freeze([
  Object.freeze(["EV", "2W"]),
  Object.freeze(["EV", "3W"]),
  Object.freeze(["EV", "4W"]),
  Object.freeze(["ICE", "2W"]),
  Object.freeze(["ICE", "3W"]),
  Object.freeze(["ICE", "4W"]),
]);
export const RTO_REPORT_EXPECTED_OEMS = 5;
export const RTO_REPORT_EXPECTED_OEM_ROWS_PER_RTO = RTO_REPORT_COMBOS.length * RTO_REPORT_EXPECTED_OEMS;

export function rtoReportCategoryOemRows() {
  return [];
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const EXPORT_ROOT = path.join(ROOT_DIR, "reports", "rto-exports");
const DAY_MS = 24 * 60 * 60 * 1000;

export function reportPeriodsForSnapshotDate(snapshotDate) {
  const date = dateOnly(snapshotDate);
  if (!date) throw new Error("A snapshot date is required.");
  const periods = [reportPeriod("daily", date)];
  if (dayOfWeek(date) === 0) periods.push(reportPeriod("weekly", date));
  if (isMonthEnd(date)) periods.push(reportPeriod("monthly", date));
  return periods;
}

export function reportHistoryStartDate(snapshotDate) {
  return addDays(dateOnly(snapshotDate), -14);
}

export function reportPeriod(cadence, periodEnd) {
  const end = dateOnly(periodEnd);
  if (!RTO_REPORT_CADENCES.includes(cadence)) throw new Error(`Unknown report cadence: ${cadence}`);
  if (!end) throw new Error("A period end date is required.");
  if (cadence === "daily") return { cadence, periodStart: end, periodEnd: end };
  if (cadence === "weekly") {
    return { cadence, periodStart: addDays(end, -6), periodEnd: end };
  }
  return { cadence, periodStart: `${end.slice(0, 7)}-01`, periodEnd: end };
}

export function previousReportPeriod({ cadence, periodStart, periodEnd }) {
  if (cadence === "daily") {
    const previous = addDays(periodStart, -1);
    return { cadence, periodStart: previous, periodEnd: previous };
  }
  if (cadence === "weekly") {
    return {
      cadence,
      periodStart: addDays(periodStart, -7),
      periodEnd: addDays(periodEnd, -7),
    };
  }
  const previousEnd = addDays(periodStart, -1);
  return {
    cadence,
    periodStart: `${previousEnd.slice(0, 7)}-01`,
    periodEnd: previousEnd,
  };
}

export function periodValueForSeries(series, period) {
  if (!(series instanceof Map)) return null;
  if (period.cadence === "monthly") {
    return finiteOrNull(series.get(period.periodEnd)?.value);
  }
  if (period.cadence === "daily") {
    const current = finiteOrNull(series.get(period.periodEnd)?.value);
    if (current === null) return null;
    if (Number(period.periodEnd.slice(8, 10)) === 1) return current;
    const previousDate = addDays(period.periodEnd, -1);
    const previous = finiteOrNull(series.get(previousDate)?.value);
    if (previous === null) return null;
    return current - previous;
  }

  let total = 0;
  let segmentStart = period.periodStart;
  while (segmentStart <= period.periodEnd) {
    const segmentMonth = segmentStart.slice(0, 7);
    const monthEnd = monthEndFor(segmentStart);
    const segmentEnd = monthEnd < period.periodEnd ? monthEnd : period.periodEnd;
    const endValue = finiteOrNull(series.get(segmentEnd)?.value);
    if (endValue === null) return null;
    const baseline = Number(segmentStart.slice(8, 10)) === 1
      ? 0
      : finiteOrNull(series.get(addDays(segmentStart, -1))?.value);
    if (baseline === null) return null;
    total += endValue - baseline;
    segmentStart = addDays(segmentEnd, 1);
    if (segmentStart.slice(0, 7) === segmentMonth && segmentStart <= period.periodEnd) {
      throw new Error(`Unable to advance weekly segment from ${segmentEnd}.`);
    }
  }
  return total;
}

export async function getRtoReportReadiness({ runId = null } = {}) {
  const run = runId
    ? await loadRun(runId)
    : await loadLatestCohortRun();
  if (!run) {
    return {
      eligible: false,
      reason: "no_frozen_cohort",
      expectedRtos: RTO_REPORT_EXPECTED_COHORT_SIZE,
      expectedOems: RTO_REPORT_EXPECTED_OEMS,
      expectedOemRowsPerRto: RTO_REPORT_EXPECTED_OEM_ROWS_PER_RTO,
      cohortSize: 0,
      completeRtos: 0,
      collectionEligible: false,
      dailyRegistrationEligible: false,
      dailyRegistrationReason: "No frozen 100-RTO collection exists, so no consecutive monthly-registration comparison can be verified.",
      dailyRegistrationCoverage: 0,
      comparisonEligibleRtos: 0,
      previousDayEligibleRtos: 0,
      oemContractRtos: 0,
      gates: {
        collectionCompletion: { passed: false, succeededRtos: 0, totalRtos: 0 },
        cohortCoverage: { passed: false, actual: 0, expected: RTO_REPORT_EXPECTED_COHORT_SIZE },
        sixScopesPerRto: { passed: false, completeRtos: 0 },
        registrationSourceValidity: { passed: false, contract: DAILY_REGISTRATION_SOURCE_CONTRACT },
        oemSourceContractValidity: { passed: false, verifiedRtos: 0 },
        comparisonEligibility: { passed: false, eligibleRtos: 0 },
        dailyReportUsability: { passed: false, usableRtos: 0 },
      },
      missingRtos: [],
      run: null,
    };
  }

  const result = await query(
    `
      with cohort as (
        select state, rto
        from rto_daily_run_cohort_members
        where run_id = $1
      ),
      valid_reports as (
        select r.*
        from rto_daily_scrape_reports r
        join cohort c on c.state = r.state and c.rto = r.rto
        where r.run_id = $1
          and r.status = 'success'
          and r.report_total is not null
          and r.filters_confirmed = true
          and ${verifiedRtoRegistrationSourceSql("r")}
          and r.metric_kind = '${RTO_DAILY_METRIC_KIND}'
      ),
      report_coverage as (
        select
          c.state,
          c.rto,
          count(r.id)::int as valid_reports,
          count(distinct concat(r.fuel_group, chr(124), r.vehicle_category))::int as valid_combos,
          coalesce(sum(r.source_row_count), 0)::int as expected_oem_rows
        from cohort c
        left join valid_reports r
          on r.state = c.state
         and r.rto = c.rto
        group by c.state, c.rto
      ),
      oem_coverage as (
        select
          c.state,
          c.rto,
          count(s.id) filter (
            where r.id is not null
              and s.scrape_status in ('success', 'late_fill')
          )::int as valid_oem_rows,
          count(distinct s.oem) filter (
            where r.id is not null
              and s.scrape_status in ('success', 'late_fill')
          )::int as valid_oems,
          count(distinct concat(s.fuel_group, chr(124), s.vehicle_category, chr(124), s.oem)) filter (
            where r.id is not null
              and s.scrape_status in ('success', 'late_fill')
          )::int as valid_oem_combos,
          count(s.id) filter (
            where r.id is not null
              and s.scrape_status in ('success', 'late_fill')
              and s.source_rank between 1 and 5
          )::int as ranked_oem_rows
        from cohort c
        left join rto_daily_snapshots s
          on s.scrape_run_id = $1
         and s.state = c.state
         and s.rto = c.rto
         and s.metric_kind = '${RTO_DAILY_METRIC_KIND}'
        left join valid_reports r on r.id = s.report_id
        group by c.state, c.rto
      ),
      report_fingerprints as (
        select state, rto,
          string_agg(evidence->'validation'->>'responseHash', '|' order by fuel_group, vehicle_category) as fingerprint
        from valid_reports
        group by state, rto
        having count(*) = 6 and sum(report_total) > 0
      ),
      duplicate_scopes as (
        select fingerprint from report_fingerprints group by fingerprint having count(*) > 1
      ),
      per_rto as (
        select
          reports.state,
          reports.rto,
          case when exists (
            select 1 from report_fingerprints f join duplicate_scopes d using (fingerprint)
            where f.state = reports.state and f.rto = reports.rto
          ) then 0 else reports.valid_reports end as valid_reports,
          reports.valid_combos,
          reports.expected_oem_rows,
          oems.valid_oem_rows,
          oems.valid_oem_combos,
          oems.ranked_oem_rows
        from report_coverage reports
        join oem_coverage oems using (state, rto)
      )
      select
        count(*)::int as cohort_size,
        count(*) filter (
          where valid_reports = 6
            and valid_combos = 6
            and expected_oem_rows between 0 and $2
            and valid_oem_rows = expected_oem_rows
            and valid_oem_combos = expected_oem_rows
            and ranked_oem_rows = expected_oem_rows
        )::int as complete_rtos,
        coalesce(
          jsonb_agg(
            jsonb_build_object(
              'state', state,
              'rto', rto,
              'validReports', valid_reports,
              'missingReports', greatest(0, 6 - valid_reports),
              'validOemRows', valid_oem_rows,
              'expectedOemRows', expected_oem_rows,
              'missingOemRows', greatest(0, expected_oem_rows - valid_oem_rows)
            )
            order by state, rto
          ) filter (
            where valid_reports <> 6
              or valid_combos <> 6
              or expected_oem_rows not between 0 and $2
              or valid_oem_rows <> expected_oem_rows
              or valid_oem_combos <> expected_oem_rows
              or ranked_oem_rows <> expected_oem_rows
          ),
          '[]'::jsonb
        ) as missing_rtos
      from per_rto
    `,
    [run.id, RTO_REPORT_EXPECTED_OEM_ROWS_PER_RTO],
  );
  const row = result.rows[0] ?? {};
  const cohortSize = Number(row.cohort_size ?? 0);
  const completeRtos = Number(row.complete_rtos ?? 0);
  const comparisonEligibleRtos = await registrationComparisonCoverage({ runId: run.id, date: dateOnly(run.snapshot_date), requireCurrentRun: true });
  const previousDayEligibleRtos = await registrationComparisonCoverage({ runId: run.id, date: addDays(dateOnly(run.snapshot_date), -1), requireCurrentRun: false });
  const oemResult = await query(
    `select count(*)::int as count from (
       select state, rto
       from rto_daily_scrape_reports r
       where run_id = $1 and metric_kind = '${RTO_DAILY_METRIC_KIND}'
         and status = 'success' and evidence->'oem'->>'status' = 'verified'
         and exists (select 1 from rto_daily_run_cohort_members c where c.run_id = $1 and c.state = r.state and c.rto = r.rto)
       group by state, rto having count(*) = 6
     ) verified_oem_rtos`,
    [run.id],
  );
  const oemContractRtos = Number(oemResult.rows[0]?.count ?? 0);
  const partialEvidenceResult = await query(
    `
      with valid_reports as (
        select r.state, r.rto, r.fuel_group, r.vehicle_category, r.report_total
        from rto_daily_scrape_reports r
        where r.run_id = $1
          and exists (select 1 from rto_daily_run_cohort_members c where c.run_id = $1 and c.state = r.state and c.rto = r.rto)
          and r.status = 'success'
          and r.report_total is not null
          and r.filters_confirmed = true
          and ${verifiedRtoRegistrationSourceSql("r")}
          and r.metric_kind = '${RTO_DAILY_METRIC_KIND}'
      ), partial_rtos as (
        select state, rto
        from valid_reports
        group by state, rto
        having count(distinct concat(fuel_group, chr(124), vehicle_category)) between 1 and 5
      )
      select r.state, r.rto, r.fuel_group, r.vehicle_category, r.report_total
      from valid_reports r
      join partial_rtos p using (state, rto)
      order by r.state, r.rto, r.fuel_group, r.vehicle_category
    `,
    [run.id],
  );
  const partialEvidence = new Map();
  for (const item of partialEvidenceResult.rows) {
    const key = `${item.state}||${item.rto}`;
    const entry = partialEvidence.get(key) ?? { state: item.state, rto: item.rto, scopes: [] };
    entry.scopes.push({ fuelGroup: item.fuel_group, vehicleCategory: item.vehicle_category, total: Number(item.report_total) });
    partialEvidence.set(key, entry);
  }
  const currentCycleEvidenceResult = await query(
    `
      with valid_reports as (
        select r.state, r.rto, r.fuel_group, r.vehicle_category, r.report_total, r.scraped_at
        from rto_daily_scrape_reports r
        where r.run_id = $1
          and r.status = 'success'
          and r.report_total is not null
          and r.filters_confirmed = true
          and ${verifiedRtoRegistrationSourceSql("r")}
          and r.metric_kind = '${RTO_DAILY_METRIC_KIND}'
      ), daily_comparisons as (
        select
          current_row.state,
          current_row.rto,
           count(*)::int as current_scopes,
           count(previous_row.id)::int as matched_scopes,
           count(*) filter (where current_row.fuel_group = 'EV'
             and current_row.month_to_date_total <> previous_row.month_to_date_total
             and current_row.response_hash <> previous_row.response_hash)::int as changed_ev_scopes,
           count(*) filter (where current_row.fuel_group = 'ICE'
             and current_row.month_to_date_total <> previous_row.month_to_date_total
             and current_row.response_hash <> previous_row.response_hash)::int as changed_ice_scopes,
           count(*) filter (where current_row.month_to_date_total <> previous_row.month_to_date_total
             and current_row.response_hash = previous_row.response_hash)::int as unverified_changed_scopes,
          sum(current_row.month_to_date_total - previous_row.month_to_date_total) filter (where current_row.fuel_group = 'EV')::int as daily_ev,
          sum(current_row.month_to_date_total - previous_row.month_to_date_total) filter (where current_row.fuel_group = 'ICE')::int as daily_ice,
          sum(current_row.month_to_date_total - previous_row.month_to_date_total)::int as daily_total
        from rto_registration_observations current_row
        join rto_daily_run_cohort_members cohort
          on cohort.run_id = $1 and cohort.state = current_row.state and cohort.rto = current_row.rto
        left join rto_registration_observations previous_row
          on previous_row.state = current_row.state and previous_row.rto = current_row.rto
         and previous_row.fuel_group = current_row.fuel_group and previous_row.vehicle_category = current_row.vehicle_category
         and previous_row.observation_date = current_row.observation_date - interval '1 day'
         and previous_row.accepted = true and previous_row.metric_kind = current_row.metric_kind
         and previous_row.target_month = current_row.target_month and previous_row.filters = current_row.filters
          and previous_row.request_hash = current_row.request_hash
        where current_row.run_id = $1 and current_row.observation_date = $2::date
          and current_row.accepted = true and current_row.metric_kind = '${RTO_DAILY_METRIC_KIND}'
        group by current_row.state, current_row.rto
      )
      select c.state, c.rto,
        min(r.scraped_at) as observed_from,
        max(r.scraped_at) as observed_at,
        case when j.metadata->>'refreshAll' = 'true' then j.status end as refresh_status,
        count(distinct concat(r.fuel_group, chr(124), r.vehicle_category)) filter (where r.fuel_group is not null)::int as verified_scopes,
        coalesce(sum(r.report_total) filter (where r.fuel_group = 'EV'), 0)::int as ev_month_to_date,
        coalesce(sum(r.report_total) filter (where r.fuel_group = 'ICE'), 0)::int as ice_month_to_date,
        coalesce(sum(r.report_total), 0)::int as total_month_to_date,
         case when extract(day from $2::date) = 1 and comparisons.current_scopes = 6
           and count(distinct concat(r.fuel_group, chr(124), r.vehicle_category)) filter (where r.fuel_group is not null) = 6
           then sum(r.report_total) filter (where r.fuel_group = 'EV')::int
         when comparisons.current_scopes = 6 and comparisons.matched_scopes = 6
           and j.status = 'success'
           and comparisons.unverified_changed_scopes = 0
           then comparisons.daily_ev else null end as daily_ev,
         case when extract(day from $2::date) = 1 and comparisons.current_scopes = 6
           and count(distinct concat(r.fuel_group, chr(124), r.vehicle_category)) filter (where r.fuel_group is not null) = 6
           then sum(r.report_total) filter (where r.fuel_group = 'ICE')::int
         when comparisons.current_scopes = 6 and comparisons.matched_scopes = 6
           and j.status = 'success'
           and comparisons.unverified_changed_scopes = 0
           then comparisons.daily_ice else null end as daily_ice,
         case when extract(day from $2::date) = 1 and comparisons.current_scopes = 6
           and count(distinct concat(r.fuel_group, chr(124), r.vehicle_category)) filter (where r.fuel_group is not null) = 6
           then sum(r.report_total)::int
         when comparisons.current_scopes = 6 and comparisons.matched_scopes = 6
           and j.status = 'success'
           and comparisons.unverified_changed_scopes = 0
           then comparisons.daily_total else null end as daily_total,
         case
           when j.metadata->>'refreshAll' = 'true' and j.status <> 'success' then 'Latest fetch is incomplete or failed; showing saved evidence.'
           when comparisons.current_scopes is distinct from 6 then 'Six accepted current-day registration scopes are required.'
           when extract(day from $2::date) = 1
             and count(distinct concat(r.fuel_group, chr(124), r.vehicle_category)) filter (where r.fuel_group is not null) = 6 then null
           when comparisons.matched_scopes is distinct from 6 then 'Needs six compatible previous-day registration scopes.'
           when comparisons.unverified_changed_scopes > 0 then 'A registration total changed without a changed source response.'
           else null
         end as daily_reason,
        jsonb_agg(
          jsonb_build_object(
            'fuelGroup', r.fuel_group,
            'vehicleCategory', r.vehicle_category,
            'total', r.report_total
          ) order by r.vehicle_category, r.fuel_group
        ) filter (where r.fuel_group is not null) as scopes
      from rto_daily_run_cohort_members c
      left join valid_reports r on r.state = c.state and r.rto = c.rto
      left join daily_comparisons comparisons on comparisons.state = c.state and comparisons.rto = c.rto
      left join rto_daily_jobs j on j.run_id = c.run_id and j.state = c.state and j.rto = c.rto
      where c.run_id = $1
       group by c.state, c.rto, j.status, j.metadata, comparisons.current_scopes, comparisons.matched_scopes,
         comparisons.changed_ev_scopes, comparisons.changed_ice_scopes, comparisons.unverified_changed_scopes,
         comparisons.daily_ev, comparisons.daily_ice, comparisons.daily_total
      order by c.state, c.rto
    `,
    [run.id, dateOnly(run.snapshot_date)],
  );
  const currentCycleTrendResult = await query(
    `
      with cohort as (
        select state, rto from rto_daily_run_cohort_members where run_id = $1
      ), daily_rows as (
        select current_row.state, current_row.rto, current_row.observation_date,
          current_row.fuel_group,
           case when extract(day from current_row.observation_date) = 1 then current_row.month_to_date_total
             else current_row.month_to_date_total - previous_row.month_to_date_total end as daily_total,
           previous_row.id as previous_id,
           current_row.response_hash <> previous_row.response_hash as response_changed
        from rto_registration_observations current_row
        join cohort on cohort.state = current_row.state and cohort.rto = current_row.rto
         left join rto_registration_observations previous_row
          on previous_row.state = current_row.state and previous_row.rto = current_row.rto
         and previous_row.fuel_group = current_row.fuel_group
         and previous_row.vehicle_category = current_row.vehicle_category
         and previous_row.observation_date = current_row.observation_date - interval '1 day'
         and previous_row.accepted = true and previous_row.metric_kind = current_row.metric_kind
         and previous_row.target_month = current_row.target_month and previous_row.filters = current_row.filters
         and previous_row.request_hash = current_row.request_hash
        where current_row.accepted = true
          and current_row.metric_kind = '${RTO_DAILY_METRIC_KIND}'
          and current_row.observation_date between ($2::date - interval '13 days') and $2::date
      )
      select state, rto, observation_date as date,
        sum(daily_total) filter (where fuel_group = 'EV')::int as ev,
        sum(daily_total) filter (where fuel_group = 'ICE')::int as ice,
        sum(daily_total)::int as total
       from daily_rows
       group by state, rto, observation_date
       having count(*) = 6 and (extract(day from observation_date) = 1 or (count(previous_id) = 6
         and count(*) filter (where daily_total <> 0 and response_changed = false) = 0
))
      order by state, rto, observation_date
    `,
    [run.id, dateOnly(run.snapshot_date)],
  );
  const currentCycleTrends = new Map();
  for (const row of currentCycleTrendResult.rows) {
    const key = `${row.state}||${row.rto}`;
    const trend = currentCycleTrends.get(key) ?? [];
    trend.push({ date: dateOnly(row.date), ev: row.ev === null ? null : Number(row.ev), ice: row.ice === null ? null : Number(row.ice), total: row.total === null ? null : Number(row.total) });
    currentCycleTrends.set(key, trend);
  }
  const fixedJobsResult = await query(`select count(*)::int as total,
    count(*) filter (where j.status = 'success')::int as succeeded
    from rto_daily_jobs j join rto_daily_run_cohort_members c
      on c.run_id = j.run_id and c.config_id = j.config_id
    where j.run_id = $1`, [run.id]);
  const fixedJobs = fixedJobsResult.rows[0];
  const gateState = evaluateRtoReportReadinessGates({ run: {
    ...run,
    fixed_total_rtos: Number(fixedJobs.total),
    fixed_succeeded_rtos: Number(fixedJobs.succeeded),
  }, cohortSize, completeRtos, comparisonEligibleRtos });
  const { reason, collectionCompletion, collectionEligible, comparisonEligible, dailyRegistrationEligible } = gateState;
  return {
    eligible: collectionEligible,
    collectionEligible,
    dailyRegistrationEligible,
    dailyRegistrationReason: dailyRegistrationEligible ? null : !collectionEligible
      ? `Collection or source validity is ${reason}; Daily registration reports are not usable even if comparison rows exist.`
      : `Only ${comparisonEligibleRtos} of ${RTO_REPORT_EXPECTED_COHORT_SIZE} RTOs have six compatible, consecutive, freshness-distinct monthly-registration observations.`,
    dailyRegistrationCoverage: comparisonEligibleRtos,
    comparisonEligibleRtos,
    previousDayEligibleRtos,
    oemContractRtos,
    gates: {
      collectionCompletion: { passed: collectionCompletion, succeededRtos: Number(fixedJobs.succeeded), totalRtos: Number(fixedJobs.total) },
      cohortCoverage: { passed: cohortSize === RTO_REPORT_EXPECTED_COHORT_SIZE, actual: cohortSize, expected: RTO_REPORT_EXPECTED_COHORT_SIZE },
      sixScopesPerRto: { passed: completeRtos === RTO_REPORT_EXPECTED_COHORT_SIZE, completeRtos },
      registrationSourceValidity: { passed: completeRtos === RTO_REPORT_EXPECTED_COHORT_SIZE, contract: DAILY_REGISTRATION_SOURCE_CONTRACT },
      oemSourceContractValidity: { passed: oemContractRtos === RTO_REPORT_EXPECTED_COHORT_SIZE, verifiedRtos: oemContractRtos },
      comparisonEligibility: { passed: comparisonEligible, eligibleRtos: comparisonEligibleRtos },
      dailyReportUsability: { passed: dailyRegistrationEligible, usableRtos: dailyRegistrationEligible ? comparisonEligibleRtos : 0 },
    },
    reason,
    expectedRtos: RTO_REPORT_EXPECTED_COHORT_SIZE,
    expectedOems: RTO_REPORT_EXPECTED_OEMS,
    expectedOemRowsPerRto: RTO_REPORT_EXPECTED_OEM_ROWS_PER_RTO,
    cohortSize,
    completeRtos,
    missingRtos: Array.isArray(row.missing_rtos) ? row.missing_rtos : [],
    partialEvidence: [...partialEvidence.values()],
    currentCycleEvidence: currentCycleEvidenceResult.rows.map((item) => ({
      state: item.state,
      rto: item.rto,
      verifiedScopes: Number(item.verified_scopes),
      observedFrom: item.observed_from ? new Date(item.observed_from).toISOString() : null,
      observedAt: item.observed_at ? new Date(item.observed_at).toISOString() : null,
      sourceFreshness: "unconfirmed",
      refreshStatus: item.refresh_status ?? null,
      evMonthToDate: Number(item.ev_month_to_date),
      iceMonthToDate: Number(item.ice_month_to_date),
      totalMonthToDate: Number(item.total_month_to_date),
      daily: {
        ev: finiteOrNull(item.daily_ev),
        ice: finiteOrNull(item.daily_ice),
        total: finiteOrNull(item.daily_total),
         status: item.daily_total !== null && Number.isFinite(Number(item.daily_total))
           ? Number(item.daily_total) < 0 ? "correction" : "available"
           : "unavailable",
         reason: item.daily_reason,
      },
      scopes: Array.isArray(item.scopes) ? item.scopes.map((scope) => ({
        fuelGroup: scope.fuelGroup,
        vehicleCategory: scope.vehicleCategory,
        total: Number(scope.total),
      })) : [],
      trend: currentCycleTrends.get(`${item.state}||${item.rto}`) ?? [],
    })),
    run: normalizeRun(rowToCamel(run)),
  };
}

export function evaluateRtoReportReadinessGates({ run, cohortSize = 0, completeRtos = 0, comparisonEligibleRtos = 0 } = {}) {
  const collectionCompletion = Boolean(run)
    && Number(run.fixed_total_rtos ?? run.total_rtos) > 0
    && Number(run.fixed_succeeded_rtos ?? run.succeeded_rtos) === Number(run.fixed_total_rtos ?? run.total_rtos);
  let reason = null;
  if (!collectionCompletion) reason = "collection_incomplete";
  else if (Number(cohortSize) !== RTO_REPORT_EXPECTED_COHORT_SIZE) reason = "cohort_size_not_100";
  else if (Number(completeRtos) !== RTO_REPORT_EXPECTED_COHORT_SIZE) reason = "cohort_incomplete";
  const collectionEligible = reason === null;
  const comparisonEligible = Number(comparisonEligibleRtos) === RTO_REPORT_EXPECTED_COHORT_SIZE;
  return {
    reason,
    collectionCompletion,
    collectionEligible,
    comparisonEligible,
    dailyRegistrationEligible: collectionEligible && comparisonEligible,
  };
}

export async function materializeRtoReportFactsForRun({
  runId,
  monitored = false,
  includeAvailableHistory = false,
  from = null,
  to = null,
} = {}) {
  if (!runId) throw new Error("A source run id is required to materialize RTO report facts.");
  const run = await loadRun(runId);
  if (!run) throw new Error(`RTO daily run ${runId} was not found.`);
  const cohortCount = await query(
    "select count(*)::int as count from rto_daily_run_cohort_members where run_id = $1",
    [runId],
  );
  if (!Number(cohortCount.rows[0]?.count) && !monitored) {
    return { runId: Number(runId), totals: 0, oems: 0, skipped: "no_frozen_cohort" };
  }

  const lowerDate = includeAvailableHistory ? dateOnly(from) : null;
  const upperDate = includeAvailableHistory ? dateOnly(to ?? run.snapshot_date) : null;
  const sourcePredicate = includeAvailableHistory
    ? `r.snapshot_date between coalesce($2::date, date '1900-01-01') and coalesce($3::date, $4::date)`
    : "r.run_id = $1";
  const sourceParams = includeAvailableHistory
    ? [runId, lowerDate, upperDate, dateOnly(run.snapshot_date)]
    : [runId];
  const anomalyParam = `$${sourceParams.length + 1}`;
  const scopeCte = monitored
    ? `select j.state, j.rto from rto_daily_jobs j where j.run_id = $1
       and not exists (select 1 from rto_daily_run_cohort_members c
         where c.run_id = j.run_id and c.config_id = j.config_id)`
    : "select state, rto from rto_daily_run_cohort_members where run_id = $1";

  return transaction(async (tx) => {
    const totals = await tx(
      `
        with cohort as (
          ${scopeCte}
        ),
        selected_reports as (
          select r.*
          from rto_daily_scrape_reports r
          join cohort c on c.state = r.state and c.rto = r.rto
          where ${sourcePredicate}
            and r.status = 'success'
            and r.report_total is not null
            and r.metric_kind = '${RTO_DAILY_METRIC_KIND}'
            and ${verifiedRtoRegistrationSourceSql("r")}
        ),
        oem_totals as (
          select
            s.report_id,
            coalesce(sum(s.vehicle_count), 0)::int as tracked_oem_total,
            bool_or(s.scrape_status = 'late_fill') as late_fill
          from rto_daily_snapshots s
          join selected_reports r on r.id = s.report_id
          where s.metric_kind = '${RTO_DAILY_METRIC_KIND}'
          group by s.report_id
        )
        insert into rto_daily_report_totals (
          snapshot_date, target_month, state, rto, fuel_group, vehicle_category,
          report_total, tracked_oem_total, untracked_total, source_run_id, source_report_id,
          filters_confirmed, explicit_zero, scrape_status, quality_status, quality_flags,
          metric_kind, source, scraped_at
        )
        select
          r.snapshot_date,
          r.target_month,
          r.state,
          r.rto,
          r.fuel_group,
          r.vehicle_category,
          r.report_total,
          coalesce(o.tracked_oem_total, 0),
          case
            when r.report_total >= coalesce(o.tracked_oem_total, 0)
            then r.report_total - coalesce(o.tracked_oem_total, 0)
            else null
          end,
          r.run_id,
          r.id,
          r.filters_confirmed,
          r.explicit_zero,
          case when coalesce(o.late_fill, false) then 'late_fill' else 'success' end,
          case
            when (r.metric_kind <> 'active_stock' and r.report_total > ${anomalyParam})
              or r.filters_confirmed is not true
              or coalesce(o.tracked_oem_total, 0) > r.report_total
            then 'needs_review'
            else 'ready'
          end,
          jsonb_build_object(
            'reportTotalAboveSanityLimit', r.metric_kind <> 'active_stock' and r.report_total > ${anomalyParam},
            'filtersUnconfirmed', r.filters_confirmed is not true,
            'trackedOemExceedsReportTotal', coalesce(o.tracked_oem_total, 0) > r.report_total,
            'sourceEvidence', r.evidence
          ),
          r.metric_kind,
          r.source,
          r.scraped_at
        from selected_reports r
        left join oem_totals o on o.report_id = r.id
        on conflict (snapshot_date, target_month, state, rto, fuel_group, vehicle_category, metric_kind)
        do update set
          report_total = excluded.report_total,
          tracked_oem_total = excluded.tracked_oem_total,
          untracked_total = excluded.untracked_total,
          source_run_id = excluded.source_run_id,
          source_report_id = excluded.source_report_id,
          filters_confirmed = excluded.filters_confirmed,
          explicit_zero = excluded.explicit_zero,
          scrape_status = excluded.scrape_status,
          quality_status = excluded.quality_status,
          quality_flags = excluded.quality_flags,
          metric_kind = excluded.metric_kind,
          source = excluded.source,
          scraped_at = excluded.scraped_at,
          updated_at = now()
      `,
      [...sourceParams, RTO_REPORT_ANOMALY_TOTAL_MAX],
    );

    const snapshotPredicate = includeAvailableHistory
      ? `s.snapshot_date between coalesce($2::date, date '1900-01-01') and coalesce($3::date, $4::date)`
      : "s.scrape_run_id = $1";
    const oems = await tx(
      `
        with cohort as (
          ${scopeCte}
        )
        insert into rto_daily_oem_totals (
          snapshot_date, target_month, state, rto, fuel_group, vehicle_category,
          oem, vehicle_count, source_rank, metric_kind, source, source_run_id, scrape_status, scraped_at
        )
        select
          s.snapshot_date,
          s.target_month,
          s.state,
          s.rto,
          s.fuel_group,
          s.vehicle_category,
          s.oem,
          s.vehicle_count,
          s.source_rank,
          s.metric_kind,
          s.source,
          s.scrape_run_id,
          case when s.scrape_status = 'late_fill' then 'late_fill' else 'success' end,
          s.scraped_at
        from rto_daily_snapshots s
        join cohort c on c.state = s.state and c.rto = s.rto
        join rto_daily_scrape_reports r
          on r.id = s.report_id
         and r.status = 'success'
         and r.report_total is not null
         and r.filters_confirmed = true
         and ${verifiedRtoRegistrationSourceSql("r")}
        where ${snapshotPredicate}
          and s.metric_kind = '${RTO_DAILY_METRIC_KIND}'
        on conflict (snapshot_date, target_month, state, rto, fuel_group, vehicle_category, oem, metric_kind)
        do update set
          vehicle_count = excluded.vehicle_count,
          source_rank = excluded.source_rank,
          metric_kind = excluded.metric_kind,
          source = excluded.source,
          source_run_id = excluded.source_run_id,
          scrape_status = excluded.scrape_status,
          scraped_at = excluded.scraped_at,
          updated_at = now()
      `,
      sourceParams,
    );
    return {
      runId: Number(runId),
      totals: totals.rowCount,
      oems: oems.rowCount,
      history: includeAvailableHistory,
      from: lowerDate,
      to: upperDate,
    };
  });
}

export function buildRtoReportPayloads({
  period,
  cohort = [],
  totalRows = [],
  oemRows = [],
  generatedAt = new Date(),
} = {}) {
  if (!period?.cadence || !period?.periodStart || !period?.periodEnd) {
    throw new Error("A complete report period is required.");
  }
  const normalizedCohort = cohort
    .map(normalizeCohortMember)
    .sort((a, b) => a.selectionRank - b.selectionRank || compareRto(a, b));
  const totals = totalRows.map(normalizeTotalRow);
  const oems = oemRows.map(normalizeOemRow);
  const totalIndex = buildSeriesIndex(totals, (row) => comboKey(row.fuelGroup, row.vehicleCategory), "reportTotal");
  const untrackedIndex = buildSeriesIndex(totals, (row) => comboKey(row.fuelGroup, row.vehicleCategory), "untrackedTotal");
  const oemIndex = buildSeriesIndex(oems, (row) => oemComboKey(row.fuelGroup, row.vehicleCategory, row.oem), "vehicleCount");
  const previousPeriod = previousReportPeriod(period);

  if (period.cadence === "daily") {
    return buildDailyRegistrationReports({ period, cohort: normalizedCohort, totals, oems, generatedAt });
  }

  const reports = normalizedCohort.map((member) => {
    const warnings = [];
    const currentFacts = totals.filter((row) =>
      row.state === member.state &&
      row.rto === member.rto &&
      row.snapshotDate === period.periodEnd);
    const lateFill = currentFacts.some((row) => row.scrapeStatus === "late_fill");
    const qualityFlags = currentFacts
      .filter((row) => row.qualityStatus === "needs_review")
      .map((row) => ({
        fuelGroup: row.fuelGroup,
        vehicleCategory: row.vehicleCategory,
        ...row.qualityFlags,
      }));
    const currentCoverage = currentFacts.length > 0;
    if (lateFill) warnings.push("The source cycle completed after midnight and is recorded as a late fill.");
    if (qualityFlags.length) warnings.push("One or more headline source totals require review.");
    if (!currentCoverage) {
      warnings.push("No completed VAHAN data is available for this RTO in the selected source cycle; this RTO is shown as unavailable until collection succeeds.");
    }

    const currentPeriodMetrics = metricTotalsForPeriod(totalIndex, member, period);
    const currentStockMetrics = metricTotalsAtDate(totalIndex, member, period.periodEnd);
    const baselineDate = addDays(period.periodStart, -1);
    const baselineStockMetrics = metricTotalsAtDate(totalIndex, member, baselineDate);

    if (currentPeriodMetrics.ev === null || currentPeriodMetrics.ice === null) {
      const hasCurrentStock = [currentStockMetrics.ev, currentStockMetrics.ice].some(Number.isFinite);
      warnings.push(
        hasCurrentStock
          ? period.cadence === "daily"
            ? "The previous-day source baseline is missing, so daily registrations are shown as N/A while the current snapshot remains available."
            : `The ${period.cadence} baseline stock snapshot is missing, so net movement is shown as N/A while current stock remains available.`
          : period.cadence === "daily"
            ? "The daily source boundary is incomplete, so daily registrations cannot be calculated precisely."
            : `The ${period.cadence} stock boundary is incomplete, so net movement cannot be stated precisely.`,
      );
    }

    const categories = ["2W", "3W", "4W"].map((vehicleCategory) => {
      const currentEv = metricValue(totalIndex, member, "EV", vehicleCategory, period);
      const currentIce = metricValue(totalIndex, member, "ICE", vehicleCategory, period);
      const previousEv = metricValueAtDate(totalIndex, member, "EV", vehicleCategory, baselineDate);
      const previousIce = metricValueAtDate(totalIndex, member, "ICE", vehicleCategory, baselineDate);
      const stockEv = metricValueAtDate(totalIndex, member, "EV", vehicleCategory, period.periodEnd);
      const stockIce = metricValueAtDate(totalIndex, member, "ICE", vehicleCategory, period.periodEnd);
      return {
        vehicleCategory,
        period: { ev: currentEv, ice: currentIce, total: sumNullable([currentEv, currentIce]) },
        previousPeriod: { ev: previousEv, ice: previousIce, total: sumNullable([previousEv, previousIce]) },
        stock: { ev: stockEv, ice: stockIce, total: sumNullable([stockEv, stockIce]) },
      };
    });

    const memberOemNames = unique(
      oems
        .filter((row) => row.state === member.state && row.rto === member.rto)
        .map((row) => row.oem),
    );
    const oemMetrics = memberOemNames.map((oem) =>
      buildOemMetric({ index: oemIndex, member, oem, period }));
    const untrackedMetric = buildOemMetric({
      index: untrackedIndex,
      member,
      oem: "Other / untracked",
      period,
      untracked: true,
    });
    if (untrackedMetric.hasData) oemMetrics.push(untrackedMetric);
    oemMetrics.sort((a, b) =>
      numberForSort(b.period.total) - numberForSort(a.period.total) ||
      a.oem.localeCompare(b.oem));

    const trendStart = period.cadence === "daily"
      ? addDays(period.periodEnd, -13)
      : period.periodStart;
    const trend = dateRange(trendStart, period.periodEnd).map((date) => {
      const values = metricTotalsAtDate(totalIndex, member, date);
      return {
        date,
        ev: values.ev,
        ice: values.ice,
        total: values.total,
        complete: values.ev !== null && values.ice !== null,
      };
    });
    if (trend.some((row) => !row.complete)) {
      warnings.push("Some dates are unavailable in the supporting daily trend.");
    }

    const periodTotal = currentPeriodMetrics.total;
    const stockTotal = currentStockMetrics.total;
    const evShare = share(currentStockMetrics.ev, stockTotal);
    const previousTotal = baselineStockMetrics.total;
    const status = reportStatus({
      needsReview:
        qualityFlags.length > 0 ||
        currentStockMetrics.ev === null ||
        currentStockMetrics.ice === null,
      hasWarnings: warnings.length > 0,
    });

    return {
      state: member.state,
      rto: member.rto,
      selectionRank: member.selectionRank,
      cohortRank: null,
      previousRank: null,
      rankValue: currentStockMetrics.ev,
      previousRankValue: baselineStockMetrics.ev,
      status,
      currentCoverage,
      summary: "",
      periodEv: currentPeriodMetrics.ev,
      periodIce: currentPeriodMetrics.ice,
      mtdEv: currentStockMetrics.ev,
      mtdIce: currentStockMetrics.ice,
      evShare,
      payload: {
        kind: "rto-active-stock-report",
        metricKind: RTO_DAILY_STOCK_METRIC_KIND,
        generatedAt: new Date(generatedAt).toISOString(),
        cadence: period.cadence,
        period: {
          start: period.periodStart,
          end: period.periodEnd,
          label: periodLabel(period),
          comparisonStart: previousPeriod.periodStart,
          comparisonEnd: previousPeriod.periodEnd,
        },
        rto: {
          state: member.state,
          name: member.rto,
          selectionRank: member.selectionRank,
          cohortRank: null,
          previousRank: null,
        },
        status,
        summary: "",
        metrics: {
          period: {
            ev: currentPeriodMetrics.ev,
            ice: currentPeriodMetrics.ice,
            total: periodTotal,
            evShare: share(currentPeriodMetrics.ev, periodTotal),
          },
          previousPeriod: {
            ev: baselineStockMetrics.ev,
            ice: baselineStockMetrics.ice,
            total: previousTotal,
            evShare: share(baselineStockMetrics.ev, previousTotal),
          },
          stock: {
            ev: currentStockMetrics.ev,
            ice: currentStockMetrics.ice,
            total: stockTotal,
            evShare,
          },
          change: {
            ev: comparison(currentStockMetrics.ev, baselineStockMetrics.ev),
            ice: comparison(currentStockMetrics.ice, baselineStockMetrics.ice),
            total: comparison(stockTotal, previousTotal),
          },
        },
        categories,
        oems: oemMetrics.map(({ hasData, ...row }) => row),
        trend,
        quality: {
          currentCoverage,
          lateFill,
          warnings: unique(warnings),
          sourceFlags: qualityFlags,
        },
        source: {
          collectedFrom: currentFacts.map(row => row.scrapedAt).filter(Boolean).sort()[0] ?? null,
          collectedTo: currentFacts.map(row => row.scrapedAt).filter(Boolean).sort().at(-1) ?? null,
          validationContract: "public-stock-v2",
          registrationFlowAvailable: false,
          limitation: period.cadence === "daily"
            ? DAILY_REGISTRATION_REASON
            : "These are active vehicle-stock observations. Net stock change includes corrections and status changes; it is not new registrations. Unchanged observations do not establish source freshness.",
          totalsTable: "rto_daily_scrape_reports.report_total",
          oemTable: "rto_daily_snapshots.vehicle_count",
          metricKind: RTO_DAILY_STOCK_METRIC_KIND,
          sourceSystem: "vahan-public-dashboard",
          metricTreatment: "Active vehicle-stock snapshots with net movement derived from exact calendar boundaries",
        },
      },
    };
  });

  assignRanks(reports, "rankValue", "cohortRank");
  assignRanks(reports, "previousRankValue", "previousRank");
  for (const report of reports) {
    report.summary = deterministicSummary(report, period);
    report.payload.summary = report.summary;
    report.payload.rto.cohortRank = report.cohortRank;
    report.payload.rto.previousRank = report.previousRank;
    delete report.rankValue;
    delete report.previousRankValue;
  }
  return reports.map(unavailableDailyRegistrationReport);
}

async function registrationComparisonCoverage({ runId, date, requireCurrentRun }) {
  if (!date) return 0;
  if (String(date).endsWith("-01")) {
    const result = await query(`
      select count(*)::int as count from (
        select o.state, o.rto
        from rto_registration_observations o
        join rto_daily_run_cohort_members c on c.run_id = $1 and c.state = o.state and c.rto = o.rto
        where o.observation_date = $2::date and o.accepted = true
          and o.metric_kind = '${RTO_DAILY_METRIC_KIND}'
          and o.source_contract = '${DAILY_REGISTRATION_SOURCE_CONTRACT}'
          and o.target_month = to_char($2::date, 'YYYY-MM')
          and ($3::boolean = false or o.run_id = $1)
        group by o.state, o.rto
        having count(*) = 6 and count(distinct (o.fuel_group, o.vehicle_category)) = 6
      ) complete`, [runId, date, Boolean(requireCurrentRun)]);
    return Number(result.rows[0]?.count ?? 0);
  }
  const result = await query(
    `with cohort as (
       select state, rto from rto_daily_run_cohort_members where run_id = $1
     ), current_rows as (
       select o.* from rto_registration_observations o
       join cohort c using (state, rto)
       where o.observation_date = $2::date and o.accepted = true
         and o.metric_kind = '${RTO_DAILY_METRIC_KIND}'
         and ($3::boolean = false or o.run_id = $1)
     ), eligible as (
        select c.state, c.rto, c.fuel_group, c.vehicle_category,
          c.month_to_date_total - p.month_to_date_total as daily_delta,
          c.response_hash <> p.response_hash as response_changed
       from current_rows c
       join rto_registration_observations p
         on p.state = c.state and p.rto = c.rto
        and p.fuel_group = c.fuel_group and p.vehicle_category = c.vehicle_category
        and p.observation_date = c.observation_date - interval '1 day'
        and p.accepted = true and p.metric_kind = c.metric_kind
        and p.target_month = c.target_month
        and p.filters = c.filters and p.request_hash = c.request_hash
     )
     select count(*)::int as count from (
       select c.state, c.rto
       from current_rows c
       left join eligible e using (state, rto, fuel_group, vehicle_category)
       group by c.state, c.rto
        having count(*) = 6 and count(e.fuel_group) = 6
          and count(*) filter (where e.daily_delta <> 0 and e.response_changed = false) = 0
     ) complete`,
    [runId, date, Boolean(requireCurrentRun)],
  );
  return Number(result.rows[0]?.count ?? 0);
}

function buildDailyRegistrationReports({ period, cohort, totals, oems, generatedAt }) {
  const reports = cohort.map((member) => {
    const memberRows = totals.filter((row) => row.state === member.state && row.rto === member.rto);
    const daily = buildDailyRegistrationEvidence({ date: period.periodEnd, rows: memberRows,state:member.state,rto:member.rto });
    const currentFacts = memberRows.filter((row) => row.snapshotDate === period.periodEnd);
    const warnings = [];
    if (!daily.baselineEligible) warnings.push(daily.reason || DAILY_REGISTRATION_REASON);
    if (!daily.previousDayEligible) warnings.push(daily.previousDayRegistrations.reason || "Previous-day registration evidence is unavailable.");
    if (daily.status === "correction") warnings.push("A negative Daily value is preserved as a visible source correction; it is not converted to zero.");
    if (daily.oem.status !== "verified") warnings.push(daily.oem.reason);
    const trend = dateRange(addDays(period.periodEnd, -13), period.periodEnd).map((date) => {
      const point = buildDailyRegistrationEvidence({ date, rows: memberRows,state:member.state,rto:member.rto });
      return {
        date,
        ev: point.evRegistrations.value,
        ice: point.iceRegistrations.value,
        total: point.todayBreakdown.total,
        complete: point.baselineEligible,
        status: point.status,
        reason: point.reason,
      };
    });
    const oemSegments = buildDailyOemEvidence({ member, date: period.periodEnd, totalRows: currentFacts, oemRows: oems });
    const periodMetrics = daily.todayBreakdown;
    const previousMetrics = daily.previousDayBreakdown;
    const sourceMtd = daily.sourceMonthToDate;
    const status = daily.baselineEligible ? (warnings.length ? "ready_with_warnings" : "ready") : "needs_review";
    const correctionText = daily.status === "correction" ? " Source corrections are preserved." : "";
    const summary = daily.baselineEligible
      ? `${member.rto} recorded ${formatNumber(periodMetrics.ev)} EV and ${formatNumber(periodMetrics.ice)} ICE registrations on ${period.periodEnd}.${correctionText}`
      : `Daily registrations are unavailable for ${member.rto} on ${period.periodEnd}. ${daily.reason}`;
    return {
      state: member.state,
      rto: member.rto,
      selectionRank: member.selectionRank,
      cohortRank: null,
      previousRank: null,
      rankValue: daily.baselineEligible ? periodMetrics.ev : null,
      previousRankValue: daily.previousDayEligible ? previousMetrics.ev : null,
      status,
      currentCoverage: currentFacts.length === 6,
      summary,
      periodEv: periodMetrics.ev,
      periodIce: periodMetrics.ice,
      mtdEv: sourceMtd.ev,
      mtdIce: sourceMtd.ice,
      evShare: daily.evShare.value,
      dailyRegistration: daily,
      payload: {
        kind: "rto-daily-registration-report",
        metricKind: RTO_DAILY_METRIC_KIND,
        generatedAt: new Date(generatedAt).toISOString(),
        cadence: "daily",
        period: { start: period.periodEnd, end: period.periodEnd, label: period.periodEnd, comparisonStart: addDays(period.periodEnd, -1), comparisonEnd: addDays(period.periodEnd, -1) },
        rto: { state: member.state, name: member.rto, selectionRank: member.selectionRank, cohortRank: null, previousRank: null },
        status,
        summary,
        dailyRegistration: daily,
        metrics: {
          period: { ...periodMetrics, evShare: daily.evShare.value },
          previousPeriod: { ...previousMetrics, evShare: share(previousMetrics.ev, previousMetrics.total) },
          sourceMonthToDate: { ...sourceMtd, evShare: share(sourceMtd.ev, sourceMtd.total) },
          activeStock: { ev: null, ice: null, total: null, evShare: null, status: "not_collected_by_daily_registration_run" },
        },
        categories: daily.categories,
        oems: [],
        oemEvidence: { ...daily.oem, segments: oemSegments },
        trend,
        quality: {
          currentCoverage: currentFacts.length === 6,
          registrationCoverage: daily.baselineEligible ? 6 : 0,
          comparisonEligible: daily.baselineEligible,
          previousDayEligible: daily.previousDayEligible,
          correction: daily.status === "correction",
          warnings: unique(warnings.filter(Boolean)),
          sourceFlags: currentFacts.map((row) => row.qualityFlags).filter(Boolean),
        },
        source: {
          collectedFrom: daily.freshness.collectedAt[0] ?? null,
          collectedTo: daily.freshness.collectedAt.at(-1) ?? null,
          validationContract: DAILY_REGISTRATION_SOURCE_CONTRACT,
          registrationFlowAvailable: daily.baselineEligible,
          dailyBaselineEligible: daily.baselineEligible,
          limitation: daily.reason,
          totalsTable: "rto_registration_observations.month_to_date_total",
          oemTable: daily.oem.status === "verified" ? "rto_daily_snapshots.vehicle_count" : null,
          metricKind: RTO_DAILY_METRIC_KIND,
          sourceSystem: "vahan-public-dashboard",
          metricTreatment: "Daily changes from consecutive compatible month-to-date registration observations",
          targetMonth: period.periodEnd.slice(0, 7),
          requestHashes: daily.freshness.requestHashes,
          responseHashes: daily.freshness.responseHashes,
          freshnessStatus: daily.freshness.status,
          freshnessReason: daily.freshness.reason,
          oemContract: daily.oem,
        },
      },
    };
  });
  const completeCohort = reports.length === RTO_REPORT_EXPECTED_COHORT_SIZE && reports.every((report) => Number.isFinite(report.rankValue));
  const completePrevious = reports.length === RTO_REPORT_EXPECTED_COHORT_SIZE && reports.every((report) => Number.isFinite(report.previousRankValue));
  if (completeCohort) assignRanks(reports, "rankValue", "cohortRank");
  if (completePrevious) assignRanks(reports, "previousRankValue", "previousRank");
  for (const report of reports) {
    report.payload.rto.cohortRank = report.cohortRank;
    report.payload.rto.previousRank = report.previousRank;
    report.payload.source.rankCohortSize=completeCohort||completePrevious?reports.length:null;
    const rankReason = completeCohort ? null : "Rank unavailable because daily EV changes are not valid for all 100 frozen RTOs.";
    report.dailyRegistration.rank = {
      value: report.cohortRank,
      date: period.periodEnd,
      timezone: "Asia/Kolkata",
      status: report.cohortRank ? "available" : "unavailable",
      reason: rankReason,
    };
    report.payload.dailyRegistration.rank = report.dailyRegistration.rank;
    delete report.rankValue;
    delete report.previousRankValue;
  }
  return reports;
}

function buildDailyOemEvidence({ member, date, totalRows, oemRows }) {
  const segments = [];
  for (const fuelGroup of ["EV", "ICE"]) {
    for (const vehicleCategory of ["2W", "3W", "4W"]) {
      const total = totalRows.find((row) => row.fuelGroup === fuelGroup && row.vehicleCategory === vehicleCategory);
      const oem = total?.qualityFlags?.sourceEvidence?.oem;
      if (oem?.status !== "verified") continue;
      const topFive = oemRows
        .filter((row) => row.state === member.state && row.rto === member.rto && row.snapshotDate === date
          && row.fuelGroup === fuelGroup && row.vehicleCategory === vehicleCategory)
        .sort((a, b) => Number(a.sourceRank) - Number(b.sourceRank))
        .map((row) => ({ name: row.oem, rank: row.sourceRank, count: row.vehicleCount }));
      const topFiveTotal = topFive.reduce((sum, row) => sum + Number(row.count), 0);
      if (topFiveTotal > Number(total.reportTotal)) continue;
      segments.push({ fuelGroup, vehicleCategory, targetMonth: total.targetMonth, topFive, topFiveTotal, otherUntracked: Number(total.reportTotal) - topFiveTotal });
    }
  }
  return segments;
}

export async function reconcileRtoReportsForRun({
  runId,
  includeAvailableHistory = false,
  historyFrom = null,
} = {}) {
  const readiness = await getRtoReportReadiness({ runId });
  if (!readiness.eligible) return { readiness, materialized: null, batches: [] };
  if (!readiness.run) {
    return { readiness, materialized: null, batches: [] };
  }
  if (readiness.cohortSize !== RTO_REPORT_EXPECTED_COHORT_SIZE) {
    return { readiness, materialized: null, batches: [] };
  }
  const materialized = await materializeRtoReportFactsForRun({
    runId,
    includeAvailableHistory,
    from: historyFrom,
    to: readiness.run.snapshotDate,
  });
  const periods = reportPeriodsForSnapshotDate(readiness.run.snapshotDate)
    .filter((period) => readiness.run.metricKind !== RTO_DAILY_METRIC_KIND || period.cadence === "daily");
  const batches = [];
  for (const period of periods) {
    batches.push(await generateRtoReportBatch({ runId, period }));
  }
  return { readiness, materialized, batches };
}

export async function reconcileRecentRtoReports({ limit = 30 } = {}) {
  const result = await query(
    `
      select r.id, r.snapshot_date
      from rto_daily_collection_runs r
      join rto_daily_run_cohort_members c on c.run_id = r.id
      where r.snapshot_date is not null
      group by r.id, r.snapshot_date
      having count(*) = $1
      order by r.snapshot_date desc, r.id desc
      limit $2
    `,
    [RTO_REPORT_EXPECTED_COHORT_SIZE, boundedInt(limit, 1, 365, 30)],
  );
  const runs = [];
  for (const row of result.rows.reverse()) {
    runs.push(await reconcileRtoReportsForRun({ runId: Number(row.id) }));
  }
  return { runs };
}

export function completedRegistrationPeriods(through, from = null, affectedDate = null) {
  const date = dateOnly(through);
  if (!date) return [];
  if (affectedDate) {
    const affected = new Map();
    for (const day of [affectedDate, addDays(affectedDate, 1)]) {
      const sunday = addDays(day, (7 - dayOfWeek(day)) % 7);
      for (const period of [reportPeriod("weekly", sunday), reportPeriod("monthly", monthEndFor(day))]) {
        if (period.periodEnd <= date) affected.set(`${period.cadence}:${period.periodEnd}`, period);
      }
    }
    return [...affected.values()];
  }
  if (from) {
    return dateRange(from, date).flatMap((day) =>
      reportPeriodsForSnapshotDate(day).filter((period) => period.cadence !== "daily"));
  }
  const sunday = addDays(date, -dayOfWeek(date));
  const monthEnd = isMonthEnd(date) ? date : addDays(`${date.slice(0, 7)}-01`, -1);
  return [reportPeriod("weekly", sunday), reportPeriod("monthly", monthEnd)];
}

export async function reconcileRtoRegistrationPeriods({ through = null, backfill = false, from = null, affectedDate = null, monthlyOnly = null } = {}) {
  through ??= addDays(snapshotDateKey(), -1);
  if (backfill && !from && !affectedDate) {
    const { rows: [bounds] } = await query(`
      select min(observation_date)::text as first_date
      from rto_registration_observations where accepted and source_contract = $1`,
    [DAILY_REGISTRATION_SOURCE_CONTRACT]);
    from = bounds.first_date;
    if (!from) return [];
  }
  if (monthlyOnly && (!isMonthEnd(monthlyOnly) || monthlyOnly >= snapshotDateKey())) {
    throw new Error("A closed month end is required.");
  }
  const results = [];
  const periods = monthlyOnly ? [reportPeriod("monthly", monthlyOnly)] : completedRegistrationPeriods(through, from, affectedDate);
  for (const period of periods) {
    const report = await saveRegistrationPeriod(period);
    const monitoredReports = monthlyOnly ? 0 : await reconcileMonitoredRegistrationPeriod(period);
    if (report || monitoredReports) results.push({ ...period, ...report, monitoredReports });
  }
  return results;
}

async function registrationPeriodRows(period, members, execute = query) {
  const { rows } = await execute(`
    select o.observation_date::text as snapshot_date, o.target_month, o.state, o.rto,
      o.fuel_group, o.vehicle_category, o.month_to_date_total as report_total,
      o.metric_kind, o.source, o.observed_at as scraped_at,
      case when o.evidence->'filters' = o.filters
        and o.evidence->'validation'->>'contract' = o.source_contract
        and o.evidence->'validation'->>'targetMonth' = o.target_month
        and o.evidence->'validation'->>'requestHash' = o.request_hash
        and o.evidence->'validation'->>'responseHash' = o.response_hash
        then o.evidence else null end as evidence
    from rto_registration_observations o
    join jsonb_to_recordset($3::jsonb) as m(state text, rto text) using (state, rto)
    where o.observation_date between $1::date - 1 and $2::date
      and o.accepted and o.source_contract = $4 and o.metric_kind = $5
    order by o.state, o.rto, o.observation_date, o.fuel_group, o.vehicle_category`,
  [period.periodStart, period.periodEnd, JSON.stringify(members), DAILY_REGISTRATION_SOURCE_CONTRACT, RTO_DAILY_METRIC_KIND]);
  return rows;
}

function groupRegistrationRows(rows) {
  const byRto = new Map();
  for (const row of rows) {
    const key = rtoKey(row);
    if (!byRto.has(key)) byRto.set(key, []);
    byRto.get(key).push(row);
  }
  return byRto;
}

async function saveRegistrationPeriod(period) {
  return transaction(async (tx) => {
    await tx("select pg_advisory_xact_lock(hashtextextended($1, 0))",
      [`rto-registration-period:${period.cadence}:${period.periodEnd}`]);
    const { rows: [run] } = await tx(`
      select r.id, r.snapshot_date::text, r.report_cohort_hash
      from rto_daily_collection_runs r
      where r.snapshot_date between $1::date and $2::date
        and r.metric_kind = $3 and r.status <> 'running' and r.report_cohort_hash is not null
        and (select count(*) from rto_daily_run_cohort_members c where c.run_id = r.id) = $4
      order by r.snapshot_date desc, r.id desc limit 1`,
    [period.periodStart, period.periodEnd, RTO_DAILY_METRIC_KIND, RTO_REPORT_EXPECTED_COHORT_SIZE]);
    if (!run) return null;
    const { rows: cohort } = await tx(`select state, rto, cohort_rank from rto_daily_run_cohort_members
      where run_id = $1 order by cohort_rank, state, rto`, [run.id]);
    const observations = await registrationPeriodRows(period, cohort, tx);
    const closedMonths = period.cadence === "monthly" ? (await tx(
      `select target_month::text, state, rto, ev, ice, evidence, observed_at
         from rto_closed_month_registrations
         where target_month in ($1::date, ($1::date - interval '1 month')::date)`,
      [period.periodStart],
    )).rows : [];
    const cohortKeys = new Set(cohort.map(rtoKey));
    const official = new Map(closedMonths.filter((row) => row.target_month === period.periodStart && cohortKeys.has(rtoKey(row)))
      .map((row) => [rtoKey(row), row]));
    const priorOfficial = new Map(closedMonths.filter((row) => row.target_month !== period.periodStart)
      .map((row) => [rtoKey(row), row]));
    if (!official.size && !observations.some((row) => row.snapshot_date >= period.periodStart)) return null;
    const byRto = groupRegistrationRows(observations);
    const reports = cohort.map((member) => {
      const key = rtoKey(member);
      const payload = buildPeriodRegistrationPayload({ period, member, totalRows: byRto.get(key),
        officialMonth: official.get(key), priorOfficialMonth: priorOfficial.get(key) });
      return {
        state: member.state, rto: member.rto, selectionRank: Number(member.cohort_rank),
        cohortRank: null, previousRank: null, status: payload.status, summary: payload.summary,
        currentCoverage: payload.coverage.verifiedDays === payload.coverage.expectedDays,
        periodEv: payload.metrics.period.ev, periodIce: payload.metrics.period.ice,
        ...(period.cadence === "monthly" ? { evShare: share(payload.metrics.period.ev, payload.metrics.period.total) } : {}), payload,
      };
    });
    const sourceChecksum = checksum(reports);
    // The registration batch identity is separate from the archived stock batch.
    const cohortHash = checksum([PERIOD_REGISTRATION_CONTRACT, run.report_cohort_hash]);
    const { rows: [savedBatch] } = await tx(`
      insert into rto_report_batches
        (cadence, period_start, period_end, source_snapshot_date, source_run_id, cohort_hash, cohort_size, source_checksum)
      values ($1,$2::date,$3::date,$4::date,$5,$6,$7,$8)
      on conflict (cadence, period_start, period_end, cohort_hash) do update set
        source_snapshot_date = excluded.source_snapshot_date, source_run_id = excluded.source_run_id,
        revision = rto_report_batches.revision + 1, source_checksum = excluded.source_checksum
      where rto_report_batches.source_checksum is distinct from excluded.source_checksum
      returning id`,
    [period.cadence, period.periodStart, period.periodEnd, run.snapshot_date, run.id, cohortHash, cohort.length, sourceChecksum]);
    if (!savedBatch) return { ...period, generated: false };
    const reviewCount = reports.filter((report) => report.status === "needs_review").length;
    const warningCount = reports.filter((report) => report.status === "ready_with_warnings").length;
    const batch = await saveGeneratedReports({
      batchId: Number(savedBatch.id), reports, reviewCount, warningCount, lateFill: false,
      batchStatus: reviewCount ? "needs_review" : warningCount ? "ready_with_warnings" : "ready",
      execute: tx,
    });
    return { ...period, generated: true, batchId: batch.id, coverageCount: batch.coverageCount };
  });
}

async function reconcileMonitoredRegistrationPeriod(period) {
  return transaction(async (tx) => {
    await tx("select pg_advisory_xact_lock(hashtextextended($1, 0))",
      [`rto-monitored-registration-period:${period.cadence}:${period.periodEnd}`]);
    const { rows: members } = await tx(`select c.id as config_id, c.state, c.rto
      from rto_daily_snapshot_configs c
      where exists (select 1 from rto_daily_pins p where p.config_id = c.id)
        and not exists (select 1 from rto_daily_fixed_cohort f where f.config_id = c.id)`);
    if (!members.length) return 0;
    const byRto = groupRegistrationRows(await registrationPeriodRows(period, members, tx));
    let reports = 0;
    for (const member of members) {
      const totalRows = byRto.get(rtoKey(member));
      if (!totalRows?.some((row) => row.snapshot_date >= period.periodStart)) continue;
      const payload = buildPeriodRegistrationPayload({ period, member, totalRows });
      await saveMonitoredReport(member, period, payload, checksum(payload), tx);
      reports++;
    }
    return reports;
  });
}

export async function generateRtoReportBatch({ runId, period } = {}) {
  const run = await loadRun(runId);
  if (!run) throw new Error(`RTO daily run ${runId} was not found.`);
  const inputs = await loadReportInputs({ runId, period });
  if (inputs.cohort.length !== RTO_REPORT_EXPECTED_COHORT_SIZE) {
    throw new Error(`Report generation requires 100 frozen RTOs; found ${inputs.cohort.length}.`);
  }
  const sourceChecksum = checksum({
    payloadVersion: RTO_REPORT_PAYLOAD_VERSION,
    period,
    cohort: inputs.cohort,
    totals: inputs.totalRows,
    oems: inputs.oemRows,
  });
  const existing = await findReportBatch({
    cadence: period.cadence,
    periodStart: period.periodStart,
    periodEnd: period.periodEnd,
    cohortHash: run.report_cohort_hash,
  });
  if (
    existing?.source_checksum === sourceChecksum &&
    Number(existing.report_count) === RTO_REPORT_EXPECTED_COHORT_SIZE &&
    !["failed", "queued", "generating"].includes(existing.status)
  ) {
    return { batch: normalizeBatch(existing), generated: false, reason: "unchanged" };
  }

  const batch = await transaction(async (tx) => {
    const result = await tx(
      `
        insert into rto_report_batches (
          cadence, period_start, period_end, source_snapshot_date, source_run_id,
          cohort_hash, cohort_size, status, revision, coverage_count, source_checksum,
          late_fill, quality_summary, updated_at
        ) values ($1,$2::date,$3::date,$4::date,$5,$6,$7,'generating',1,$7,$8,$9,'{}'::jsonb,now())
        on conflict (cadence, period_start, period_end, cohort_hash)
        do update set
          source_snapshot_date = excluded.source_snapshot_date,
          source_run_id = excluded.source_run_id,
          cohort_size = excluded.cohort_size,
          status = 'generating',
          revision = case
            when rto_report_batches.source_checksum is distinct from excluded.source_checksum
            then rto_report_batches.revision + 1
            else rto_report_batches.revision
          end,
          coverage_count = excluded.coverage_count,
          source_checksum = excluded.source_checksum,
          late_fill = excluded.late_fill,
          last_error = null,
          updated_at = now()
        returning *
      `,
      [
        period.cadence,
        period.periodStart,
        period.periodEnd,
        dateOnly(run.snapshot_date),
        run.id,
        run.report_cohort_hash,
        inputs.cohort.length,
        sourceChecksum,
        inputs.totalRows.some((row) =>
          dateOnly(row.snapshot_date ?? row.snapshotDate) === dateOnly(run.snapshot_date) &&
          (row.scrape_status ?? row.scrapeStatus) === "late_fill"),
      ],
    );
    return result.rows[0];
  });

  try {
    const reports = buildRtoReportPayloads({
      period,
      cohort: inputs.cohort,
      totalRows: inputs.totalRows,
      oemRows: inputs.oemRows,
    });
    const reviewCount = reports.filter((report) => report.status === "needs_review").length;
    const warningCount = reports.filter((report) => report.status === "ready_with_warnings").length;
    const batchStatus = reviewCount
      ? "needs_review"
      : warningCount
        ? "ready_with_warnings"
        : "ready";
    const saved = await saveGeneratedReports({
      batchId: Number(batch.id),
      reports,
      batchStatus,
      reviewCount,
      warningCount,
      lateFill: reports.some((report) => report.payload.quality.lateFill),
    });
    return { batch: saved, generated: true, reports: reports.length };
  } catch (error) {
    await query(
      `
        update rto_report_batches
        set status = 'failed', last_error = $2, updated_at = now()
        where id = $1
      `,
      [batch.id, String(error.message ?? error).slice(0, 4000)],
    );
    throw error;
  }
}

export async function reconcileMonitoredRtoReportsForRun({ runId, snapshotDate } = {}) {
  if (!runId) throw new Error("A source run is required for monitored reports.");
  await materializeRtoReportFactsForRun({ runId, monitored: true });
  const selected = await query(`select j.config_id, j.state, j.rto from rto_daily_jobs j
    where j.run_id = $1 and not exists (select 1 from rto_daily_run_cohort_members c
      where c.run_id = j.run_id and c.config_id = j.config_id)
    order by j.state, j.rto`, [runId]);
  const period = reportPeriod("daily", snapshotDate);
  let generated = 0;
  for (const member of selected.rows) {
    const inputs = await loadReportInputs({ runId, period, member });
    const sourceChecksum = checksum({ version: RTO_REPORT_PAYLOAD_VERSION, period, member, totals: inputs.totalRows, oems: inputs.oemRows });
    const { payload } = buildRtoReportPayloads({ period, cohort: inputs.cohort, totalRows: inputs.totalRows, oemRows: inputs.oemRows })[0];
    payload.rto.cohortRank = null;
    payload.rto.previousRank = null;
    payload.dailyRegistration.rank = { value: null, date: period.periodEnd, timezone: "Asia/Kolkata", status: "unavailable", reason: "This RTO is outside the fixed 100-RTO ranking." };
    await saveMonitoredReport(member, period, payload, sourceChecksum);
    generated++;
  }
  return { monitoredRtos: selected.rows.length, reports: generated };
}

function saveMonitoredReport(member, period, payload, sourceChecksum, execute = query) {
  return execute(`insert into rto_monitored_reports
        (config_id, cadence, period_start, period_end, status, source_checksum, payload)
        values ($1,$2,$3::date,$4::date,$5,$6,$7::jsonb)
        on conflict (config_id, cadence, period_start, period_end) do update set
          status = excluded.status, payload = excluded.payload,
          revision = rto_monitored_reports.revision + 1,
          source_checksum = excluded.source_checksum, generated_at = now()
        where rto_monitored_reports.source_checksum is distinct from excluded.source_checksum`,
    [member.config_id, period.cadence, period.periodStart, period.periodEnd, payload.status, sourceChecksum, JSON.stringify(payload)]);
}

export function buildPeriodRegistrationPayload({ period, member, totalRows = [], officialMonth = null, priorOfficialMonth = null } = {}) {
  if (!["weekly", "monthly"].includes(period?.cadence) || !member) throw new Error("A weekly or monthly period and RTO are required.");
  const rows = totalRows.map(normalizeTotalRow);
  const points = dateRange(period.periodStart, period.periodEnd).map((date) => {
    const evidence = buildDailyRegistrationEvidence({ date, rows,state:member.state,rto:member.rto });
    const status = evidence.categories.some((category) => category.status === "correction") ? "correction" : evidence.status;
    return { date, status, ...evidence.todayBreakdown, reason: evidence.reason };
  });
  const verified = points.filter((point) => Number.isFinite(point.total));
  const coverage = { verifiedDays: verified.length, expectedDays: points.length,
    missingDates: points.filter((point) => !Number.isFinite(point.total)).map((point) => point.date) };
  const allDaysVerified=points.length>0&&coverage.verifiedDays===coverage.expectedDays;
  const sum=key=>{
    if(!verified.length||!verified.every(point=>Number.isSafeInteger(point[key])))return null;
    const exact=verified.reduce((total,point)=>total+BigInt(point[key]),0n);
    return exact>=BigInt(Number.MIN_SAFE_INTEGER)&&exact<=BigInt(Number.MAX_SAFE_INTEGER)?Number(exact):null;
  };
  const subtotal = { ev: sum("ev"), ice: sum("ice"), total: sum("total") };
  const validSubtotal=Object.values(subtotal).every(Number.isSafeInteger)&&Number.isSafeInteger(subtotal.ev+subtotal.ice)&&subtotal.ev+subtotal.ice===subtotal.total;
  if(verified.length&&!validSubtotal)Object.assign(subtotal,{ev:null,ice:null,total:null});
  const complete=allDaysVerified&&validSubtotal;
  const coverageText = `${coverage.verifiedDays} of ${coverage.expectedDays} days verified`;
  const officialEvidence=period.cadence==="monthly"?verifyStoredClosedRtoMonth(officialMonth,{member,month:period.periodEnd.slice(0,7)}):null;
  const official=officialEvidence?.totals??null;
  const hasOfficial=Boolean(official);
  const reason = complete ? null : official
    ? "The daily breakdown is incomplete; the full-month total comes directly from VAHAN."
    : allDaysVerified&&!validSubtotal?"The full period total is unavailable because the saved Daily figures exceed the supported integer range."
    : "The full period total is unavailable because some dates lack verified Daily registrations.";
  const correction = verified.some((point) => point.status === "correction");
  const mismatch = official && complete && (official.ev !== subtotal.ev || official.ice !== subtotal.ice);
  const warnings = [reason,
    period.cadence==="monthly"&&officialMonth&&!official?"Saved closed-month source evidence did not reconcile. The official month total is withheld.":null,
    verified.length&&!validSubtotal?"The verified Daily subtotal is outside the supported integer range; totals are withheld.":null,
    correction ? "Signed Daily source corrections are included." : null,
    mismatch ? "The full-month VAHAN figures differ from the sum of the saved Daily figures." : null].filter(Boolean);
  const totals = official ?? (complete ? subtotal : { ev: null, ice: null, total: null });
  const evCategoryChange = official ? compareClosedMonthEvCategories(officialMonth, priorOfficialMonth,member,officialEvidence) : null;
  return { kind: "rto-period-registration-report", metricKind: RTO_DAILY_METRIC_KIND,
    cadence: period.cadence, period: { start: period.periodStart, end: period.periodEnd, label: periodLabel(period) },
    rto: { state: member.state, name: member.rto, cohortRank: null, previousRank: null },
    status: !official && !validSubtotal ? "needs_review" : warnings.length ? "ready_with_warnings" : "ready",
    summary: official ? `${formatNumber(official.total)} full-month registrations verified directly against VAHAN. ${coverageText}.`
      : complete ? `${formatNumber(subtotal.total)} registrations across ${coverage.expectedDays} verified days.`
      : verified.length&&validSubtotal ? `Verified subtotal of ${formatNumber(subtotal.total)} registrations across ${coverageText}.`
        : `Registrations unavailable. ${coverageText}.`,
    coverage, metrics: { period: totals, subtotal },
    trend: points, quality: { warnings },
    ...(evCategoryChange ? { evCategoryChange } : {}),
    source: { validationContract: PERIOD_REGISTRATION_CONTRACT, dailyContract: DAILY_REGISTRATION_SOURCE_CONTRACT,
      registrationFlowAvailable: complete || hasOfficial, coverage,
      ...(period.cadence === "monthly" ? { fullMonthSource: official ? "official_vahan" : complete ? "daily_rollup" : null,
        ...(official ? { fullMonthObservedAt: officialEvidence.observedAt, fullMonthReceiptKind:officialEvidence.receiptKind } : {}) } : {}) } };
}

// Reuse the collected EV scopes, but only compare identical source filters.
function compareClosedMonthEvCategories(current, prior, member, currentEvidence) {
  if (!current?.target_month || !prior?.target_month
    || prior.target_month !== `${addDays(current.target_month, -1).slice(0, 7)}-01`
    || !Array.isArray(current.evidence) || !Array.isArray(prior.evidence)) return null;
  const priorEvidence=verifyStoredClosedRtoMonth(prior,{member,month:prior.target_month.slice(0,7)});
  if(!priorEvidence||priorEvidence.identity!==currentEvidence.identity)return null;
  const identity = ({ filters } = {}) => {
    if (!filters) return null;
    return JSON.stringify([filters.stateCode, filters.rtoCode, filters.calendarType, filters.timePeriod,
      filters.archiveScope, ...["vehicleCategories", "vehicleClasses", "fuels"].map((key) => [...(filters[key] ?? [])].sort())]);
  };
  const categories = ["2W", "3W", "4W"].map((category) => {
    const matches = (row) => row.evidence.filter((scope) => scope.fuelGroup === "EV" && scope.vehicleCategory === category
      && Number.isSafeInteger(scope.total) && scope.total >= 0 && scope.filters?.targetMonth === row.target_month.slice(0, 7));
    const a = matches(current);
    const b = matches(prior);
    if (a.length !== 1 || b.length !== 1 || !identity(a[0]) || identity(a[0]) !== identity(b[0])) return null;
    return { category, current: a[0].total, prior: b[0].total, delta: a[0].total - b[0].total };
  });
  if (categories.some((row) => !row)
    || categories.reduce((n, row) => n + row.current, 0) !== finiteOrNull(current.ev)
    || categories.reduce((n, row) => n + row.prior, 0) !== finiteOrNull(prior.ev)) return null;
  return { priorMonth: prior.target_month.slice(0, 7), categories };
}

export async function listMonitoredRtoReports({ userId, cadence = "daily" } = {}) {
  if (!userId) throw inputError("Sign in to see monitored RTO reports.");
  if (!RTO_REPORT_CADENCES.includes(cadence)) throw inputError("Unknown report cadence.");
  const result = await query(`select p.id as pin_id, c.state, c.rto,
    f.config_id is not null as fixed, mr.id, mr.period_end, mr.status, mr.payload->>'summary' as summary
    from rto_daily_pins p join rto_daily_snapshot_configs c on c.id = p.config_id
    left join rto_daily_fixed_cohort f on f.config_id = c.id
    left join lateral (select id, period_end, status, payload from rto_monitored_reports
      where config_id = c.id and cadence = $2 order by period_end desc limit 1) mr on true
    where p.user_id = $1 order by c.state, c.rto`, [userId, cadence]);
  return result.rows.map((row) => ({ pinId: Number(row.pin_id), state: row.state, rto: row.rto,
    fixed: row.fixed, reportId: row.id ? Number(row.id) : null, periodEnd: dateOnly(row.period_end),
    status: row.status ?? "awaiting_collection", summary: row.summary ?? null }));
}

export async function getMonitoredRtoReport({ userId, reportId } = {}) {
  if (!userId) throw inputError("Sign in to see monitored RTO reports.");
  const result = await query(`select mr.*, c.state, c.rto from rto_monitored_reports mr
    join rto_daily_snapshot_configs c on c.id = mr.config_id
    join rto_daily_pins p on p.config_id = mr.config_id and p.user_id = $1
    where mr.id = $2`, [userId, reportId]);
  const row = result.rows[0];
  if (!row) return null;
  // Older saved reports lack sourceScopes; recover only the same verified observation.
  if (row.cadence === "daily" && !row.payload?.dailyRegistration?.sourceScopes) {
    const period = { cadence: "daily", periodStart: dateOnly(row.period_start), periodEnd: dateOnly(row.period_end) };
    const inputs = await loadReportInputs({ period, member: { state: row.state, rto: row.rto } });
    const observed = buildDailyRegistrationEvidence({ date: period.periodEnd, rows: inputs.totalRows.map(normalizeTotalRow),state:row.state,rto:row.rto });
    const saved = row.payload?.metrics?.sourceMonthToDate;
    const collectedTo = row.payload?.source?.collectedTo;
    if (saved && ["ev", "ice", "total"].every(key => Number.isFinite(saved[key]) && saved[key] === observed.sourceMonthToDate[key])
        && collectedTo && new Date(collectedTo).getTime() === new Date(observed.freshness.collectedAt.at(-1)).getTime()) {
      row.payload = { ...row.payload, dailyRegistration: { ...row.payload.dailyRegistration, sourceScopes: observed.sourceScopes } };
    }
  }
  const report={ id: Number(row.id), state: row.state, rto: row.rto, cadence: row.cadence,
    periodStart: dateOnly(row.period_start), periodEnd: dateOnly(row.period_end),
    status: row.payload?.coverage?presentRtoPeriodPayload(row.payload).status:row.status, revision: Number(row.revision), payload: presentRtoPeriodPayload(row.payload) };
  return row.cadence==="daily"?presentDailyRegistrationReport(report):report;
}

export function renderMonitoredRtoReportCsv(report) {
  if (report.payload?.coverage||report.cadence==="daily") return renderRtoReportCsv(report);
  const metrics = report.payload?.metrics?.period ?? {};
  const rows = [
    ["cadence", "period_start", "period_end", "state", "rto", "status", "ev_registrations", "ice_registrations", "total_registrations", "reason"],
    [report.cadence, report.periodStart, report.periodEnd, report.state, report.rto, report.status,
      metrics.ev ?? "", metrics.ice ?? "", metrics.total ?? "",
      report.payload?.source?.limitation ?? ""],
  ];
  return rows.map((row) => row.map(csvCell).join(",")).join("\n") + "\n";
}

export function renderMonitoredRtoReportHtml(report) {
  if (report.payload?.coverage||report.cadence==="daily") return renderRtoReportHtml(report);
  const payload = report.payload ?? {};
  const metrics = payload.metrics?.period ?? {};
  const value = (number) => Number.isFinite(Number(number)) && number !== null ? formatNumber(Number(number)) : "Unavailable";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(report.rto)} report</title>
    <style>body{font:16px Arial,sans-serif;color:#17201f;margin:36px;line-height:1.5}main{max-width:800px;margin:auto}h1{font-size:28px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:10px;text-align:left}th{background:#edf4f1}</style>
    </head><body><main><p>My monitored RTOs · ${escapeHtml(report.cadence)}</p><h1>${escapeHtml(report.rto)}</h1>
    <p>${escapeHtml(report.state)} · ${escapeHtml(report.periodStart)} to ${escapeHtml(report.periodEnd)}</p>
    <p><strong>${escapeHtml(statusLabel(report.status))}</strong></p><p>${escapeHtml(payload.summary ?? "")}</p>
    <table><tr><th>Registrations</th><th>Value</th></tr><tr><td>EV</td><td>${value(metrics.ev)}</td></tr>
    <tr><td>ICE</td><td>${value(metrics.ice)}</td></tr><tr><td>Total</td><td>${value(metrics.total)}</td></tr></table>
    ${payload.source?.limitation ? `<p>${escapeHtml(payload.source.limitation)}</p>` : ""}
    <p>Outside the fixed 100-RTO ranking.</p></main></body></html>`;
}

export async function listRtoReportBatches({
  cadence = null,
  from = null,
  to = null,
  status = null,
  limit = 100,
} = {}) {
  const values = [];
  const clauses = [];
  if (cadence) {
    if (!RTO_REPORT_CADENCES.includes(cadence)) throw inputError("Unknown report cadence.");
    values.push(cadence);
    clauses.push(`cadence = $${values.length}`);
  }
  if (from) {
    values.push(dateOnly(from));
    clauses.push(`period_end >= $${values.length}::date`);
  }
  if (to) {
    values.push(dateOnly(to));
    clauses.push(`period_end <= $${values.length}::date`);
  }
  if (status) {
    values.push(status);
    clauses.push(`(case when verified_report_count < report_count then 'needs_review' else status end) = $${values.length}`);
  }
  values.push(boundedInt(limit, 1, 500, 100));
  const result = await query(
    `
      select *
      from (${batchReadSql}) batches
      ${clauses.length ? `where ${clauses.join(" and ")}` : ""}
      order by period_end desc, cadence asc, is_registration_period desc, revision desc
      limit $${values.length}
    `,
    values,
  );
  return result.rows.map(normalizeBatch);
}

const reportContractSql = (alias) => `(
  (${alias}.cadence = 'daily' and contract = '${DAILY_REGISTRATION_SOURCE_CONTRACT}')
  or (${alias}.cadence <> 'daily' and contract in ('public-stock-v2', '${PERIOD_REGISTRATION_CONTRACT}'))
)`;

const batchReadSql = `select b.*, stats.verified_report_count, stats.runtime_review_count, stats.runtime_warning_count,
    stats.is_registration_period
  from rto_report_batches b
  cross join lateral (
    select count(*) filter (where ${reportContractSql("b")})::int as verified_report_count,
      count(*) filter (where ${reportContractSql("b")} is not true or status = 'needs_review')::int as runtime_review_count,
      count(*) filter (where status = 'ready_with_warnings' and ${reportContractSql("b")})::int as runtime_warning_count,
      coalesce(bool_or(contract = '${PERIOD_REGISTRATION_CONTRACT}'), false) as is_registration_period
    from (select status, payload->'source'->>'validationContract' as contract from rto_reports where batch_id = b.id) reports
  ) stats`;

export async function getRtoReportBatch(batchId) {
  const result = await query(`select * from (${batchReadSql}) batches where id = $1`, [batchId]);
  return result.rows[0] ? normalizeBatch(result.rows[0]) : null;
}

export async function listRtoReportsForBatch(batchId, {
  q = null,
  state = null,
  status = null,
  limit = 100,
  offset = 0,
} = {}) {
  const values = [batchId];
  const clauses = ["rr.batch_id = $1"];
  if (q) {
    values.push(`%${String(q).trim()}%`);
    clauses.push(`(rr.state ilike $${values.length} or rr.rto ilike $${values.length})`);
  }
  if (state) {
    values.push(state);
    clauses.push(`rr.state = $${values.length}`);
  }
  if (status) {
    values.push(status);
    clauses.push(`((rr.payload ? 'coverage') or b.cadence='daily' or (case when ${reportContractSql("b")} then rr.status else 'needs_review' end) = $${values.length})`);
  }
  values.push(boundedInt(limit, 1, 500, 100));
  const limitIndex = values.length;
  values.push(boundedInt(offset, 0, 100_000, 0));
  const offsetIndex = values.length;
  const result = await query(
    `
      select
        rr.id, rr.batch_id, rr.state, rr.rto, rr.selection_rank, rr.cohort_rank, rr.previous_rank,
        rr.status, rr.period_ev, rr.period_ice, rr.mtd_ev, rr.mtd_ice, rr.ev_share, rr.summary, rr.generated_at,
        rr.payload->'source'->>'validationContract' as validation_contract,
        case when rr.payload ? 'coverage' or b.cadence='daily' then rr.payload else null end as period_payload,
        b.cadence, b.period_end,b.cohort_size, rr.payload->'source' as source
      from rto_reports rr join rto_report_batches b on b.id = rr.batch_id
      cross join lateral (select rr.payload->'source'->>'validationContract' as contract) source_contract
      where ${clauses.join(" and ")}
      order by cohort_rank nulls last, selection_rank, state, rto
      limit $${limitIndex}
      offset $${offsetIndex}
    `,
    values,
  );
  return result.rows.map(row=>({period:Boolean(row.period_payload),report:normalizeReportSummary(row)})).filter(item=>!status||!item.period||item.report.status===status).map(item=>item.report);
}

export async function getRtoReport(reportId) {
  const result = await query(
    `
      select
        rr.*,
        b.cadence,
        b.period_start,
        b.period_end,
        b.source_snapshot_date,
        b.source_run_id,
        b.cohort_hash,
        b.cohort_size,
        b.revision,
        b.status as batch_status,
        b.source_checksum,
        b.generated_at as batch_generated_at
      from rto_reports rr
      join rto_report_batches b on b.id = rr.batch_id
      where rr.id = $1
    `,
    [reportId],
  );
  if (!result.rows[0]) return null;
  const report = normalizeFullReport(result.rows[0]);
  if (report.payload?.coverage) return report;
  [report.annualOem, report.dailyOem] = await Promise.all([
    getAnnualOemRankings({ state: report.state, rto: report.rto, date: report.sourceSnapshotDate ?? report.periodEnd }),
    getDailyOemTracking({ state: report.state, rto: report.rto, date: report.periodEnd }),
  ]);
  return report;
}

async function listFullRtoReportsForBatch(batchId) {
  const result = await query(
    `
      select
        rr.*,
        b.cadence,
        b.period_start,
        b.period_end,
        b.source_snapshot_date,
        b.source_run_id,
        b.cohort_hash,
        b.cohort_size,
        b.revision,
        b.status as batch_status,
        b.source_checksum,
        b.generated_at as batch_generated_at
      from rto_reports rr
      join rto_report_batches b on b.id = rr.batch_id
      where rr.batch_id = $1
      order by rr.cohort_rank nulls last, rr.selection_rank, rr.state, rr.rto
    `,
    [batchId],
  );
  const reports = result.rows.map(normalizeFullReport);
  if (reports.length && !reports[0].payload?.coverage) {
    const date = reports[0].sourceSnapshotDate ?? reports[0].periodEnd;
    let annualRows = [];
    try {
      const annualResult = await query(`select distinct on (o.state,o.rto,o.fuel_group,o.vehicle_category) o.*,o.observation_date::text as observation_date
        from rto_oem_annual_observations o join rto_reports rr on rr.state=o.state and rr.rto=o.rto
        where rr.batch_id=$1 and o.calendar_year=$2 and o.observation_date <= $3::date
        order by o.state,o.rto,o.fuel_group,o.vehicle_category,o.observation_date desc,o.observed_at desc,o.run_id desc`, [batchId, Number(date.slice(0,4)), date]);
      annualRows = annualResult.rows;
    } catch (error) { if (error.code !== "42P01") throw error; }
    for (const report of reports) report.annualOem = annualRankingPayload({ state: report.state, rto: report.rto, date }, annualRows.filter((row) => row.state === report.state && row.rto === report.rto));
    const dailyOems = await getDailyOemTrackingBatch({ members: reports.map(({ state, rto }) => ({ state, rto })), date: reports[0].periodEnd });
    const dailyByRto = new Map(dailyOems.map((entry) => [JSON.stringify([entry.state, entry.rto]), entry]));
    for (const report of reports) report.dailyOem = dailyByRto.get(JSON.stringify([report.state, report.rto]));
  }
  return reports;
}

export async function latestRtoReportReadiness() {
  return getRtoReportReadiness();
}

export async function rtoReportReadinessForDate(snapshotDate) {
  const date = dateOnly(snapshotDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? "")) return null;
  const result = await query(
    `
      select id
      from rto_daily_collection_runs
      where snapshot_date = $1::date
        and metric_kind = $2
      order by id desc
      limit 1
    `,
    [date, RTO_DAILY_METRIC_KIND],
  );
  if (!result.rows[0]) return null;
  return getRtoReportReadiness({ runId: Number(result.rows[0].id) });
}

export function renderRtoReportCsv(report) {
  const rows = [...reportCsvRows(report), ...reportOemCsvRows(report)];
  return rows.map((row) => row.map(csvCell).join(",")).join("\n") + "\n";
}

export async function renderRtoReportBatchCsv(batchId) {
  const batch = await getRtoReportBatch(batchId);
  if (!batch) return null;
  const reports = await listFullRtoReportsForBatch(batchId);
  const header = reportCsvRows({
    ...reports[0],
    cadence: batch.cadence,
    periodStart: batch.periodStart,
    periodEnd: batch.periodEnd,
    payload: reports[0]?.payload,
  })[0];
  const rows = [header];
  for (const report of reports) {
    rows.push(...reportCsvRows(report).slice(1));
  }
  for (const report of reports) rows.push(...reportOemCsvRows(report));
  return {
    batch,
    content: rows.map((row) => row.map(csvCell).join(",")).join("\n") + "\n",
  };
}

function reportOemCsvRows(report) {
  return [...dailyOemCsvRows(report.dailyOem), ...(!report.dailyOem?.baselineId ? annualOemCsvRows(report.annualOem) : [])];
}

function reportOemHtml(report) {
  return dailyOemHtml(report.dailyOem) + (!report.dailyOem?.baselineId
    ? `${report.dailyOem ? "<p>Daily OEM tracking awaiting a verified 2025 baseline. Calendar-year counts below are supporting evidence.</p>" : ""}${annualOemHtml(report.annualOem)}` : "");
}

export function renderRtoReportHtml(report) {
  report=presentDailyRegistrationReport(report?.payload ? report : {payload:report});
  const payload = presentRtoPeriodPayload(report.payload);
  if (!payload?.rto || !payload?.period) throw new Error("A complete RTO report is required.");
  if (payload.coverage) {
    const { verifiedDays, expectedDays } = payload.coverage;
    const totals = payload.metrics?.period;
    const subtotal = payload.metrics?.subtotal;
    return `<!doctype html><html lang="en"><meta charset="utf-8"><title>${escapeHtml(payload.rto.name)} registration report</title>
      <style>${reportThemeCss} body{font-family:Arial,sans-serif;padding:32px}td,th{text-align:left;padding:8px;border-bottom:1px solid #ddd}</style>
      <h1>${escapeHtml(payload.rto.name)}</h1><p>${escapeHtml(payload.period.label)} · Asia/Kolkata</p>
      <h2>${capitalize(payload.cadence)} registrations</h2><p>${formatNumber(verifiedDays)} of ${formatNumber(expectedDays)} days verified.</p>
      <p>Full period total: ${formatNumber(totals?.total)}. Verified daily subtotal: ${formatNumber(subtotal?.total)}.</p>
      ${payload.source?.fullMonthSource === "official_vahan" ? `<p>Full-month total: official VAHAN Public Dashboard (active 2W, 3W and 4W). Six ${payload.source.fullMonthReceiptKind==="full_receipts"?"source receipts":"saved source-scope summaries"} reconcile. Checked ${escapeHtml(payload.source.fullMonthObservedAt)} (UTC). Daily rows below are independent.</p>` : ""}
      ${(payload.quality?.warnings??[]).map(warning=>`<p>${escapeHtml(warning)}</p>`).join("")}
      <table><thead><tr><th>Date (IST)</th><th>EV</th><th>ICE</th><th>Total</th><th>Evidence</th></tr></thead><tbody>
      ${payload.trend.map((point) => `<tr><td>${escapeHtml(point.date)}</td><td>${formatNumber(point.ev)}</td><td>${formatNumber(point.ice)}</td><td>${formatNumber(point.total)}</td><td>${escapeHtml(point.reason ?? point.status)}</td></tr>`).join("")}
      </tbody></table><p>Source: verified Daily VAHAN registration evidence.</p></html>`;
  }
  if (payload.cadence === "daily") {
    const daily = payload.dailyRegistration;
    const fields = [["Previous-day registrations", daily.previousDayRegistrations], ["EV registrations", daily.evRegistrations],
      ["ICE registrations", daily.iceRegistrations], ["EV share", daily.evShare], ["Daily EV rank", daily.rank]];
    const available = daily.baselineEligible === true;
    return `<!doctype html><html lang="en"><meta charset="utf-8"><title>${escapeHtml(payload.rto.name)} Daily Report</title>
      <style>${reportThemeCss} body{font-family:Arial,sans-serif;padding:32px}table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:12px;border-bottom:1px solid #ddd}</style>
      <h1>${escapeHtml(payload.rto.name)}</h1><p>${escapeHtml(payload.period.label)} · Asia/Kolkata</p>
      ${report?.insightSummary ? `<h2>What changed today?</h2><p>${escapeHtml(report.insightSummary.text)}</p><small>${report.insightSummary.source === "groq" ? "AI-assisted wording from verified VAHAN figures" : "Summary from verified VAHAN figures"}</small>` : ""}
      <h2>${available ? "Daily registrations" : "Daily registrations unavailable"}</h2><p>${escapeHtml(daily.reason ?? "Calculated from consecutive compatible Public Dashboard monthly-registration observations.")}</p>
      <table><thead><tr><th>Metric</th><th>Date (IST)</th><th>Value</th><th>Reason</th></tr></thead><tbody>
      ${fields.map(([label,field])=>`<tr><td>${label}</td><td>${escapeHtml(field.date)}</td><td>${Number.isFinite(field.value) ? escapeHtml(formatNumber(field.value)) : "Unavailable"}</td><td>${escapeHtml(field.reason ?? field.status)}</td></tr>`).join("")}</tbody></table>
      <h2>Source month-to-date registrations</h2><p>EV ${escapeHtml(formatNumber(daily.sourceMonthToDate?.ev))}; ICE ${escapeHtml(formatNumber(daily.sourceMonthToDate?.ice))}; total ${escapeHtml(formatNumber(daily.sourceMonthToDate?.total))}.</p>
      <p>Source: VAHAN Public Dashboard. ${escapeHtml(payload.source.freshnessReason ?? "")}</p>${reportOemHtml(report)}</html>`;
  }
  const metrics = payload.metrics ?? {};
  const warnings = payload.quality?.warnings ?? [];
  const trend = payload.trend ?? [];
  const categories = payload.categories ?? [];
  const oems = payload.oems ?? [];
  const explanations = Array.isArray(report?.explanations)
    ? report.explanations
    : Array.isArray(payload.explanations)
      ? payload.explanations
      : [];
  const title = `${payload.rto.name} ${capitalize(payload.cadence)} Report`;
  const statusText = statusLabel(payload.status);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <style>
    :root { color-scheme: light; font-family: Arial, sans-serif; color: #17201f; background: #f5f7f7; }
    * { box-sizing: border-box; }
    body { margin: 0; background: #f5f7f7; line-height: 1.45; }
    main { width: min(980px, calc(100% - 32px)); margin: 0 auto; padding: 30px 0 46px; }
    header { border-bottom: 3px solid #147d64; padding-bottom: 18px; }
    h1 { margin: 4px 0; font-size: 30px; letter-spacing: 0; }
    h2 { margin: 28px 0 12px; font-size: 18px; letter-spacing: 0; }
    p { margin: 8px 0; }
    .eyebrow { color: #4c6260; font-size: 12px; font-weight: 700; text-transform: uppercase; }
    .status { display: inline-block; margin-top: 8px; padding: 4px 8px; border: 1px solid #9fb7b3; border-radius: 4px; font-size: 12px; font-weight: 700; }
    .status.needs-review { border-color: #c7574c; color: #8b2921; background: #fff0ee; }
    .status.ready-with-warnings { border-color: #c58a22; color: #77500b; background: #fff7e7; }
    .summary { font-size: 16px; max-width: 780px; }
    .metrics { display: grid; grid-template-columns: repeat(4, minmax(0,1fr)); gap: 10px; margin-top: 18px; }
    .metric { border: 1px solid #cad7d5; border-radius: 6px; padding: 12px; background: #fff; }
    .metric span { display: block; color: #61716f; font-size: 11px; text-transform: uppercase; font-weight: 700; }
    .metric strong { display: block; margin-top: 5px; font-size: 22px; }
    .chart { border: 1px solid #cad7d5; border-radius: 6px; background: #fff; padding: 12px; }
    svg { display: block; width: 100%; height: 260px; }
    .trend-chart-bg { fill: #f8fbfa; stroke: #d7e2e0; }
    .trend-grid { stroke: #dce5e3; stroke-width: 1; }
    .trend-axis { stroke: #91a6a2; stroke-width: 1.2; }
    .trend-y-label, .trend-x-label { fill: #657572; font-size: 11px; }
    .trend-ev, .trend-ice { fill: none; stroke-width: 3; stroke-linecap: round; stroke-linejoin: round; }
    .trend-ev { stroke: #147d64; }
    .trend-ice { stroke: #3f6fa8; }
    .trend-point { fill: #fff; stroke-width: 2.4; }
    .trend-point.ev { stroke: #147d64; }
    .trend-point.ice { stroke: #3f6fa8; }
    .legend { display: flex; gap: 18px; font-size: 12px; color: #526562; }
    .legend i { display: inline-block; width: 10px; height: 10px; margin-right: 5px; border-radius: 2px; background: #147d64; }
    .legend i.ice { background: #3f6fa8; }
    table { width: 100%; border-collapse: collapse; background: #fff; font-size: 12px; }
    th, td { padding: 8px 9px; border: 1px solid #d7e0df; text-align: right; }
    th:first-child, td:first-child { text-align: left; }
    th { background: #eef3f2; }
    .warnings { border-left: 4px solid #c58a22; padding: 10px 14px; background: #fff7e7; }
    .warnings li { margin: 5px 0; }
    .context-card { border: 1px solid #9fc9bf; border-left: 4px solid #147d64; border-radius: 6px; padding: 14px; background: #f2faf7; break-inside: avoid; }
    .context-card + .context-card { margin-top: 10px; }
    .context-label { color: #11604f; font-size: 11px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; }
    .context-card h3 { margin: 5px 0 8px; font-size: 16px; }
    .context-card p { max-width: 820px; }
    .context-sources { margin: 8px 0 0; padding-left: 18px; font-size: 11px; }
    .context-sources a { color: #11604f; overflow-wrap: anywhere; }
    .context-caveat { color: #526562; font-size: 11px; }
    .source { color: #657572; font-size: 11px; }
    @media (max-width: 720px) { .metrics { grid-template-columns: repeat(2,minmax(0,1fr)); } }
    @media print { body { background: #fff; } main { width: 100%; padding: 0; } .metric, .chart, table { break-inside: avoid; } }
  ${reportThemeCss}
  </style>
</head>
<body>
<main>
  <header>
    <div class="eyebrow">${escapeHtml(payload.rto.state)} | ${escapeHtml(payload.period.label)}</div>
    <h1>${escapeHtml(payload.rto.name)}</h1>
    <p class="summary">${escapeHtml(payload.summary)}</p>
    <span class="status ${escapeHtml(payload.status.replaceAll("_", "-"))}">${escapeHtml(statusText)}</span>
  </header>
  <section class="metrics" aria-label="Headline metrics">
    ${metricHtml("Active EV stock", metrics.stock?.ev, `Net ${formatSigned(metrics.period?.ev)}`)}
    ${metricHtml("Active ICE stock", metrics.stock?.ice, `Net ${formatSigned(metrics.period?.ice)}`)}
    ${metricHtml("EV stock share", formatPercent(metrics.stock?.evShare))}
    ${metricHtml("EV stock rank", payload.rto.cohortRank ? `#${payload.rto.cohortRank}` : "N/A")}
  </section>
  ${warnings.length ? `<section><h2>Data quality</h2><div class="warnings"><ul>${warnings.map((warning) => `<li>${escapeHtml(warning)}</li>`).join("")}</ul></div></section>` : ""}
  ${explanations.length ? `<section><h2>Possible drivers behind the numbers</h2>${explanations.map(renderRtoExplanationHtml).join("")}</section>` : ""}
  <section>
    <h2>Active vehicle stock</h2>
    <div class="chart">${renderTrendSvg(trend)}<div class="legend"><span><i></i>EV</span><span><i class="ice"></i>ICE</span></div></div>
  </section>
  <section>
    <h2>Vehicle categories</h2>
    <table>
      <thead><tr><th>Category</th><th>EV stock</th><th>ICE stock</th><th>Total stock</th><th>EV net movement</th><th>ICE net movement</th></tr></thead>
      <tbody>${categories.map((row) => `<tr><td>${escapeHtml(row.vehicleCategory)}</td><td>${formatNumber(row.stock?.ev)}</td><td>${formatNumber(row.stock?.ice)}</td><td>${formatNumber(row.stock?.total)}</td><td>${formatSigned(row.period?.ev)}</td><td>${formatSigned(row.period?.ice)}</td></tr>`).join("")}</tbody>
    </table>
  </section>
  <section>
    <h2>Dynamic top-maker stock by vehicle category</h2>
    <table>
      <thead><tr><th>OEM</th><th>Category</th><th>EV stock</th><th>ICE stock</th><th>Total stock</th><th>Baseline</th><th>Net movement</th></tr></thead>
      <tbody>${oemCategoryRows(oems).map((row) => `<tr><td>${escapeHtml(row.oem)}</td><td>${escapeHtml(row.vehicleCategory)}</td><td>${formatNumber(row.stock?.ev)}</td><td>${formatNumber(row.stock?.ice)}</td><td>${formatNumber(row.stock?.total)}</td><td>${formatNumber(row.previousPeriod?.total)}</td><td>${formatSigned(row.period?.total)}</td></tr>`).join("")}</tbody>
    </table>
  </section>
  ${reportOemHtml(report)}
  <p class="source">Metric: active vehicle stock. Source: VAHAN Public Dashboard. Generated ${escapeHtml(humanDateTime(payload.generatedAt))}.</p>
</main>
</body>
</html>`;
}

export async function loadCachedRtoReportExport({ scopeType, scopeId, format, revision }) {
  const result = await query(
    `
      select *
      from rto_report_exports
      where scope_type = $1 and scope_id = $2 and format = $3 and revision = $4
        and expires_at > now()
      limit 1
    `,
    [scopeType, scopeId, format, revision],
  );
  const row = result.rows[0];
  if (!row) return null;
  const resolved = safeExportPath(row.storage_path);
  const content = resolved ? await fs.readFile(resolved).catch(() => null) : null;
  if (!content) {
    await query("delete from rto_report_exports where id = $1", [row.id]);
    return null;
  }
  return { metadata: rowToCamel(row), content };
}

export async function saveRtoReportExport({
  scopeType,
  scopeId,
  format,
  revision,
  content,
  maxAgeDays = 30,
} = {}) {
  if (!["report", "batch"].includes(scopeType)) throw new Error("Invalid export scope.");
  if (!["pdf", "csv"].includes(format)) throw new Error("Invalid export format.");
  const buffer = Buffer.isBuffer(content) ? content : Buffer.from(String(content), "utf8");
  const relativePath = path.join(
    scopeType,
    String(scopeId),
    `${format}-r${revision}.${format}`,
  ).replaceAll("\\", "/");
  const resolved = safeExportPath(relativePath);
  if (!resolved) throw new Error("Invalid RTO report export path.");
  await fs.mkdir(path.dirname(resolved), { recursive: true });
  await fs.writeFile(resolved, buffer);
  const digest = crypto.createHash("sha256").update(buffer).digest("hex");
  const result = await query(
    `
      insert into rto_report_exports (
        scope_type, scope_id, format, revision, storage_path, checksum, byte_size, expires_at
      ) values ($1,$2,$3,$4,$5,$6,$7,now() + make_interval(days => $8))
      on conflict (scope_type, scope_id, format, revision)
      do update set
        storage_path = excluded.storage_path,
        checksum = excluded.checksum,
        byte_size = excluded.byte_size,
        expires_at = excluded.expires_at,
        updated_at = now()
      returning *
    `,
    [scopeType, scopeId, format, revision, relativePath, digest, buffer.length, boundedInt(maxAgeDays, 1, 365, 30)],
  );
  return { metadata: rowToCamel(result.rows[0]), content: buffer };
}

export async function invalidateRtoReportExports(reportId) {
  const result = await query(
    `
      delete from rto_report_exports
      where scope_type = 'report' and scope_id = $1
      returning storage_path
    `,
    [reportId],
  );
  await Promise.all(result.rows.map(async (row) => {
    const resolved = safeExportPath(row.storage_path);
    if (resolved) await fs.rm(resolved, { force: true }).catch(() => {});
  }));
  return { deleted: result.rowCount ?? result.rows.length };
}

export function rtoReportExportRevision(report, format) {
  const revision = Number(report?.revision ?? 1);
  return revision * 100 + (format === "pdf" ? RTO_REPORT_PDF_RENDERER_VERSION : RTO_REPORT_PAYLOAD_VERSION);
}

export async function pruneRtoReportingData({
  now = new Date(),
  dailyReportDays = 45,
  compactFactDays = 730,
} = {}) {
  const expired = await query("select id, storage_path from rto_report_exports where expires_at <= now()");
  for (const row of expired.rows) {
    const resolved = safeExportPath(row.storage_path);
    if (resolved) await fs.rm(resolved, { force: true }).catch(() => {});
  }
  const exportDelete = await query("delete from rto_report_exports where expires_at <= now()");
  const dailyCutoff = addDays(dateOnly(now), -boundedInt(dailyReportDays, 1, 3650, 45));
  const compactCutoff = addDays(dateOnly(now), -boundedInt(compactFactDays, 30, 7300, 730));
  const factorValidationTable = await query(
    "select to_regclass('public.rto_factor_validations') is not null as available",
  );
  const preserveEvidenceBackedReports = Boolean(factorValidationTable.rows[0]?.available);
  const dailyDelete = await query(
    preserveEvidenceBackedReports
      ? `
          delete from rto_report_batches b
          where b.cadence = 'daily'
            and b.period_end < $1::date
            and not exists (
              select 1
              from rto_reports r
              join rto_factor_validations v on v.report_id = r.id
              where r.batch_id = b.id
            )
        `
      : "delete from rto_report_batches where cadence = 'daily' and period_end < $1::date",
    [dailyCutoff],
  );
  const monitoredDailyDelete = await query(
    "delete from rto_monitored_reports where cadence = 'daily' and period_end < $1::date",
    [dailyCutoff],
  );
  const totalDelete = await query(
    "delete from rto_daily_report_totals where snapshot_date < $1::date",
    [compactCutoff],
  );
  const oemDelete = await query(
    "delete from rto_daily_oem_totals where snapshot_date < $1::date",
    [compactCutoff],
  );
  return {
    dailyCutoff,
    compactCutoff,
    deletedExports: exportDelete.rowCount,
    deletedDailyBatches: dailyDelete.rowCount,
    deletedMonitoredDailyReports: monitoredDailyDelete.rowCount,
    deletedTotalFacts: totalDelete.rowCount,
    deletedOemFacts: oemDelete.rowCount,
  };
}

async function loadReportInputs({ runId, period, member = null }) {
  const previous = previousReportPeriod(period);
  const trendStart = period.cadence === "daily" ? addDays(period.periodEnd, -14) : period.periodStart;
  const baselineStart = period.cadence === "monthly"
    ? previous.periodStart
    : addDays(previous.periodStart, -1);
  const loadStart = [trendStart, baselineStart].sort()[0];
  const scopeSql = member
    ? "state = $3 and rto = $4"
    : `exists (select 1 from rto_daily_run_cohort_members c where c.run_id = $3
        and c.state = rto_daily_report_totals.state and c.rto = rto_daily_report_totals.rto)`;
  const oemScopeSql = member
    ? "state = $3 and rto = $4"
    : `exists (select 1 from rto_daily_run_cohort_members c where c.run_id = $3
        and c.state = rto_daily_oem_totals.state and c.rto = rto_daily_oem_totals.rto)`;
  const scopeParams = member ? [member.state, member.rto] : [runId];
  const [cohortResult, totalResult, oemResult] = await Promise.all([
    member
      ? Promise.resolve({ rows: [{ state: member.state, rto: member.rto, cohort_rank: 1 }] })
      : query(`select state, rto, cohort_rank from rto_daily_run_cohort_members
        where run_id = $1 order by cohort_rank, state, rto`, [runId]),
    query(
      `
        select
          snapshot_date,
          target_month,
          state,
          rto,
          fuel_group,
          vehicle_category,
          report_total,
          tracked_oem_total,
          untracked_total,
          source_run_id,
          source_report_id,
          filters_confirmed,
          explicit_zero,
          scrape_status,
          quality_status,
          quality_flags,
          metric_kind,
          source,
          scraped_at
        from rto_daily_report_totals
        where snapshot_date between $1::date and $2::date
          and exists (select 1 from rto_daily_scrape_reports r
            where r.id = rto_daily_report_totals.source_report_id and ${verifiedRtoRegistrationSourceSql("r")})
          and metric_kind = '${RTO_DAILY_METRIC_KIND}'
          and ${scopeSql}
        order by state, rto, snapshot_date, fuel_group, vehicle_category
      `,
      [loadStart, period.periodEnd, ...scopeParams],
    ),
    query(
      `
        select
          snapshot_date,
          target_month,
          state,
          rto,
          fuel_group,
          vehicle_category,
          oem,
          vehicle_count,
          source_rank,
          metric_kind,
          source,
          source_run_id,
          scrape_status,
          scraped_at
        from rto_daily_oem_totals
        where snapshot_date between $1::date and $2::date
          and exists (select 1 from rto_daily_scrape_reports r
            where r.run_id = rto_daily_oem_totals.source_run_id
              and r.state = rto_daily_oem_totals.state and r.rto = rto_daily_oem_totals.rto
              and r.snapshot_date = rto_daily_oem_totals.snapshot_date
              and r.fuel_group = rto_daily_oem_totals.fuel_group
              and r.vehicle_category = rto_daily_oem_totals.vehicle_category
              and ${verifiedRtoRegistrationSourceSql("r")})
          and metric_kind = '${RTO_DAILY_METRIC_KIND}'
          and ${oemScopeSql}
        order by state, rto, snapshot_date, fuel_group, vehicle_category, oem
      `,
      [loadStart, period.periodEnd, ...scopeParams],
    ),
  ]);
  return {
    cohort: cohortResult.rows,
    totalRows: totalResult.rows,
    oemRows: oemResult.rows,
    loadStart,
  };
}

async function findReportBatch({ cadence, periodStart, periodEnd, cohortHash }) {
  const result = await query(
    `
      select *
      from rto_report_batches
      where cadence = $1 and period_start = $2::date and period_end = $3::date and cohort_hash = $4
      limit 1
    `,
    [cadence, periodStart, periodEnd, cohortHash],
  );
  return result.rows[0] ?? null;
}

async function saveGeneratedReports({
  batchId,
  reports,
  batchStatus,
  reviewCount,
  warningCount,
  lateFill,
  execute = null,
}) {
  const coverageCount = reports.filter((report) => report.currentCoverage).length;
  const payload = reports.map((report) => ({
    state: report.state,
    rto: report.rto,
    selection_rank: report.selectionRank,
    cohort_rank: report.cohortRank,
    previous_rank: report.previousRank,
    status: report.status,
    period_ev: report.periodEv,
    period_ice: report.periodIce,
    mtd_ev: report.mtdEv,
    mtd_ice: report.mtdIce,
    ev_share: report.evShare,
    summary: report.summary,
    payload: report.payload,
  }));
  const save = async (tx) => {
    if (!execute) await tx("delete from rto_reports where batch_id = $1", [batchId]);
    await tx(
      `
        insert into rto_reports (
          batch_id, state, rto, selection_rank, cohort_rank, previous_rank,
          status, period_ev, period_ice, mtd_ev, mtd_ice, ev_share, summary, payload
        )
        select
          $1,
          item.state,
          item.rto,
          item.selection_rank,
          item.cohort_rank,
          item.previous_rank,
          item.status,
          item.period_ev,
          item.period_ice,
          item.mtd_ev,
          item.mtd_ice,
          item.ev_share,
          item.summary,
          item.payload
        from jsonb_to_recordset($2::jsonb) as item(
          state text,
          rto text,
          selection_rank integer,
          cohort_rank integer,
          previous_rank integer,
          status text,
          period_ev integer,
          period_ice integer,
          mtd_ev integer,
          mtd_ice integer,
          ev_share numeric,
          summary text,
          payload jsonb
        )
        on conflict (batch_id, state, rto) do update set
          selection_rank = excluded.selection_rank, status = excluded.status,
          period_ev = excluded.period_ev, period_ice = excluded.period_ice,
          ev_share = excluded.ev_share, summary = excluded.summary, payload = excluded.payload,
          updated_at = now()
      `,
      [batchId, JSON.stringify(payload)],
    );
    const result = await tx(
      `
        update rto_report_batches
        set status = $2,
            coverage_count = $3,
            report_count = $4,
            warning_count = $5,
            review_count = $6,
            late_fill = $7,
            quality_summary = jsonb_build_object(
              'ready', $4::integer - $5::integer - $6::integer,
              'readyWithWarnings', $5::integer,
              'needsReview', $6::integer
            ),
            generated_at = now(),
            last_error = null,
            updated_at = now()
        where id = $1
        returning *
      `,
      [batchId, batchStatus, coverageCount, reports.length, warningCount, reviewCount, lateFill],
    );
    return normalizeBatch(result.rows[0]);
  };
  return execute ? save(execute) : transaction(save);
}

async function loadRun(runId) {
  const result = await query(
    `
      select *
      from rto_daily_collection_runs
      where id = $1
      limit 1
    `,
    [runId],
  );
  return result.rows[0] ?? null;
}

async function loadLatestCohortRun() {
  const result = await query(
    `
      select r.*
      from rto_daily_collection_runs r
      where exists (
        select 1 from rto_daily_run_cohort_members c where c.run_id = r.id
      )
        and r.snapshot_date <= (now() at time zone 'Asia/Kolkata')::date
      order by r.snapshot_date desc nulls last, r.id desc
      limit 1
    `,
  );
  return result.rows[0] ?? null;
}

function buildSeriesIndex(rows, keyForRow, valueField) {
  const index = new Map();
  for (const row of rows) {
    const memberKey = rtoKey(row);
    if (!index.has(memberKey)) index.set(memberKey, new Map());
    const metricKey = keyForRow(row);
    const member = index.get(memberKey);
    if (!member.has(metricKey)) member.set(metricKey, new Map());
    member.get(metricKey).set(row.snapshotDate, {
      value: finiteOrNull(row[valueField]),
      row,
    });
  }
  return index;
}

function metricTotalsForPeriod(index, member, period) {
  const ev = sumNullable(["2W", "3W", "4W"].map((category) =>
    metricValue(index, member, "EV", category, period)));
  const ice = sumNullable(["2W", "3W", "4W"].map((category) =>
    metricValue(index, member, "ICE", category, period)));
  return { ev, ice, total: sumNullable([ev, ice]) };
}

function metricTotalsAtDate(index, member, date) {
  const ev = sumNullable(["2W", "3W", "4W"].map((category) =>
    metricValueAtDate(index, member, "EV", category, date)));
  const ice = sumNullable(["2W", "3W", "4W"].map((category) =>
    metricValueAtDate(index, member, "ICE", category, date)));
  return { ev, ice, total: sumNullable([ev, ice]) };
}

function metricValue(index, member, fuelGroup, vehicleCategory, period) {
  const series = index.get(rtoKey(member))?.get(comboKey(fuelGroup, vehicleCategory));
  return stockMovementForSeries(series, period);
}

function metricValueAtDate(index, member, fuelGroup, vehicleCategory, date) {
  const series = index.get(rtoKey(member))?.get(comboKey(fuelGroup, vehicleCategory));
  return finiteOrNull(series?.get(date)?.value);
}

function buildOemMetric({ index, member, oem, period, untracked = false }) {
  const baselineDate = addDays(period.periodStart, -1);
  const categories = ["2W", "3W", "4W"].map((vehicleCategory) => {
    const ev = oemMetricValue(index, member, "EV", vehicleCategory, oem, period, untracked);
    const ice = oemMetricValue(index, member, "ICE", vehicleCategory, oem, period, untracked);
    const previousEv = oemMetricValueAtDate(index, member, "EV", vehicleCategory, oem, baselineDate, untracked);
    const previousIce = oemMetricValueAtDate(index, member, "ICE", vehicleCategory, oem, baselineDate, untracked);
    const stockEv = oemMetricValueAtDate(index, member, "EV", vehicleCategory, oem, period.periodEnd, untracked);
    const stockIce = oemMetricValueAtDate(index, member, "ICE", vehicleCategory, oem, period.periodEnd, untracked);
    const periodTotal = sumNullable([ev, ice]);
    const stockTotal = sumNullable([stockEv, stockIce]);
    const previousTotal = sumNullable([previousEv, previousIce]);
    return {
      vehicleCategory,
      period: { ev, ice, total: periodTotal },
      previousPeriod: { ev: previousEv, ice: previousIce, total: previousTotal },
      stock: { ev: stockEv, ice: stockIce, total: stockTotal },
      change: {
        ev: comparison(stockEv, previousEv),
        ice: comparison(stockIce, previousIce),
        total: comparison(stockTotal, previousTotal),
      },
      rank: untracked ? { ev: null, ice: null } : {
        ev: oemRankAtDate(index, member, "EV", vehicleCategory, oem, period.periodEnd),
        ice: oemRankAtDate(index, member, "ICE", vehicleCategory, oem, period.periodEnd),
      },
      previousRank: untracked ? { ev: null, ice: null } : {
        ev: oemRankAtDate(index, member, "EV", vehicleCategory, oem, baselineDate),
        ice: oemRankAtDate(index, member, "ICE", vehicleCategory, oem, baselineDate),
      },
    };
  });
  const periodEv = sumNullable(categories.map((row) => row.period.ev));
  const periodIce = sumNullable(categories.map((row) => row.period.ice));
  const previousEv = sumNullable(categories.map((row) => row.previousPeriod.ev));
  const previousIce = sumNullable(categories.map((row) => row.previousPeriod.ice));
  const stockEv = sumNullable(categories.map((row) => row.stock.ev));
  const stockIce = sumNullable(categories.map((row) => row.stock.ice));
  const periodTotal = sumNullable([periodEv, periodIce]);
  const previousTotal = sumNullable([previousEv, previousIce]);
  const hasData = categories.some((row) =>
    [row.period.ev, row.period.ice, row.stock.ev, row.stock.ice].some((value) => value !== null));
  return {
    oem,
    hasData,
    period: { ev: periodEv, ice: periodIce, total: periodTotal },
    previousPeriod: { ev: previousEv, ice: previousIce, total: previousTotal },
    stock: { ev: stockEv, ice: stockIce, total: sumNullable([stockEv, stockIce]) },
    change: {
      ev: comparison(stockEv, previousEv),
      ice: comparison(stockIce, previousIce),
      total: comparison(sumNullable([stockEv, stockIce]), previousTotal),
    },
    categories,
  };
}

function oemMetricValue(index, member, fuelGroup, vehicleCategory, oem, period, untracked) {
  const key = untracked
    ? comboKey(fuelGroup, vehicleCategory)
    : oemComboKey(fuelGroup, vehicleCategory, oem);
  const series = index.get(rtoKey(member))?.get(key);
  return series ? stockMovementForSeries(series, period) : null;
}

function oemMetricValueAtDate(index, member, fuelGroup, vehicleCategory, oem, date, untracked) {
  const key = untracked
    ? comboKey(fuelGroup, vehicleCategory)
    : oemComboKey(fuelGroup, vehicleCategory, oem);
  const series = index.get(rtoKey(member))?.get(key);
  return finiteOrNull(series?.get(date)?.value);
}

function oemRankAtDate(index, member, fuelGroup, vehicleCategory, oem, date) {
  const series = index.get(rtoKey(member))?.get(oemComboKey(fuelGroup, vehicleCategory, oem));
  const rank = series?.get(date)?.row?.sourceRank;
  return Number.isInteger(Number(rank)) ? Number(rank) : null;
}

function stockMovementForSeries(series, period) {
  if (!(series instanceof Map)) return null;
  const current = finiteOrNull(series.get(period.periodEnd)?.value);
  const baseline = finiteOrNull(series.get(addDays(period.periodStart, -1))?.value);
  if (current === null || baseline === null) return null;
  return current - baseline;
}

function assignRanks(reports, valueField, rankField) {
  const ranked = reports
    .filter((report) => Number.isFinite(report[valueField]))
    .sort((a, b) =>
      b[valueField] - a[valueField] ||
      compareRto(a, b));
  ranked.forEach((report, index) => {
    report[rankField] = index + 1;
  });
}

function deterministicSummary(report, period) {
  const metric = "active EV stock";
  const rank = report.cohortRank ? `ranked #${report.cohortRank} for ${metric}` : "has no comparable cohort rank";
  const ev = formatNumber(report.periodEv);
  const ice = formatNumber(report.periodIce);
  const shareText = report.evShare === null ? "EV stock share is unavailable" : `EV stock share was ${formatPercent(report.evShare)}`;
  if (
    period.cadence === "daily" &&
    (report.periodEv === null || report.periodIce === null) &&
    (Number.isFinite(report.mtdEv) || Number.isFinite(report.mtdIce))
  ) {
    const stockEv = formatNumber(report.mtdEv);
    const stockIce = formatNumber(report.mtdIce);
    return `${report.rto} has unavailable ${period.cadence} net stock movement because the comparison boundary is incomplete. Current active stock is ${stockEv} EV and ${stockIce} ICE vehicles, and the RTO ${rank}.`;
  }
  return `${report.rto} recorded net ${period.cadence} stock movement of ${ev} EV and ${ice} ICE vehicles for ${periodLabel(period)}. ${shareText} and the RTO ${rank}.`;
}

function reportStatus({ needsReview, hasWarnings }) {
  if (needsReview) return "needs_review";
  if (hasWarnings) return "ready_with_warnings";
  return "ready";
}

export function presentRtoPeriodPayload(payload) {
  if(!payload?.coverage)return payload;
  const proof=prepareRtoPeriodEvidence(payload);
  const absent=()=>({ev:null,ice:null,total:null});
  const coverage=proof?{verifiedDays:proof.verifiedDays,expectedDays:proof.expectedDays,missingDates:proof.rows.filter(row=>row.status==="unavailable").map(row=>row.date)}
    :{verifiedDays:0,expectedDays:null,missingDates:[]};
  const full=Boolean(proof?.official||proof?.complete);
  const totals=full?proof.values:absent(),subtotal=proof?.subtotal??absent();
  const warnings=Array.isArray(payload.quality?.warnings)?payload.quality.warnings.filter(w=>typeof w==="string"):[];
  if(payload.source?.validationContract!==PERIOD_REGISTRATION_CONTRACT)warnings.push("The saved period source contract is not verified; registration figures are withheld.");
  if(!proof?.declaredMatches)warnings.push("Saved daily coverage or subtotal does not reconcile. Only verified matching daily rows are shown.");
  if(!full)warnings.push("The full period total is unavailable; missing days are not zero.");
  if(payload.source?.fullMonthSource==="official_vahan"&&!proof?.official)warnings.push("The previous official monthly total lacks reconciled source-receipt evidence and is withheld.");
  const status=payload.status==="needs_review"||!proof||!full&&(!proof.declaredMatches||proof.verifiedDays===0)?"needs_review":payload.status==="ready_with_warnings"||warnings.length?"ready_with_warnings":"ready";
  const source={...(payload.source??{}),coverage,registrationFlowAvailable:full};
  if(payload.cadence==="monthly"){
    source.fullMonthSource=proof?.official?"official_vahan":proof?.complete?"daily_rollup":null;
    if(!proof?.official){delete source.fullMonthObservedAt;delete source.fullMonthReceiptKind;}
  }
  const summary=proof?.official?`${formatNumber(totals.total)} full-month registrations reconciled from six saved VAHAN source scopes. ${coverage.verifiedDays} of ${coverage.expectedDays} Daily days verified.`
    :proof?.complete?`${formatNumber(totals.total)} registrations across all ${coverage.expectedDays} verified days.`
    :subtotal.total!==null?`Verified subtotal of ${formatNumber(subtotal.total)} registrations across ${coverage.verifiedDays} of ${coverage.expectedDays} days.`
    :"No verified registration subtotal for this saved period.";
  const output={...payload,coverage,status,summary,metrics:{...(payload.metrics??{}),period:totals,subtotal},
    trend:proof?.rows??[],source,quality:{...(payload.quality??{}),warnings:[...new Set(warnings)]}};
  if(!proof?.official||!validMonthlyEvChange(payload.evCategoryChange,totals.ev,payload.period?.end?.slice(0,7)))delete output.evCategoryChange;
  return output;
}

function periodRegistrationShare(totals) {
  return Number.isSafeInteger(totals?.ev)&&Number.isSafeInteger(totals?.ice)&&totals.ev>=0&&totals.ice>=0&&Number.isSafeInteger(totals.total)&&totals.total===totals.ev+totals.ice?share(totals.ev,totals.total):null;
}

function presentRtoPeriodReport(report) {
  if(!report.payload?.coverage)return report;
  const payload=presentRtoPeriodPayload(report.payload),totals=payload.metrics.period;
  return {...report,payload,status:payload.status,summary:payload.summary,source:payload.source,
    periodEv:totals.ev,periodIce:totals.ice,evShare:periodRegistrationShare(totals)};
}

function reportCsvRows(report) {
  report = presentDailyRegistrationReport(report ?? {});
  const payload = presentRtoPeriodPayload(report?.payload ?? {});
  if (payload.coverage) {
    const { period, subtotal } = payload.metrics;
    return [
      ["cadence", "period_start", "period_end", "state", "rto", "status", "verified_days", "expected_days", "missing_dates",
        "ev_registrations", "ice_registrations", "total_registrations", "verified_ev_subtotal", "verified_ice_subtotal", "verified_total_subtotal",
        ...(payload.cadence === "monthly" ? ["full_month_source", "full_month_observed_at", "ev_share_percent", "full_month_receipt_kind"] : [])],
      [payload.cadence, payload.period.start, payload.period.end, payload.rto.state, payload.rto.name, payload.status,
        payload.coverage.verifiedDays, payload.coverage.expectedDays, payload.coverage.missingDates.join(" "),
        period.ev, period.ice, period.total, subtotal.ev, subtotal.ice, subtotal.total,
        ...(payload.cadence === "monthly" ? [payload.source?.fullMonthSource ?? (Number.isFinite(period.total) ? "daily_rollup" : null),
          payload.source?.fullMonthObservedAt ?? null, periodRegistrationShare(period),payload.source?.fullMonthReceiptKind??null] : [])],
    ];
  }
  if ((report.cadence ?? payload.cadence) === "daily") {
    const daily = payload.dailyRegistration;
    const metricRows = ["previousDayRegistrations","evRegistrations","iceRegistrations","evShare","rank"].map(name => [
        "daily",daily[name].date,daily.timezone,report.state ?? payload.rto?.state,report.rto ?? payload.rto?.name,
        name,daily[name].value,daily[name].status,daily[name].reason,
      ]);
    for (const name of ["ev", "ice", "total"]) metricRows.push([
      "daily", daily.date, daily.timezone, report.state ?? payload.rto?.state, report.rto ?? payload.rto?.name,
      `sourceMonthToDate.${name}`, daily.sourceMonthToDate?.[name] ?? null, Number.isSafeInteger(daily.sourceMonthToDate?.[name])&&daily.sourceMonthToDate[name]>=0?"source_observation":"unavailable", null,
    ]);
    return [["cadence","date","timezone","state","rto","metric","value","status","reason"], ...metricRows];
  }
  const header = [
    "cadence",
    "period_start",
    "period_end",
    "state",
    "rto",
    "status",
    "cohort_rank",
    "oem",
    "vehicle_category",
    "ev_net_movement",
    "ice_net_movement",
    "total_net_movement",
    "ev_stock",
    "ice_stock",
    "baseline_stock",
    "net_change",
    "net_change_percent",
  ];
  const base = [
    report.cadence ?? payload.cadence,
    report.periodStart ?? payload.period?.start,
    report.periodEnd ?? payload.period?.end,
    report.state ?? payload.rto?.state,
    report.rto ?? payload.rto?.name,
    report.status ?? payload.status,
    report.cohortRank ?? payload.rto?.cohortRank,
  ];
  const rows = [header];
  for (const oem of payload.oems ?? []) {
    if (oem.oem === "Other / untracked") continue;
    const categories = oem.categories?.length ? oem.categories : [{
      vehicleCategory: "ALL",
      period: oem.period,
      previousPeriod: oem.previousPeriod,
      stock: oem.stock,
    }];
    for (const category of categories) {
      rows.push([
        ...base,
        oem.oem,
        category.vehicleCategory,
        category.period?.ev,
        category.period?.ice,
        category.period?.total,
        category.stock?.ev,
        category.stock?.ice,
        category.previousPeriod?.total,
        category.period?.total,
        category.change?.total?.percent,
      ]);
    }
  }
  return rows;
}

function renderTrendSvg(rows) {
  const visible=prepareRtoTrend(rows);
  if (!visible.some(row=>Number.isFinite(row.ev)||Number.isFinite(row.ice))) return `<p>Not enough comparable daily observations are available.</p>`;
  const width = 860;
  const height = 260;
  const pad = { top: 22, right: 28, bottom: 42, left: 64 };
  const chartWidth = width - pad.left - pad.right;
  const chartHeight = height - pad.top - pad.bottom;
  const values = visible.flatMap((row) => [row.ev, row.ice]).filter(Number.isFinite);
  const min = Math.min(0, ...values);
  const max = Math.max(1, ...values);
  const tickStep = Math.max(1, Math.ceil((max - min) / 4));
  const yMax = Math.max(tickStep, Math.ceil(max / tickStep) * tickStep);
  const yMin = Math.min(0, Math.floor(min / tickStep) * tickStep);
  const yRange = yMax - yMin || 1;
  const y = (value) => pad.top + (1 - ((value - yMin) / yRange)) * chartHeight;
  const x = (index) => pad.left + (index / Math.max(1, visible.length - 1)) * chartWidth;
  const points = field=>rtoTrendSegments(visible,field,x,y);
  const pointNodes = (field) => visible
    .map((row, index) => Number.isFinite(row[field])
      ? `<circle class="trend-point ${field}" cx="${x(index).toFixed(1)}" cy="${y(row[field]).toFixed(1)}" r="4"><title>${escapeHtml(shortDate(row.date))}: ${field.toUpperCase()} ${formatNumber(row[field])}</title></circle>`
      : "")
    .join("");
  const yTicks = [];
  for (let value = yMin; value <= yMax; value += tickStep) {
    yTicks.push(`<line class="trend-grid" x1="${pad.left}" x2="${width - pad.right}" y1="${y(value).toFixed(1)}" y2="${y(value).toFixed(1)}"></line><text class="trend-y-label" x="${pad.left - 10}" y="${(y(value) + 4).toFixed(1)}" text-anchor="end">${escapeHtml(formatNumber(value))}</text>`);
  }
  const xLabelIndexes = visible.length <= 10
    ? visible.map((_, index) => index)
    : [...new Set([0, Math.floor((visible.length - 1) / 2), visible.length - 1])];
  const xLabels = xLabelIndexes
    .map((index) => `<text class="trend-x-label" x="${x(index).toFixed(1)}" y="${height - 10}" text-anchor="middle">${escapeHtml(shortDate(visible[index].date))}</text>`)
    .join("");
  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Daily EV and ICE active-stock trend">
    <rect class="trend-chart-bg" x="${pad.left}" y="${pad.top}" width="${chartWidth}" height="${chartHeight}" rx="8"></rect>
    ${yTicks.join("")}
    <line class="trend-axis" x1="${pad.left}" x2="${pad.left}" y1="${pad.top}" y2="${pad.top + chartHeight}"></line>
    <line class="trend-axis" x1="${pad.left}" x2="${width - pad.right}" y1="${pad.top + chartHeight}" y2="${pad.top + chartHeight}"></line>
    <path class="trend-ev" d="${points("ev")}"></path>
    <path class="trend-ice" d="${points("ice")}"></path>
    ${pointNodes("ev")}
    ${pointNodes("ice")}
    ${xLabels}
  </svg>${visible.some(row=>!Number.isFinite(row.ev)||!Number.isFinite(row.ice))?"<p>Gaps indicate unavailable saved evidence, not zero.</p>":""}`;
}

function metricHtml(label, value, note = "") {
  const display = typeof value === "string" ? value : formatNumber(value);
  return `<article class="metric"><span>${escapeHtml(label)}</span><strong>${escapeHtml(display)}</strong>${note ? `<small>${escapeHtml(note)}</small>` : ""}</article>`;
}

function oemCategoryRows(oems = []) {
  return ["2W", "3W", "4W"].flatMap((vehicleCategory) =>
    oems.flatMap((source) => {
      if (source?.oem === "Other / untracked") return [];
      const category = source?.categories?.find((row) => row.vehicleCategory === vehicleCategory);
      if (!category || ![category.stock?.ev, category.stock?.ice, category.previousPeriod?.ev, category.previousPeriod?.ice].some(Number.isFinite)) return [];
      return [{ oem: source.oem, vehicleCategory, ...category }];
    }));
}

function normalizeCohortMember(row = {}) {
  return {
    state: String(row.state ?? ""),
    rto: String(row.rto ?? ""),
    selectionRank: Number(row.selectionRank ?? row.cohort_rank ?? 0),
  };
}

function normalizeTotalRow(row = {}) {
  const camel = rowToCamel(row);
  return {
    ...camel,
    snapshotDate: dateOnly(camel.snapshotDate),
    reportTotal: strictRegistrationCount(camel.reportTotal),
    trackedOemTotal: finiteOrNull(camel.trackedOemTotal),
    untrackedTotal: finiteOrNull(camel.untrackedTotal),
    qualityFlags: camel.qualityFlags ?? {},
  };
}

function normalizeOemRow(row = {}) {
  const camel = rowToCamel(row);
  return {
    ...camel,
    snapshotDate: dateOnly(camel.snapshotDate),
    vehicleCount: finiteOrNull(camel.vehicleCount),
  };
}

function normalizeRun(row = {}) {
  const run = rowToCamel(row);
  return {
    ...run,
    id: Number(run.id),
    snapshotDate: dateOnly(run.snapshotDate),
    totalRtos: Number(run.totalRtos ?? 0),
    succeededRtos: Number(run.succeededRtos ?? 0),
    failedRtos: Number(run.failedRtos ?? 0),
    reportCohortSize: Number(run.reportCohortSize ?? 0),
  };
}

function normalizeBatch(row = {}) {
  const batch = rowToCamel(row);
  const verified = batch.verifiedReportCount === undefined ? null : Number(batch.verifiedReportCount);
  return {
    ...batch,
    id: Number(batch.id),
    sourceRunId: batch.sourceRunId === null ? null : Number(batch.sourceRunId),
    periodStart: dateOnly(batch.periodStart),
    periodEnd: dateOnly(batch.periodEnd),
    sourceSnapshotDate: dateOnly(batch.sourceSnapshotDate),
    cohortSize: Number(batch.cohortSize ?? 0),
    revision: Number(batch.revision ?? 1),
    status: verified !== null && verified < Number(batch.reportCount) ? "needs_review" : batch.status,
    coverageCount: verified === null ? Number(batch.coverageCount ?? 0) : Math.min(verified, Number(batch.coverageCount ?? 0)),
    reportCount: Number(batch.reportCount ?? 0),
    warningCount: Number(batch.runtimeWarningCount ?? batch.warningCount ?? 0),
    reviewCount: Number(batch.runtimeReviewCount ?? batch.reviewCount ?? 0),
  };
}

function normalizeReportSummary(row = {}) {
  const report = rowToCamel(row);
  const periodPayload=report.periodPayload;delete report.periodPayload;
  const normalized=quarantineUnverifiedRtoReport({
    ...report,...(periodPayload?{payload:periodPayload}:{}),
    periodEnd: dateOnly(report.periodEnd),
    id: Number(report.id),
    batchId: Number(report.batchId),
    ...(report.cohortSize==null?{}:{cohortSize:Number(report.cohortSize)}),
    selectionRank: Number(report.selectionRank),
    cohortRank: report.cohortRank === null ? null : Number(report.cohortRank),
    previousRank: report.previousRank === null ? null : Number(report.previousRank),
    periodEv: finiteOrNull(report.periodEv),
    periodIce: finiteOrNull(report.periodIce),
    mtdEv: finiteOrNull(report.mtdEv),
    mtdIce: finiteOrNull(report.mtdIce),
    evShare: finiteOrNull(report.evShare),
  });
  if(periodPayload?.coverage){
    const checked=presentRtoPeriodReport({...normalized,payload:periodPayload});
    delete checked.payload;
    return checked;
  }
  if(periodPayload&&report.cadence==="daily"){delete normalized.payload;delete normalized.dailyRegistration;}
  return normalized;
}

// Read-time quarantine: retain the stored historical evidence untouched, but do
// not publish old unverified numbers or reuse them as comparison baselines.
export function quarantineUnverifiedRtoReport(report) {
  if ((report.cadence ?? report.payload?.cadence) === "daily") return presentDailyRegistrationReport(report);
  if (["public-stock-v2", PERIOD_REGISTRATION_CONTRACT].includes(report.payload?.source?.validationContract ?? report.validationContract)) return report;
  const summary = "Historical collection is unverified and excluded from reporting. A new source-verified baseline is required; these figures are not daily registrations.";
  const payload = report.payload ?? {};
  return { ...report, status: "needs_review", summary, cohortRank: null, previousRank: null,
    periodEv: null, periodIce: null, mtdEv: null, mtdIce: null, evShare: null,
    payload: { ...payload, status: "needs_review", summary,
      rto: { ...payload.rto, cohortRank: null, previousRank: null },
      metrics: {}, categories: [], oems: [], trend: [], explanations: [],
      quality: { currentCoverage: false, warnings: [summary], sourceFlags: ["unverified_source_contract"] },
      source: { validationContract: null, registrationFlowAvailable: false, limitation: summary },
    },
  };
}

function normalizeFullReport(row = {}) {
  const report = normalizeReportSummary(row);
  report.cadence = row.cadence;
  report.periodStart = dateOnly(row.period_start);
  report.periodEnd = dateOnly(row.period_end);
  report.sourceSnapshotDate = dateOnly(row.source_snapshot_date);
  report.sourceRunId = row.source_run_id === null ? null : Number(row.source_run_id);
  report.cohortHash = row.cohort_hash;
  report.cohortSize = Number(row.cohort_size ?? 0);
  report.revision = Number(row.revision ?? 1);
  report.batchStatus = row.batch_status ?? null;
  report.sourceChecksum = row.source_checksum ?? null;
  report.payload = row.payload ?? {};
  return presentRtoPeriodReport(quarantineUnverifiedRtoReport(report));
}

function renderRtoExplanationHtml(explanation = {}) {
  const title =
    explanation.finalHeading ?? explanation.heading ?? explanation.headline ?? explanation.title ?? "Possible driver";
  const body =
    explanation.finalBody ?? explanation.body ?? explanation.narrative ?? explanation.summary ?? "";
  const status =
    explanation.validationStatus ??
    explanation.validationDecisionStatus ??
    explanation.decisionStatus ??
    explanation.evidenceStatus ??
    explanation.reviewStatus ??
    explanation.status ??
    "reviewed";
  const limitations = Array.isArray(explanation.limitations) ? explanation.limitations : [];
  const sources = Array.isArray(explanation.citations)
    ? explanation.citations
    : Array.isArray(explanation.sources)
    ? explanation.sources
    : Array.isArray(explanation.documents)
      ? explanation.documents
      : [];
  return `
    <article class="context-card">
      <span class="context-label">${escapeHtml(String(status).replaceAll("_", " "))}</span>
      <h3>${escapeHtml(title)}</h3>
      <p>${escapeHtml(body)}</p>
      ${limitations.length ? `<p class="context-caveat">${limitations.map((item) => escapeHtml(item)).join(" ")}</p>` : ""}
      ${sources.length ? `<ul class="context-sources">${sources.map((source) => {
        const document = source.document ?? source;
        const href = safeHttpUrl(document.url ?? document.sourceUrl ?? document.canonicalUrl);
        const label =
          source.citationLabel ??
          document.title ??
          document.source?.publisher ??
          document.publisher ??
          `Source ${document.id ?? source.documentId ?? ""}`.trim();
        return href
          ? `<li><a href="${escapeHtml(href)}" rel="noopener noreferrer">${escapeHtml(label)}</a></li>`
          : `<li>${escapeHtml(label)}</li>`;
      }).join("")}</ul>` : ""}
    </article>
  `;
}

function safeHttpUrl(value) {
  try {
    const url = new URL(String(value ?? ""));
    return ["http:", "https:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

function rowToCamel(row = {}) {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [
    key.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase()),
    value,
  ]));
}

function comboKey(fuelGroup, vehicleCategory) {
  return `${fuelGroup}|${vehicleCategory}`;
}

function oemComboKey(fuelGroup, vehicleCategory, oem) {
  return `${fuelGroup}|${vehicleCategory}|${oem}`;
}

function rtoKey(row) {
  return `${row.state}|${row.rto}`;
}

function compareRto(a, b) {
  return a.state.localeCompare(b.state) || a.rto.localeCompare(b.rto);
}

function comparison(current, previous) {
  const currentValue = finiteOrNull(current);
  const previousValue = finiteOrNull(previous);
  if (currentValue === null || previousValue === null) return { absolute: null, percent: null };
  const absolute = currentValue - previousValue;
  const percent = previousValue === 0 ? null : (absolute / Math.abs(previousValue)) * 100;
  return { absolute, percent };
}

function sumNullable(values) {
  if (!values.length || values.some((value) => !Number.isFinite(value))) return null;
  return values.reduce((total, value) => total + value, 0);
}

function nonNegative(value) {
  const normalized = finiteOrNull(value);
  return normalized === null || normalized < 0 ? null : normalized;
}

function nonNegativeMetrics(metrics) {
  const ev = nonNegative(metrics?.ev);
  const ice = nonNegative(metrics?.ice);
  return { ev, ice, total: sumNullable([ev, ice]) };
}

function share(part, total) {
  return Number.isFinite(part) && Number.isFinite(total) && total > 0 ? (part / total) * 100 : null;
}

function finiteOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function numberForSort(value) {
  return Number.isFinite(value) ? value : Number.NEGATIVE_INFINITY;
}

function unique(values) {
  return [...new Set(values)];
}

function checksum(value) {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function csvCell(value) {
  if (value === null || value === undefined) return "";
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function safeExportPath(relativePath) {
  const normalized = String(relativePath ?? "").replaceAll("\\", "/").replace(/^\/+/, "");
  const resolved = path.resolve(EXPORT_ROOT, normalized);
  return resolved === EXPORT_ROOT || resolved.startsWith(`${EXPORT_ROOT}${path.sep}`) ? resolved : null;
}

function periodLabel(period) {
  if (period.cadence === "daily") return humanDate(period.periodEnd);
  if (period.cadence === "weekly") return `${humanDate(period.periodStart)} to ${humanDate(period.periodEnd)}`;
  return new Intl.DateTimeFormat("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(parseDate(period.periodEnd));
}

function statusLabel(status) {
  if (status === "ready_with_warnings") return "Ready with warnings";
  if (status === "needs_review") return "Needs review";
  return capitalize(status ?? "unknown");
}

function capitalize(value) {
  const text = String(value ?? "");
  return text ? `${text[0].toUpperCase()}${text.slice(1)}` : text;
}

function formatNumber(value) {
  if (value === null || value === undefined || value === "") return "N/A";
  return Number.isFinite(Number(value)) ? new Intl.NumberFormat("en-IN").format(Number(value)) : "N/A";
}

function formatSigned(value) {
  const number = finiteOrNull(value);
  if (number === null) return "N/A";
  return `${number > 0 ? "+" : ""}${new Intl.NumberFormat("en-IN").format(number)}`;
}

function formatPercent(value) {
  const number = finiteOrNull(value);
  return number === null ? "N/A" : `${number.toFixed(1)}%`;
}

function humanDate(value) {
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(parseDate(value));
}

function shortDate(value) {
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(parseDate(value));
}

function humanDateTime(value) {
  if (!value) return "unknown";
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Calcutta",
  }).format(new Date(value));
}

function dateRange(start, end) {
  const rows = [];
  for (let date = start; date <= end; date = addDays(date, 1)) rows.push(date);
  return rows;
}

function isMonthEnd(value) {
  return addDays(value, 1).slice(0, 7) !== value.slice(0, 7);
}

function monthEndFor(value) {
  const date = parseDate(`${value.slice(0, 7)}-01`);
  date.setUTCMonth(date.getUTCMonth() + 1);
  date.setUTCDate(0);
  return date.toISOString().slice(0, 10);
}

function dayOfWeek(value) {
  return parseDate(value).getUTCDay();
}

function addDays(value, days) {
  const date = parseDate(value);
  date.setUTCDate(date.getUTCDate() + Number(days));
  return date.toISOString().slice(0, 10);
}

function parseDate(value) {
  const date = new Date(`${dateOnly(value)}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) throw new Error(`Invalid date: ${value}`);
  return date;
}

function dateOnly(value) {
  if (!value) return null;
  if (typeof value === "string") return value.slice(0, 10);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Calcutta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(value));
  const part = (type) => parts.find((item) => item.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function boundedInt(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(number)));
}

function inputError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
