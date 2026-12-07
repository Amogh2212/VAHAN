import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";

const source = await readFile(new URL("../public/map-auto-coverage.js", import.meta.url), "utf8");
const timers = new Map();
const window = {};
let sequence = 0;
runInNewContext(source, {
  window,
  setTimeout(fn, delay) {
    assert.ok(delay >= 300, "debounce transient selections");
    timers.set(++sequence, fn);
    return sequence;
  },
  clearTimeout(id) { timers.delete(id); },
});
async function startTimer() {
  const [[id, run]] = timers;
  timers.delete(id);
  return run();
}
const create = window.VahanMapAutoCoverage.create;
const saved = { state: "Kerala", status: "complete", evShare: 12, missingMonths: [] };
const gap = { state: "Delhi", status: "incomplete", missingMonths: [{ month: "2025-11", issues: ["missing_total"] }] };
const current = {
  filters: { from: "2026-11", to: "2026-11", metric: "ev_share", vehicleSegment: "2w", vehicleCategories: ["B", "A"] },
  states: [saved],
};
const prior = { filters: { from: "2025-11", to: "2025-11" }, states: [saved, gap] };
const writes = [];
let runs = 0;
const input = {
  current, prior, mode: "change",
  isCurrent: () => true,
  writeStatus: (text, tone) => writes.push([text, tone]),
  run: async ({ writeStatus }) => {
    runs++;
    writeStatus("Fetching 12 missing state-months · 1 / 36 matched");
  },
};
const auto = create();

for (const ineligible of [
  { mode: "heat" },
  { prior: null },
  { prior: { ...prior, states: [saved] } },
  { prior: { ...prior, states: [{ ...gap, missingMonths: [{ month: "2025-11", issues: [] }] }] } },
  { prior: { ...prior, states: [{ ...gap, missingMonths: [{ month: "2025-10", issues: ["missing_total"] }] }] } },
  { current: { ...current, filters: { ...current.filters, to: "2026-12" } } },
  { current: { ...current, filters: { ...current.filters, vehicleSegment: "" } } },
]) auto.consider({ ...input, ...ineligible });
assert.equal(timers.size, 0, "only exact eligible comparisons with audited holes qualify");

auto.consider(input);
auto.consider(input);
assert.equal(timers.size, 1);
assert.equal(runs, 0);
auto.cancel();
assert.equal(timers.size, 0, "changing selection before debounce must not start the job");
auto.consider(input);
await startTimer();
assert.equal(runs, 1);
assert.deepEqual(writes.at(-1), ["Fetching 12 missing state-months · 1 / 36 matched", "pending"]);

const same = { ...current, filters: {
  vehicleCategories: ["A", "B"], vehicleSegment: "2w", metric: "ev_share", to: "2026-11", from: "2026-11",
} };
auto.consider({ ...input, current: same });
assert.equal(timers.size, 0, "reopening the same resolved scope must not start another batch");

const anotherSegment = segment => ({ ...current, filters: { ...current.filters, vehicleSegment: segment } });
auto.consider({ ...input, current: anotherSegment("3w"), run: async () => { throw new Error("Source unavailable"); } });
await startTimer();
assert.deepEqual(writes.at(-1), ["Source unavailable", "warning"]);
auto.consider({ ...input, current: anotherSegment("4w") });
assert.equal(timers.size, 0, "use at most two automatic batches per page, even after failures");

const stale = create();
let finish;
stale.consider({ ...input, run: async ({ isCurrent, writeStatus }) => {
  await new Promise(resolve => { finish = resolve; });
  assert.equal(isCurrent(), false, "obsolete polling must be able to exit");
  writeStatus("Stale progress");
  throw new Error("Stale error");
} });
const pending = startTimer();
const writesBeforeCancel = writes.length;
stale.cancel();
finish();
await pending;
assert.equal(writes.length, writesBeforeCancel, "obsolete progress and failures must not overwrite current state");

console.log("Map automatic coverage controller checks passed.");
