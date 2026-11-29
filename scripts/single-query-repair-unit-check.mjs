import assert from "node:assert/strict";

Object.assign(process.env, {
  DATABASE_URL: "", VAHAN_DISABLE_LIVE_REFRESH: "1",
  NODE_ENV: "test", TEST_CURRENT_MONTH: "2026-11",
});

const { decodeDashboardGroqQuery, queryData, resetDashboardAiStateForTests } = await import("../server.mjs");
const typo = "4w reg in noda in 2026";
const explicit = "4w reg in UP16 in 2026";
const mumbai = "Two-wheeler registrations in Mumbai RTO in October 2026";
const noida = { state: "Uttar Pradesh", label: "Noida - UP16" };
const plan = {
  supported: true, semanticConfidence: 0.94, metric: "registrations",
  state: noida.state, rtoText: "Noida", locationType: "rto",
  selectedVehicleCategories: ["LIGHT MOTOR VEHICLE", "LIGHT PASSENGER VEHICLE"],
};
let calls = 0;
const groqEnv = { AI_QUERY_PROVIDER: "groq", GROQ_API_KEY: "fixture-only", GROQ_AI_MIN_INTERVAL_MS: "0" };

function provider(body, status = 200) {
  resetDashboardAiStateForTests();
  return {
    aiProvider: () => "groq",
    decodeAi: (query, vocabulary) => decodeDashboardGroqQuery(query, vocabulary, {
      env: groqEnv,
      fetchImpl: async (_, request) => {
        calls++;
        const parsed = JSON.parse(request.body);
        assert.equal(parsed.model, "openai/gpt-oss-20b");
        assert.equal(parsed.reasoning_effort, "low");
        assert.ok(parsed.messages[1].content.includes(JSON.stringify(query)));
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(body) } }] }), { status });
      },
    }),
  };
}

async function clarification(input, dependencies, reason) {
  let details;
  await assert.rejects(queryData(input, dependencies), (error) => {
    details = error.details;
    return error.statusCode === 422 && details?.code === "dashboard_query_clarification_required" &&
      (!reason || details.routingReason === reason);
  });
  return details;
}

const configured = provider(plan);
const clear = await queryData({ query: explicit }, configured);
assert.equal(calls, 0);
assert.equal(clear.filters.rto, noida.label);
assert.deepEqual([clear.filters.from, clear.filters.to], ["2026-01", "2026-11"]);
assert.deepEqual(clear.filters.selectedVehicleCategories, plan.selectedVehicleCategories);

const suggestions = await clarification({ query: typo }, configured, "ambiguous_location_repair");
assert.equal(calls, 1, "Repair route makes at most one actual adapter call.");
assert.deepEqual(suggestions.rtoChoices[0], noida);
assert.ok(suggestions.rtoChoices.some(({ label }) => label.includes("DODA")));
const selected = await queryData({ query: typo, rtoChoice: noida }, configured);
assert.equal(calls, 1, "Confirming an office must not call the model again.");
assert.deepEqual(selected.summary, clear.summary);
assert.deepEqual(selected.trend, clear.trend);
assert.equal(selected.filters.rto, clear.filters.rto);
assert.deepEqual(selected.filters.selectedVehicleCategories, clear.filters.selectedVehicleCategories);
assert.ok(selected.warnings.some((warning) => warning.includes('Interpreted "noda" as Noida')));
await assert.rejects(queryData({ query: typo, rtoChoice: { state: "Delhi", label: "DL1" } }, configured),
  (error) => error.statusCode === 400);
assert.equal(calls, 1);

const mumbaiOptions = await clarification({ query: mumbai }, configured, "ambiguous_rto");
assert.ok(mumbaiOptions.rtoChoices.length >= 3);
const mumbaiAnswer = await queryData({ query: mumbai, rtoChoice: mumbaiOptions.rtoChoices[0] }, configured);
assert.equal(calls, 1);
assert.equal(mumbaiAnswer.filters.rto, mumbaiOptions.rtoChoices[0].label);
assert.equal(mumbaiAnswer.filters.from, "2026-10");
assert.equal(mumbaiAnswer.filters.to, "2026-10");
assert.deepEqual(mumbaiAnswer.filters.selectedVehicleCategories, ["TWO WHEELER(NT)", "TWO WHEELER(T)"]);
assert.equal(mumbaiAnswer.dataStatus, "missing", "Missing coverage is a data result, not AI repair.");
assert.equal(calls, 1);

await clarification({ query: "Registrations in xangalore in 2026" }, configured, "ambiguous_fuzzy_match");
await assert.rejects(queryData({ query: "EV diesel registrations in Delhi in 2026" }, configured),
  (error) => error.details?.code === "conflicting_fuels");
assert.equal(calls, 1);

await clarification({ query: "Show spark-fuel vehicle registrations in Delhi in 2026, email name@example.test" },
  configured, "sensitive_query_text");
assert.equal(calls, 1);

const stateOnly = provider({ ...plan, rtoText: null, locationType: "state" });
await clarification({ query: typo }, stateOnly, "unverified_location_repair");
const fallback = await clarification({ query: typo }, provider(null, 429));
assert.ok(fallback.rtoChoices.some(({ label }) => label === noida.label));
assert.equal(calls, 3);

const accepted = await queryData({ query: "Show spark-fuel vehicle registrations in Maharashtra in January 2025." },
  provider({ supported: true, semanticConfidence: 0.95, state: "Maharashtra", selectedFuelTypes: ["PETROL"] }));
assert.deepEqual(accepted.filters.selectedFuelTypes, ["PETROL"]);
assert.equal(accepted.filters.aiProvider, "Groq");
assert.equal(calls, 4);
console.log("Single-query repair: local, mocked Groq, clarification, rejection, and missing-data assertions passed.");
