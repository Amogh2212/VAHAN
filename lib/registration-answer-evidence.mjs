import { canonicalRtoLabel } from "./rto-resolver.mjs";

const CONTEXT_FIELDS = ["fuel_filter", "vehicle_category_filter", "norms_filter", "vehicle_class_filter"];
const isAggregate = (row) => String(row.fuel_type ?? "").trim().toUpperCase() === "ALL";

// ALL is the total for a scope, not an additional fuel. Apply this at the
// answer boundary too: database and completed-refresh rows bypass CSV filters.
export function selectRegistrationAnswerRows(rows = []) {
  const groups = new Map();
  for (const input of rows) {
    const row = { ...input, rto: canonicalRtoLabel(input.state, input.rto) };
    const key = JSON.stringify([
      row.year, row.month, row.state, row.rto,
      ...CONTEXT_FIELDS.map((field) => row[field] ?? "ALL"),
    ]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return [...groups.values()].flatMap((group) => {
    const aggregates = group.filter(isAggregate);
    const candidates = aggregates.length ? aggregates : group;
    const latest = new Map();
    for (const row of candidates) {
      const key = String(row.fuel_type ?? "").trim().toUpperCase();
      const previous = latest.get(key);
      if (!previous || String(row.scraped_at ?? "") > String(previous.scraped_at ?? "")) latest.set(key, row);
    }
    return [...latest.values()];
  });
}

// Separate source fuel evidence is valid only when every label is unique
// (case-insensitively), every count is an explicit integer, and it reconciles
// exactly with the displayed total. No percentage variance is accepted.
export function verifiedSuppliedFuelBreakdown(rows = [], supplied = null) {
  if(!Array.isArray(rows)||!rows.length||!Array.isArray(supplied)||!supplied.length)return null;
  const total=rows.reduce((sum,row)=>sum+Number(row.vehicle_count??0),0);
  if(!Number.isSafeInteger(total)||total<0)return null;
  const labels=new Set();
  for(const item of supplied){
    const label=typeof item?.fuelType==="string"?item.fuelType.trim().toUpperCase():"";
    if(!label||label==="ALL"||labels.has(label)||!Number.isSafeInteger(item.count)||item.count<0)return null;
    labels.add(label);
  }
  return supplied.reduce((sum,item)=>sum+item.count,0)===total?supplied:null;
}

export function registrationFuelBreakdown(rows = [], supplied = null) {
  const verified=verifiedSuppliedFuelBreakdown(rows,supplied);
  if(verified)return verified;
  // A partial fuel chart across a multi-month range looks like a complete
  // composition. Withhold it if any selected scope only has aggregate totals.
  if (!rows.length || rows.some(isAggregate)) return [];
  const byFuel = new Map();
  for (const row of rows) byFuel.set(row.fuel_type, (byFuel.get(row.fuel_type) ?? 0) + Number(row.vehicle_count ?? 0));
  return [...byFuel.entries()].sort((a, b) => b[1] - a[1]).map(([fuelType, count]) => ({ fuelType, count }));
}
