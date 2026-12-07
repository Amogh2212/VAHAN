// Isolated browser preview. All registration figures, RTOs, and refreshes are synthetic.
import http from "node:http";
import { readFile } from "node:fs/promises";
import { resolve, sep, extname } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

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
    const statesWithRows = list.map(([state, total, evTotal]) => ({
      state, total, evTotal, evShare: total > 0 ? evTotal / total : null,
      rowCount: total === null ? 1 : 3, rtoCount: state === "Delhi" ? 1 : 0,
      status: total === null ? "incomplete" : "complete",
      missingMonths: total === null ? [{ month: from, issues: ["missing_ev_fuels"] }] : [],
    }));
    const present = new Set(statesWithRows.map(state => state.state));
    const states = [...statesWithRows, ...[...missingStates, ...figures.map(([state]) => state)]
      .filter(state => !present.has(state))
      .map(state => ({ state, status: "missing", total: null, evTotal: null, evShare: null, rowCount: 0, rtoCount: 0 }))];
    return {
      states, filters: { metric, from, to },
      coverage: { availableStates: states.filter(row => row.status === "complete").length,
        totalStates: states.length, rowCount: statesWithRows.length, latestMonth: list.length ? to : null },
    };
  }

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
        else data = payload(params, query.includes("empty") ? [] : figures);
      } else if (url.pathname.startsWith("/api/map/state/")) {
        const name = decodeURIComponent(url.pathname.split("/")[4]);
        const { states, filters } = payload(params);
        data = {
          state: states.find(item => item.state === name) ??
            { state: name, rowCount: 0, rtoCount: 0, evTotal: null, total: null, evShare: null },
          filters,
          rtos: name === "Delhi" ? [{ rto: "Sample Delhi RTO", total: 5000, evTotal: 1000, evShare: .2, topFuels: [], months: [filters.from] }] : [],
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
