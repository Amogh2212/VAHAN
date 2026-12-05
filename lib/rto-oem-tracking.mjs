import { createHash } from "node:crypto";
import { hasOemDatabaseUrl as hasDatabaseUrl, queryOem as query, transactionOem as transaction } from "./db.mjs";
import { validateRtoDailyLoadTestCohort } from "./rto-daily-cohort.mjs";
import { snapshotDateKey } from "./rto-daily-snapshots.mjs";
import { validateOemBaselineEvidence, validateOemDailyEvidence } from "./rto-oem-tracking-source.mjs";

import { OEM_CHART_SELECTION_CONTRACT, oemChartRotationSlot, validateChartOemSelection } from "./rto-oem-chart-rotation.mjs";
import { OEM_MONTHLY_SELECTION_CONTRACT, previousOemMonth, validateMonthlyOemSelection } from "./rto-oem-monthly-pilot.mjs";

export const OEM_TRACKING_TIMEZONE = "Asia/Kolkata";
export const OEM_TRACKING_SELECTION_YEAR = 2025;
export const OEM_TRACKING_SOURCE = "https://analytics.parivahan.gov.in/analytics/publicdashboard/vahan?lang=en";
export function sourceAccountsForShortRanking(evidence) {
  return Boolean(evidence && evidence.makers?.length > 0 && evidence.makers.length < 5
    && Number.isSafeInteger(evidence.total) && evidence.total > 0
    && evidence.makers.every(m => Number.isSafeInteger(m.count) && m.count >= 0)
    && evidence.makers.reduce((sum,m) => sum+m.count,0) === evidence.total);
}
const fuels = ["EV", "ICE"];
const categories = ["2W", "3W", "4W"];
const sortObject = (value) => Array.isArray(value) ? value.map(sortObject) : value && typeof value === "object"
  ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortObject(value[key])])) : value;
const digest = (value) => createHash("sha256").update(JSON.stringify(sortObject(value))).digest("hex");
const dateText = (value) => value instanceof Date ? value.toISOString().slice(0, 10) : String(value ?? "").slice(0, 10);
const isoText = (value) => value instanceof Date ? value.toISOString() : value;
const count = (value) => value === null || value === undefined ? null : Number(value);
const equalId = (a, b) => String(a) === String(b);
const sameScope = (a, b) => a.state === b.state && a.rto === b.rto
  && (a.fuel_group ?? a.fuelGroup) === (b.fuel_group ?? b.fuelGroup)
  && (a.vehicle_category ?? a.vehicleCategory) === (b.vehicle_category ?? b.vehicleCategory);

export function validateOemDailyRequest({ state, rto, date }) {
  if (!String(state ?? "").trim() || !String(rto ?? "").trim()) throw new Error("State and RTO are required.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? "") || !Number.isFinite(Date.parse(`${date}T00:00:00Z`))
    || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) throw new Error("A valid observation date (YYYY-MM-DD) is required.");
  return Number(date.slice(0, 4));
}

function validateSegment({ fuelGroup, vehicleCategory }) {
  if (!fuels.includes(fuelGroup) || !categories.includes(vehicleCategory)) throw new Error("Invalid OEM tracking fuel/category scope.");
}

function previousDate(date) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() - 1);
  return value.toISOString().slice(0, 10);
}

function compactEvidence(evidence) {
  const { raw, ...compact } = evidence;
  const catalogResponses = compact.makerMappings?.map((mapping) => ({ id: mapping.id, responses: mapping.responses }));
  if (compact.makerMappings) compact.makerMappings = compact.makerMappings.map(({ responses, ...mapping }) => mapping);
  return { compact: { ...compact, rawRetained: false }, raw: raw ? { ...raw, ...(catalogResponses ? { catalogResponses } : {}) } : null };
}

function proofValid(row, expected, baseline = false) {
  if (!row || row.status !== "verified" || !row.evidence || row.evidence_hash !== digest(row.evidence)) return false;
  try {
    const validate = baseline ? validateOemBaselineEvidence : validateOemDailyEvidence;
    if (baseline && row.evidence.contract === OEM_MONTHLY_SELECTION_CONTRACT) {
      if (!validateMonthlyOemSelection(row.evidence, expected)) return false;
    } else if (baseline && row.evidence.contract === OEM_CHART_SELECTION_CONTRACT) {
      if (!validateChartOemSelection(row.evidence,expected)) return false;
    } else validate(row.evidence, expected, { allowCompacted: true });
    if (isoText(row.observed_at) && new Date(row.observed_at).toISOString() !== new Date(row.evidence.observedAt).toISOString()) return false;
    if (!baseline && (row.calendar_year !== expected.year || count(row.cumulative_count) !== row.evidence.count || row.filter_identity !== row.evidence.filterIdentity
      || dateText(row.observation_date) !== snapshotDateKey(new Date(row.evidence.observedAt), OEM_TRACKING_TIMEZONE))) return false;
    return true;
  } catch { return false; }
}

export async function createOemBaseline({ sourceCohortRunId, cohort, selectionYear = OEM_TRACKING_SELECTION_YEAR }, transact = transaction) {
  const members = validateRtoDailyLoadTestCohort(cohort);
  if (!Number.isInteger(selectionYear) || selectionYear < 1900 || selectionYear > 9999) throw new Error("Invalid OEM selection year.");
  if (!/^\d+$/.test(String(sourceCohortRunId)) || Number(sourceCohortRunId) <= 0) throw new Error("A source cohort run ID is required.");
  return transact(async (execute) => {
    const result = await execute(`insert into rto_oem_tracking_baselines
      (source_cohort_run_id,selection_year,cohort_hash,cohort) values ($1,$2,$3,$4::jsonb) returning *`,
    [sourceCohortRunId, selectionYear, digest(members), JSON.stringify(members)]);
    const baseline = result.rows[0];
    await execute(`insert into rto_oem_tracking_scopes (baseline_id,state,rto,fuel_group,vehicle_category)
      select $1,m.state,m.rto,f.fuel,c.category from jsonb_to_recordset($2::jsonb) as m(state text,rto text)
      cross join (values ('EV'),('ICE')) as f(fuel) cross join (values ('2W'),('3W'),('4W')) as c(category)`,
    [baseline.id, JSON.stringify(members)]);
    return baseline;
  });
}

