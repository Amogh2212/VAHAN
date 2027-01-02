import assert from "node:assert/strict";
import { RTO_DAILY_FUEL_FILTERS,RTO_DAILY_CATEGORY_FILTERS } from "../lib/rto-registration-scopes.mjs";
import { closePool, query } from "../lib/db.mjs";
import {
  getRtoReport,
  getRtoReportReadiness,
  listRtoReportsForBatch,
  listRtoReportBatches,
  reconcileRtoRegistrationPeriods,
  renderRtoReportBatchCsv,
  reconcileRtoReportsForRun,
} from "../lib/rto-reports.mjs";

const FIXTURE_STATE = "__CODEX_RTO_REGISTRATION_REPORT_INTEGRATION__";
const FIXTURE_RTO_PREFIX = "__REGISTRATION_REPORT_RTO_";
const COHORT_HASH = "integration-rto-registration-report-cohort-v1";
const CURRENT_DATE = "2025-08-31";
const PREVIOUS_DATE = "2025-08-30";
const TARGET_MONTH = "2025-08";
const METRIC_KIND = "registration_month_to_date";
const SOURCE = "vahan-public-dashboard";
const SOURCE_CONTRACT = "public-registration-mtd-v1";
const OEM_REASON = "The Public Dashboard maker chart does not expose an exact target-month contract.";

let previousRunId = null;
let currentRunId = null;

