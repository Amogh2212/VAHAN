import { MAP_ALL_RTO, MAP_EV_FUELS } from "../../lib/map-evidence.mjs";

export const comparisonQuery = "Vehicle registrations in Noida in 2024";
export const comparisonFilters = {
  state: "Uttar Pradesh", rto: "Noida - UP16", from: "2024-01", to: "2024-12",
};
export const comparisonFixtureNow = new Date("2025-02-01T00:00:00Z");
const values = (make) => Array.from({ length: 12 }, (_, index) => make(index + 1));
function row(year, month, count, { rto = comparisonFilters.rto, fuel = "ALL" } = {}) {
  return {
    year, month, state: comparisonFilters.state, rto,
    fuel_type: fuel, fuel_segment: MAP_EV_FUELS.includes(fuel) ? "EV" : "NON_EV",
    fuel_filter: MAP_EV_FUELS.includes(fuel) ? MAP_EV_FUELS.join("|") : "ALL",
    vehicle_category_filter: "ALL", vehicle_class_filter: "ALL", norms_filter: "ALL",
    vehicle_count: count, scraped_at: `${year + 1}-01-10T00:00:00.000Z`,
  };
}
export const comparisonCurrent = values((month) => row(2024, month, 10_000));
export const comparisonSaved = [
  ...values((month) => row(2023, month, month === 12 ? 8_337 : 8_333)),
  ...values((month) => row(2024, month, 125_000, { rto: MAP_ALL_RTO })),
  ...values((month) => MAP_EV_FUELS.map((fuel, index) => row(2024, month, index ? 400 : 600, { fuel }))).flat(),
  ...values((month) => MAP_EV_FUELS.map((fuel, index) => row(2023, month, index ? 200 : 300, { fuel }))).flat(),
];
export function comparisonFixtureRows(scope) {
  const location = scope.rto || MAP_ALL_RTO;
  const fuels = scope.selectedFuelTypes?.length ? scope.selectedFuelTypes : ["ALL"];
  return comparisonSaved.filter((item) => {
    const month = `${item.year}-${String(item.month).padStart(2, "0")}`;
    return item.state === scope.state && item.rto === location && month >= scope.from && month <= scope.to
      && fuels.includes(item.fuel_type);
  });
}

export const comparisonFixture = {
  filters: comparisonFilters, rows: comparisonCurrent, dataStatus: "complete",
  summary: { total: 120_000, monthlyAverage: 10_000, peakMonth: "2024-01", peakMonthCount: 10_000 },
  trend: comparisonCurrent.map(({ year, month, vehicle_count }) => ({
    month: `${year}-${String(month).padStart(2, "0")}`, count: vehicle_count,
  })),
  fuelBreakdown: [{ fuelType: "PETROL", count: 108_000 }, { fuelType: "ELECTRIC(BOV)", count: 7_200 }, { fuelType: "PURE EV", count: 4_800 }],
  freshness: { source: "Design review fixture · example numbers, not live VAHAN data", latestMonth: "2024-12", lastFetchedAt: "2025-01-10T00:00:00Z" },
  warnings: [], scraper: { autoTriggered: false, failedRuns: [] }, persistenceStatus: "fixture", liveRefresh: null,
};
