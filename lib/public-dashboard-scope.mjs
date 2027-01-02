import { createHash } from "node:crypto";
import { fetchPublicDashboardWithRetry } from "./public-dashboard-request.mjs";
import { validateDerivedZero, ZERO_PROOF_METHOD } from "./public-registration-zero.mjs";
import { strictRegistrationCount } from "./rto-registration-scopes.mjs";

export const PUBLIC_SCOPE_CONTRACT = "public-stock-v2";
export const PUBLIC_REGISTRATION_SCOPE_CONTRACT = "public-registration-mtd-v1";
export const PUBLIC_ORIGIN = "https://analytics.parivahan.gov.in";
export const PUBLIC_PAGE_PATH = "/analytics/publicdashboard/vahan?lang=en";
const cache = new WeakMap();
const normalize = (value) => String(value ?? "").replace(/\s+/g, " ").trim().toUpperCase();
const aliases = new Map([["OD", "OR"], ["TS", "TG"], ["UA", "UK"]]);
const canonicalCode = (value) => aliases.get(value) ?? value;
// Explicit cohort-name crosswalk observed in the live /analytics/json_rtos catalog
// on 2026-09-09. Both the exact source name and office code must still match.
// Never use fuzzy names or a numeric prefix alone to choose a dropdown value.
const officeNames = new Map([
  ["DL:3:SOUTH (LADO SARAI)", "SOUTH DELHI"],
  ["DL:9:SOUTH WEST (DWARKA)", "DWARKA"],
  ["DL:10:CENTRAL (RAJA GARDEN)", "RAJOURI GARDEN"],
  ["DL:4:WEST (HARI NAGAR)", "JANAKPURI"],
  ["DL:12:NORTH (BURARI)", "VASANT VIHAR"],
  ["DL:52:TAXI UNIT HQ", "BURARI TAXI UNIT"],
  ["DL:11:OUTER NORTH (ROHINI-I)", "ROHINI"],
  ["DL:5:NORTH EAST (LONI)", "LONI ROAD"],
  ["DL:8:CENTRAL NORTH (WAZIRPUR)", "WAZIRPUR"],
  ["DL:13:NORTH WEST (ROHINI-II)", "SURAJMAL VIHAR"],
  ["DL:6:SOUTH EAST (SARAI KALE KHAN)", "SARAI KALE KHAN"],
  ["MH:16:RTO AHILYANAGAR", "RTO AHEMEDNAGAR"],
]);

function decode(value) {
  const entities = { "&amp;": "&", "&quot;": '"', "&#39;": "'", "&apos;": "'", "&lt;": "<", "&gt;": ">" };
  // Decode exactly once; an encoded entity must not become a second entity.
  return value.replace(/&(?:amp|quot|apos|lt|gt|#39);/g, (entity) => entities[entity]);
}

export function publicSelectOptions(html, id) {
  const attribute = (text, name) => text.match(new RegExp(`\\b${name}\\s*=\\s*(["'])(.*?)\\1`, "i"))?.[2];
  const select = [...String(html).matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/gi)]
    .find((match) => attribute(match[1], "id") === id);
  if (!select) throw new Error(`Public Dashboard catalog lacks ${id}.`);
  return [...select[2].matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi)]
    .map((match) => {
      // Catalog labels are plain text. Reject unexpected markup, do not try to
      // sanitize malformed HTML into a seemingly valid office or state name.
      if (/[<>]/.test(match[2])) throw new Error("Public Dashboard option label contains unexpected markup.");
      return { value: decode(attribute(match[1], "value") ?? ""), label: decode(match[2].trim()) };
    });
}

export function resolvePublicState(options, state) {
  const label = normalize(state).replace(/^ORISSA$/, "ODISHA").replace(/^PONDICHERRY$/, "PUDUCHERRY").replace("JAMMU AND KASHMIR", "JAMMU & KASHMIR");
  const matches = options.filter((item) => item.value && normalize(item.label) === label);
  if (matches.length !== 1) throw new Error(`Public Dashboard state mapping is missing or ambiguous: ${state}.`);
  return matches[0];
}