try {
  assertLocalDatabase();
  await cleanupFixture();
  await seedConfigs();
  previousRunId = await seedRun(PREVIOUS_DATE, null, 0);
  currentRunId = await seedRun(CURRENT_DATE, COHORT_HASH, 100);
  await seedJobs(previousRunId, PREVIOUS_DATE);
  await seedJobs(currentRunId, CURRENT_DATE);
  await seedScrapeReports(previousRunId, PREVIOUS_DATE, 0);
  await seedScrapeReports(currentRunId, CURRENT_DATE, 10);
  await freezeCurrentCohort();

  const baselineReadiness = await getRtoReportReadiness({ runId: currentRunId });
  assert.equal(baselineReadiness.collectionEligible, true);
  assert.equal(baselineReadiness.cohortSize, 100);
  assert.equal(baselineReadiness.completeRtos, 100);
  assert.equal(baselineReadiness.oemContractRtos, 0);
  assert.equal(baselineReadiness.gates.oemSourceContractValidity.passed, false);
  assert.equal(baselineReadiness.comparisonEligibleRtos, 0);
  assert.equal(baselineReadiness.dailyRegistrationEligible, false);
  assert.equal(baselineReadiness.gates.dailyReportUsability.passed, false);

  await seedRegistrationObservations(previousRunId);
  await seedRegistrationObservations(currentRunId);

  const readiness = await getRtoReportReadiness({ runId: currentRunId });
  assert.equal(readiness.collectionEligible, true);
  assert.equal(readiness.dailyRegistrationEligible, true);
  assert.equal(readiness.expectedRtos, 100);
  assert.equal(readiness.expectedOems, 5);
  assert.equal(readiness.expectedOemRowsPerRto, 30);
  assert.equal(readiness.cohortSize, 100);
  assert.equal(readiness.completeRtos, 100);
  assert.equal(readiness.comparisonEligibleRtos, 100);
  assert.equal(readiness.previousDayEligibleRtos, 0);
  assert.equal(readiness.oemContractRtos, 0);
  assert.equal(readiness.gates.collectionCompletion.passed, true);
  assert.equal(readiness.gates.cohortCoverage.passed, true);
  assert.equal(readiness.gates.sixScopesPerRto.passed, true);
  assert.equal(readiness.gates.registrationSourceValidity.passed, true);
  assert.equal(readiness.gates.oemSourceContractValidity.passed, false);
  assert.equal(readiness.gates.comparisonEligibility.passed, true);
  assert.equal(readiness.gates.dailyReportUsability.passed, true);

  const first = await reconcileRtoReportsForRun({
    runId: currentRunId,
    includeAvailableHistory: true,
    historyFrom: PREVIOUS_DATE,
  });
  assert.equal(first.materialized.totals, 1_200);
  assert.equal(first.materialized.oems, 0, "unverified maker evidence must not materialize OEM rows");
  assert.deepEqual(
    first.batches.map((entry) => entry.batch.cadence),
    ["daily"],
    "a registration observation run must publish only the Daily registration cadence",
  );
  assert.ok(first.batches.every((entry) => entry.generated));
  assert.ok(first.batches.every((entry) => entry.batch.reportCount === 100));

  const dailyBatch = first.batches.find((entry) => entry.batch.cadence === "daily").batch;
  const summaries = await listRtoReportsForBatch(dailyBatch.id, { limit: 100 });
  assert.equal(summaries.length, 100);
  assert.ok(summaries.every(row=>row.periodEv===30&&row.periodIce===30),"Daily list must preserve verified changes shown in the detail");

  const report = await getRtoReport(summaries[0].id);
  assert.equal(report.periodEv, 30);
  assert.equal(report.periodIce, 30);
  assert.equal(report.payload.dailyRegistration.previousDayRegistrations.value, null);
  assert.equal(report.payload.metrics.sourceMonthToDate.ev, 230 + Number(report.selectionRank) * 3);
  assert.equal(report.payload.metrics.activeStock.ev, null);
  assert.equal(report.payload.categories.length, 3);
  assert.deepEqual(report.payload.oems, []);
  assert.equal(report.payload.oemEvidence.status, "unavailable");
  assert.match(report.payload.oemEvidence.reason, /target-month contract/i);
  assert.equal(report.payload.source.metricKind, METRIC_KIND);
  assert.equal(report.payload.source.requestHashes.length, 6);
  assert.equal(report.payload.source.responseHashes.length, 6);
  // Deliberately corrupt only a disposable report row, not its source ledger.
  const savedDaily=(await query("select payload,period_ev from rto_reports where id=$1",[report.id])).rows[0];
  await query("update rto_reports set period_ev=999999 where id=$1",[report.id]);
  assert.equal((await listRtoReportsForBatch(dailyBatch.id)).find(row=>row.id===report.id).periodEv,30,
    "the list derives the displayed value from the same checked report payload");
  await query("update rto_reports set payload=jsonb_set(payload,'{dailyRegistration,comparisonScopes,0,prior}','999999'::jsonb) where id=$1",[report.id]);
  const invalidDaily=await getRtoReport(report.id);
  assert.equal(invalidDaily.periodEv,null);assert.equal(invalidDaily.payload.dailyRegistration.baselineEligible,false);
  assert.equal(invalidDaily.mtdEv,report.mtdEv,"independent current source receipts still reconcile");
  const invalidList=(await listRtoReportsForBatch(dailyBatch.id)).find(row=>row.id===report.id);
  assert.equal(invalidList.periodEv,null);assert.equal(invalidList.mtdEv,report.mtdEv);
  assert.doesNotMatch((await renderRtoReportBatchCsv(dailyBatch.id)).content,/999999/);
  await query("update rto_reports set payload=jsonb_set($2::jsonb,'{quality,sourceFlags,0,sourceEvidence,validation,monthToDateTotal}','999999'::jsonb) where id=$1",
    [report.id,JSON.stringify(savedDaily.payload)]);
  const invalidReceipt=await getRtoReport(report.id);
  assert.equal(invalidReceipt.periodEv,null);assert.equal(invalidReceipt.mtdEv,null);
  await query("update rto_reports set payload=$2::jsonb,period_ev=$3 where id=$1",[report.id,JSON.stringify(savedDaily.payload),savedDaily.period_ev]);
  assert.equal((await getRtoReport(report.id)).periodEv,30);


  const second = await reconcileRtoReportsForRun({
    runId: currentRunId,
    includeAvailableHistory: true,
    historyFrom: PREVIOUS_DATE,
  });
  assert.ok(second.batches.every((entry) => entry.generated === false));
  assert.ok(second.batches.every((entry) => entry.reason === "unchanged"));
  assert.deepEqual(
    second.batches.map((entry) => entry.batch.revision),
    first.batches.map((entry) => entry.batch.revision),
  );

  const rollups = await reconcileRtoRegistrationPeriods({ through: CURRENT_DATE, from: PREVIOUS_DATE });
  assert.deepEqual(rollups.map(({ cadence }) => cadence), ["weekly", "monthly"]);
  for (const { cadence, batchId } of rollups) {
    const [batch] = await listRtoReportBatches({ cadence, from: CURRENT_DATE, to: CURRENT_DATE });
    assert.equal(batch.id, batchId);
    assert.equal(batch.isRegistrationPeriod, true);
    assert.equal(batch.reportCount, 100);
    assert.equal(batch.warningCount, 100);
    assert.equal(batch.coverageCount, 0);
    const summaries = await listRtoReportsForBatch(batchId, { status: "ready_with_warnings" });
    assert.equal(summaries.length, 100);
    assert.equal(summaries[0].source.coverage.verifiedDays, 1);
    const detail = await getRtoReport(summaries[0].id);
    assert.equal(detail.payload.metrics.period.total, null);
    assert.equal(detail.payload.metrics.subtotal.total, 60);
    assert.equal(detail.payload.coverage.expectedDays, cadence === "weekly" ? 7 : 31);
    const { content } = await renderRtoReportBatchCsv(batchId);
    assert.match(content, /verified_total_subtotal/);
    assert.equal(content.trim().split("\n").length, 101);
  }
  const rerun = await reconcileRtoRegistrationPeriods({ through: CURRENT_DATE, from: PREVIOUS_DATE });
  assert.ok(rerun.every(({ generated }) => generated === false));

  const weekly = rollups.find(({ cadence }) => cadence === "weekly");
  const [firstWeekly] = await listRtoReportsForBatch(weekly.batchId);
  await query(`update rto_registration_observations set month_to_date_total = month_to_date_total - 1
    where run_id = $1 and state = $2 and rto = $3 and fuel_group = 'EV' and vehicle_category = '2W'`,
  [currentRunId, FIXTURE_STATE, firstWeekly.rto]);
  const repaired = await reconcileRtoRegistrationPeriods({ through: CURRENT_DATE, affectedDate: CURRENT_DATE });
  assert.ok(repaired.every(({ generated }) => generated === true));
  const conflictDetail = await getRtoReport(firstWeekly.id);
  assert.equal(conflictDetail.revision, 2);
  assert.equal(conflictDetail.payload.metrics.subtotal.total, null, "an unmatched stored count must not overwrite a verified source receipt");
  assert.equal(conflictDetail.payload.coverage.verifiedDays,0);
  // Synthetic corrected source response: the accepted fixture count and
  // original receipt now agree, with a different response hash.
  await query(`update rto_registration_observations set response_hash=repeat('f',64),
      evidence=jsonb_set(jsonb_set(evidence,'{validation,monthToDateTotal}',to_jsonb(month_to_date_total)),
        '{validation,responseHash}',to_jsonb(repeat('f',64)))
    where run_id=$1 and state=$2 and rto=$3 and fuel_group='EV' and vehicle_category='2W'`,
    [currentRunId,FIXTURE_STATE,firstWeekly.rto]);
  const corrected=await reconcileRtoRegistrationPeriods({through:CURRENT_DATE,affectedDate:CURRENT_DATE});
  assert.ok(corrected.every(({generated})=>generated===true));
  const refreshedDetail=await getRtoReport(firstWeekly.id);
  assert.equal(refreshedDetail.revision,3);
  assert.equal(refreshedDetail.payload.metrics.subtotal.total,59);

  const monthly = rollups.find(({ cadence }) => cadence === "monthly");
  const [firstMonthly] = await listRtoReportsForBatch(monthly.batchId);
  await query(`insert into rto_closed_month_registrations (target_month, state, rto, ev, ice, evidence, observed_at)
    values ($1::date, $2, $3, 40, 60, $4::jsonb, '2025-09-01T02:00:00Z')`,
  [`${TARGET_MONTH}-01`, FIXTURE_STATE, firstMonthly.rto, JSON.stringify(Array.from({ length: 6 }, (_, segment) => ({ segment })))]);
  const [unverifiedClosed]=await reconcileRtoRegistrationPeriods({monthlyOnly:CURRENT_DATE});
  assert.equal(unverifiedClosed.batchId,monthly.batchId);
  const unverifiedDetail=await getRtoReport(firstMonthly.id);
  assert.equal(unverifiedDetail.payload.metrics.period.total,null,"a stored monthly aggregate without six exact scope receipts is not official evidence");
  assert.equal(unverifiedDetail.payload.metrics.subtotal.total,59);
  const closedReceipts=["EV","ICE"].flatMap(fuelGroup=>["2W","3W","4W"].map((vehicleCategory,index)=>({
    fuelGroup,vehicleCategory,total:fuelGroup==="EV"&&index===1?0:20,
    filters:{stateCode:"ZZ",rtoCode:String(firstMonthly.selectionRank),...RTO_DAILY_CATEGORY_FILTERS[vehicleCategory],
      fuels:RTO_DAILY_FUEL_FILTERS[fuelGroup],archiveScope:"ACTIVE_ONLY",calendarType:"3",timePeriod:"0",targetMonth:TARGET_MONTH},
    requestHash:String((fuelGroup==="EV"?1:4)+index).repeat(64),
    responseHash:(fuelGroup==="EV"?"a":"b").repeat(64),observedAt:"2025-09-01T02:00:00Z",
  })));
  await query(`update rto_closed_month_registrations set evidence=$4::jsonb
      where target_month=$1::date and state=$2 and rto=$3`,
      [`${TARGET_MONTH}-01`,FIXTURE_STATE,firstMonthly.rto,JSON.stringify(closedReceipts)]);
  const [closed] = await reconcileRtoRegistrationPeriods({ monthlyOnly: CURRENT_DATE });
  assert.equal(closed.batchId, monthly.batchId);
  assert.equal(closed.coverageCount, 0, "monthly source evidence must not inflate Daily coverage");
  const [verifiedMonthly] = await listRtoReportsForBatch(monthly.batchId);
  assert.equal(verifiedMonthly.evShare, 40);
  const monthlyDetail = await getRtoReport(firstMonthly.id);
  assert.deepEqual(monthlyDetail.payload.metrics.period, { ev: 40, ice: 60, total: 100 });
  assert.equal(monthlyDetail.payload.metrics.subtotal.total, 59);
  assert.equal(monthlyDetail.payload.coverage.verifiedDays, 1);
  assert.equal(monthlyDetail.payload.source.fullMonthSource, "official_vahan");
  const monthlyCsv = (await renderRtoReportBatchCsv(monthly.batchId)).content;
  assert.match(monthlyCsv, /full_month_source,full_month_observed_at,ev_share_percent/);
  assert.match(monthlyCsv, /official_vahan,2025-09-01T02:00:00.000Z,40/);
  assert.equal((await reconcileRtoRegistrationPeriods({ monthlyOnly: CURRENT_DATE }))[0].generated, false);
  const stored=await query("select payload from rto_reports where id=$1",[firstMonthly.id]);
  await query("update rto_reports set payload=payload #- '{source,fullMonthReceiptKind}' where id=$1",[firstMonthly.id]);
  const withheld=await getRtoReport(firstMonthly.id);
  assert.equal(withheld.payload.metrics.period.total,null);
  assert.equal(withheld.payload.metrics.subtotal.total,59);
  const listHeld=(await listRtoReportsForBatch(monthly.batchId)).find(row=>row.id===firstMonthly.id);
  assert.equal(listHeld.periodEv,null);assert.equal(listHeld.evShare,null);
  const heldCsv=(await renderRtoReportBatchCsv(monthly.batchId)).content;
  assert.doesNotMatch(heldCsv,/official_vahan,2025-09-01T02:00:00.000Z,40/);
  await query("update rto_reports set payload=$2::jsonb where id=$1",[firstMonthly.id,JSON.stringify(stored.rows[0].payload)]);
  assert.equal((await getRtoReport(firstMonthly.id)).payload.metrics.period.total,100);


  console.log("RTO registration report Postgres integration checks passed.");
} finally {
  await cleanupFixture().catch((error) => {
    console.error(`Fixture cleanup failed: ${error.message}`);
  });
  await closePool();
}

