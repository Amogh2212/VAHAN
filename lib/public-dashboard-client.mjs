import { createHash } from "node:crypto";
import { fetchPublicDashboardWithRetry } from "./public-dashboard-request.mjs";
import {
  resolvePublicRegistrationScope,
  resolvePublicStockScope,
  resolvePublicRto,
  PUBLIC_REGISTRATION_SCOPE_CONTRACT,
  PUBLIC_SCOPE_CONTRACT,
} from "./public-dashboard-scope.mjs";

export const PUBLIC_DASHBOARD_SOURCE_URL =
  "https://analytics.parivahan.gov.in/analytics/publicdashboard/vahan?lang=en";

const PUBLIC_DASHBOARD_ORIGIN = "https://analytics.parivahan.gov.in";
const MONTHLY_TABLE_PATH = "/analytics/publicdashboard/vahandashboard/durationWiseRegistrationTable";
const FUEL_DISTRIBUTION_PATH = "/analytics/publicdashboard/vahandashboard/fueltypedonutchart";
const TOP_MAKERS_PATH = "/analytics/publicdashboard/vahandashboard/top5Makerchart";
const CATEGORY_DISTRIBUTION_PATH = "/analytics/publicdashboard/vahandashboard/categoriesdonutchart";
const DEFAULT_TIMEOUT_MS = 25_000;
const ALL = "ALL";
export const PUBLIC_MONTHLY_MAKER_UNAVAILABLE_REASON =
  "The Public Dashboard Top 5 Makers request does not expose the monthly table's calendarType or a target-month selector, so its maker totals cannot be proven to match this monthly-registration observation.";

// These are the values used by the Public Dashboard state control.  Keeping
// the stable codes here avoids loading a rendered page just to resolve them.
const STATE_CODES = new Map([
  ["andaman & nicobar island", "AN"], ["andhra pradesh", "AP"], ["arunachal pradesh", "AR"],
  ["assam", "AS"], ["bihar", "BR"], ["chandigarh", "CH"], ["chhattisgarh", "CG"],
  ["delhi", "DL"], ["goa", "GA"], ["gujarat", "GJ"], ["haryana", "HR"],
  ["himachal pradesh", "HP"], ["jammu and kashmir", "JK"], ["jammu & kashmir", "JK"],
  ["jharkhand", "JH"], ["karnataka", "KA"], ["kerala", "KL"], ["ladakh", "LA"],
  ["lakshadweep", "LD"], ["madhya pradesh", "MP"], ["maharashtra", "MH"],
  ["manipur", "MN"], ["meghalaya", "ML"], ["mizoram", "MZ"], ["nagaland", "NL"],
  ["odisha", "OR"], ["orissa", "OR"], ["puducherry", "PY"], ["pondicherry", "PY"],
  ["punjab", "PB"], ["rajasthan", "RJ"], ["sikkim", "SK"], ["tamil nadu", "TN"],
  ["telangana", "TG"], ["tripura", "TR"], ["ut of dnh and dd", "DD"],
  ["dadra and nagar haveli and daman and diu", "DD"], ["uttar pradesh", "UP"],
  ["uttarakhand", "UK"], ["west bengal", "WB"],
]);

