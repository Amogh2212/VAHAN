import { verifyStoredClosedRtoMonth } from "./rto-closed-month-evidence.mjs";
import { fetchPublicRtoRegistrationSegment } from "./public-dashboard-client.mjs";
import {
  RTO_DAILY_CATEGORIES, RTO_DAILY_CATEGORY_FILTERS, RTO_DAILY_FUEL_GROUPS, RTO_DAILY_FUEL_FILTERS,
  snapshotDateKey, validateRtoDailyReport,
} from "./rto-daily-snapshots.mjs";

export function closedRegistrationMonth(month, today = snapshotDateKey()) {
  return typeof month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && month < today.slice(0, 7);
}

// The historical query requests exactly the same active-only 2W/3W/4W scopes
// as Daily, but its observation date is never inserted into the Daily ledger.
export async function fetchClosedRtoMonth({
  state, rto, month, fetchSegment = fetchPublicRtoRegistrationSegment, beforeRequest,
} = {}) {
  if (!closedRegistrationMonth(month) || !state?.trim() || !rto?.trim()) {
    throw new Error("A closed IST month and an exact state and RTO are required.");
  }
  const scopes = [];
  const missing = [];
  for (const fuelGroup of RTO_DAILY_FUEL_GROUPS) {
    for (const vehicleCategory of RTO_DAILY_CATEGORIES) {
      try {
        const result = await fetchSegment({
          state, rto, targetMonth: month, ...RTO_DAILY_CATEGORY_FILTERS[vehicleCategory],
          fuels: RTO_DAILY_FUEL_FILTERS[fuelGroup], beforeRequest,
        });
        validateRtoDailyReport({
          status: "success", filtersConfirmed: Boolean(result.validation), state, rto, fuelGroup, vehicleCategory,
          reportTotal: result.total, rows: [], explicitZero: result.explicitZero,
          metricKind: result.metricKind, source: result.source,
          evidence: { validation: result.validation, filters: result.filters, oem: result.oem },
        }, { state, rto });
        if (result.validation.targetMonth !== month || result.filters.calendarType !== "3"
          || result.filters.timePeriod !== "0" || snapshotDateKey(new Date(result.validation.observedAt)).slice(0, 7) <= month) {
          throw new Error("Source did not verify an exact historical calendar month.");
        }
        scopes.push({ fuelGroup, vehicleCategory, total: result.total, filters: result.filters,
          requestHash: result.validation.requestHash, responseHash: result.validation.responseHash,
          observedAt: result.validation.observedAt, validation:result.validation });
      } catch (error) {
        missing.push({ fuelGroup, vehicleCategory, reason: error.message });
      }
    }
  }
  const locations = new Set(scopes.map(({ filters }) => JSON.stringify([filters.stateCode, filters.rtoCode])));
  const sum = (group) => scopes.filter((scope) => scope.fuelGroup === group).reduce((n, scope) => n + scope.total, 0);
  const ev = sum("EV");
  const ice = sum("ICE");
  const observedAt=scopes.length?new Date(Math.max(...scopes.map(scope=>Date.parse(scope.observedAt)))).toISOString():null;
  const checked=verifyStoredClosedRtoMonth({target_month:month+"-01",state,rto,ev,ice,evidence:scopes,observed_at:observedAt},{member:{state,rto},month});
  const complete = scopes.length === 6 && locations.size === 1 && Boolean(checked);
  return { state, rto, month, totals: complete ? { ev, ice, total: ev + ice } : null, scopes, missing,
    reason: complete ? null : "All six compatible official monthly scopes are required." };
}