export function resolvePublicRto(catalog, wanted, stateCode) {
  if (!Array.isArray(catalog) || !catalog.length) throw new Error("Public Dashboard RTO catalog is empty or invalid.");
  const identity = (text) => {
    const value = normalize(text).replace(/\s*\(\s*\d{1,2}-[A-Z]{3}-\d{4}\s*\)\s*$/, "");
    const code = value.match(/\b([A-Z]{2})\s*-?\s*0*(\d{1,3})\b/);
    if (!code) throw new Error(`Public Dashboard RTO identity is invalid: ${text}.`);
    return { code: canonicalCode(code[1]), number: String(Number(code[2])), name: value.slice(0, code.index).replace(/[\s-]+$/, "") };
  };
  const expected = identity(wanted);
  if (expected.code !== stateCode) throw new Error("Public Dashboard RTO/state mismatch.");
  const expectedName = officeNames.get(`${expected.code}:${expected.number}:${expected.name}`) ?? expected.name;
  const matches = catalog.filter((item) => {
    if (item.stateCode !== stateCode) throw new Error("Public Dashboard RTO catalog contains a different state.");
    const actual = identity(item.rtoName);
    return actual.code === expected.code && actual.number === expected.number && actual.name === expectedName;
  });
  if (matches.length !== 1 || !/^\d+$/.test(String(matches[0].rtoCode)) || Number(matches[0].rtoCode) <= 0) {
    throw new Error(`Public Dashboard exact RTO mapping is missing or ambiguous: ${wanted}.`);
  }
  return matches[0];
}

export function verifiedRtoSourceSql(alias = "r") {
  if (!/^[a-z]+$/.test(alias)) throw new Error("Invalid SQL alias.");
  const v = `${alias}.evidence->'validation'`;
  return `(${v}->>'contract' = '${PUBLIC_SCOPE_CONTRACT}'
    and ${v}->'mapping'->>'state' = ${alias}.state
    and ${v}->'mapping'->>'rto' = ${alias}.rto
    and ${v}->'mapping'->>'stateCode' = ${alias}.evidence->'filters'->>'stateCode'
    and ${v}->'mapping'->>'rtoCode' = ${alias}.evidence->'filters'->>'rtoCode'
    and ${v}->'headlineTotal' = to_jsonb(${alias}.report_total)
    and ${v}->'sourceRowCount' = to_jsonb(${alias}.source_row_count)
    and ${v}->>'requestHash' ~ '^[a-f0-9]{64}$'
    and ${v}->>'responseHash' ~ '^[a-f0-9]{64}$'
    and ${v}->'mapping'->>'catalogHash' ~ '^[a-f0-9]{64}$'
    and ${v}->>'timePeriod' = '2'
    and ${alias}.source = 'vahan-public-dashboard'
    and ${alias}.metric_kind = 'active_stock'
    and (${alias}.scraped_at at time zone 'Asia/Kolkata')::date = ${alias}.snapshot_date
    and ${alias}.target_month = to_char(${alias}.snapshot_date, 'YYYY-MM')
    and ${alias}.evidence->'filters'->>'archiveScope' = 'ACTIVE_ONLY'
    and ${alias}.fuel_group in ('EV', 'ICE')
    and ${alias}.vehicle_category in ('2W', '3W', '4W')
    and ${alias}.source_row_count between 0 and 5
    and ${alias}.evidence->'topMakerRows' = (
      select coalesce(jsonb_agg(jsonb_build_object('maker', s.oem, 'vehicle_count', s.vehicle_count, 'rank', s.source_rank) order by s.source_rank), '[]'::jsonb)
      from rto_daily_snapshots s
      where s.report_id = ${alias}.id and s.scrape_run_id = ${alias}.run_id
        and s.state = ${alias}.state and s.rto = ${alias}.rto
        and s.fuel_group = ${alias}.fuel_group and s.vehicle_category = ${alias}.vehicle_category
        and s.snapshot_date = ${alias}.snapshot_date and s.metric_kind = 'active_stock'
        and s.scrape_status in ('success', 'late_fill'))
    and (${alias}.report_total > 0 or ${v}->'zeroConfirmed' = 'true'::jsonb))`;
}

