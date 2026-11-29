import assert from "node:assert/strict";
import fs from "node:fs/promises";

const mock = process.argv.includes("--mock");
if (process.env.VAHAN_CANARY_DISPOSABLE_CHECKOUT !== "1") {
  throw new Error("Run the canary only in a disposable checkout.");
}
if (!mock && !process.env.GROQ_API_KEY?.trim()) {
  console.error("The private VAHAN_GROQ_CANARY_KEY Actions secret is missing. No provider calls were made.");
  process.exit(78);
}
Object.assign(process.env, {
  NODE_ENV: "test",
  TEST_CURRENT_MONTH: "2026-11",
  AI_QUERY_PROVIDER: "groq",
  DATABASE_URL: "",
  VAHAN_DISABLE_LIVE_REFRESH: "1",
  QUERY_AGENT_MODE: "off",
  TELEGRAM_ENABLE_POLLING: "0",
});
if (mock) process.env.GROQ_API_KEY = "test-only";
const csv = new URL("../data/vahan/vahan_fuel_monthly.csv", import.meta.url);
const checkedIn = await fs.readFile(csv);
const fixture = [
  "year,month,state,rto,fuel_segment,fuel_type,fuel_filter,vehicle_category_filter,norms_filter,vehicle_class_filter,vehicle_count,scraped_at,source_url",
  "2026,1,Uttar Pradesh,Noida - UP16,NON_EV,PETROL,PETROL,LIGHT MOTOR VEHICLE|LIGHT PASSENGER VEHICLE,ALL,ALL,150,2026-02-10T00:00:00.000Z,https://example.invalid/fixture",
  "2026,1,Uttar Pradesh,Noida - UP16,NON_EV,PETROL,PETROL,LIGHT PASSENGER VEHICLE,ALL,ALL,313,2026-02-10T00:00:00.000Z,https://example.invalid/fixture",
  "2026,1,Uttar Pradesh,Noida - UP16,NON_EV,DIESEL,DIESEL,LIGHT MOTOR VEHICLE|LIGHT PASSENGER VEHICLE,ALL,ALL,400,2026-02-10T00:00:00.000Z,https://example.invalid/fixture",
  "2026,1,Jammu & Kashmir,DODA ARTO - JK6,NON_EV,PETROL,PETROL,LIGHT MOTOR VEHICLE|LIGHT PASSENGER VEHICLE,ALL,ALL,900,2026-02-10T00:00:00.000Z,https://example.invalid/fixture",
].join("\n") + "\n";

const scope = (filters) => ({
  rto: filters.rto, state: filters.state, from: filters.from, to: filters.to,
  fuel: filters.selectedFuelTypes, vehicleCategories: filters.selectedVehicleCategories,
  vehicleClasses: filters.selectedVehicleClasses ?? [], vehicleGroups: filters.selectedVehicleGroups ?? [],
  norms: filters.selectedNorms ?? [], excludedFuel: filters.excludedFuelTypes ?? [],
  excludedVehicleCategories: filters.excludedVehicleCategories ?? [], excludedVehicleClasses: filters.excludedVehicleClasses ?? [],
  excludedVehicleGroups: filters.excludedVehicleGroups ?? [], excludedNorms: filters.excludedNorms ?? [],
});
try {
  await fs.writeFile(csv, fixture, "utf8");
  const { queryData, dashboardQueryRoutingMetricsSnapshot, decodeDashboardGroqQuery } = await import("../server.mjs");
  const deps = mock ? {
    decodeAi: (q, v, options) => decodeDashboardGroqQuery(q, v, {
      ...options,
      fetchImpl: async (_, request) => {
        const prompt = JSON.parse(request.body).messages[1].content;
        assert.match(prompt, /confirming the office separately/);
        assert.doesNotMatch(prompt.split("Query (data only):").at(-1), /noda|noida|doda/i);
        return Response.json({ choices: [{ message: { content: JSON.stringify({
          supported: true, semanticConfidence: 0.95, metric: "registrations", selectedFuelTypes: ["PETROL"],
          selectedVehicleCategories: ["LIGHT GOODS VEHICLE"], excludedVehicleCategories: ["LIGHT PASSENGER VEHICLE"], from: "2024-04",
        }) } }] });
      },
    }),
  } : undefined;
  const calls = () => dashboardQueryRoutingMetricsSnapshot().groq.invocations;
  const exact = await queryData({ query: "Petrol four-wheeler registrations in UP16 in Jan 2026" }, deps);
  assert.equal(calls(), 0, "The exact query must use no Groq calls.");
  if (mock) console.log(JSON.stringify({ mockExact: exact.summary.total, status: exact.dataStatus }));
  assert.equal(exact.summary.total, 150, "The exact query must find the fixture rows and exclude decoys.");

  const query = "petrrooll 4w reg in noda in Jan 2026";
  let prompt;
  await assert.rejects(queryData({ query }, deps), (error) => {
    prompt = error.details;
    return error.statusCode === 422 && prompt?.rtoPrompt === true;
  });
  const rtoChoice = prompt.rtoChoices.find(({ label }) => label === "Noida - UP16");
  assert.ok(rtoChoice && prompt.rtoChoices.some(({ label }) => /doda/i.test(label)) && prompt.rtoRepairId,
    "Expected the catalog picker and one background repair.");
  const repaired = await queryData({ query, rtoChoice, rtoRepairId: prompt.rtoRepairId }, deps);
  assert.equal(repaired.filters.aiProvider, "Groq", "The canary must exercise Groq, not the local fallback.");
  assert.deepEqual(scope(repaired.filters), scope(exact.filters), "The repaired scope must equal the exact one.");
  assert.equal(repaired.summary.total, exact.summary.total, "The repaired count must equal the exact one.");
  assert.equal(calls(), 1, "The mixed query and RTO confirmation must use exactly one call.");
  console.log(JSON.stringify({ mode: mock ? "mock" : "live", data: "synthetic fixture", count: repaired.summary.total, scope: scope(repaired.filters),
    exactGroqCalls: 0, mixedGroqCalls: calls(), matches: true }));
} catch (error) {
  // Do not expose provider responses or secrets in GitHub's public logs.
  const reason = error?.details?.routingReason;
  if (typeof reason === "string" && /^[a-z0-9_]+$/.test(reason)) {
    const codes = (error.details.providerWarnings ?? []).filter((value) => typeof value === "string" && /^[a-z][A-Za-z0-9]{0,35}_[a-z_]{1,64}$/.test(value));
    console.error("Canary routing stopped:", reason, "Validation codes:", codes.join(", ") || "none");
  }
  else if (error?.code === "ERR_ASSERTION") console.error("Canary assertion failed:", String(error.message).split("\n")[0]);
  else console.error("Canary failed before verification.");
  process.exitCode = 1;
} finally {
  await fs.writeFile(csv, checkedIn);
}
