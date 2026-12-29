// Audited aliases for the same current VAHAN state aggregate, never a
// geographical merge or a rewrite of stored evidence.
const groups = [
  ["Andaman and Nicobar Islands", "Andaman & Nicobar Island"],
  ["Dadra and Nagar Haveli", "UT of DNH and DD"],
  ["Jammu & Kashmir", "Jammu and Kashmir"],
];
const ALL_RTO = "All Vahan4 Running Office";
const context = ["fuel_filter", "vehicle_category_filter", "norms_filter", "vehicle_class_filter"];
const groupFor = state => groups.find(g => g.some(value => value.toLowerCase() === String(state ?? "").trim().toLowerCase()));
export const canonicalAggregateState = state => groupFor(state)?.[0] ?? state;
export const aggregateStateLabels = state => groupFor(state) ?? [state];
export const isAggregateStateQuery = filters => !filters.rtoSearch && (!filters.rto || filters.rto === ALL_RTO);
export function matchesRegistrationState(row, requested) {
  return row.rto === ALL_RTO
    ? canonicalAggregateState(row.state) === canonicalAggregateState(requested)
    : row.state === requested;
}

// Keep the raw rows unchanged for storage, backups and evidence capture.
// Select a single, internally coherent saved observation per aliased context.
// Never sum across names or combine one label's EV component with another's.
export function reconcileAggregateStateAliases(rows = []) {
  const result = [], scopes = new Map();
  for (const row of rows) {
    if (row.rto !== ALL_RTO || !groupFor(row.state)) { result.push(row); continue; }
    const state = canonicalAggregateState(row.state);
    const key = JSON.stringify([state, row.year, row.month, ...context.map(k=>row[k] ?? "ALL")]);
    if (!scopes.has(key)) scopes.set(key, {state, labels:new Map()});
    const labels = scopes.get(key).labels;
    if (!labels.has(row.state)) labels.set(row.state, []);
    labels.get(row.state).push(row);
  }
  for (const {state, labels} of scopes.values()) {
    if (labels.size === 1) {
      result.push(...[...labels.values()][0].map(row=>({...row,state})));
      continue;
    }
    const union = new Set([...labels.values()].flat().map(r=>r.fuel_type));
    const candidates = [];
    for (const [label, batch] of labels) {
      const fuels = new Map(batch.map(r=>[r.fuel_type,r.vehicle_count]));
      if (fuels.size !== union.size || fuels.size !== batch.length ||
          ![...union].every(f=>fuels.has(f)) ||
          !batch.every(r=>Number.isSafeInteger(r.vehicle_count)&&r.vehicle_count>=0&&Number.isFinite(Date.parse(r.scraped_at)))) continue;
      const times = batch.map(r=>Date.parse(r.scraped_at));
      candidates.push({label,batch,fuels,from:Math.min(...times),to:Math.max(...times)});
    }
    // A partial newer alias cannot displace a complete older one. If neither
    // name contains all observed components, keep the scope unavailable.
    candidates.sort((a,b)=>b.from-a.from||b.to-a.to||Number(b.label===state)-Number(a.label===state)||a.label.localeCompare(b.label));
    const newest=candidates[0];
    if (!newest) continue;
    // Equal/overlapping capture windows with conflicting values are not
    // trustworthy. Withhold rather than choosing an arbitrary winner.
    if (candidates.slice(1).some(other=>other.to>=newest.from&&
        [...union].some(f=>other.fuels.get(f)!==newest.fuels.get(f)))) continue;
    result.push(...newest.batch.map(row=>({...row,state})));
  }
  return result;
}
