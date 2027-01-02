// Isolated browser preview. All registration figures, RTOs, and refreshes are synthetic.
import http from "node:http";
import { readFile } from "node:fs/promises";
import { resolve, sep, extname } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { priorMapFilters, withMapVehicleSegment } from "../../lib/map-comparison.mjs";
import { planMapCoverageRepair } from "../../lib/map-coverage-repair.mjs";
import { requestedMapMonths } from "../../lib/map-evidence.mjs";
import { mapStateTrendFilters } from "../../lib/map-state-trend.mjs";

const figures = [
  ["Delhi", 24000, 4800],
  ["Kerala", 55000, 8800],
  ["Karnataka", 140000, 18200],
  ["Maharashtra", 200000, 18000],
  ["Tamil Nadu", 135000, 10800],
  ["Gujarat", 111500, 6690],
  ["Rajasthan", 63000, 0],
  ["Uttar Pradesh", 250000, 12500],
  ["West Bengal", 51000, 4080],
  ["Ladakh", null, null],
];
const missingStates = [
  "Andaman and Nicobar Islands", "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar",
  "Chandigarh", "Chhattisgarh", "Dadra and Nagar Haveli", "Goa", "Haryana", "Himachal Pradesh",
  "Jammu & Kashmir", "Jharkhand", "Lakshadweep", "Madhya Pradesh", "Manipur", "Meghalaya",
  "Mizoram", "Nagaland", "Odisha", "Puducherry", "Punjab", "Sikkim", "Telangana", "Tripura",
  "Uttarakhand",
];