export function verifiedRtoRegistrationSourceSql(alias = "r") {
  if (!/^[a-z]+$/.test(alias)) throw new Error("Invalid SQL alias.");
  const v = `${alias}.evidence->'validation'`;
  return `(${v}->>'contract' = '${PUBLIC_REGISTRATION_SCOPE_CONTRACT}'
    and ${v}->'mapping'->>'state' = ${alias}.state
    and ${v}->'mapping'->>'rto' = ${alias}.rto
    and ${v}->'mapping'->>'stateCode' = ${alias}.evidence->'filters'->>'stateCode'
    and ${v}->'mapping'->>'rtoCode' = ${alias}.evidence->'filters'->>'rtoCode'
    and ${v}->'monthToDateTotal' = to_jsonb(${alias}.report_total)
    and ${v}->>'requestHash' ~ '^[a-f0-9]{64}$'
    and ${v}->>'responseHash' ~ '^[a-f0-9]{64}$'
    and ${v}->'mapping'->>'catalogHash' ~ '^[a-f0-9]{64}$'
    and ${v}->>'timePeriod' = '0'
    and ${v}->>'calendarType' = '3'
    and ${v}->>'targetMonth' = ${alias}.target_month
    and ${alias}.source = 'vahan-public-dashboard'
    and ${alias}.metric_kind = 'registration_month_to_date'
    and (${alias}.scraped_at at time zone 'Asia/Kolkata')::date = ${alias}.snapshot_date
    and ${alias}.target_month = to_char(${alias}.snapshot_date, 'YYYY-MM')
    and ${alias}.evidence->'filters'->>'archiveScope' = 'ACTIVE_ONLY'
    and ${alias}.fuel_group in ('EV', 'ICE')
    and ${alias}.vehicle_category in ('2W', '3W', '4W')
    and ${alias}.source_row_count between 0 and 5
    and (( ${alias}.evidence->'oem'->>'status' = 'unavailable'
      and nullif(${alias}.evidence->'oem'->>'reason', '') is not null
      and ${alias}.source_row_count = 0)
      or (${alias}.evidence->'oem'->>'status' = 'verified'
        and ${alias}.evidence->'oem'->'validation'->>'contract' = '${PUBLIC_REGISTRATION_SCOPE_CONTRACT}'
        and ${alias}.evidence->'oem'->'validation'->>'targetMonth' = ${alias}.target_month
        and ${alias}.evidence->'oem'->'validation'->>'calendarType' = '3'
        and ${alias}.evidence->'oem'->'validation'->>'timePeriod' = '0'
        and ${alias}.evidence->'oem'->'validation'->'filters' = ${alias}.evidence->'filters'
        and ${alias}.evidence->'oem'->'validation'->>'requestUrl' like 'https://analytics.parivahan.gov.in/analytics/publicdashboard/%'
        and ${alias}.evidence->'oem'->'validation'->>'requestHash' ~ '^[a-f0-9]{64}$'
        and ${alias}.evidence->'oem'->'validation'->>'responseHash' ~ '^[a-f0-9]{64}$'
        and ${alias}.evidence->'oem'->'topFiveTotal' = (
          select to_jsonb(coalesce(sum(s.vehicle_count), 0)::int)
          from rto_daily_snapshots s
          where s.report_id = ${alias}.id and s.metric_kind = 'registration_month_to_date')
        and ${alias}.evidence->'oem'->'otherUntracked' = to_jsonb(${alias}.report_total - (${alias}.evidence->'oem'->>'topFiveTotal')::int)
        and ${alias}.evidence->'topMakerRows' = (
          select coalesce(jsonb_agg(jsonb_build_object('maker', s.oem, 'vehicle_count', s.vehicle_count, 'rank', s.source_rank) order by s.source_rank), '[]'::jsonb)
          from rto_daily_snapshots s
          where s.report_id = ${alias}.id and s.metric_kind = 'registration_month_to_date')
        and ${alias}.source_row_count = (
          select count(*)::int from rto_daily_snapshots s
          where s.report_id = ${alias}.id and s.metric_kind = 'registration_month_to_date')))
    and (${alias}.report_total > 0 or ${v}->'zeroConfirmed' = 'true'::jsonb)
    and ((
      coalesce(${v}->>'zeroSource','') = ''
      and not (${v} ? 'zeroProof')
      and (${alias}.report_total > 0 or ${alias}.explicit_zero = true)
    ) or (
      ${alias}.report_total = 0 and ${alias}.explicit_zero = false and ${v}->>'zeroSource' = '${ZERO_PROOF_METHOD}'
      and ${v}->'zeroProof'->>'method' = '${ZERO_PROOF_METHOD}'
      and ${v}->'zeroProof'->>'targetMonth' = ${alias}.target_month
      and ${v}->'zeroProof'->'missing' @> jsonb_build_array(${alias}.fuel_group)
      and jsonb_typeof(${v}->'zeroProof'->'unionTotal') = 'number'
      and ${v}->'zeroProof'->'unionTotal' = ${v}->'zeroProof'->'knownTotal'
      and ${v}->'zeroProof'->'segments'->${alias}.fuel_group->>'requestHash' = ${v}->>'requestHash'
      and ${v}->'zeroProof'->'segments'->${alias}.fuel_group->>'responseHash' = ${v}->>'responseHash'
      and ${v}->'zeroProof'->'segments'->${alias}.fuel_group->>'observedAt' = ${v}->>'observedAt'
      and ${v}->'zeroProof'->'unionBefore'->>'responseHash' = ${v}->'zeroProof'->'unionAfter'->>'responseHash'
      and ${v}->'zeroProof'->'unionBefore'->>'responseHash' ~ '^[a-f0-9]{64}$'
      and jsonb_typeof(${v}->'zeroProof'->'unionBefore'->'responseJson') = 'string'
      and jsonb_typeof(${v}->'zeroProof'->'unionAfter'->'responseJson') = 'string'
      and jsonb_typeof(${v}->'zeroProof'->'segments'->'EV'->'responseJson') = 'string'
      and jsonb_typeof(${v}->'zeroProof'->'segments'->'ICE'->'responseJson') = 'string'
      and ${v}->'zeroProof'->'unionBefore'->'mapping'->>'catalogHash' = ${v}->'mapping'->>'catalogHash'
      and ${v}->'zeroProof'->'unionAfter'->'mapping'->>'catalogHash' = ${v}->'mapping'->>'catalogHash'
      and ${v}->'zeroProof'->'unionBefore'->>'responseHash' = encode(sha256(convert_to(${v}->'zeroProof'->'unionBefore'->>'responseJson', 'UTF8')), 'hex')
      and ${v}->'zeroProof'->'unionBefore'->>'requestHash' = encode(sha256(convert_to('/analytics/publicdashboard/vahandashboard/durationWiseRegistrationTable?' || (${v}->'zeroProof'->'unionBefore'->>'query'), 'UTF8')), 'hex')
      and ${v}->'zeroProof'->'unionAfter'->>'responseHash' = encode(sha256(convert_to(${v}->'zeroProof'->'unionAfter'->>'responseJson', 'UTF8')), 'hex')
      and ${v}->'zeroProof'->'unionAfter'->>'requestHash' = encode(sha256(convert_to('/analytics/publicdashboard/vahandashboard/durationWiseRegistrationTable?' || (${v}->'zeroProof'->'unionAfter'->>'query'), 'UTF8')), 'hex')
      and ${v}->'zeroProof'->'segments'->'EV'->>'responseHash' = encode(sha256(convert_to(${v}->'zeroProof'->'segments'->'EV'->>'responseJson', 'UTF8')), 'hex')
      and ${v}->'zeroProof'->'segments'->'EV'->>'requestHash' = encode(sha256(convert_to('/analytics/publicdashboard/vahandashboard/durationWiseRegistrationTable?' || (${v}->'zeroProof'->'segments'->'EV'->>'query'), 'UTF8')), 'hex')
      and ${v}->'zeroProof'->'segments'->'ICE'->>'responseHash' = encode(sha256(convert_to(${v}->'zeroProof'->'segments'->'ICE'->>'responseJson', 'UTF8')), 'hex')
      and ${v}->'zeroProof'->'segments'->'ICE'->>'requestHash' = encode(sha256(convert_to('/analytics/publicdashboard/vahandashboard/durationWiseRegistrationTable?' || (${v}->'zeroProof'->'segments'->'ICE'->>'query'), 'UTF8')), 'hex')
    )))`;
}