function assertLocalDatabase() {
  const url = new URL(process.env.DATABASE_URL ?? "");
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(url.hostname), "integration check only runs against local PostgreSQL");
}

async function seedConfigs() {
  await query(
    `insert into rto_daily_snapshot_configs (state, rto, enabled, priority)
     select $1, $2 || lpad(series::text, 3, '0'), true, series
     from generate_series(1, 100) as series`,
    [FIXTURE_STATE, FIXTURE_RTO_PREFIX],
  );
}

async function seedRun(snapshotDate, cohortHash, cohortSize) {
  const result = await query(
    `insert into rto_daily_collection_runs (
       status, started_at, completed_at, attempted_rtos, succeeded_rtos, failed_rtos,
       snapshot_date, target_month, worker_count, total_rtos, report_cohort_hash,
       report_cohort_size, metric_kind, source, metadata
     ) values (
       'success', ($1 || 'T09:00:00+05:30')::timestamptz, ($1 || 'T10:00:00+05:30')::timestamptz,
       100, 100, 0, $1::date, $2, 1, 100, $3, $4, $5, $6,
       '{"fixture":"rto-registration-reports-integration-check"}'::jsonb
     ) returning id`,
    [snapshotDate, TARGET_MONTH, cohortHash, cohortSize, METRIC_KIND, SOURCE],
  );
  return Number(result.rows[0].id);
}

