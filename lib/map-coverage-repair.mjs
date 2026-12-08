import { MAP_EV_FUELS, requestedMapMonths } from "./map-evidence.mjs";

const MAP_COVERAGE_BATCH = 12;

// Only repair state/month pairs the server has independently audited as missing.
function missingMapPairs(periods, allowedStates) {
  const allowed = new Set(allowedStates);
  const missing = new Map();
  const completeCounts = new Map();
  for (const { states } of periods) for (const row of states) {
    if (row.status === "complete" && Number.isFinite(row.evShare)) {
      completeCounts.set(row.state, (completeCounts.get(row.state) ?? 0) + 1);
    }
  }
  for (const { filters, states } of periods) {
    const months = new Set(requestedMapMonths(filters.from, filters.to));
    for (const state of states) {
      if (state.status !== "incomplete" || !allowed.has(state.state)) continue;
      for (const evidence of state.missingMonths ?? []) {
        if (!months.has(evidence.month) || !evidence.issues?.length) continue;
        const key = JSON.stringify([state.state, evidence.month]);
        missing.set(key, { state: state.state, month: evidence.month });
      }
    }
  }
  return [...missing.values()].sort((a, b) => (completeCounts.get(b.state) ?? 0) - (completeCounts.get(a.state) ?? 0)
    || a.state.localeCompare(b.state) || b.month.localeCompare(a.month));
}

function repairGroups(batch) {
  const byYearState = new Map();
  for (const { state, month } of batch) {
    const year = Number(month.slice(0, 4));
    const key = JSON.stringify([state, year]);
    if (!byYearState.has(key)) byYearState.set(key, { year, months: [], states: [state] });
    byYearState.get(key).months.push(Number(month.slice(5)));
  }
  return [...byYearState.values()].flatMap(group => [
    { ...group, label: `${group.states[0]} total` },
    { ...group, label: `${group.states[0]} battery EV`, filters: { fuelFilters: MAP_EV_FUELS } },
  ]);
}

export function planMapCoverageRepair(periods, allowedStates, limit = MAP_COVERAGE_BATCH) {
  const missing = missingMapPairs(periods, allowedStates);
  const batch = missing.slice(0, limit);
  return { groups: repairGroups(batch), queued: batch.length, missing: missing.length };
}

export function planAutomaticMapCoverageRepair(periods, allowedStates) {
  // This queue is a single bounded sweep: schedule each audited pair only once.
  const missing = missingMapPairs(periods, allowedStates);
  const batches = [];
  for (let offset = 0; offset < missing.length; offset += MAP_COVERAGE_BATCH) {
    batches.push(repairGroups(missing.slice(offset, offset + MAP_COVERAGE_BATCH)));
  }
  return { groups: batches.flat(), batches, queued: missing.length, missing: missing.length };
}