export function validatePublicStockEvidence(report) {
  const v = report.evidence?.validation;
  const filters = report.evidence?.filters;
  const categories = report.evidence?.categories;
  const makerTotal = report.rows.reduce((sum, row) => sum + strictRegistrationCount(row.vehicle_count ?? row.vehicleCount), 0);
  if(!Number.isSafeInteger(makerTotal)||makerTotal>report.reportTotal)throw new Error("Invalid VAHAN report: maker counts do not reconcile.");
  const hex = (value) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
  if (v?.contract !== PUBLIC_SCOPE_CONTRACT || v.mapping?.state !== report.state || v.mapping?.rto !== report.rto
    || !hex(v.mapping?.catalogHash) || !hex(v.requestHash) || !hex(v.responseHash)
    || !Number.isFinite(Date.parse(v.verifiedAt)) || v.headlineTotal !== report.reportTotal
    || v.sourceRowCount !== report.rows?.length
    || v.mapping.stateCode !== filters?.stateCode || v.mapping.rtoCode !== filters?.rtoCode
    || !filters?.vehicleCategories?.length || !filters?.fuels?.length || filters?.archiveScope !== "ACTIVE_ONLY"
    || v.timePeriod !== "2" || report.metricKind !== "active_stock" || report.source !== "vahan-public-dashboard"
    || !Array.isArray(categories) || categories.reduce((sum, row) => sum + row.count, 0) !== report.reportTotal
    || categories.some((row) => !filters.vehicleCategories.includes(row.category) || !Number.isSafeInteger(row.count) || row.count < 0)
    || v.topFiveTotal !== makerTotal || report.evidence.topFiveTotal !== makerTotal
    || JSON.stringify(report.evidence.topMakerRows) !== JSON.stringify(report.rows)
    || (report.reportTotal === 0 && v.zeroConfirmed !== true)) {
    throw new Error("Invalid VAHAN report: source scope evidence is unverified.");
  }
}