function compact(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function lookup(value) {
  return compact(value).toLowerCase();
}

// The query interpreter stores classes in its canonical (mostly uppercase)
// vocabulary.  The Public Dashboard compares the submitted option value, not
// its display text, so translate that vocabulary to the values used by its
// select control before making an XHR request.
const PUBLIC_VEHICLE_CLASS_VALUES = new Map([
  ["MOTOR CAR", "Motor Car"],
  ["BUS", "Bus"],
  ["GOODS CARRIER", "Goods Carrier"],
  ["E-RICKSHAW(P)", "e-Rickshaw(P)"],
  ["M-CYCLE/SCOOTER", "M-Cycle/Scooter"],
  ["SCOOTER", "M-Cycle/Scooter"],
]);

export function publicVehicleClassValue(value) {
  const canonical = compact(value).toUpperCase();
  return PUBLIC_VEHICLE_CLASS_VALUES.get(canonical) ?? compact(value);
}

function numberOrNull(value) {
  const cleaned = String(value ?? "").replace(/[^\d.-]/g, "");
  if (!cleaned) return null;
  const numeric = Number(cleaned);
  return Number.isFinite(numeric) ? numeric : null;
}

function monthFromText(value) {
  const labels = new Map([
    ["january", 1], ["february", 2], ["march", 3], ["april", 4], ["may", 5], ["june", 6],
    ["july", 7], ["august", 8], ["september", 9], ["october", 10], ["november", 11], ["december", 12],
  ]);
  const match = String(value ?? "").match(/(\d{4})[-\s]+([A-Za-z]+)/);
  if (!match) return null;
  return { year: Number(match[1]), month: labels.get(match[2].toLowerCase()) ?? null };
}

function rtoParts(value) {
  const match = String(value ?? "").toUpperCase().match(/\b([A-Z]{2})\s*-?\s*0*(\d{1,3})\b/);
  return match ? { stateCode: match[1], rtoCode: String(Number(match[2])) } : null;
}

export function publicStateCode(state, rto = "") {
  if (compact(state).toUpperCase() === "INDIA TOTAL") return "";
  const code = STATE_CODES.get(lookup(state));
  if (!code) throw new Error(`Public Dashboard state code is not known for "${state}".`);
  return code;
}

export function publicRtoCode(rto = "") {
  if (!compact(rto) || /all vahan4 running office/i.test(rto)) return "0";
  const code = rtoParts(rto)?.rtoCode;
  if (!code) throw new Error(`Public Dashboard RTO code is not available in "${rto}".`);
  return code;
}

export function publicMonthlyQueryString(params = {}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        // The Public Dashboard's table endpoint receives its multiselect
        // fields as PHP-style arrays (for example, `vehicleFuels[]=PURE EV`).
        // Match the browser request shape exactly so side filters are applied.
        if (item !== null && item !== undefined && String(item) !== "") query.append(`${key}[]`, String(item));
      }
    } else if (value !== null && value !== undefined) {
      query.append(key, String(value));
    }
  }
  return query.toString();
}

export function publicChartQueryString(params = {}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    const normalized = Array.isArray(value) ? value.filter(Boolean).join(",") : value;
    if (normalized !== null && normalized !== undefined && String(normalized) !== "") query.append(key, String(normalized));
  }
  return query.toString();
}

function publicParams({ state, rto, year, vehicleCategories = [], vehicleClasses = [], norms = [], fuel = "", includeArchived = false }) {
  return {
    stateCode: publicStateCode(state, rto),
    rtoCode: publicRtoCode(rto),
    fromYear: String(year),
    toYear: String(year),
    vehicleClasses: vehicleClasses.map(publicVehicleClassValue),
    vehicleMakers: [],
    vehicleSubCategories: vehicleCategories,
    vehicleEmissions: norms,
    vehicleFuels: fuel ? [fuel] : [],
    timePeriod: "0",
    // Monthly rows use the dashboard's duration table mode.
    calendarType: "3",
    vehicleCategoryGroup: [],
    evType: [],
    vehicleStatus: [],
    vehicleOwnerType: [],
    fitnessCheck: "0",
    vehicleType: "",
    archiveTypeAC: "ACTIVE_COMPLIANT",
    archiveTypeANC: "ACTIVE_NON_COMPLIANT",
    archiveTypePA: includeArchived ? "PERMANENT_ARCHIVE" : "",
    archiveTypeTA: includeArchived ? "TEMPORARY_ARCHIVE" : "",
    archiveTypeNA: "",
  };
}

