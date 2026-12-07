import { auditMapStateEvidence, normalizeMapEvidenceState } from "./map-evidence.mjs";

const monthKey = /^(?:19\d{2}|20\d{2})-(?:0[1-9]|1[0-2])$/;

function shiftMonth(key, offset) {
  const [year, month] = key.split("-").map(Number);
  const index = year * 12 + month - 1 + offset;
  return `${Math.floor(index / 12)}-${String(index % 12 + 1).padStart(2, "0")}`;
}

/** Use the selected range's end, capped at the last closed month in IST. */
export function mapStateTrendFilters(filters, currentMonth) {
  if (filters?.metric !== "ev_share" || filters.rto || filters.rtoSearch ||
      !monthKey.test(filters.to ?? "") || !monthKey.test(currentMonth ?? "")) return null;
  const to = filters.to < currentMonth ? filters.to : shiftMonth(currentMonth, -1);
  return { ...filters, from: shiftMonth(to, -11), to };
}

export function buildMapStateTrend(rows, { state, from, to, context, now = new Date() } = {}) {
  const canonicalState = normalizeMapEvidenceState(state);
  const bounds = { state: canonicalState, from, to };
  const currentMonth = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit",
  }).format(now);
  if (!canonicalState || !monthKey.test(from ?? "") || !monthKey.test(to ?? "") ||
      to >= currentMonth || from !== shiftMonth(to, -11)) return { ...bounds, months: [] };

  const [evidence] = auditMapStateEvidence(rows, {
    states: [canonicalState], from, to, context, now,
  });
  return {
    ...bounds,
    months: evidence.months.map(({ month, issues, ev, total }) => issues.length
      ? { month, status: "missing", evShare: null, evTotal: null, total: null }
      : { month, status: total === 0 ? "no_registrations" : "complete",
        evShare: total === 0 ? null : ev / total, evTotal: ev, total }),
  };
}
