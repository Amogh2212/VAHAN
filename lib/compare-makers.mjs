import { fetchPublicMakerYear, publicStateCode, resolvePublicMakerRto, searchPublicMakerCatalog } from "./public-dashboard-client.mjs";

const monthPattern = /^20\d\d-(?:0[1-9]|1[0-2])$/;
const intCount = value => Number.isSafeInteger(value) && value >= 0;
const allRto = /^(?:all vahan4 running office|all rtos?)$/i;
const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

export function makerSearchTerm(value) {
  if (typeof value !== "string") throw fail("Enter a maker name.");
  const term = value.trim();
  if (term.length < 2 || term.length > 160 || /[,\u0000-\u001f]/.test(term)) throw fail("Enter a maker name between 2 and 160 characters.");
  return term;
}

export function makerSide(filters, total, now = new Date()) {
  const latest = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit" }).formatToParts(now);
  const current = ["year", "month"].map(type => latest.find(part => part.type === type).value).join("-");
  const { from, to } = filters;
  if (!monthPattern.test(from ?? "") || !monthPattern.test(to ?? "") || from < "2015-01" || from > to || to >= current || filters.cappedFutureDateRange) {
    throw fail("Maker lookup needs a closed month range from 2015 onward.");
  }
  const [firstYear, firstMonth] = from.split("-").map(Number);
  const [lastYear, lastMonth] = to.split("-").map(Number);
  if ((lastYear - firstYear) * 12 + lastMonth - firstMonth >= 24) throw fail("Maker lookup supports up to 24 months per side.");
  if (!intCount(total)) throw fail("Run a complete comparison before adding makers.");
  if (filters.unresolvedLocation || filters.ambiguousRtos?.length || (!filters.rto && filters.rtoSearch)
    || ["selectedVehicleGroups", "excludedVehicleGroups", "excludedVehicleClasses", "excludedVehicleCategories", "excludedFuelTypes", "excludedNorms"].some(key => filters[key]?.length)
    || (filters.fuelSegment === "NON_EV" && !filters.selectedFuelTypes?.length)) {
    throw fail("Maker lookup cannot verify one of these filters.");
  }
  const state = filters.state || "INDIA TOTAL";
  const rto = allRto.test(filters.rto ?? "") ? "" : filters.rto ?? "";
  const stateCode = publicStateCode(state);
  const officeState = rto.match(/\b([A-Z]{2})\s*-?\s*\d{1,3}\b/i)?.[1]?.toUpperCase();
  const aliases = { OD: "OR", TS: "TG", UA: "UK" };
  if (rto && (!stateCode || (aliases[officeState] ?? officeState) !== stateCode)) {
    throw fail("Choose a specific verified RTO, or compare a whole state.");
  }
  const list = key => [...new Set(filters[key] ?? [])].sort();
  const scope = { state, rto, vehicleCategories: list("selectedVehicleCategories"),
    vehicleClasses: list("selectedVehicleClasses"), norms: list("selectedNorms"), fuels: list("selectedFuelTypes") };
  if ([scope.vehicleCategories, scope.vehicleClasses, scope.norms, scope.fuels].some(list => list.length > 20 || list.some(value => value.includes(",")))) {
    throw fail("One of these filter combinations cannot be sent to VAHAN exactly.");
  }
  return { scope, firstYear, firstMonth, lastYear, lastMonth, total };
}

// Branch experiment: bounded process-local cache only. Concurrent requests for
// the same exact maker, year and filter tuple share one upstream lookup.
export function createMakerComparison({ fetchYear = fetchPublicMakerYear, search = searchPublicMakerCatalog, resolveRto = resolvePublicMakerRto,
  now = Date.now, limit = 384, timeoutMs = 12_000 } = {}) {
  const cache = new Map();
  const pending = new Map();
  function memo(key, ttl, lookup) {
    const hit = cache.get(key);
    if (hit && hit.expires > now()) return Promise.resolve(hit.value);
    if (pending.has(key)) return pending.get(key);
    const request = Promise.resolve().then(lookup).then(value => {
      cache.delete(key);
      if (cache.size >= limit) cache.delete(cache.keys().next().value);
      cache.set(key, { value, expires: now() + ttl });
      return value;
    }).finally(() => pending.delete(key));
    pending.set(key, request);
    return request;
  }
  const searchMakers = value => {
    const term = makerSearchTerm(value);
    return memo("search:" + term.toLocaleUpperCase("en"), 600_000, () => search(term, { timeoutMs, maxAttempts: 2 }));
  };
  const requestOptions = { timeoutMs, maxAttempts: 2 };
  async function lookup(makerValue, sides) {
    const term = makerSearchTerm(makerValue);
    const names = await searchMakers(term);
    if (!names.includes(term)) throw fail("Choose a maker from the official VAHAN catalog.");
    async function countFor(side, maker) {
      let count = 0;
      const { scope, firstYear, lastYear, firstMonth, lastMonth } = side;
      const officialRto = scope.rto ? await memo("rto:" + JSON.stringify([scope.state,scope.rto]), 3_600_000,
        () => resolveRto(scope.state,scope.rto,requestOptions)) : null;
      for (let year = firstYear; year <= lastYear; year++) {
        const input = { ...scope, officialRto, year, maker };
        const verified = await memo(JSON.stringify(input), 900_000, () => fetchYear(input, requestOptions));
        const start = year === firstYear ? firstMonth : 1;
        const end = year === lastYear ? lastMonth : 12;
        if (start === 1 && end === 12) count += verified.total;
        else for (let month = start; month <= end; month++) {
          if (!verified.months.has(month) && verified.total !== 0) return null;
          count += verified.months.get(month) ?? 0;
        }
      }
      return intCount(count) ? count : null;
    }
    const results = await Promise.all(sides.map(async side => {
      const count = await countFor(side, term).catch(() => null);
      if (count === null) return { status: "unavailable", count: null, share: null };
      const market = await countFor(side, null).catch(() => null);
      return { status: "ready", count, share: market === side.total && market > 0 && count <= market ? count / market * 100 : null };
    }));
    return { maker: term, sides: results };
  }
  return { searchMakers, lookup };
}
