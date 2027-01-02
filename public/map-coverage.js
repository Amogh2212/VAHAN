// Comparison coverage is based on the same audited state-month rows as the map.
(() => {
  const host = document.querySelector("#mapCoverageDetails");
  if (!host) return;
  const groups = host.querySelector("#mapCoverageGroups");
  const dates = host.querySelector("#mapCoverageDates");
  const status = host.querySelector("#mapRepairStatus");
  const fetchButton = host.querySelector("#mapRepairBtn");
  const range = filters => filters.from === filters.to ? filters.from : `${filters.from} to ${filters.to}`;
  const matches = row => row?.status === "complete" && Number.isFinite(row.evShare);
  let scope = null;
  let handler = null;
  let repairing = false;
  const el = (tag, content) => {
    const node = document.createElement(tag);
    node.textContent = content;
    return node;
  };
  const missing = row => Array.isArray(row?.missingMonths)
    ? [...new Set(row.missingMonths.map(item=>item?.month).filter(month=>typeof month==="string"&&/^20\d{2}-(?:0[1-9]|1[0-2])$/.test(month)))]
    : [];

  function render(current, prior, nextScope, onRepair) {
    if (scope !== nextScope) {
      status.textContent = "";
      scope = nextScope;
      close();
    }
    handler = onRepair;
    if (!current || !prior) { close(); return; }
    dates.textContent = `Selected: ${range(current.filters)}. Prior year: ${range(prior.filters)}.`;
    const earlier = new Map(prior.states.map(row => [row.state, row]));
    const sections = new Map([
      ["Only selected period missing", []], ["Only prior period missing", []],
      ["Both periods missing", []], ["Complete data, but no EV share in a period", []],
    ]);
    const queue = new Set();
    for (const row of current.states) {
      const prev = earlier.get(row.state);
      if (matches(row) && matches(prev)) continue;
      const currentMissing = row.status !== "complete";
      const priorMissing = prev?.status !== "complete";
      const currentMonths = missing(row);
      const priorMonths = missing(prev);
      for (const month of [...(currentMissing ? currentMonths : []), ...(priorMissing ? priorMonths : [])]) {
        queue.add(JSON.stringify([row.state, month]));
      }
      const key = currentMissing && priorMissing ? "Both periods missing"
        : currentMissing ? "Only selected period missing"
        : priorMissing ? "Only prior period missing" : "Complete data, but no EV share in a period";
      const details = [
        currentMissing ? `selected: ${currentMonths.join(", ") || "not saved"}` : "",
        priorMissing ? `prior: ${priorMonths.join(", ") || "not saved"}` : "",
      ].filter(Boolean);
      sections.get(key).push(details.length ? `${row.state} (${details.join("; ")})` : row.state);
    }
    groups.replaceChildren();
    for (const [title, names] of sections) {
      if (!names.length) continue;
      const block = document.createElement("details");
      block.append(el("summary", `${title} (${names.length})`));
      const list = document.createElement("ul");
      for (const name of names.sort((a, b) => a.localeCompare(b))) list.append(el("li", name));
      block.append(list);
      groups.append(block);
    }
    if (!groups.childElementCount) groups.append(el("p", "All state and UT comparisons are covered."));
    fetchButton.hidden = !queue.size;
    fetchButton.disabled = repairing;
  }

  function toggle() {
    host.hidden = !host.hidden;
    document.querySelector("[data-map-coverage-toggle]")?.setAttribute("aria-expanded", String(!host.hidden));
    if (!host.hidden) host.querySelector("h3").focus({ preventScroll: true });
  }
  function close() { host.hidden = true; }
  fetchButton.addEventListener("click", async () => {
    if (repairing || !handler) return;
    const startedScope = scope;
    repairing = true;
    fetchButton.disabled = true;
    const write = text => { if (scope === startedScope) status.textContent = text; };
    write("Checking which state-months still need data…");
    try {
      await handler(write);
    } catch (error) {
      write(error.message);
    } finally {
      repairing = false;
      fetchButton.disabled = false;
    }
  });
  window.VahanMapCoverage = { render, toggle, close, get isOpen() { return !host.hidden; } };
})();