function publicStockParams({ stateCode, rtoCode, vehicleCategories = [], vehicleClasses = [], fuels = [] }) {
  return {
    fromYear: String(new Date().getUTCFullYear()),
    toYear: String(new Date().getUTCFullYear()),
    stateCode,
    rtoCode,
    vehicleClasses: vehicleClasses.map(publicVehicleClassValue),
    vehicleMakers: [],
    vehicleSubCategories: vehicleCategories,
    vehicleEmissions: [],
    vehicleFuels: fuels,
    timePeriod: "2",
    vehicleCategoryGroup: [],
    evType: [],
    vehicleStatus: [],
    vehicleOwnerType: [],
    fitnessCheck: "0",
    vehicleType: "",
    archiveTypeAC: "ACTIVE_COMPLIANT",
    archiveTypeANC: "ACTIVE_NON_COMPLIANT",
    archiveTypePA: "",
    archiveTypeTA: "",
    archiveTypeNA: "",
  };
}

async function publicJson(path, query, description, { fetchImpl = fetch, timeoutMs = DEFAULT_TIMEOUT_MS, maxAttempts = 1, beforeRequest } = {}) {
  let response;
  try {
    response = await fetchPublicDashboardWithRetry(`${PUBLIC_DASHBOARD_ORIGIN}${path}?${query}`, {
      fetchImpl, timeoutMs, maxAttempts, beforeRequest,
      // The endpoint is an XHR used by the Public Dashboard. Supplying the
      // same request context prevents upstream from silently falling back to
      // an unfiltered aggregate response.
      headers: {
        accept: "*/*",
        "x-requested-with": "XMLHttpRequest",
        referer: PUBLIC_DASHBOARD_SOURCE_URL,
      },
    });
  } catch (error) {
    const reason = error?.name === "TimeoutError" ? "timed out" : "could not be reached";
    throw new Error(`Public Dashboard ${description} endpoint ${reason}: ${error.message}`);
  }
  if (!response.ok) throw new Error(`Public Dashboard ${description} endpoint returned HTTP ${response.status}.`);
  try {
    return await response.json();
  } catch {
    throw new Error(`Public Dashboard ${description} endpoint did not return JSON.`);
  }
}

export function parsePublicMonthlyCounts(response, year) {
  if (!Array.isArray(response)) throw new Error("Public Dashboard returned an invalid monthly response.");
  const counts = new Map();
  for (const item of response) {
    const period = monthFromText(item?.yearAsString);
    const count = numberOrNull(item?.registeredVehicleCount);
    if (!period?.month || period.year !== Number(year) || count === null) continue;
    if (counts.has(period.month)) {
      throw new Error(`Public Dashboard returned duplicate monthly registration rows for ${period.year}-${String(period.month).padStart(2, "0")}.`);
    }
    counts.set(period.month, count);
  }
  return counts;
}

export function parsePublicFuelDistribution(response) {
  const labels = Array.isArray(response?.labels) ? response.labels : [];
  const data = Array.isArray(response?.data) ? response.data : [];
  if (!labels.length || labels.length !== data.length) throw new Error("Public Dashboard returned an invalid fuel-distribution response.");
  const distribution = labels.map((label, index) => ({ fuelType: compact(label), count: numberOrNull(data[index]) }))
    .filter((item) => item.fuelType && item.count !== null);
  if (!distribution.length) throw new Error("Public Dashboard returned no fuel-distribution values.");
  return distribution;
}

export function parsePublicTopMakers(response) {
  const labels = Array.isArray(response?.labels) ? response.labels : null;
  const values = Array.isArray(response?.datasets?.[0]?.data) ? response.datasets[0].data : null;
  if (!labels || !values || labels.length !== values.length || labels.length > 5) {
    throw new Error("Public Dashboard returned an invalid top-maker response.");
  }
  const seen = new Set();
  const makers = labels.map((label, index) => {
    const maker = compact(label);
    const count = stockCountOrNull(values[index]);
    const identity = maker.toUpperCase();
    if (!maker || count === null || count < 0 || !Number.isSafeInteger(count) || seen.has(identity)) {
      throw new Error("Public Dashboard returned an invalid top-maker value.");
    }
    seen.add(identity);
    return { maker, count, rank: index + 1 };
  });
  if (makers.some((row, index) => index > 0 && row.count > makers[index - 1].count)) {
    throw new Error("Public Dashboard returned an invalid top-maker ranking order.");
  }
  return makers;
}