export async function getOemBaseline({ baselineId }, queryImpl = query) {
  const result = await queryImpl("select * from rto_oem_tracking_baselines where id=$1", [baselineId]);
  return result.rows[0] ?? null;
}

export async function getActiveOemBaseline(queryImpl = query) {
  const result = await queryImpl("select * from rto_oem_tracking_baselines where is_active order by id desc limit 1");
  return result.rows[0] ?? null;
}

export async function finishOemBaseline({ baselineId, status, activate = false }, queryImpl = query, transact = transaction) {
  const execute = async (run) => {
    // Serialize before row locks so simultaneous version switches cannot deadlock.
    if (activate) await run("select pg_advisory_xact_lock(727669,1)");
    const baseline = (await run("select * from rto_oem_tracking_baselines where id=$1 for update", [baselineId])).rows[0];
    if (!baseline) throw new Error("OEM baseline does not exist.");
    const scopes = (await run(`select status,ranking_complete,evidence->'makers' as makers,evidence->>'total' as total
      from rto_oem_tracking_scopes where baseline_id=$1`, [baselineId])).rows;
    const summary = {scopes:scopes.length,verified:scopes.filter(s=>s.status==='verified').length,
      accepted:scopes.filter(s=>s.status==='verified' && (s.ranking_complete || sourceAccountsForShortRanking({makers:s.makers,total:Number(s.total)}))).length};
    const finalStatus = status ?? (summary.accepted === 600 ? "success" : summary.verified > 0 ? "partial" : "failed");
    if (!["running", "partial", "success", "failed"].includes(finalStatus)) throw new Error("Invalid OEM baseline status.");
    if (finalStatus === "success" && (summary.scopes !== 600 || summary.accepted !== 600)) throw new Error("A successful OEM baseline requires 600 verified scopes with complete or source-accounted rankings.");
    if (activate) {
      if (summary.verified === 0) throw new Error("An empty baseline cannot become active.");
      if (baseline.activated_at && !baseline.is_active) throw new Error("A superseded OEM baseline cannot be reactivated; create a new baseline version.");
      await run("update rto_oem_tracking_baselines set is_active=false where is_active and id<>$1", [baselineId]);
    }
    return (await run(`update rto_oem_tracking_baselines set status=$2,finished_at=now(),
      is_active=case when $3 then true else is_active end,activated_at=case when $3 then coalesce(activated_at,now()) else activated_at end where id=$1 returning *`,
    [baselineId, finalStatus, activate])).rows[0];
  };
  return transact(execute);
}

