import crypto from "node:crypto";
import { hasDatabaseUrl, query } from "./db.mjs";

export const PUBLIC_DASHBOARD_SOURCE_URL =
  "https://analytics.parivahan.gov.in/analytics/publicdashboard/vahan?lang=en";

const CANONICAL_FILTER_FIELDS = [
  "from",
  "to",
  "state",
  "rto",
  "rtoSearch",
  "fuelFilters",
  "selectedFuelTypes",
  "excludedFuelTypes",
  "fuelSegment",
  "fuelType",
  "vehicleCategories",
  "norms",
  "vehicleClasses",
  "selectedVehicleGroups",
  "selectedVehicleClasses",
  "selectedVehicleCategories",
  "selectedNorms",
  "excludedVehicleGroups",
  "excludedVehicleCategories",
  "excludedNorms",
  "excludedVehicleClasses",
];

function stableValue(value) {
  if (Array.isArray(value)) {
    return value.map(stableValue).sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)));
  }
  if (!value || typeof value !== "object") return value ?? null;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, stableValue(value[key])]),
  );
}

export function canonicalRefreshFilters(filters = {}) {
  const selected = Object.fromEntries(
    CANONICAL_FILTER_FIELDS
      .filter((field) => filters[field] !== undefined && filters[field] !== null && filters[field] !== "")
      .map((field) => [field, filters[field]]),
  );
  return stableValue(selected);
}

export function canonicalRefreshJson(filters = {}) {
  return JSON.stringify(canonicalRefreshFilters(filters));
}

export function canonicalRefreshKey(filters = {}, refreshGroups = []) {
  const payload = JSON.stringify({
    filters: canonicalRefreshFilters(filters),
    months: stableValue(refreshGroups.map((group) => ({
      year: Number(group.year),
      months: [...new Set(group.months ?? [])].map(Number).sort((a, b) => a - b),
    }))),
    sourceUrl: PUBLIC_DASHBOARD_SOURCE_URL,
  });
  return crypto.createHash("sha256").update(payload).digest("hex");
}

export function publicDashboardRefreshEligibility(filters = {}) {
  if (!filters.from || !filters.to) return { eligible: false, reason: "A complete month range is required." };
  const selectedCategories = new Set((filters.vehicleCategories ?? []).map((label) => String(label).trim().toUpperCase()));
  const excludedCategories = (filters.excludedVehicleCategories ?? []).map((label) => String(label).trim().toUpperCase());
  const isFourWheelerPair = selectedCategories.has("LIGHT MOTOR VEHICLE") && selectedCategories.has("LIGHT PASSENGER VEHICLE");
  const onlyImplicitFourWheelerExclusion = isFourWheelerPair
    && excludedCategories.length === 1
    && excludedCategories[0] === "FOUR WHEELER (INVALID CARRIAGE)";
  if (
    filters.excludedVehicleGroups?.length
    || filters.excludedNorms?.length
    || filters.excludedVehicleClasses?.length
    || (excludedCategories.length && !onlyImplicitFourWheelerExclusion)
  ) {
    return { eligible: false, reason: "Excluded dashboard filters cannot be verified against the public monthly endpoint." };
  }
  if (filters.selectedVehicleGroups?.length) {
    return { eligible: false, reason: "Broad vehicle-group filters are not yet mapped to the public monthly endpoint." };
  }
  // The Public Dashboard exposes vehicle sub-categories, classes, emissions,
  // and fuels as inclusive multi-select controls.  The scraper serializes
  // categories/classes/norms as the dashboard's array parameters and collects
  // every selected fuel independently so each saved row retains its fuel
  // identity.  Do not reintroduce a one-value gate for these controls.
  return { eligible: true, reason: null };
}

export async function createQueryRefreshAudit({
  canonicalKey,
  filters,
  requestedMonths,
  coverage,
  refreshJobId = null,
  outcome,
  sourceUrl = PUBLIC_DASHBOARD_SOURCE_URL,
} = {}) {
  if (!hasDatabaseUrl()) return { skipped: true, id: null };
  const result = await query(
    `
      insert into query_refresh_audits (
        canonical_key, filters_json, requested_months_json, coverage_json,
        refresh_job_id, source_url, outcome
      ) values ($1, $2::jsonb, $3::jsonb, $4::jsonb, $5, $6, $7)
      returning id
    `,
    [
      canonicalKey,
      canonicalRefreshJson(filters),
      JSON.stringify(requestedMonths ?? []),
      JSON.stringify(coverage ?? {}),
      refreshJobId,
      sourceUrl,
      outcome,
    ],
  );
  return { skipped: false, id: Number(result.rows[0]?.id ?? 0) || null };
}

export async function updateQueryRefreshAudit(id, { outcome, refreshJobId, error, coverage } = {}) {
  if (!id || !hasDatabaseUrl()) return { skipped: true };
  await query(
    `
      update query_refresh_audits
      set outcome = coalesce($2, outcome),
          refresh_job_id = coalesce($3, refresh_job_id),
          error_message = case when $6::boolean then $4 else error_message end,
          coverage_json = coalesce($5::jsonb, coverage_json),
          updated_at = now()
      where id = $1
    `,
    [id, outcome ?? null, refreshJobId ?? null, error ?? null, coverage === undefined ? null : JSON.stringify(coverage), error !== undefined],
  );
  return { skipped: false };
}