export function reconcileMonthlyTopMakers({ headlineTotal, makers = [] } = {}) {
  if (!Number.isSafeInteger(headlineTotal) || headlineTotal < 0) {
    throw new Error("Monthly registration headline total is invalid.");
  }
  if (!Array.isArray(makers) || makers.length > 5) {
    throw new Error("Monthly registration maker evidence must contain at most five rows.");
  }
  const seen = new Set();
  let topFiveTotal = 0;
  for (const [index, row] of makers.entries()) {
    const maker = compact(row?.maker);
    const count = Number(row?.count);
    const rank = Number(row?.rank);
    if (!maker || seen.has(maker.toUpperCase()) || !Number.isSafeInteger(count) || count < 0 || rank !== index + 1) {
      throw new Error("Monthly registration maker evidence is invalid.");
    }
    seen.add(maker.toUpperCase());
    topFiveTotal += count;
  }
  if (topFiveTotal > headlineTotal) {
    throw new Error("Monthly registration top-five OEM total exceeds the matching headline total.");
  }
  return { topFiveTotal, otherUntracked: headlineTotal - topFiveTotal };
}

export function parsePublicCategoryDistribution(response) {
  const labels = Array.isArray(response?.labels) ? response.labels : null;
  const values = Array.isArray(response?.data) ? response.data : null;
  if (!labels || !values || labels.length !== values.length) {
    throw new Error("Public Dashboard returned an invalid category-distribution response.");
  }
  const seen = new Set();
  return labels.map((label, index) => {
    const category = compact(label);
    const count = stockCountOrNull(values[index]);
    const identity = category.toUpperCase();
    if (!category || count === null || count < 0 || !Number.isSafeInteger(count) || seen.has(identity)) {
      throw new Error("Public Dashboard returned an invalid category-distribution value.");
    }
    seen.add(identity);
    return { category, count };
  });
}