async function seedJobs(runId, snapshotDate) {
  await query(
    `insert into rto_daily_jobs (
       run_id, config_id, snapshot_date, target_month, state, rto, status,
       queue_priority, queue_reason, attempts, started_at, completed_at
     )
     select $1, c.id, $2::date, $3, c.state, c.rto, 'success',
       c.priority, 'rotation', 1,
       ($2 || 'T09:00:00+05:30')::timestamptz,
       ($2 || 'T10:00:00+05:30')::timestamptz
     from rto_daily_snapshot_configs c where c.state = $4`,
    [runId, snapshotDate, TARGET_MONTH, FIXTURE_STATE],
  );
}

async function seedScrapeReports(runId, snapshotDate, dayIncrement) {
  await query(
    `insert into rto_daily_scrape_reports (
       run_id, job_id, snapshot_date, target_month, state, rto, fuel_group,
       vehicle_category, status, report_total, source_row_count, attempts,
       filters_confirmed, explicit_zero, metric_kind, source, scraped_at, evidence
     )
     select
       $1, j.id, $2::date, $3::text, j.state, j.rto, combo.fuel_group,
       combo.vehicle_category, 'success', combo.base_total + c.priority + $4,
       0, 1, true, false, $5, $6,
       ($2 || 'T10:00:00+05:30')::timestamptz,
       jsonb_build_object(
         'filters', jsonb_build_object(
           'stateCode', 'ZZ',
           'rtoCode', c.priority::text,
           'vehicleCategories', case combo.vehicle_category
             when '2W' then jsonb_build_array('TWO WHEELER(NT)', 'TWO WHEELER(T)')
             when '3W' then jsonb_build_array('THREE WHEELER(NT)', 'THREE WHEELER(T)')
             else jsonb_build_array('LIGHT MOTOR VEHICLE', 'LIGHT PASSENGER VEHICLE') end,
           'vehicleClasses', '[]'::jsonb,
           'fuels', case combo.fuel_group
             when 'EV' then jsonb_build_array('PURE EV', 'ELECTRIC(BOV)')
             else $9::jsonb end,
           'archiveScope', 'ACTIVE_ONLY',
           'calendarType', '3',
           'timePeriod', '0',
           'targetMonth', $3::text
         ),
         'freshness', jsonb_build_object(
           'observedAt', ($2 || 'T10:00:00+05:30'),
           'sourceReportedAt', null,
           'status', 'unconfirmed'
         ),
         'oem', jsonb_build_object('status', 'unavailable', 'reason', $7::text),
         'topMakerRows', '[]'::jsonb,
         'validation', jsonb_build_object(
           'contract', $8::text,
           'mapping', jsonb_build_object(
             'state', j.state,
             'rto', j.rto,
             'stateCode', 'ZZ',
             'rtoCode', c.priority::text,
             'catalogHash', repeat(md5('catalog'), 2)
           ),
           'requestHash', repeat(md5(concat(j.rto, '|', combo.fuel_group, '|', combo.vehicle_category)), 2),
           'responseHash', repeat(md5(concat($2, '|', j.rto, '|', combo.fuel_group, '|', combo.vehicle_category)), 2),
           'observedAt', ($2 || 'T10:00:00+05:30'),
           'monthToDateTotal', combo.base_total + c.priority + $4,
           'sourceRowCount', 0,
           'timePeriod', '0',
           'calendarType', '3',
           'targetMonth', $3::text,
           'zeroConfirmed', false
         )
       )
     from rto_daily_jobs j
     join rto_daily_snapshot_configs c on c.id = j.config_id
     cross join (
       values ('EV', '2W', 120), ('EV', '3W', 30), ('EV', '4W', 50),
              ('ICE', '2W', 500), ('ICE', '3W', 80), ('ICE', '4W', 220)
     ) as combo(fuel_group, vehicle_category, base_total)
     where j.run_id = $1`,
    [runId, snapshotDate, TARGET_MONTH, dayIncrement, METRIC_KIND, SOURCE, OEM_REASON, SOURCE_CONTRACT, JSON.stringify(RTO_DAILY_FUEL_FILTERS.ICE)],
  );
}