export function validatePublicRegistrationEvidence(report) {
  if(!Number.isSafeInteger(report?.reportTotal)||report.reportTotal<0||!Array.isArray(report.rows)||
    report.rows.some(row=>strictRegistrationCount(row?.vehicle_count??row?.vehicleCount)===null))
    throw new Error("Invalid VAHAN report: missing or malformed registration count.");
  const v = report.evidence?.validation;
  const filters = report.evidence?.filters;
  const oem = report.evidence?.oem;
  const hex = (value) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
  const validOemStatus = oem?.status === "verified" || (oem?.status === "unavailable" && Boolean(oem.reason));
  const makerTotal = report.rows.reduce((sum, row) => sum + strictRegistrationCount(row.vehicle_count ?? row.vehicleCount), 0);
  if(!Number.isSafeInteger(makerTotal)||makerTotal>report.reportTotal)throw new Error("Invalid VAHAN report: maker counts do not reconcile.");
  const makerValidation = oem?.validation;
  const makerVerified = oem?.status !== "verified" || (
    makerValidation?.contract === PUBLIC_REGISTRATION_SCOPE_CONTRACT
    && makerValidation.targetMonth === v?.targetMonth
    && makerValidation.calendarType === "3"
    && makerValidation.timePeriod === "0"
    && JSON.stringify(makerValidation.filters) === JSON.stringify(filters)
    && monthlyMakerRequestMatchesHeadline(makerValidation.requestUrl, filters)
    && hex(makerValidation.requestHash)
    && hex(makerValidation.responseHash)
    && Number.isFinite(Date.parse(makerValidation.observedAt))
    && oem.topFiveTotal === makerTotal
    && oem.otherUntracked === report.reportTotal - makerTotal
    && report.evidence.topFiveTotal === makerTotal
    && JSON.stringify(report.evidence.topMakerRows) === JSON.stringify(report.rows)
  );
  // Reconciled zeros require re-verification of the original four exact source receipts.
  if ((v?.zeroSource !== undefined || v?.zeroProof !== undefined || (report.reportTotal === 0 && report.explicitZero !== true)) && !validateDerivedZero(report)) {
    throw new Error("Invalid VAHAN report: derived registration zero proof is unverified.");
  }
  if (v?.contract !== PUBLIC_REGISTRATION_SCOPE_CONTRACT
    || v.mapping?.state !== report.state || v.mapping?.rto !== report.rto
    || !hex(v.mapping?.catalogHash) || !hex(v.requestHash) || !hex(v.responseHash)
    || !Number.isFinite(Date.parse(v.observedAt)) || v.monthToDateTotal !== report.reportTotal
    || v.mapping.stateCode !== filters?.stateCode || v.mapping.rtoCode !== filters?.rtoCode
    || !filters?.vehicleCategories?.length || !filters?.fuels?.length
    || filters?.archiveScope !== "ACTIVE_ONLY" || filters?.targetMonth !== v.targetMonth
    || v.timePeriod !== "0" || v.calendarType !== "3"
    || report.metricKind !== "registration_month_to_date" || report.source !== "vahan-public-dashboard"
    || !validOemStatus || !makerVerified || (oem.status === "unavailable" && report.rows?.length)
    || (oem.status === "verified" && v.sourceRowCount !== report.rows?.length)
    || (report.reportTotal === 0 && v.zeroConfirmed !== true)) {
    throw new Error("Invalid VAHAN report: monthly registration source evidence is unverified.");
  }
}

