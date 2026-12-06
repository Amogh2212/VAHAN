import { dashboardComparisonEvidence } from "./dashboard-comparisons.mjs";
import { requestedMapMonths } from "./map-evidence.mjs";

const groups = [
  { label: "2-wheelers", categories: ["TWO WHEELER(NT)", "TWO WHEELER(T)"] },
  { label: "3-wheelers", categories: ["THREE WHEELER(NT)", "THREE WHEELER(T)"] },
  { label: "4-wheelers (light)", categories: ["LIGHT MOTOR VEHICLE", "LIGHT PASSENGER VEHICLE"] },
];
const count = value => Number.isSafeInteger(value) && value >= 0;
const eligible = filters => filters && !filters.unresolvedLocation && !filters.ambiguousRtos?.length
  && (!filters.rtoSearch || filters.rto) && !filters.cappedFutureDateRange
  && ["vehicleCategories","vehicleClasses","selectedVehicleCategories","selectedVehicleClasses","selectedVehicleGroups",
    "excludedVehicleGroups","excludedVehicleCategories","excludedVehicleClasses","excludedNorms","excludedFuelTypes"]
    .every(key => !filters[key]?.length);
const unavailable = reason => ({ status: "unavailable", reason });

export async function buildSegmentDrivers(sides, readRows, now = new Date()) {
  if (!Array.isArray(sides) || sides.length !== 2) return unavailable("unsupported");
  const requests = sides.map(side => {
    const filters = side?.filters;
    const { total, trend } = side ?? {};
    if (!eligible(filters) || !count(total) || !Array.isArray(trend) || trend.length > 24) return null;
    const months = requestedMapMonths(filters.from, filters.to);
    const closed = dashboardComparisonEvidence(filters, [], now)?.closed;
    const expected = new Map(trend.map(item => [item?.month, item?.count]));
    if (!closed || !months.length || months.length > 24 || trend.length !== months.length
      || months.some(month => !count(expected.get(month)))
      || [...expected.values()].reduce((a,b)=>a+b,0) !== total) return null;
    return { filters, total, months, expected };
  });
  if (requests.some(request => !request)) return unavailable("unsupported");
  async function sideResult({filters, total, months, expected}) {
    const read = async scope => {
      const evidence = dashboardComparisonEvidence(scope, await readRows(scope), now);
      const rows = evidence?.trend;
      if (rows?.length !== months.length) return null;
      return new Map(rows.map(row => [row.month, row.count]));
    };
    const all = await read(filters);
    if (!all || months.some(month => all.get(month) !== expected.get(month))) return null;
    const buckets = await Promise.all(groups.map(group => read({
      ...filters, vehicleCategories: group.categories, selectedVehicleCategories: group.categories,
    })));
    if (buckets.some(bucket => !bucket) || months.some(month =>
      buckets.some(bucket => !count(bucket.get(month)))
      || buckets.reduce((sum,bucket)=>sum+bucket.get(month),0) > all.get(month))) return null;
    const totals = buckets.map(bucket => [...bucket.values()].reduce((sum, n)=>sum+n,0));
    return [...totals, total - totals.reduce((sum,n)=>sum+n,0)];
  }
  const [left, right] = await Promise.all(requests.map(sideResult));
  if (!left || !right) return unavailable("no-matching-saved-split");
  return { status:"ready", basis:"saved", rows:[...groups.map(group=>group.label),"Other"].map((label,i)=>({
    label, a:left[i], b:right[i],
  })) };
}