export async function saveOemBaselineScope({ baselineId, state, rto, fuelGroup, vehicleCategory, evidence = null, failureEvidence = null, errorReason = null }, transact = transaction) {
  validateSegment({ fuelGroup, vehicleCategory });
  if (!evidence && !String(errorReason ?? "").trim()) throw new Error("Unavailable OEM baseline evidence requires a reason.");
  return transact(async (execute) => {
    const baseline = (await execute("select * from rto_oem_tracking_baselines where id=$1 for share", [baselineId])).rows[0];
    if (!baseline || !baseline.cohort.some((member) => member.state === state && member.rto === rto)) throw new Error("OEM scope does not match its frozen baseline cohort.");
    const existing = (await execute(`select status from rto_oem_tracking_scopes
      where baseline_id=$1 and state=$2 and rto=$3 and fuel_group=$4 and vehicle_category=$5 for update`,
    [baselineId, state, rto, fuelGroup, vehicleCategory])).rows[0];
    if (!existing) throw new Error("OEM baseline scope was not initialized.");
    if (existing.status === "verified") return { saved: false, reason: "Verified ranking is already frozen." };
    if (evidence) validateOemBaselineEvidence(evidence, { state, rto, fuelGroup, vehicleCategory, selectionYear: baseline.selection_year });
    const { compact, raw } = compactEvidence(evidence ?? failureEvidence ?? {});
    await execute(`update rto_oem_tracking_scopes set status=$6,ranking_complete=$7,explicit_zero=$8,
      observed_at=$9,evidence=$10::jsonb,evidence_hash=$11,raw_responses=$12::jsonb,error_reason=$13
      where baseline_id=$1 and state=$2 and rto=$3 and fuel_group=$4 and vehicle_category=$5`,
    [baselineId, state, rto, fuelGroup, vehicleCategory, evidence ? "verified" : "unavailable", evidence?.rankingComplete === true,
      evidence?.explicitZero === true, evidence?.observedAt ?? new Date().toISOString(), JSON.stringify(compact), evidence ? digest(compact) : null,
      raw ? JSON.stringify(raw) : null, evidence ? null : errorReason]);
    if (evidence) {
      for (const maker of evidence.makers) {
        await execute(`insert into rto_oem_tracking_makers
          (baseline_id,state,rto,fuel_group,vehicle_category,maker_id,maker_name,baseline_rank,baseline_count)
          values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [baselineId, state, rto, fuelGroup, vehicleCategory, String(maker.id), maker.name, maker.rank, maker.count]);
      }
    }
    return { saved: true, status: evidence ? "verified" : "unavailable" };
  });
}

const scopesSql = `select s.*,coalesce((select jsonb_agg(jsonb_build_object('id',m.maker_id,'name',m.maker_name,
  'rank',m.baseline_rank,'count',m.baseline_count,'baselineCount',m.baseline_count) order by m.baseline_rank)
  from rto_oem_tracking_makers m where m.baseline_id=s.baseline_id and m.state=s.state and m.rto=s.rto
  and m.fuel_group=s.fuel_group and m.vehicle_category=s.vehicle_category),'[]'::jsonb) as makers
  from rto_oem_tracking_scopes s`;
const scopeAliases = (row) => ({ ...row, scopeStatus: row.status, fuelGroup: row.fuel_group,
  vehicleCategory: row.vehicle_category, rankingComplete: row.ranking_complete, explicitZero: row.explicit_zero,
  makers: (row.makers ?? []).map((maker) => ({ ...maker, count: count(maker.count), baselineCount: count(maker.baselineCount) })) });

export async function getOemBaselineScopes({ baselineId, state = null, rto = null }, queryImpl = query) {
  const result = await queryImpl(`${scopesSql} where s.baseline_id=$1 and ($2::text is null or s.state=$2)
    and ($3::text is null or s.rto=$3) order by s.state,s.rto,s.fuel_group,s.vehicle_category`, [baselineId, state, rto]);
  return result.rows.map(scopeAliases);
}


export async function getOemBaselineForDate(date, queryImpl = query) {
  validateOemDailyRequest({ state: "run", rto: "run", date });
  const annual = (await queryImpl(`select * from rto_oem_tracking_baselines
    where activated_at is not null and (activated_at at time zone 'Asia/Kolkata')::date<=$1::date
    order by activated_at desc,id desc limit 1`, [date])).rows[0];
  if (!annual) return null;
  try {
    const version = (await queryImpl(`select b.*,v.tracking_month::text as tracking_month,v.effective_date::text as effective_date
      from rto_oem_tracking_monthly_versions v join rto_oem_tracking_baselines b on b.id=v.baseline_id
      where v.annual_baseline_id=$1 and v.effective_date <= $2::date order by v.effective_date desc limit 1`, [annual.id, date])).rows[0];
    return version ?? annual;
  } catch (error) {
    if (error.code !== "42P01") throw error;
    return annual; // Existing reports remain available before the additive migration.
  }
}

export async function prepareOemMonthlyVersion({ annual, date, chartRotation = false }, transact = transaction) {
  validateOemDailyRequest({ state: "run", rto: "run", date });
  const trackingMonth = chartRotation ? oemChartRotationSlot(date) : `${date.slice(0, 7)}-01`;
  const method = chartRotation ? "local_chart" : "verified_month";
  return transact(async (execute) => {
    const owner = (await execute("select * from rto_oem_tracking_baselines where id=$1 and is_active for update", [annual.id])).rows[0];
    if (!owner || owner.selection_year !== OEM_TRACKING_SELECTION_YEAR) throw new Error("Monthly OEM refresh requires the active 2025 fallback.");
    const existing = (await execute(`select b.*,v.effective_date::text as effective_date,v.selection_method from rto_oem_tracking_monthly_versions v
      join rto_oem_tracking_baselines b on b.id=v.baseline_id where v.annual_baseline_id=$1 and v.tracking_month=$2::date`,
    [annual.id, trackingMonth])).rows[0];
    if (existing) {
      if (existing.selection_method!==method) throw new Error("The slot already uses a different OEM selection method.");
      return existing;
    }
    const baseline = await createOemBaseline({ sourceCohortRunId: owner.source_cohort_run_id, cohort: owner.cohort,
      selectionYear: owner.selection_year }, callback => callback(execute));
    await execute(`insert into rto_oem_tracking_monthly_versions(annual_baseline_id,tracking_month,baseline_id,selection_method) values ($1,$2,$3,$4)`,
      [annual.id, trackingMonth, baseline.id,method]);
    return baseline;
  });
}

export async function getOemMonthlyFallbackId({ annualId, date, chartRotation = false }, queryImpl = query) {
  const version = (await queryImpl(`select baseline_id from rto_oem_tracking_monthly_versions
    where annual_baseline_id=$1 and effective_date<$2::date order by effective_date desc limit 1`, [annualId,chartRotation ? oemChartRotationSlot(date) : `${date.slice(0,7)}-01`])).rows[0];
  return version?.baseline_id ?? annualId;
}

export async function recordOemMonthlyFetchFailure({ baselineId, scope, reason }, queryImpl = query) {
  const result = await queryImpl(`update rto_oem_tracking_scopes set monthly_fetch_failures=monthly_fetch_failures+1,error_reason=$6
    where baseline_id=$1 and state=$2 and rto=$3 and fuel_group=$4 and vehicle_category=$5 and status='pending'
    returning monthly_fetch_failures`, [baselineId,scope.state,scope.rto,scope.fuelGroup,scope.vehicleCategory,reason]);
  return result.rows[0]?.monthly_fetch_failures ?? 0;
}

export async function saveOemMonthlyScope({ baselineId, fallbackId, scope, evidence, reason }, transact = transaction) {
  validateSegment(scope);
  const { state, rto, fuelGroup, vehicleCategory } = scope;
  const args = [baselineId, state, rto, fuelGroup, vehicleCategory];
  return transact(async (execute) => {
    const version = (await execute(`select tracking_month::text as tracking_month,annual_baseline_id,effective_date,selection_method
      from rto_oem_tracking_monthly_versions where baseline_id=$1 for update`, [baselineId])).rows[0];
    if (!version || version.effective_date) throw new Error("Monthly OEM selection is not open for collection.");
    const pending = (await execute(`select status from rto_oem_tracking_scopes
      where baseline_id=$1 and state=$2 and rto=$3 and fuel_group=$4 and vehicle_category=$5 for update`, args)).rows[0];
    if (pending?.status !== "pending") throw new Error("Monthly OEM scope is missing or was already prepared.");
    if (evidence) {
      const valid = version.selection_method==="local_chart"
        ? evidence.slot===version.tracking_month && validateChartOemSelection(evidence,scope)
        : evidence.month===previousOemMonth(version.tracking_month) && validateMonthlyOemSelection(evidence,scope);
      if (!valid) throw new Error("Invalid OEM selection evidence for this scope and slot.");
      await execute(`update rto_oem_tracking_scopes set status='verified',ranking_complete=$6,explicit_zero=$7,
        observed_at=$8,evidence=$9::jsonb,evidence_hash=$10,error_reason=null
        where baseline_id=$1 and state=$2 and rto=$3 and fuel_group=$4 and vehicle_category=$5`,
      [...args, evidence.rankingComplete, evidence.explicitZero, evidence.observedAt, JSON.stringify(evidence), digest(evidence)]);
      for (const maker of evidence.makers) await execute(`insert into rto_oem_tracking_makers
        (baseline_id,state,rto,fuel_group,vehicle_category,maker_id,maker_name,baseline_rank,baseline_count)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [...args, maker.id, maker.name, maker.rank, maker.count]);
      return;
    }
    const allowed = equalId(fallbackId, version.annual_baseline_id) || Boolean((await execute(`select 1
      from rto_oem_tracking_monthly_versions where baseline_id=$1 and annual_baseline_id=$2 and effective_date<$3::date`,
    [fallbackId, version.annual_baseline_id, version.tracking_month])).rows[0]);
    if (!allowed) throw new Error("Fallback does not belong to this OEM cohort and an earlier month.");
    const sourceId = (await execute(`select baseline_id from rto_oem_tracking_scopes
      where baseline_id in ($1,$6) and state=$2 and rto=$3 and fuel_group=$4 and vehicle_category=$5
      and status='verified' order by (baseline_id=$1) desc limit 1`,
    [fallbackId,state,rto,fuelGroup,vehicleCategory,version.annual_baseline_id])).rows[0]?.baseline_id;
    const copied = sourceId && await execute(`update rto_oem_tracking_scopes s set status='verified',ranking_complete=f.ranking_complete,
      explicit_zero=f.explicit_zero,observed_at=f.observed_at,evidence=f.evidence,evidence_hash=f.evidence_hash,error_reason=null
      from rto_oem_tracking_scopes f where s.baseline_id=$1 and s.state=$2 and s.rto=$3 and s.fuel_group=$4 and s.vehicle_category=$5
      and f.baseline_id=$6 and (f.state,f.rto,f.fuel_group,f.vehicle_category)=(s.state,s.rto,s.fuel_group,s.vehicle_category)
      and f.status='verified'`, [...args,sourceId]);
    if (copied?.rowCount) await execute(`insert into rto_oem_tracking_makers
      (baseline_id,state,rto,fuel_group,vehicle_category,maker_id,maker_name,baseline_rank,baseline_count)
      select $1,state,rto,fuel_group,vehicle_category,maker_id,maker_name,baseline_rank,baseline_count from rto_oem_tracking_makers
      where baseline_id=$6 and state=$2 and rto=$3 and fuel_group=$4 and vehicle_category=$5`, [...args,sourceId]);
    else await execute(`update rto_oem_tracking_scopes set status='unavailable',error_reason=$6
      where baseline_id=$1 and state=$2 and rto=$3 and fuel_group=$4 and vehicle_category=$5`,
    [...args, reason || "Neither the previous month nor a fallback ranking could be verified."]);
  });
}

export async function finishOemMonthlyVersion({ baselineId, date }, transact = transaction) {
  const sourceMonth = previousOemMonth(date);
  const activation = new Date(`${date}T00:00:00Z`);
  activation.setUTCDate(activation.getUTCDate() + 1);
  const nextDate = activation.toISOString().slice(0, 10);
  return transact(async (execute) => {
    const version = (await execute(`select v.tracking_month::text as tracking_month, v.effective_date::text as effective_date,
      v.selection_method,v.annual_baseline_id,b.status from rto_oem_tracking_monthly_versions v join rto_oem_tracking_baselines b on b.id=v.baseline_id
      where v.baseline_id=$1 for update of v`, [baselineId])).rows[0];
    const chartRotation = version?.selection_method==="local_chart";
    if (!version || (chartRotation ? version.tracking_month!==oemChartRotationSlot(date)
      : version.tracking_month.slice(0,7)!==date.slice(0,7))) throw new Error("OEM refresh no longer matches the current IST slot.");
    const counts = (await execute(`select count(*)::integer as total,
      count(*) filter (where status='pending')::integer as pending,
      count(*) filter (where status='verified' and evidence->>($3::text)=$2)::integer as refreshed
      from rto_oem_tracking_scopes where baseline_id=$1`, [baselineId,chartRotation?version.tracking_month:sourceMonth,chartRotation?"slot":"month"])).rows[0];
    if (counts.total !== 600 || counts.pending) return { status:"partial", ...counts, effectiveDate:null };
    if (version.status === "success") return { status:"success", ...counts, effectiveDate:version.effective_date };
    let candidateDate=nextDate;
    if (chartRotation && counts.refreshed) {
      // The collector holds the same scrape lock as Daily. Never supersede a
      // date whose Daily collection already started, even if it was partial.
      const alreadyStarted=(await execute(`select 1 from rto_oem_tracking_daily_runs r
        left join rto_oem_tracking_monthly_versions v on v.baseline_id=r.baseline_id
        where r.observation_date=$1::date and (r.baseline_id=$2 or v.annual_baseline_id=$2) limit 1`,
      [date,version.annual_baseline_id])).rows[0];
      if (!alreadyStarted) candidateDate=date;
    }
    if (counts.refreshed && (chartRotation ? oemChartRotationSlot(candidateDate)!==version.tracking_month
      : candidateDate.slice(0,7)!==date.slice(0,7))) return { status:"expired", ...counts, effectiveDate:null };
    const effectiveDate = counts.refreshed ? candidateDate : null;
    if (effectiveDate) await execute("update rto_oem_tracking_monthly_versions set effective_date=$2 where baseline_id=$1", [baselineId,effectiveDate]);
    await execute("update rto_oem_tracking_baselines set status='success',finished_at=now() where id=$1", [baselineId]);
    return { status:"success", ...counts, effectiveDate };
  });
}

export async function createOemDailyRun({ baselineId, date }, transact = transaction) {
  const year = validateOemDailyRequest({ state: "run", rto: "run", date });
  return transact(async (execute) => {
    const baseline = (await execute("select id from rto_oem_tracking_baselines where id=$1 for share", [baselineId])).rows[0];
    if (!baseline) throw new Error("Daily collection requires an established OEM baseline.");
    return (await execute(`insert into rto_oem_tracking_daily_runs (baseline_id,observation_date,calendar_year)
      values ($1,$2,$3) on conflict (baseline_id,observation_date) do update set status='running',finished_at=null,error_reason=null
      returning *,observation_date::text as date`, [baselineId, date, year])).rows[0];
  });
}

export async function getOemDailyPending({ baselineId, date, refresh = false }, queryImpl = query) {
  validateOemDailyRequest({ state: "run", rto: "run", date });
  const result = await queryImpl(`select m.* from rto_oem_tracking_makers m
    join rto_oem_tracking_scopes s using (baseline_id,state,rto,fuel_group,vehicle_category)
    left join rto_oem_tracking_observations o on o.baseline_id=m.baseline_id and o.state=m.state and o.rto=m.rto
      and o.fuel_group=m.fuel_group and o.vehicle_category=m.vehicle_category and o.maker_id=m.maker_id and o.observation_date=$2::date
    where m.baseline_id=$1 and s.status='verified' and ($3::boolean or o.status is null or o.status<>'verified')
    order by m.state,m.rto,m.fuel_group,m.vehicle_category,m.baseline_rank`, [baselineId, date, refresh]);
  return result.rows.map((row) => ({ ...row, id: row.maker_id, makerId: row.maker_id, name: row.maker_name,
    rank: row.baseline_rank, fuelGroup: row.fuel_group, vehicleCategory: row.vehicle_category, baselineCount: count(row.baseline_count) }));
}

export async function saveOemDailyObservation({ runId, baselineId, state, rto, fuelGroup, vehicleCategory, makerId, date,
  evidence = null, failureEvidence = null, errorReason = null, refresh = false }, transact = transaction) {
  const year = validateOemDailyRequest({ state, rto, date });
  validateSegment({ fuelGroup, vehicleCategory });
  if (!evidence && !String(errorReason ?? "").trim()) throw new Error("Unavailable OEM evidence requires a reason.");
  const observedAt = evidence?.observedAt ?? new Date().toISOString();
  if (!Number.isFinite(Date.parse(observedAt)) || snapshotDateKey(new Date(observedAt), OEM_TRACKING_TIMEZONE) !== date) throw new Error("OEM observation time does not match its actual IST date.");
  return transact(async (execute) => {
    const run = (await execute("select *,observation_date::text as date from rto_oem_tracking_daily_runs where id=$1 for share", [runId])).rows[0];
    if (!run || !equalId(run.baseline_id, baselineId) || run.date !== date || run.calendar_year !== year) throw new Error("OEM observation does not match its daily collection run.");
    const maker = (await execute(`select m.* from rto_oem_tracking_makers m join rto_oem_tracking_scopes s
      using (baseline_id,state,rto,fuel_group,vehicle_category) where m.baseline_id=$1 and m.state=$2 and m.rto=$3
      and m.fuel_group=$4 and m.vehicle_category=$5 and m.maker_id=$6 and s.status='verified' for share of m,s`,
    [baselineId, state, rto, fuelGroup, vehicleCategory, String(makerId)])).rows[0];
    if (!maker) throw new Error("Daily OEM identity is not in the frozen verified ranking.");
    if (evidence) validateOemDailyEvidence(evidence, { state, rto, fuelGroup, vehicleCategory, year, makerId: String(makerId), makerName: maker.maker_name, date });
    const { compact, raw } = compactEvidence(evidence ?? failureEvidence ?? {});
    const result = await execute(`insert into rto_oem_tracking_observations
      (baseline_id,state,rto,fuel_group,vehicle_category,maker_id,observation_date,calendar_year,run_id,observed_at,
      status,cumulative_count,source_reported_at,filter_identity,evidence,evidence_hash,raw_responses,error_reason)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16,$17::jsonb,$18)
      on conflict (baseline_id,state,rto,fuel_group,vehicle_category,maker_id,observation_date) do update set
      run_id=excluded.run_id,observed_at=excluded.observed_at,status=excluded.status,cumulative_count=excluded.cumulative_count,
      source_reported_at=excluded.source_reported_at,filter_identity=excluded.filter_identity,evidence=excluded.evidence,
      evidence_hash=excluded.evidence_hash,raw_responses=excluded.raw_responses,error_reason=excluded.error_reason
      where rto_oem_tracking_observations.status<>'verified'
        or ($19::boolean and excluded.status='verified' and excluded.observed_at>rto_oem_tracking_observations.observed_at) returning status`,
    [baselineId, state, rto, fuelGroup, vehicleCategory, String(makerId), date, year, runId, observedAt, evidence ? "verified" : "unavailable",
      evidence?.count ?? null, evidence?.sourceReportedAt ?? null, evidence?.filterIdentity ?? null, JSON.stringify(compact), evidence ? digest(compact) : null,
      raw ? JSON.stringify(raw) : null, evidence ? null : errorReason, refresh]);
    return { saved: result.rows.length > 0, status: result.rows[0]?.status ?? "verified" };
  });
}

// Replace a whole frozen maker scope together. Failed refreshes leave accepted observations intact.
export async function saveOemDailyScopeRefresh({ runId, baselineId, state, rto, fuelGroup, vehicleCategory, date, results, errorReason = null }, transact = transaction) {
  validateOemDailyRequest({ state, rto, date });
  validateSegment({ fuelGroup, vehicleCategory });
  return transact(async (execute) => {
    const run = (await execute("select *,observation_date::text as date from rto_oem_tracking_daily_runs where id=$1 for share", [runId])).rows[0];
    if (!run || !equalId(run.baseline_id, baselineId) || run.date !== date) throw new Error("Refresh does not match its daily collection run.");
    const selected = (await execute(`select maker_id from rto_oem_tracking_makers where baseline_id=$1 and state=$2 and rto=$3 and fuel_group=$4 and vehicle_category=$5 order by baseline_rank`,
      [baselineId,state,rto,fuelGroup,vehicleCategory])).rows;
    const returned = new Map((results ?? []).map(row => [String(row.id),row]));
    const complete = selected.length > 0 && returned.size === selected.length && returned.size === (results ?? []).length
      && selected.every(row => returned.get(row.maker_id)?.status === 'verified' && returned.get(row.maker_id)?.evidence);
    if (!complete) errorReason ??= (results ?? []).filter(row=>row.status!=='verified').map(row=>row.reason).filter(Boolean).join('; ').slice(0,500)
      || "Refresh did not return verified evidence for every saved OEM; previous counts retained.";
    if (complete && !errorReason) {
      await execute("select set_config('vahan.oem_refresh','on',true)");
      for (const maker of selected) {
        const result = await saveOemDailyObservation({runId,baselineId,state,rto,fuelGroup,vehicleCategory,date,
          makerId:maker.maker_id,evidence:returned.get(maker.maker_id).evidence,refresh:true}, callback => callback(execute));
        if (!result.saved) throw new Error("Refresh evidence is older than the saved observation; previous counts retained.");
      }
      await execute("select set_config('vahan.oem_refresh','off',true)");
    }
    await execute(`insert into rto_oem_tracking_refresh_attempts(baseline_id,run_id,observation_date,state,rto,fuel_group,vehicle_category,status,error_reason)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[baselineId,runId,date,state,rto,fuelGroup,vehicleCategory,errorReason?'failed':'verified',errorReason]);
    return {saved:!errorReason,reason:errorReason};
  });
}

export async function finishOemDailyRun({ runId, status, errorReason = null }, queryImpl = query) {
  if (!["partial", "success", "failed"].includes(status)) throw new Error("Invalid OEM daily run status.");
  return (await queryImpl("update rto_oem_tracking_daily_runs set status=$2,error_reason=$3,finished_at=now() where id=$1 returning *",
    [runId, status, errorReason])).rows[0];
}

export async function listOemDailyObservations({ baselineId, date }, queryImpl = query) {
  return (await queryImpl("select *,observation_date::text as observation_date from rto_oem_tracking_observations where baseline_id=$1 and observation_date=$2::date", [baselineId, date])).rows;
}

export async function getOemTrackingAudit({ baselineId, date = null }, queryImpl = query) {
  const scopes = await getOemBaselineScopes({ baselineId }, queryImpl);
  const observations = date ? await listOemDailyObservations({ baselineId, date }, queryImpl) : [];
  return { baselineId, date, scopeCount: scopes.length, verifiedScopes: scopes.filter((s) => s.status === "verified").length,
    completeScopes: scopes.filter((s) => s.status === "verified" && s.ranking_complete).length,
    selectedMakers: scopes.reduce((sum, s) => sum + s.makers.length, 0),
    verifiedObservations: observations.filter((o) => o.status === "verified").length,
    unavailableObservations: observations.filter((o) => o.status !== "verified").length, scopes, observations };
}

export async function pruneOemTrackingEvidence({ date = snapshotDateKey() } = {}, queryImpl = query, transact = transaction) {
  validateOemDailyRequest({ state: "prune", rto: "prune", date });
  const rawDaily = await queryImpl("update rto_oem_tracking_observations set raw_responses=null where observation_date<$1::date-30 and raw_responses is not null", [date]);
  const rawBaseline = await queryImpl("update rto_oem_tracking_scopes set raw_responses=null where observed_at<(($1::date-30)::timestamp at time zone 'Asia/Kolkata') and raw_responses is not null", [date]);
  const observations = await transact(async execute => {
    await execute("select set_config('vahan.oem_retention','on',true)");
    return execute("delete from rto_oem_tracking_observations where observation_date<$1::date-365", [date]);
  });
  return { rawDaily: rawDaily.rowCount, rawBaseline: rawBaseline.rowCount, observations: observations.rowCount };
}

export function dailyOemPayload(params, { baseline = null, priorBaselineId = baseline?.id ?? null, scopes = [], observations = [] } = {}, reason = "No saved OEM baseline is available.") {
  const year = validateOemDailyRequest(params);
  const priorDate = previousDate(params.date);
  const baselineId = baseline?.id ?? null;
  const selectionYear = baseline?.selection_year ?? baseline?.selectionYear ?? OEM_TRACKING_SELECTION_YEAR;
  const segments = fuels.flatMap((fuelGroup) => categories.map((vehicleCategory) => {
    const scope = scopes.find((item) => sameScope(item, { ...params, fuelGroup, vehicleCategory }) && equalId(item.baseline_id ?? baselineId, baselineId));
    const expected = { state: params.state, rto: params.rto, fuelGroup, vehicleCategory, selectionYear };
    const scopeRowsMatch = scope && Array.isArray(scope.makers) && Array.isArray(scope.evidence?.makers)
      && scope.makers.length === scope.evidence.makers.length && scope.makers.every((maker) => scope.evidence.makers.some((saved) =>
        equalId(saved.id, maker.id) && saved.name === maker.name && saved.rank === maker.rank && saved.count === count(maker.baselineCount ?? maker.count)))
      && scope.ranking_complete === scope.evidence.rankingComplete && scope.explicit_zero === scope.evidence.explicitZero;
    const validScope = baseline && scopeRowsMatch && proofValid(scope, expected, true);
    const selectionMonth = validScope && scope.evidence.contract === OEM_MONTHLY_SELECTION_CONTRACT ? scope.evidence.month : null;
    const selectionDate = validScope && scope.evidence.contract === OEM_CHART_SELECTION_CONTRACT ? scope.evidence.selectionDate : null;
    const savedMakers = validScope ? (scope.makers ?? []).slice().sort((a, b) => a.rank - b.rank) : [];
    const makers = savedMakers.map((selected) => {
      const id = String(selected.id);
      const maker = { id, name: selected.name, rank: selected.rank, baselineCount: count(selected.baselineCount ?? selected.count),
        currentCount: null, previousCount: null, dailyChange: null, status: "unavailable", reason: null, observedAt: null, previousObservedAt: null };
      const current = observations.find((row) => sameScope(row, scope) && equalId(row.baseline_id, baselineId)
        && equalId(row.maker_id, id) && dateText(row.observation_date) === params.date);
      const previous = observations.find((row) => sameScope(row, scope) && equalId(row.baseline_id, priorBaselineId)
        && equalId(row.maker_id, id) && dateText(row.observation_date) === priorDate);
      const dailyExpected = { state: params.state, rto: params.rto, fuelGroup, vehicleCategory, year, makerId: id, makerName: selected.name, date: params.date };
      if (!proofValid(current, dailyExpected)) {
        maker.reason = current?.error_reason ?? (current ? "Saved current OEM evidence failed validation." : "Current-day OEM evidence is unavailable.");
        return maker;
      }
      maker.currentCount = count(current.cumulative_count);
      maker.observedAt = isoText(current.observed_at);
      if (Number(priorDate.slice(0, 4)) !== year) { maker.reason = "Daily comparison unavailable: calendar year reset."; return maker; }
      if (!proofValid(previous, { ...dailyExpected, date: priorDate }) || previous.calendar_year !== current.calendar_year
        || previous.evidence.filterIdentity !== current.evidence.filterIdentity || previous.evidence.contract !== current.evidence.contract) {
        maker.reason = "Daily comparison unavailable: a compatible preceding-day observation is missing.";
        return maker;
      }
      maker.previousCount = count(previous.cumulative_count);
      maker.previousObservedAt = isoText(previous.observed_at);
      const change = maker.currentCount - maker.previousCount;
      const reportedAt = current.evidence.sourceReportedAt;
      const fresh = reportedAt && Date.parse(reportedAt) > Date.parse(previous.evidence.observedAt)
        && Date.parse(reportedAt) <= Date.parse(current.evidence.observedAt);
      maker.dailyChange = change;
      maker.status = change < 0 ? "correction" : "available";
      maker.reason = change < 0 ? "Source correction: cumulative registrations decreased."
        : change === 0 && !fresh ? "No change in fetched counts; source update time unconfirmed." : null;
      return maker;
    });
    const available = makers.filter((maker) => Number.isSafeInteger(maker.dailyChange)).length;
    const explicitZero = Boolean(validScope && scope.explicit_zero);
    const rankingComplete = Boolean(validScope && scope.ranking_complete);
    const sourceAccountedRanking = Boolean(validScope && sourceAccountsForShortRanking(scope.evidence));
    const status = available && available === makers.length ? "verified" : available ? "partial" : "unavailable";
    const scopeReason = !validScope ? scope?.error_reason ?? (scope?.status === "verified" ? "Saved OEM ranking evidence failed validation." : reason)
      : !makers.length ? explicitZero ? "No named OEMs selected: registrations were explicitly zero for the selection period." : "No named OEMs were verified for this ranking."
      : available < makers.length ? "Daily comparison unavailable for one or more selected OEMs."
      : !rankingComplete && !sourceAccountedRanking ? "Fewer than five named OEMs were verified in the selection period." : null;
    return { fuelGroup, vehicleCategory, status, selectionMonth, selectionDate, rankingComplete, sourceAccountedRanking, explicitZero, reason: scopeReason, makers,
      refresh: scope?.refresh_status ? {status:scope.refresh_status,attemptedAt:isoText(scope.refresh_attempted_at),reason:scope.refresh_error_reason} : null };
  }));
  return { ...params, year, selectionYear, baselineId, metricKind: "registration_observed_daily_change", timezone: OEM_TRACKING_TIMEZONE,
    source: OEM_TRACKING_SOURCE, segments };
}

export async function getDailyOemTrackingBatch({ members, date }, queryImpl = query) {
  for (const member of members) validateOemDailyRequest({ ...member, date });
  const unavailable = (reason) => members.map((member) => dailyOemPayload({ ...member, date }, {}, reason));
  if (!members.length) return [];
  if (queryImpl === query && !hasDatabaseUrl()) return unavailable("Saved daily OEM database is not configured.");
  try {
    // Choose the version that was activated by this report date, so future refreshes cannot rewrite historical reports.
    const baseline = await getOemBaselineForDate(date, queryImpl);
    const priorDate = previousDate(date);
    const priorBaselineId = baseline?.effective_date === date
      ? (await getOemBaselineForDate(priorDate, queryImpl))?.id ?? null : baseline?.id ?? null;
    if (!baseline) return unavailable("No OEM baseline was established by this observation date.");
    const memberJson = JSON.stringify(members.map(({ state, rto }) => ({ state, rto })));
    const [scopeResult, observationResult] = await Promise.all([
      queryImpl(`${scopesSql.replace('from rto_oem_tracking_scopes s', `,a.status as refresh_status,a.attempted_at as refresh_attempted_at,a.error_reason as refresh_error_reason
        from rto_oem_tracking_scopes s left join lateral (select status,attempted_at,error_reason from rto_oem_tracking_refresh_attempts
          where baseline_id=s.baseline_id and state=s.state and rto=s.rto and fuel_group=s.fuel_group and vehicle_category=s.vehicle_category and observation_date=$3::date
          order by attempted_at desc,id desc limit 1) a on true`)} where s.baseline_id=$1 and exists (select 1 from jsonb_to_recordset($2::jsonb) as m(state text,rto text) where m.state=s.state and m.rto=s.rto)`, [baseline.id, memberJson,date]),
      queryImpl(`select o.*,o.observation_date::text as observation_date from rto_oem_tracking_observations o
        where ((o.baseline_id=$1 and o.observation_date=$3::date) or (o.baseline_id=$4 and o.observation_date=$3::date-1))
        and exists (select 1 from jsonb_to_recordset($2::jsonb) as m(state text,rto text) where m.state=o.state and m.rto=o.rto)`, [baseline.id, memberJson, date, priorBaselineId]),
    ]);
    return members.map((member) => dailyOemPayload({ ...member, date }, { baseline, priorBaselineId, scopes: scopeResult.rows.map(scopeAliases), observations: observationResult.rows }, "No saved OEM ranking for this RTO scope."));
  } catch (error) {
    if (error.code !== "42P01") throw error;
    return unavailable("OEM tracking storage migration has not been applied.");
  }
}

export async function getDailyOemTracking(params, queryImpl = query) {
  validateOemDailyRequest(params);
  return (await getDailyOemTrackingBatch({ members: [{ state: params.state, rto: params.rto }], date: params.date }, queryImpl))[0];
}

export function dailyOemCsvRows(payload) {
  if (!payload) return [];
  return [[], ["Daily OEM registrations: observed net change"],
    ["state", "rto", "observation_date", "selection_year", "baseline_id", "fuel", "category", "selection_rank", "maker_id", "maker", "selection_registrations", "current_ytd", "previous_ytd", "daily_change", "status", "observed_at", "previous_observed_at", "ranking_complete", "reason", "selection_month", "shortlist_selected_on"],
    ...payload.segments.flatMap((segment) => (segment.makers.length ? segment.makers : [{}]).map((maker) => [payload.state, payload.rto, payload.date,
      payload.selectionYear, payload.baselineId ?? "", segment.fuelGroup, segment.vehicleCategory, maker.rank ?? "", maker.id ?? "", maker.name ?? "",
      maker.baselineCount ?? "", maker.currentCount ?? "", maker.previousCount ?? "", maker.dailyChange ?? "", maker.status ?? segment.status,
      maker.observedAt ?? "", maker.previousObservedAt ?? "", segment.rankingComplete, maker.reason ?? segment.reason ?? "", segment.selectionMonth ?? "", segment.selectionDate ?? ""]))];
}

export function dailyOemHtml(payload) {
  if (!payload) return "";
  const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const observed = (value) => value && Number.isFinite(Date.parse(value)) ? new Intl.DateTimeFormat("en-IN", {
    timeZone: OEM_TRACKING_TIMEZONE, day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(new Date(value)) : "";
  return `<section><h2>Daily OEM registrations</h2><p>Tracking shortlist · Observed net changes on ${escape(payload.date)} (IST). Source: VAHAN Public Dashboard.</p><table><thead><tr><th>Fuel / category</th><th>Rank / OEM</th><th>Daily change</th><th>Current YTD</th><th>Previous YTD</th><th>Current observation (IST)</th><th>Previous observation (IST)</th><th>Availability</th></tr></thead><tbody>${payload.segments.flatMap((s) => (s.makers.length ? s.makers : [{}]).map((m) => `<tr><td>${escape(s.fuelGroup)} / ${escape(s.vehicleCategory)}</td><td>${escape(m.rank)} ${escape(m.name ?? "Unavailable")}</td><td>${escape(m.dailyChange ?? "Unavailable")}</td><td>${escape(m.currentCount)}</td><td>${escape(m.previousCount)}</td><td>${escape(observed(m.observedAt))}</td><td>${escape(observed(m.previousObservedAt))}</td><td>${escape(m.reason ?? s.reason ?? m.status)}</td></tr>`)).join("")}</tbody></table><h3>Shortlist source counts</h3><table><thead><tr><th>Fuel / category</th><th>Rank / OEM</th><th>Registrations</th><th>Selection period</th></tr></thead><tbody>${payload.segments.flatMap((s) => s.makers.map((m) => `<tr><td>${escape(s.fuelGroup)} / ${escape(s.vehicleCategory)}</td><td>${escape(m.rank)} ${escape(m.name)}</td><td>${escape(m.baselineCount)}</td><td>${escape(s.selectionDate ?? s.selectionMonth ?? payload.selectionYear)}</td></tr>`)).join("")}</tbody></table></section>`;
}
