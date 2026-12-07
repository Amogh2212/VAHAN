// Match the same closed calendar months and keep the rest of the query intact.
const categories = new Map([
  ["2w", ["TWO WHEELER(NT)", "TWO WHEELER(T)"]],
  ["3w", ["THREE WHEELER(NT)", "THREE WHEELER(T)"]],
  ["4w", ["LIGHT MOTOR VEHICLE", "LIGHT PASSENGER VEHICLE"]],
]);

export function withMapVehicleSegment(filters, value) {
  const segment = categories.get(value);
  return segment ? { ...filters, vehicleCategories: [...segment], vehicleClasses: [], vehicleSegment: value } : filters;
}

export function priorMapFilters(filters, currentMonth) {
  const { from, to } = filters;
  if (filters.metric !== "ev_share" || filters.state || filters.rto || filters.rtoSearch || filters.cappedFutureDateRange) return null;
  const month = /^(20\d{2})-(0[1-9]|1[0-2])$/;
  if (!month.test(from ?? "") || !month.test(to ?? "") || from > to || to >= currentMonth) return null;
  const ordinal = value => Number(value.slice(0,4)) * 12 + Number(value.slice(5));
  if (ordinal(to) - ordinal(from) >= 12) return null;
  const back = value => `${Number(value.slice(0,4)) - 1}${value.slice(4)}`;
  return { ...filters, from: back(from), to: back(to) };
}