export function createMapFixtureServer({ publicRoot = resolve("public") } = {}) {
  function payload(params, list = figures) {
    const metric = /matching/.test(params.get("query") ?? "") ? "registrations" : "ev_share";
    const from = params.get("from") ?? "2025-12";
    const to = params.get("to") ?? from;
    const vehicleSegment = params.get("vehicleSegment");
    const filters = withMapVehicleSegment({ metric, from, to }, vehicleSegment);
    const prior = params.get("samplePrior") === "1";
    const priorRates = { Delhi: .16, Kerala: .08, Karnataka: .11, Maharashtra: .12, "Tamil Nadu": .08, Gujarat: .06, Rajasthan: .01, "Uttar Pradesh": .05 };
    if (params.get("sampleRepair") === "1") priorRates["West Bengal"] = .07;
    const factor = { "2w": .6, "3w": .12, "4w": .22 }[vehicleSegment] ?? 1;
    list = list.flatMap(([state, total, ev]) => {
      if (prior && !(state in priorRates)) return [];
      if (total == null) return [[state, total, ev]];
      const adjusted = Math.round(total * factor);
      const rate = prior ? priorRates[state] : ev / total;
      const nextRate = rate > 0 && factor !== 1 ? Math.max(0, rate - ({ "2w": .02, "3w": .04, "4w": .01 }[vehicleSegment])) : rate;
      return [[state, adjusted, Math.round(adjusted * nextRate)]];
    });
    const statesWithRows = list.map(([state, total, evTotal]) => ({
      state, total, evTotal, evShare: total > 0 ? evTotal / total : null,
      rowCount: total === null ? 1 : 3, rtoCount: state === "Delhi" ? 1 : 0,
      status: total === null ? "incomplete" : "complete",
      missingMonths: total === null ? [{ month: from, issues: ["missing_ev_fuels"] }] : [],
    }));
    const present = new Set(statesWithRows.map(state => state.state));
    const states = [...statesWithRows, ...[...missingStates, ...figures.map(([state]) => state)]
      .filter(state => !present.has(state))
      .map(state => ({ state, status: "incomplete", total: null, evTotal: null, evShare: null, rowCount: 0, rtoCount: 0,
        missingMonths: requestedMapMonths(from, to).map(month => ({ month, issues: ["missing_total", "missing_ev_fuels"] })),
      }))];
    return {
      states, filters,
      coverage: { availableStates: states.filter(row => row.status === "complete").length,
        totalStates: states.length, rowCount: statesWithRows.length, latestMonth: list.length ? to : null },
    };
  }

  function comparisonPayload(params, { repaired = false } = {}) {
    const list = (params.get("query") ?? "").includes("empty") ? [] : figures;
    const current = payload(params, list);
    const prior = priorMapFilters(current.filters, "2026-12");
    if (!prior) return null;
    const earlier = new URLSearchParams(params);
    earlier.set("from", prior.from);
    earlier.set("to", prior.to);
    earlier.set("samplePrior", "1");
    if (repaired) earlier.set("sampleRepair", "1");
    return { ...current, prior: payload(earlier, list) };
  }

  const jsonBody = async req => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    return JSON.parse(Buffer.concat(chunks).toString());
  };

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost");
      const params = url.searchParams;
      const query = params.get("query") ?? "";
      let data;
      let status = 200;
      if (url.pathname === "/api/map/summary") {
        if (query.includes("slow")) await delay(600);
        if (query.includes("failed")) { status = 503; data = { error: "Sample data unavailable" }; }
        else {
          const list = query.includes("empty") ? [] : figures;
          data = payload(params, list);
          if (params.get("compare") === "prior-year") {
            data = comparisonPayload(params);
            if (!data) { status = 400; data = { error: "Year-over-year change needs an all-states EV-share query for up to 12 closed months." }; }
          }
        }
      } else if (url.pathname === "/api/map/coverage-repair" && req.method === "POST") {
        await jsonBody(req);
        const original = comparisonPayload(params);
        if (!original) { status = 400; data = { error: "No matching sample comparison." }; }
        else {
          const names = original.states.map(row => row.state);
          const { queued, missing } = planMapCoverageRepair([original, original.prior], names);
          data = { ...comparisonPayload(params, { repaired: true }), repair: { queued, missing },
            liveRefresh: { status: "complete", source: "sample" } };
        }
      } else if (url.pathname.startsWith("/api/map/state/") && url.pathname.endsWith("/trend")) {
        const name = decodeURIComponent(url.pathname.split("/")[4]);
        const { filters, states } = payload(params);
        const bounds = mapStateTrendFilters(filters, "2026-12");
        if (!bounds) { status = 400; data = { error: "No sample trend for these filters." }; }
        else {
          const row = states.find(item => item.state === name);
          const months = requestedMapMonths(bounds.from, bounds.to).map((month, index) => {
            if (row?.status !== "complete" || index === 4) return { month, status: "missing", total: null, evTotal: null, evShare: null };
            const total = row.total;
            const evTotal = Math.max(0, Math.round(total * (row.evShare - (11 - index) * .004)));
            return { month, status: "complete", total, evTotal, evShare: evTotal / total };
          });
          data = { state: name, from: bounds.from, to: bounds.to, months, filters: { ...bounds, state:name } };
        }
      } else if (url.pathname === "/api/query" && req.method === "POST") {
        const { filters } = await jsonBody(req);
        const scoped = new URLSearchParams({ from: filters?.from, to: filters?.to });
        const categories = filters?.selectedVehicleCategories ?? [];
        if (categories.some(category => category.startsWith("TWO WHEELER"))) scoped.set("vehicleSegment", "2w");
        if (categories.some(category => category.startsWith("THREE WHEELER"))) scoped.set("vehicleSegment", "3w");
        if (categories.includes("LIGHT MOTOR VEHICLE")) scoped.set("vehicleSegment", "4w");
        const state = payload(scoped).states.find(row => row.state === filters?.state && row.status === "complete");
        const trend = state ? [{ month: filters.to, count: state.total }] : [];
        data = { filters, summary: { total: state?.total ?? 0 }, trend, rows: [],
          fuelBreakdown: state ? [{ fuelType: "ELECTRIC(BOV)", count: state.evTotal }, { fuelType: "PETROL", count: state.total-state.evTotal }] : [],
          freshness: { source: "VAHAN sample fixture" }, persistenceStatus: "fixture", dataStatus: state ? "complete" : "missing" };
      } else if (url.pathname.startsWith("/api/map/state/")) {
        const name = decodeURIComponent(url.pathname.split("/")[4]);
        const { states, filters } = payload(params);
        data = {
          state: states.find(item => item.state === name) ??
            { state: name, rowCount: 0, rtoCount: 0, evTotal: null, total: null, evShare: null },
          filters,
          rtos: name === "Delhi" ? [
            { rto: "Sample Delhi RTO", total: 5000, evTotal: 1000, evShare: .2, topFuels: [], months: [filters.from], status: "complete" },
            { rto: "Sample South Delhi RTO", total: 2000, evTotal: 600, evShare: .3, months: [filters.from], status: "complete" },
            { rto: "Sample small RTO", total: 20, evTotal: 10, evShare: .5, months: [filters.from], status: "complete" },
            { rto: "Sample incomplete RTO", total: null, evTotal: null, evShare: null, months: [], status: "incomplete", missingMonths: [{month: filters.from}] },
          ] : [],
        };
      } else if (url.pathname === "/api/map/query" && req.method === "POST") {
        const parts = [];
        for await (const part of req) parts.push(part);
        const body = JSON.parse(Buffer.concat(parts).toString());
        data = { ...payload(new URLSearchParams(body)), liveRefresh: { status: "complete", source: "saved" } };
      } else if (url.pathname.startsWith("/api/")) { data = {}; }
      if (data) {
        res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(data));
        return;
      }
      const filename = resolve(publicRoot, "." + (url.pathname === "/" ? "/map.html" : url.pathname));
      if (!filename.startsWith(publicRoot + sep)) return void res.writeHead(403).end();
      let content = await readFile(filename);
      if (extname(filename) === ".html" && filename.endsWith("map.html")) {
        content = content.toString().replace(/(VAHAN · India|VAHAN EV Map)(?=<\/p>)/, "VAHAN · Sample data");
      }
      const mime = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
      res.writeHead(200, { "content-type": mime[extname(filename)] ?? "application/octet-stream", "cache-control": "no-store" }).end(content);
    } catch {
      res.writeHead(404).end();
    }
  });
}