function monthlyMakerRequestMatchesHeadline(requestUrl, filters) {
  let url;
  try { url = new URL(requestUrl); } catch { return false; }
  if (url.origin !== "https://analytics.parivahan.gov.in"
    || !url.pathname.startsWith("/analytics/publicdashboard/")) return false;
  const q = url.searchParams;
  const sameList = (name, values = []) => JSON.stringify(q.getAll(name).sort()) === JSON.stringify([...values].sort());
  const year = String(filters?.targetMonth ?? "").slice(0, 4);
  return q.get("targetMonth") === filters?.targetMonth
    && q.get("calendarType") === "3" && q.get("timePeriod") === "0"
    && q.get("fromYear") === year && q.get("toYear") === year
    && q.get("stateCode") === filters?.stateCode && q.get("rtoCode") === filters?.rtoCode
    && sameList("vehicleSubCategories[]", filters?.vehicleCategories)
    && sameList("vehicleClasses[]", filters?.vehicleClasses)
    && sameList("vehicleFuels[]", filters?.fuels)
    && sameList("vehicleStatus[]", [])
    && q.get("archiveTypeAC") === "ACTIVE_COMPLIANT"
    && q.get("archiveTypeANC") === "ACTIVE_NON_COMPLIANT"
    && !q.get("archiveTypePA") && !q.get("archiveTypeTA") && !q.get("archiveTypeNA");
}

export async function resolvePublicStockScope({ state, rto, vehicleCategories, vehicleClasses, fuels, fetchImpl = fetch, beforeRequest = async () => {}, timeoutMs = 25000, maxRequestAttempts = 1 }) {
  let entries = cache.get(fetchImpl);
  if (!entries) { entries = new Map(); cache.set(fetchImpl, entries); }
  const load = async (path, json) => {
    const key = path;
    const cached = entries.get(key);
    if (cached && Date.now() - cached.at < 3600000) return cached.promise;
    const promise = (async () => {
      const response = await fetchPublicDashboardWithRetry(PUBLIC_ORIGIN + path, { fetchImpl, timeoutMs, maxAttempts: maxRequestAttempts, beforeRequest, headers: { accept: json ? "application/json" : "text/html", "x-requested-with": "XMLHttpRequest" } });
      if (!response.ok) throw new Error(`Public Dashboard catalog returned HTTP ${response.status}.`);
      return json ? response.json() : response.text();
    })();
    entries.set(key, { at: Date.now(), promise });
    try { return await promise; } catch (error) { entries.delete(key); throw error; }
  };
  const html = await load(PUBLIC_PAGE_PATH, false);
  const selectedState = resolvePublicState(publicSelectOptions(html, "stateCode"), state);
  const catalog = await load(`/analytics/json_rtos?stateCode=${encodeURIComponent(selectedState.value)}`, true);
  const selectedRto = resolvePublicRto(catalog, rto, selectedState.value);
  const values = (id, wanted) => {
    const options = publicSelectOptions(html, id);
    return wanted.map((value) => {
      const matches = options.filter((option) => normalize(option.value) === normalize(value) || normalize(option.label) === normalize(value));
      if (matches.length !== 1 || !matches[0].value) throw new Error(`Public Dashboard filter mapping is invalid: ${id}=${value}.`);
      return matches[0].value;
    });
  };
  if (!vehicleCategories?.length || !fuels?.length) throw new Error("RTO stock requests require explicit category and fuel filters.");
  return {
    stateCode: selectedState.value, rtoCode: String(selectedRto.rtoCode),
    vehicleCategories: values("vehicleSubCategory", vehicleCategories),
    vehicleClasses: values("vehicleClass", vehicleClasses ?? []), fuels: values("vehicleFuel", fuels),
    mapping: { state, rto, stateLabel: selectedState.label, rtoLabel: selectedRto.rtoName, stateCode: selectedState.value, rtoCode: String(selectedRto.rtoCode), catalogHash: createHash("sha256").update(JSON.stringify(catalog)).digest("hex"), verifiedAt: new Date().toISOString() },
  };
}

// Registration and stock requests use the same exact option catalogs. The
// metric contract is determined by the request's timePeriod and endpoint, not
// by a different state/RTO/category resolver.
export const resolvePublicRegistrationScope = resolvePublicStockScope;
