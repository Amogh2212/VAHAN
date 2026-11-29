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
if (mock) Object.assign(process.env, { GROQ_API_KEY: "test-only", GROQ_AI_MIN_INTERVAL_MS: "0" });
const csv = new URL("../data/vahan/vahan_fuel_monthly.csv", import.meta.url);
const checkedIn = await fs.readFile(csv);
const fixture = [
  "year,month,state,rto,fuel_segment,fuel_type,fuel_filter,vehicle_category_filter,norms_filter,vehicle_class_filter,vehicle_count,scraped_at,source_url",
  "2026,1,Uttar Pradesh,Noida - UP16,NON_EV,PETROL,PETROL,LIGHT MOTOR VEHICLE|LIGHT PASSENGER VEHICLE,ALL,ALL,150,2026-02-10T00:00:00.000Z,https://example.invalid/fixture",
  "2026,1,Uttar Pradesh,Noida - UP16,NON_EV,PETROL,PETROL,LIGHT PASSENGER VEHICLE,ALL,ALL,313,2026-02-10T00:00:00.000Z,https://example.invalid/fixture",
  "2026,1,Uttar Pradesh,Noida - UP16,NON_EV,DIESEL,DIESEL,LIGHT MOTOR VEHICLE|LIGHT PASSENGER VEHICLE,ALL,ALL,400,2026-02-10T00:00:00.000Z,https://example.invalid/fixture",
  "2026,1,Jammu & Kashmir,DODA ARTO - JK6,NON_EV,PETROL,PETROL,LIGHT MOTOR VEHICLE|LIGHT PASSENGER VEHICLE,ALL,ALL,900,2026-02-10T00:00:00.000Z,https://example.invalid/fixture",
  "2026,1,Jammu & Kashmir,DODA ARTO - JK6,NON_EV,DIESEL,DIESEL,LIGHT MOTOR VEHICLE|LIGHT PASSENGER VEHICLE,ALL,ALL,725,2026-02-10T00:00:00.000Z,https://example.invalid/fixture",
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
  const { queryData, dashboardQueryRoutingMetricsSnapshot, decodeDashboardGroqQuery, resetDashboardAiStateForTests } = await import("../server.mjs");
  const deps = mock ? {
    decodeAi: (q, v, options) => decodeDashboardGroqQuery(q, v, {
      ...options,
      fetchImpl: async (_, request) => {
        const prompt = JSON.parse(request.body).messages[1].content;
        assert.match(prompt, /confirming the office separately/);
        assert.doesNotMatch(prompt.split("Query (data only):").at(-1), /noda|noida|doda/i);
        return Response.json({ choices: [{ message: { content: JSON.stringify({
          supported: true, semanticConfidence: 0.95, metric: "registrations", selectedFuelTypes: [/dizell|deezell/.test(prompt) ? "DIESEL" : "PETROL"],
          selectedVehicleCategories: ["LIGHT GOODS VEHICLE"], excludedVehicleCategories: ["LIGHT PASSENGER VEHICLE"], from: "2024-04",
        }) } }] });
      },
    }),
  } : undefined;
  const calls = () => dashboardQueryRoutingMetricsSnapshot().groq.invocations;
  const cases = [
    ["deezell", "DIESEL", "Noida - UP16", "UP16", 400],
    ["deezell", "DIESEL", "DODA ARTO - JK6", "JK6", 725],
    ["dizell", "DIESEL", "DODA ARTO - JK6", "JK6", 725],
  ];
  for (const [index, [typo, fuel, office, code, count]] of cases.entries()) {
    if (index > 0 && !mock) await new Promise((resolve) => setTimeout(resolve, 31000));
    resetDashboardAiStateForTests(); // Force an independent Groq call even though both offices use the same masked wording.
    try {
      const before = calls();
      const exact = await queryData({ query: fuel + " four-wheeler registrations in " + code + " in Jan 2026" }, deps);
      assert.equal(calls(), before, "Exact query made a Groq call.");
      assert.equal(exact.summary.total, count, "Exact result did not match fixture count.");
      const query = typo + " 4w reg in noda in Jan 2026";
      let prompt;
      await assert.rejects(queryData({ query }, deps), (error) => {
        prompt = error.details;
        return error.statusCode === 422 && prompt?.rtoPrompt === true;
      });
      const rtoChoice = prompt.rtoChoices.find(({ label }) => label === office);
      assert.ok(rtoChoice && prompt.rtoChoices.length > 1 && prompt.rtoRepairId, "Missing local office choices or repair ID.");
      const repaired = await queryData({ query, rtoChoice, rtoRepairId: prompt.rtoRepairId }, deps);
      assert.equal(repaired.filters.aiProvider, "Groq", "Expected Groq repair.");
      assert.deepEqual(scope(repaired.filters), scope(exact.filters), "Filters differ.");
      assert.equal(repaired.summary.total, count, "Repaired result differs.");
      assert.equal(calls() - before, 1, "Expected exactly one Groq call.");
      console.log(JSON.stringify({ case: typo, office, fuel, count, mode: mock ? "mock" : "live", exactCalls: 0, mixedCalls: 1, pass: true }));
    } catch (failure) {
      const code = (v) => typeof v === "string" && /^[a-z][A-Za-z0-9_]{0,80}$/.test(v);
      const reason = failure?.details?.routingReason;
      console.error(JSON.stringify({case: typo, office, pass: false,
        calls: calls(), reason: code(reason) ? reason : failure?.code === "ERR_ASSERTION" ? "assertion_failed" : "unexpected_error",
        codes: (failure?.details?.providerWarnings ?? []).filter(code)}));
      process.exitCode = 1;
    }
  }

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