function stockCountOrNull(value) {
  if (typeof value === "number") return Number.isSafeInteger(value) && value >= 0 ? value : null;
  if (typeof value !== "string" || !/^\d+(?:,\d+)*(?:\.0+)?$/.test(value)) return null;
  const parsed = Number(value.replaceAll(",", ""));
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function filterContext(values = []) {
  return values.length ? values.map((value) => compact(value).toUpperCase()).sort().join("|") : ALL;
}

function fuelSegment(fuel) {
  return /electric|ev|bov/i.test(fuel) ? "EV" : "NON_EV";
}

export async function fetchPublicDashboardRows({
  state, rto = "", year, months = [], fuels = [], vehicleCategories = [], vehicleClasses = [], norms = [],
  fetchImpl, timeoutMs,
} = {}) {
  const requestedMonths = new Set(months.map(Number));
  const normalizedFuels = fuels.length ? fuels : [ALL];
  const rows = [];

  for (const fuel of normalizedFuels) {
    const fetchScope = async (includeArchived) => {
      const capturedAt = new Date().toISOString();
      const response = await publicJson(
        MONTHLY_TABLE_PATH,
        publicMonthlyQueryString(publicParams({ state, rto, year, vehicleCategories, vehicleClasses, norms, fuel: fuel === ALL ? "" : fuel, includeArchived })),
        "monthly",
        { fetchImpl, timeoutMs },
      );
      const counts = parsePublicMonthlyCounts(response, year);
      const scopeMonths = requestedMonths.size ? requestedMonths : new Set(counts.keys());
      const sparseZeroMonths = requestedMonths.size && counts.size
        ? new Set([...scopeMonths].filter((month) => !counts.has(month)))
        : new Set();
      return {
        includeArchived, capturedAt,
        explicitZero: Array.isArray(response) && response.length === 0,
        rows: [...scopeMonths]
          .filter((month) => counts.has(month) || sparseZeroMonths.has(month))
          .map((month) => ({
            year: Number(year), month, state: state || "INDIA TOTAL", rto: rto || "All Vahan4 Running Office",
            fuel_filter: filterContext(fuels), vehicle_category_filter: filterContext(vehicleCategories),
            norms_filter: filterContext(norms), vehicle_class_filter: filterContext(vehicleClasses),
            vehicle_count: counts.get(month) ?? 0, scraped_at: capturedAt, source_url: PUBLIC_DASHBOARD_SOURCE_URL,
            fuel_segment: fuelSegment(fuel), fuel_type: fuel,
            archive_scope: includeArchived ? "ACTIVE_AND_ARCHIVED" : "ACTIVE_ONLY",
            explicit_zero: sparseZeroMonths.has(month),
          })),
      };
    };

    const active = await fetchScope(false);
    const result = active.rows.length ? active : await fetchScope(true);
    if (!result.rows.length && active.explicitZero && result.explicitZero) {
      rows.push(...[...requestedMonths].map((month) => ({
        year: Number(year), month, state: state || "INDIA TOTAL", rto: rto || "All Vahan4 Running Office",
        fuel_filter: filterContext(fuels), vehicle_category_filter: filterContext(vehicleCategories),
        norms_filter: filterContext(norms), vehicle_class_filter: filterContext(vehicleClasses),
        vehicle_count: 0, scraped_at: active.capturedAt, source_url: PUBLIC_DASHBOARD_SOURCE_URL,
        fuel_segment: fuelSegment(fuel), fuel_type: fuel, archive_scope: "ACTIVE_ONLY", explicit_zero: true,
      })));
      continue;
    }
    // Archive records change the metric's meaning, so they are a narrowly
    // scoped fallback only when VAHAN has no active row for this exact query.
    // They are marked on each row for the caller to disclose and avoid caching.
    rows.push(...result.rows);
  }
  if (!rows.length) throw new Error("Public Dashboard returned no requested monthly values.");
  return rows;
}

export async function fetchPublicRtoRegistrationSegment({
  state,
  rto,
  targetMonth,
  vehicleCategories = [],
  vehicleClasses = [],
  fuels = [],
  fetchImpl,
  timeoutMs,
  beforeRequest = async () => {},
  captureMonthlyReceipt = () => {},
} = {}) {
  if (!/^\d{4}-\d{2}$/.test(String(targetMonth ?? ""))) {
    throw new Error("Public Dashboard registration requests require targetMonth in YYYY-MM format.");
  }
  if (!vehicleCategories.length || !fuels.length) {
    throw new Error("Public Dashboard registration requests require explicit category and fuel filters.");
  }
  const year = Number(String(targetMonth).slice(0, 4));
  const month = Number(String(targetMonth).slice(5, 7));
  if (!Number.isInteger(year) || month < 1 || month > 12) {
    throw new Error("Public Dashboard registration targetMonth is invalid.");
  }
  const scope = await resolvePublicRegistrationScope({
    state, rto, vehicleCategories, vehicleClasses, fuels, fetchImpl, timeoutMs, beforeRequest, maxRequestAttempts: 3,
  });
  const params = {
    ...publicParams({
      state,
      rto,
      year,
      vehicleCategories: scope.vehicleCategories,
      vehicleClasses: scope.vehicleClasses,
      fuel: "",
      includeArchived: false,
    }),
    stateCode: scope.stateCode,
    rtoCode: scope.rtoCode,
    vehicleFuels: scope.fuels,
    calendarType: "3",
    timePeriod: "0",
  };
  const query = publicMonthlyQueryString(params);
  const response = await publicJson(MONTHLY_TABLE_PATH, query, "monthly registration", { fetchImpl, timeoutMs, maxAttempts: 3, beforeRequest });
  const observedAt = new Date().toISOString();
  const requestHash = createHash("sha256").update(`${MONTHLY_TABLE_PATH}?${query}`).digest("hex");
  const responseJson = JSON.stringify(response);
  const responseHash = createHash("sha256").update(responseJson).digest("hex");
  captureMonthlyReceipt({ query: query.toString(), responseJson, mapping: scope.mapping, observedAt, requestHash, responseHash });
  const counts = parsePublicMonthlyCounts(response, year);
  if (!counts.has(month)) {
    throw new Error(`Public Dashboard returned no explicit monthly registration value for ${targetMonth}; missing evidence is not zero.`);
  }
  const total = counts.get(month);
  if (!Number.isSafeInteger(total) || total < 0) {
    throw new Error("Public Dashboard returned an invalid monthly registration total.");
  }
  return {
    total,
    topFiveTotal: null,
    otherUntracked: null,
    makers: [],
    explicitZero: total === 0,
    scrapedAt: observedAt,
    source: "vahan-public-dashboard",
    metricKind: "registration_month_to_date",
    validation: {
      contract: PUBLIC_REGISTRATION_SCOPE_CONTRACT,
      mapping: scope.mapping,
      monthToDateTotal: total,
      sourceRowCount: 0,
      timePeriod: "0",
      calendarType: "3",
      targetMonth,
      zeroConfirmed: total === 0,
      requestHash,
      responseHash,
      observedAt,
    },
    filters: {
      stateCode: scope.stateCode,
      rtoCode: scope.rtoCode,
      vehicleCategories: [...scope.vehicleCategories],
      vehicleClasses: [...scope.vehicleClasses],
      fuels: [...scope.fuels],
      archiveScope: "ACTIVE_ONLY",
      calendarType: "3",
      timePeriod: "0",
      targetMonth,
    },
    freshness: {
      observedAt,
      sourceReportedAt: null,
      status: "unconfirmed",
      reason: "The endpoint exposes the fetched monthly value but no upstream refresh timestamp; identical cross-day responses are therefore not treated as a verified zero change.",
    },
    oem: {
      status: "unavailable",
      reason: PUBLIC_MONTHLY_MAKER_UNAVAILABLE_REASON,
      makers: [],
      topFiveTotal: null,
      otherUntracked: null,
    },
  };
}

export async function fetchPublicFuelDistribution({
  state, rto = "", year, vehicleCategories = [], vehicleClasses = [], norms = [], fetchImpl, timeoutMs,
} = {}) {
  const params = publicParams({ state, rto, year, vehicleCategories, vehicleClasses, norms });
  delete params.calendarType;
  const response = await publicJson(
    FUEL_DISTRIBUTION_PATH,
    publicChartQueryString(params),
    "fuel-distribution",
    { fetchImpl, timeoutMs },
  );
  return parsePublicFuelDistribution(response);
}

export async function fetchPublicRtoStockSegment({
  state,
  rto,
  vehicleCategories = [],
  vehicleClasses = [],
  fuels = [],
  fetchImpl,
  timeoutMs,
  beforeRequest = async () => {},
} = {}) {
  const scope = await resolvePublicStockScope({ state, rto, vehicleCategories, vehicleClasses, fuels, fetchImpl, timeoutMs, beforeRequest });
  const params = publicStockParams(scope);
  const query = publicChartQueryString(params);
  await beforeRequest();
  const makerResponse = await publicJson(TOP_MAKERS_PATH, query, "top-maker", { fetchImpl, timeoutMs });
  await beforeRequest();
  const categoryResponse = await publicJson(CATEGORY_DISTRIBUTION_PATH, query, "category-distribution", { fetchImpl, timeoutMs });
  await beforeRequest();
  const headline = await publicJson("/analytics/publicdashboard/vahan/registration/dashboardcount", publicMonthlyQueryString({ ...params, viewModes: "registration" }), "stock-headline", { fetchImpl, timeoutMs });
  const headlineText = String(headline?.totalTransactions ?? "");
  if (!/^\d[\d,]*$/.test(headlineText)) throw new Error("Public Dashboard did not explicitly confirm the stock headline.");
  const headlineTotal = Number(headlineText.replaceAll(",", ""));
  const makers = parsePublicTopMakers(makerResponse);
  const categories = parsePublicCategoryDistribution(categoryResponse);
  const total = categories.reduce((sum, row) => sum + row.count, 0);
  const topFiveTotal = makers.reduce((sum, row) => sum + row.count, 0);
  if (!Number.isSafeInteger(headlineTotal) || headlineTotal !== total) throw new Error("Public Dashboard headline/category totals disagree; scope is unverified.");
  if (categories.some((row) => !scope.vehicleCategories.includes(row.category))) throw new Error("Public Dashboard returned categories outside the requested scope.");
  if (topFiveTotal > total) throw new Error("Public Dashboard top-maker total exceeds the matching category total.");
  if (total > 0 && !makers.length) throw new Error("Public Dashboard returned stock without a top-maker ranking.");
  return {
    total,
    topFiveTotal,
    makers,
    categories,
    explicitZero: total === 0,
    scrapedAt: new Date().toISOString(),
    source: "vahan-public-dashboard",
    metricKind: "active_stock",
    validation: {
      contract: PUBLIC_SCOPE_CONTRACT, mapping: scope.mapping, headlineTotal,
      sourceRowCount: makers.length, topFiveTotal, timePeriod: params.timePeriod,
      zeroConfirmed: headlineTotal === 0,
      requestHash: createHash("sha256").update(query).digest("hex"),
      responseHash: createHash("sha256").update(JSON.stringify({ makerResponse, categoryResponse, headline })).digest("hex"),
      verifiedAt: new Date().toISOString(),
    },
    filters: {
      stateCode: params.stateCode,
      rtoCode: params.rtoCode,
      vehicleCategories: [...scope.vehicleCategories],
      vehicleClasses: [...scope.vehicleClasses],
      fuels: [...scope.fuels],
      archiveScope: "ACTIVE_ONLY",
    },
  };
}

// Compare requests one official maker at a time. The headline is a separate
// source response, so missing or malformed monthly evidence is never a zero.
export async function resolvePublicMakerRto(state, rto, options = {}) {
  const stateCode = publicStateCode(state);
  const catalog = await publicJson("/analytics/json_rtos", new URLSearchParams({ stateCode }), "maker RTO catalog", options);
  return String(resolvePublicRto(catalog, rto, stateCode).rtoCode);
}

export async function fetchPublicMakerYear({ state, rto, officialRto, year, vehicleCategories, vehicleClasses, norms, fuels, maker }, options = {}) {
  const params = publicParams({ state, rto, year, vehicleCategories, vehicleClasses, norms });
  if (officialRto) params.rtoCode = officialRto;
  params.vehicleMakers = maker ? [maker] : [];
  params.vehicleFuels = fuels;
  const { calendarType, ...headlineFilters } = params;
  const [monthly, headline] = await Promise.all([
    publicJson(MONTHLY_TABLE_PATH, publicMonthlyQueryString(params), "maker monthly", options),
    publicJson("/analytics/publicdashboard/vahan/registration/dashboardcount",
      publicChartQueryString({ ...headlineFilters, viewModes: "registration" }), "maker headline", options),
  ]);
  const total = stockCountOrNull(headline?.totalTransactions);
  if (total === null || !Array.isArray(monthly)) throw new Error("Maker counts were not explicitly reported.");
  const months = new Map();
  for (const row of monthly) {
    const period = monthFromText(row?.yearAsString);
    const count = stockCountOrNull(row?.registeredVehicleCount);
    if (period?.year !== year || !period.month || count === null || months.has(period.month)) {
      throw new Error("Unexpected row in the maker monthly response.");
    }
    months.set(period.month, count);
  }
  if ([...months.values()].reduce((sum, value) => sum + value, 0) !== total) {
    throw new Error("Maker monthly rows do not match the official headline.");
  }
  return { total, months };
}

export async function searchPublicMakerCatalog(term, options = {}) {
  const rows = await publicJson("/analytics/publicdashboard/lazy/vehicle-makers",
    new URLSearchParams({ page: "0", size: "25", search: term }), "maker catalog", options);
  if (!Array.isArray(rows) || rows.length > 25 || rows.some(name =>
    typeof name !== "string" || name !== name.trim() || !name || name.length > 160 || /[\u0000-\u001f]/.test(name))) {
    throw new Error("The official maker catalog returned an unexpected response.");
  }
  return [...new Set(rows)].filter(name => !name.includes(",") && !/^(?:others?|other\s*\/\s*untracked|untracked)$/i.test(name) && lookup(name).includes(lookup(term)));
}