async function seedRegistrationObservations(runId) {
  await query(
    `insert into rto_registration_observations (
       run_id, job_id, attempt_id, observation_date, observed_at, target_month,
       state, rto, fuel_group, vehicle_category, month_to_date_total, metric_kind,
       source, source_contract, filters, request_hash, response_hash, freshness,
       evidence, accepted, disposition, selection_reason
     )
     select r.run_id, r.job_id, concat('fixture:', r.id), r.snapshot_date, r.scraped_at,
       r.target_month, r.state, r.rto, r.fuel_group, r.vehicle_category, r.report_total,
       r.metric_kind, r.source, r.evidence->'validation'->>'contract', r.evidence->'filters',
       r.evidence->'validation'->>'requestHash', r.evidence->'validation'->>'responseHash',
       r.evidence->'freshness', r.evidence, true, 'accepted', 'fixture_first_valid_observation'
     from rto_daily_scrape_reports r where r.run_id = $1`,
    [runId],
  );
}

async function freezeCurrentCohort() {
  await query(
    `insert into rto_daily_run_cohort_members (
       run_id, config_id, snapshot_date, target_month, state, rto, cohort_rank
     )
     select $1, c.id, $2::date, $3, c.state, c.rto, c.priority
     from rto_daily_snapshot_configs c where c.state = $4 order by c.priority`,
    [currentRunId, CURRENT_DATE, TARGET_MONTH, FIXTURE_STATE],
  );
}

async function cleanupFixture() {
  await query("delete from rto_closed_month_registrations where state = $1", [FIXTURE_STATE]);
  await query(`delete from rto_report_batches where source_run_id in (
    select id from rto_daily_collection_runs where metadata ->> 'fixture' = 'rto-registration-reports-integration-check')`);
  await query("delete from rto_report_batches where cohort_hash = $1", [COHORT_HASH]);
  await query("delete from rto_daily_report_totals where state = $1", [FIXTURE_STATE]);
  await query("delete from rto_daily_oem_totals where state = $1", [FIXTURE_STATE]);
  await query("delete from rto_daily_snapshots where state = $1", [FIXTURE_STATE]);
  await query("delete from rto_registration_observations where state = $1", [FIXTURE_STATE]);
  await query(
    "delete from rto_daily_collection_runs where metadata ->> 'fixture' = 'rto-registration-reports-integration-check'",
  );
  await query("delete from rto_daily_snapshot_configs where state = $1", [FIXTURE_STATE]);
}
