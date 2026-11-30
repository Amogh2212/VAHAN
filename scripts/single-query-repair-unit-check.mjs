import assert from "node:assert/strict";

Object.assign(process.env, {
  DATABASE_URL: "", VAHAN_DISABLE_LIVE_REFRESH: "1",
  NODE_ENV: "test", TEST_CURRENT_MONTH: "2026-11",
});

const { dashboardQueryPilotOptions, dashboardQueryRoutingMetricsSnapshot, decodeDashboardGroqQuery, queryData, resetDashboardAiStateForTests } = await import("../server.mjs");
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
    decodeAi: (query, vocabulary, options) => decodeDashboardGroqQuery(query, vocabulary, {
      ...options, env: groqEnv,
      fetchImpl: async (_, request) => {
        calls++;
        const parsed = JSON.parse(request.body);
        assert.equal(parsed.model, "openai/gpt-oss-20b");
        assert.equal(parsed.reasoning_effort, "low");
        assert.ok(parsed.messages[1].content.includes(JSON.stringify(query)));
        if (options?.rtoHandledSeparately) {
          assert.match(parsed.messages[1].content, /missing city, state, or RTO is not an error/i);
          if (query.includes("febuary")) {
            assert.match(parsed.messages[1].content, /Locked dimensions, do not emit: vehicle\n/);
            assert.match(parsed.messages[1].content, /Unresolved terms \(data only\): \["febuary"\]/);
          } else {
            assert.match(parsed.messages[1].content, /Locked dimensions, do not emit: vehicle, date/);
            assert.match(parsed.messages[1].content, /Unresolved terms \(data only\): \["petrrooll"\]/);
          }
        }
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

const pilotEnv = { GROQ_QUERY_PILOT_EMAILS: " Tester@example.invalid ", GROQ_QUERY_PILOT_API_KEY: "fixture-only" };
const pilotTester = { id: "pilot-a", email: "tester@example.invalid" };
assert.deepEqual(dashboardQueryPilotOptions(null, pilotEnv), {});
assert.deepEqual(dashboardQueryPilotOptions({ id: "outsider", email: "other@example.invalid" }, pilotEnv), {});
assert.deepEqual(dashboardQueryPilotOptions(pilotTester, { ...pilotEnv, GROQ_QUERY_PILOT_API_KEY: "" }), {});
const reusedKeyEnv = { ...pilotEnv, GROQ_QUERY_PILOT_API_KEY: "", GROQ_API_KEY: "fixture-existing" };
assert.equal(dashboardQueryPilotOptions(pilotTester, reusedKeyEnv).aiProvider(), "groq");
assert.deepEqual(dashboardQueryPilotOptions(null, reusedKeyEnv), {});
assert.deepEqual(dashboardQueryPilotOptions(pilotTester, { ...reusedKeyEnv, GROQ_QUERY_PILOT_EMAILS: "" }), {});
const allowedPilot = dashboardQueryPilotOptions(pilotTester, pilotEnv);
assert.equal(allowedPilot.aiProvider(), "groq");
assert.equal(allowedPilot.repairAudience, "pilot-a");

const savedFetch = globalThis.fetch;
try {
  globalThis.fetch = async (_, request) => {
    assert.equal(JSON.parse(request.body).model, "openai/gpt-oss-20b");
    assert.equal(request.headers.authorization, "Bearer fixture-existing");
    return new Response(null, { status: 401 });
  };
  const reuse = dashboardQueryPilotOptions(pilotTester, { ...reusedKeyEnv, GROQ_MODEL: "unverified-legacy-model" });
  const authFailure = await reuse.decodeAi("fixture spelling", undefined, {});
  assert.equal(authFailure.filters, null);
  assert.equal(dashboardQueryRoutingMetricsSnapshot().groq.credentialErrors, 1);
} finally {
  globalThis.fetch = savedFetch;
  resetDashboardAiStateForTests();
}

const configured = provider(plan);
const clear = await queryData({ query: explicit }, configured);
assert.equal(calls, 0);
assert.equal(clear.filters.rto, noida.label);
assert.deepEqual([clear.filters.from, clear.filters.to], ["2026-01", "2026-11"]);
assert.deepEqual(clear.filters.selectedVehicleCategories, plan.selectedVehicleCategories);

const suggestions = await clarification({ query: typo }, configured, "ambiguous_rto");
assert.equal(calls, 0, "An RTO-only typo must not call the AI provider.");
assert.equal(suggestions.rtoPrompt, true);
assert.equal(suggestions.rtoRepairId, undefined);
assert.ok(suggestions.rtoChoices.some(({ label }) => label === noida.label));
const doda = suggestions.rtoChoices.find(({ label }) => label.includes("DODA"));
assert.ok(doda);
const selected = await queryData({ query: typo, rtoChoice: noida }, configured);
assert.deepEqual(selected.summary, clear.summary);
assert.deepEqual(selected.trend, clear.trend);
assert.equal(selected.filters.rto, clear.filters.rto);
assert.deepEqual(selected.filters.selectedVehicleCategories, clear.filters.selectedVehicleCategories);
assert.ok(selected.warnings.some((warning) => warning.includes('Interpreted "noda" as Noida')));
await assert.rejects(queryData({ query: typo, rtoChoice: { state: "Delhi", label: "DL1" } }, configured),
  (error) => error.statusCode === 400);
assert.equal(calls, 0);

const other = await queryData({ query: typo, rtoOther: "MH01" }, configured);
assert.match(other.filters.rto, /MUMBAI.*MH1/i);
assert.deepEqual([other.filters.from, other.filters.to], ["2026-01", "2026-11"]);
const otherOptions = await clarification({ query: typo, rtoOther: "Mumbai" }, configured, "ambiguous_rto");
assert.ok(otherOptions.rtoChoices.length >= 3);
assert.equal((await queryData({ query: typo, rtoOther: "Mumbai", rtoChoice: otherOptions.rtoChoices[0] }, configured)).filters.rto,
  otherOptions.rtoChoices[0].label);
assert.equal((await clarification({ query: typo, rtoOther: "not an officezzz" }, configured)).rtoPrompt, true);
assert.equal(calls, 0);

const mumbaiOptions = await clarification({ query: mumbai }, configured, "ambiguous_rto");
assert.ok(mumbaiOptions.rtoChoices.length >= 3);
const mumbaiAnswer = await queryData({ query: mumbai, rtoChoice: mumbaiOptions.rtoChoices[0] }, configured);
assert.equal(mumbaiAnswer.filters.rto, mumbaiOptions.rtoChoices[0].label);
assert.deepEqual([mumbaiAnswer.filters.from, mumbaiAnswer.filters.to], ["2026-10", "2026-10"]);
assert.deepEqual(mumbaiAnswer.filters.selectedVehicleCategories, ["TWO WHEELER(NT)", "TWO WHEELER(T)"]);
assert.equal(mumbaiAnswer.dataStatus, "missing", "Missing coverage is a data result, not AI repair.");
assert.equal(calls, 0);

const mixed = "petrrooll 4w reg in noda in Jan 2026";
let finishRepair;
let started = 0;
const mixedDependencies = {
  repairAudience: allowedPilot.repairAudience,
  aiProvider: () => "groq",
  decodeAi: async (safeQuery, vocabulary, options) => {
    started++;
    assert.doesNotMatch(safeQuery, /noda|doda|noida/i);
    assert.match(safeQuery, /petrrooll/);
    assert.deepEqual(options, { rtoHandledSeparately: true, unresolvedTerms: ["petrrooll"], lockedDimensions: ["vehicle", "date"] });
    return new Promise((resolve) => { finishRepair = resolve; });
  },
};
const pending = await clarification({ query: mixed }, mixedDependencies, "ambiguous_rto");
assert.equal(started, 1, "Background repair must have started before choices are returned.");
assert.ok(pending.rtoRepairId);
await clarification({ query: mixed, rtoChoice: noida, rtoRepairId: pending.rtoRepairId },
  { ...mixedDependencies, repairAudience: null }, "rto_repair_expired");
await clarification({ query: mixed, rtoChoice: noida, rtoRepairId: pending.rtoRepairId },
  { ...mixedDependencies, repairAudience: "pilot-b" }, "rto_repair_expired");
const answerWhilePending = queryData({ query: mixed, rtoChoice: doda, rtoRepairId: pending.rtoRepairId }, mixedDependencies);
let finished = false;
void answerWhilePending.then(() => { finished = true; }, () => { finished = true; });
await new Promise((resolve) => setTimeout(resolve, 20));
assert.equal(finished, false, "No result may be fetched before both parts are ready.");
assert.equal(started, 1, "Selecting an RTO must reuse the in-flight repair.");
finishRepair({ filters: {
  ...plan, aiProvider: "Groq", selectedFuelTypes: ["PETROL"],
  selectedVehicleClasses: ["MOTOR CAR"], selectedVehicleCategories: ["LIGHT GOODS VEHICLE"],
  excludedVehicleCategories: ["LIGHT PASSENGER VEHICLE"], from: "2024-01", to: "2024-02",
}, warnings: [] });
const joined = await answerWhilePending;
assert.equal(joined.filters.rto, doda.label, "The user's office overrides any model geography.");
assert.equal(joined.filters.state, doda.state);
assert.deepEqual(joined.filters.selectedFuelTypes, ["PETROL"]);
assert.deepEqual(joined.filters.selectedVehicleCategories, plan.selectedVehicleCategories);
assert.deepEqual(joined.filters.selectedVehicleClasses, []);
assert.ok(!joined.filters.excludedVehicleCategories.includes("LIGHT PASSENGER VEHICLE"));
assert.deepEqual([joined.filters.from, joined.filters.to], ["2026-01", "2026-01"]);
assert.equal(joined.filters.aiProvider, "Groq");
const mixedOther = await queryData({ query: mixed, rtoOther: "UP16", rtoRepairId: pending.rtoRepairId }, mixedDependencies);
assert.equal(mixedOther.filters.rto, noida.label);
assert.deepEqual(mixedOther.filters.selectedFuelTypes, ["PETROL"]);
assert.equal(started, 1);

await clarification({ query: mixed.replace("2026", "2025"), rtoChoice: noida, rtoRepairId: pending.rtoRepairId },
  mixedDependencies, "rto_repair_expired");
await clarification({ query: mixed, rtoChoice: noida }, mixedDependencies, "unresolved_non_rto_filters");
const noProvider = { aiProvider: () => "none", decodeAi: () => { throw Error("Must not call AI"); } };
const unavailable = await clarification({ query: mixed }, noProvider, "ambiguous_rto");
assert.equal(unavailable.rtoRepairId, undefined);
await clarification({ query: mixed, rtoChoice: noida }, noProvider, "unresolved_non_rto_filters");

const failed = await clarification({ query: mixed }, provider(null, 429));
assert.ok(failed.rtoRepairId);
await clarification({ query: mixed, rtoChoice: noida, rtoRepairId: failed.rtoRepairId }, configured, "repair_provider_failure");
assert.equal(calls, 1);
const noNewFilters = await clarification({ query: mixed }, provider(plan));
await clarification({ query: mixed, rtoChoice: noida, rtoRepairId: noNewFilters.rtoRepairId }, configured, "repair_did_not_resolve_filters");
assert.equal(calls, 2);

const invalidFuel = await clarification({ query: mixed }, provider({ ...plan, selectedFuelTypes: ["INVENTED FUEL"] }));
await clarification({ query: mixed, rtoChoice: noida, rtoRepairId: invalidFuel.rtoRepairId }, configured, "repair_validation_failed");

const xangalore = await clarification({ query: "Registrations in xangalore in 2026" }, configured);
assert.equal(xangalore.rtoPrompt, true);
await assert.rejects(queryData({ query: "EV diesel registrations in Delhi in 2026" }, configured),
  (error) => error.details?.code === "conflicting_fuels");
await clarification({ query: "Show spark-fuel vehicle registrations in Delhi in 2026, email name@example.test" },
  configured, "sensitive_query_text");
assert.equal(calls, 3);

const accepted = await queryData({ query: "Show spark-fuel vehicle registrations in Maharashtra in January 2025." },
  provider({ supported: true, semanticConfidence: 0.95, state: "Maharashtra", selectedFuelTypes: ["PETROL"] }));
assert.deepEqual(accepted.filters.selectedFuelTypes, ["PETROL"]);
assert.equal(accepted.filters.aiProvider, "Groq");
assert.equal(calls, 4);

resetDashboardAiStateForTests();
const delhiTypo = { query: "Vehicle registartions in Delhi in Feb 2026" };
const delhiBaseline = await queryData({ query: "Vehicle registrations in Delhi in Feb 2026" });
const delhiPlan = {
  supported: true, semanticConfidence: 0.95, metric: "registrations",
  state: "Delhi", locationType: "state", from: "2026-02", to: "2026-02",
};
let retryClock = 1_000;
let retryCalls = 0;
const retryDependencies = {
  aiProvider: () => "groq",
  decodeAi: (query, vocabulary, options) => decodeDashboardGroqQuery(query, vocabulary, {
    ...options,
    env: { ...groqEnv, GROQ_AI_MIN_INTERVAL_MS: "30000" },
    now: () => retryClock,
    fetchImpl: async () => {
      retryCalls++;
      const responsePlan = retryCalls === 1
        ? { ...delhiPlan, from: "2026-03", to: "2026-03" }
        : { ...delhiPlan, state: "Maharashtra", rtoText: "Mumbai", locationType: "city" };
      return Response.json({ choices: [{ message: { content: JSON.stringify(responsePlan) } }] });
    },
  }),
};
const rejectedDelhiPlan = await clarification(delhiTypo, retryDependencies, "repair_validation_failed");
assert.ok(rejectedDelhiPlan.providerWarnings.includes("from_conflicts_with_exact_deterministic_date"));
retryClock += 1;
const cooldown = await clarification(delhiTypo, retryDependencies, "repair_provider_failure");
assert.match(cooldown.providerWarnings.join(" "), /cooling down/);
assert.equal(retryCalls, 1);
retryClock += 30_000;
const repairedDelhi = await queryData(delhiTypo, retryDependencies);
assert.equal(retryCalls, 2, "A rejected plan must not prevent a new call after cooldown.");
assert.equal(repairedDelhi.filters.correctedByAi, true);
assert.equal(repairedDelhi.filters.rto ?? null, delhiBaseline.filters.rto ?? null);
assert.deepEqual(
  [repairedDelhi.filters.state, repairedDelhi.filters.from, repairedDelhi.filters.to],
  ["Delhi", "2026-02", "2026-02"],
);
assert.equal((await queryData(delhiTypo, retryDependencies)).filters.aiProvider, "Groq");
assert.equal(retryCalls, 2, "An accepted plan should still be served from cache.");

const invalidTypeOnly = await queryData(delhiTypo, provider({ ...delhiPlan, locationType: "city" }));
assert.equal(invalidTypeOnly.filters.correctedByAi, true);
assert.deepEqual(
  [invalidTypeOnly.filters.state, invalidTypeOnly.filters.rto, invalidTypeOnly.filters.from, invalidTypeOnly.filters.to],
  [delhiBaseline.filters.state, delhiBaseline.filters.rto, delhiBaseline.filters.from, delhiBaseline.filters.to],
);

const repairedOffice = await queryData({ query: "4w registartions in UP16 in Jan 2026" },
  provider({ ...plan, rtoText: "Mumbai", state: "Maharashtra", locationType: "city" }));
assert.equal(repairedOffice.filters.state, noida.state);
assert.equal(repairedOffice.filters.rto, noida.label);

const unverified = await clarification({ query: "Vehicle registartions in Feb 2026" },
  provider({ ...delhiPlan, locationType: "city" }), "unverified_location_repair");
assert.equal(unverified.routingReason, "unverified_location_repair");
const february = { query: "Vehicle registrations in Karnataka in Febuary 2026" };
const februaryPlan = { ...delhiPlan, locationType: "city", from: "2026-02", to: "2026-02" };
const februaryCalls = calls;
const februaryBaseline = await queryData({ query: february.query.replace("Febuary", "February") }, provider(februaryPlan));
assert.equal(calls, februaryCalls, "Clean month queries stay local.");
const februaryRepair = await queryData(february, provider(februaryPlan));
assert.equal(calls, februaryCalls + 1);
assert.equal(februaryRepair.filters.correctedByAi, true);
assert.deepEqual(
  [februaryRepair.filters.state, februaryRepair.filters.rto, februaryRepair.filters.from, februaryRepair.filters.to],
  [februaryBaseline.filters.state, februaryBaseline.filters.rto, "2026-02", "2026-02"],
);
assert.deepEqual(februaryRepair.summary, februaryBaseline.summary);
for (const bounds of [
  { from: "2026-01", to: "2026-11" },
  { from: "2025-02", to: "2025-02" },
  { from: null, to: null },
]) {
  const badMonth = await clarification(february, provider({ ...februaryPlan, ...bounds }), "repair_validation_failed");
  assert.ok(badMonth.providerWarnings.includes("repair_must_confirm_requested_months"));
  assert.equal(badMonth.rtoPrompt, undefined);
}
const october = await queryData({ query: "Vehicle registrations in Karnataka from September to Ocotber 2026" },
  provider({ ...februaryPlan, from: "2026-09", to: "2026-10" }));
assert.deepEqual([october.filters.from, october.filters.to], ["2026-09", "2026-10"]);
const closePlaceCalls = calls;
const fallbackPlace = await queryData({ query: "4w reg in Noiad in 2026" }, provider({ ...plan, rtoText: "UP16" }));
assert.equal(calls, closePlaceCalls + 1);
assert.equal(fallbackPlace.filters.rto, "Noida - UP16");
const mixedDate = { query: "4w reg in noda in Febuary 2026" };
const mixedDateProvider = provider(februaryPlan);
const mixedDatePrompt = await clarification(mixedDate, mixedDateProvider, "ambiguous_rto");
assert.ok(mixedDatePrompt.rtoRepairId);
const mixedDateRepair = await queryData({ ...mixedDate, rtoChoice: noida, rtoRepairId: mixedDatePrompt.rtoRepairId }, mixedDateProvider);
assert.deepEqual([mixedDateRepair.filters.rto, mixedDateRepair.filters.from, mixedDateRepair.filters.to],
  ["Noida - UP16", "2026-02", "2026-02"]);
const unknownPlaceCalls = calls;
for (const query of [
  "Vehicle registrations in Xqzvpr in February 2026",
  "Vehicle registrations in Karnataka in Xqzvpr in Febuary 2026",
]) {
  const unknownPlace = await clarification({ query }, provider({ ...februaryPlan, locationType: "rto", rtoText: "UP16" }),
    "unverified_location_repair");
  assert.equal(unknownPlace.rtoPrompt, undefined);
}
assert.equal(calls, unknownPlaceCalls + 2, "A place without local candidates should reach Groq but never broaden the scope.");
const keralaTypo = { query: "Show me the registraton count for Kerala in July 2026" };
const keralaPlan = { ...delhiPlan, state: "Kerala", from: "2026-07", to: "2026-07" };
const keralaCalls = calls;
const keralaBaseline = await queryData({ query: keralaTypo.query.replace("registraton", "registration") }, provider(keralaPlan));
assert.equal(calls, keralaCalls, "A correctly spelled subject stays local.");
for (const query of [keralaTypo.query, keralaTypo.query.replace("registraton", "registartion")]) {
  const repaired = await queryData({ query }, provider(keralaPlan));
  assert.deepEqual([repaired.filters.state, repaired.filters.from, repaired.filters.to, repaired.filters.correctedByAi],
    ["Kerala", "2026-07", "2026-07", true]);
  assert.deepEqual(repaired.summary, keralaBaseline.summary);
}
assert.equal(calls, keralaCalls + 2, "A misspelled subject reaches the repair provider.");
await clarification(keralaTypo, provider({ ...keralaPlan, from: "2026-06", to: "2026-06" }), "repair_validation_failed");
await clarification(keralaTypo, noProvider, "registration_subject_typo");
const unsupportedCalls = calls;
for (const [query, intent] of [
  ["Show me the population count for Kerala in July 2026", "unsupported_subject"],
  ["Show me the deregistration count for Kerala in July 2026", "missing_registration_subject"],
  ["Forecast registratons for Kerala in July 2026", "unsupported_metric"],
]) {
  await assert.rejects(queryData({ query }, provider(keralaPlan)),
    (error) => error.statusCode === 422 && error.details?.unsupportedIntent === intent);
}
assert.equal(calls, unsupportedCalls, "Unsupported questions must not reach the provider.");
const swappedDelhi = { query: "Vehicle registrations in Delih in September 2026" };
const falseNarrowingPlan = { ...delhiPlan, rtoText: "DL3", locationType: "rto", from: "2026-09", to: "2026-09" };
const beforeSwappedDelhi = calls;
const exactSeptember = await queryData({ query: swappedDelhi.query.replace("Delih", "Delhi") }, provider(falseNarrowingPlan));
const stateOnly = await queryData(swappedDelhi, provider(falseNarrowingPlan));
assert.equal(calls, beforeSwappedDelhi, "A uniquely corrected state must not ask the model to pick an RTO.");
assert.deepEqual([stateOnly.filters.state, stateOnly.filters.rto, stateOnly.filters.from, stateOnly.filters.to],
  ["Delhi", null, "2026-09", "2026-09"]);
assert.deepEqual(stateOnly.summary, exactSeptember.summary);
assert.ok(stateOnly.warnings.some((warning) => warning.includes('Interpreted "delih" as Delhi')));
const mixedState = await queryData({ query: swappedDelhi.query.replace("registrations", "registraton count") }, provider(falseNarrowingPlan));
assert.equal(calls, beforeSwappedDelhi + 1);
assert.equal(mixedState.filters.correctedByAi, true);
assert.deepEqual([mixedState.filters.state, mixedState.filters.rto], ["Delhi", null]);
const explicitDl3 = await queryData({ query: swappedDelhi.query.replace("Delih", "DL3") }, provider(falseNarrowingPlan));
assert.equal(explicitDl3.filters.rto, "SOUTH DELHI - DL3");
const namedDl3 = await queryData({ query: swappedDelhi.query.replace("Delih", "South Delhi") }, provider(falseNarrowingPlan));
assert.equal(namedDl3.filters.rto, explicitDl3.filters.rto);
assert.equal(calls, beforeSwappedDelhi + 1, "An explicit office name or code must not require Groq.");
await clarification({ query: swappedDelhi.query.replace("Delih", "Xdeli") }, provider(falseNarrowingPlan), "unverified_location_repair");
const beforeMultiword = calls;
for (const [typoState, state, month, iso] of [
  ["Utar Pradesh", "Uttar Pradesh", "June", "2026-06"],
  ["Taml Nadu", "Tamil Nadu", "May", "2026-05"],
]) {
  const query = `Vehicle registrations in ${typoState} in ${month} 2026`;
  const fixed = await queryData({ query }, provider(falseNarrowingPlan));
  const control = await queryData({ query: query.replace(typoState, state) }, provider(falseNarrowingPlan));
  assert.deepEqual([fixed.filters.state, fixed.filters.rto, fixed.filters.from, fixed.filters.to], [state, null, iso, iso]);
  assert.deepEqual(fixed.summary, control.summary);
}
assert.equal(calls, beforeMultiword, "Unambiguous multiword state typos should be repaired locally.");
await clarification({ query: "Vehicle registrations in Utar Pradesh in Taml Nadu in June 2026" }, noProvider);
const vehicleFuelCases = [
  ["Two wheler registrations in Delhi in October 2026", "wheler", "wheeler"],
  ["Four weeler registrations in Noida in January 2026", "weeler", "wheeler"],
  ["Three wheeeler registrations in Gujarat in September 2026", "wheeeler", "wheeler"],
  ["Dizel 4w registrations in Maharashtra in October 2026", "Dizel", "Diesel"],
  ["Petorl 2w registrations in Karnataka in June 2026", "Petorl", "Petrol"],
  ["Electirc 2w registrations in Kerala in August 2026", "Electirc", "Electric"],
  ["CNG four wheelr registrations in Delhi in July 2026", "wheelr", "wheeler"],
  ["4w registrations in Haryana in May 2026, excluding disel", "disel", "diesel"],
  ["Petrl vehicle registrations in Tamil Nadu in April 2026", "Petrl", "Petrol"],
];
const filterKeys = ["state", "rto", "from", "to", "fuelType", "fuelSegment", "selectedFuelTypes",
  "excludedFuelTypes", "selectedVehicleCategories", "selectedVehicleClasses"];
for (const [query, typo, spelling] of vehicleFuelCases) {
  const before = calls;
  const answer = await queryData({ query }, noProvider);
  const clean = await queryData({ query: query.replace(typo, spelling) }, noProvider);
  assert.deepEqual(filterKeys.map((key) => answer.filters[key]), filterKeys.map((key) => clean.filters[key]), query);
  assert.deepEqual(answer.summary, clean.summary, query);
  assert.equal(calls, before, query);
}
await assert.rejects(queryData({ query: "Electric and petrol 2w registrations in Rajasthan in March 2026" }, noProvider),
  (error) => error.statusCode === 422 && /conflicting fuel terms/i.test(error.message));
console.log("Query repair: state scope, multiword state, vehicle, and fuel typos, registration and date typos, guarded office fallback, and validated-plan caching passed.");
