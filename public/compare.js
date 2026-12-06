const comparisonScopes = {left:null, right:null};
const comparisonResults = {left:null, right:null};
const comparisonSnapshots = {left:null, right:null};
const comparisonEvidence = {left:null, right:null};
const fromDashboard = new URLSearchParams(location.search).get("from") === "dashboard";
const dashboardHandoffKey = "vahan:compare-from-dashboard:v1";
const monthPattern = /^\d{4}-(?:0[1-9]|1[0-2])$/;
const fmt = new Intl.NumberFormat("en-IN");

const modeHelp = document.querySelector("#modeHelp");
const suggestPriorPeriod = document.querySelector("#suggestPriorPeriod");
const compareForm = document.querySelector("#compareForm");
const compareBtn = document.querySelector("#compareBtn");
const swapQueriesBtn = document.querySelector("#swapQueries");
const leftQuery = document.querySelector("#leftQuery");
const rightQuery = document.querySelector("#rightQuery");
const monthModeBtn = document.querySelector("#monthMode");
const locationModeBtn = document.querySelector("#locationMode");
const deltaSummary = document.querySelector("#deltaSummary");
const compareInsight = document.querySelector("#compareInsight");
const leftResultMeta = document.querySelector("#leftResultMeta");
const rightResultMeta = document.querySelector("#rightResultMeta");
const chartPanel = document.querySelector("#chartPanel");
const evidencePanel = document.querySelector("#compareEvidence");
const sideDetails = document.querySelector("#compareSideDetails");
const quickTotals = document.querySelector("#compareQuickTotals");
const draftNote = document.querySelector("#compareDraftNote");
const sharedFilters = document.querySelector("#compareSharedFilters");
const monthNames = new Intl.DateTimeFormat("en", { month: "short", year: "numeric", timeZone: "UTC" });
const doubleBarChart = document.querySelector("#doubleBarChart");
const appFrame = document.querySelector(".app-frame");
const sidebarTrigger = document.querySelector("#sidebarTrigger");
const featureSidebar = document.querySelector("#featureSidebar");

const modeConfig = {
  month: {
    help: "Same place, different periods.",
    left: "Light Motor Vehicle registrations in Maharashtra in Jan 2026",
    right: "light motor vehicle registrations in Maharashtra in Feb 2026",
  },
  location: {
    help: "Same period, different places.",
    left: "e-rickshaw registrations in Delhi from Jan 2025 to Jan 2025",
    right: "e-rickshaw registrations in Haryana from Jan 2025 to Jan 2025",
  },
};

let currentMode = "month";
let leftDirty = false;
let rightDirty = false;
let activeCompareRun = 0;

function readDashboardHandoff() {
  let pending = null;
  try {
    pending = JSON.parse(sessionStorage.getItem(dashboardHandoffKey) ?? "null");
    sessionStorage.removeItem(dashboardHandoffKey);
  } catch {
    // The option to build a comparison manually is always available.
  }
  const handoff = pending ?? history.state?.dashboardComparison;
  const scope = handoff?.scope;
  if (!scope || typeof scope !== "object" || !monthPattern.test(scope.from)
    || !monthPattern.test(scope.to) || scope.from > scope.to) return null;

  const snapshot = handoff.snapshot;
  const validCount = (value) => Number.isSafeInteger(value) && value >= 0;
  const validMonthlyAverage = (value) => Number.isFinite(value) && value >= 0;
  const validSnapshot = ["complete", "live"].includes(snapshot?.dataStatus)
    && validCount(snapshot.summary?.total)
    && validMonthlyAverage(snapshot.summary?.monthlyAverage)
    && (snapshot.summary.peakMonth == null || monthPattern.test(snapshot.summary.peakMonth))
    && validCount(snapshot.rowCount) && snapshot.rowCount > 0
    && Array.isArray(snapshot.trend)
    && snapshot.trend.every((item) => item && monthPattern.test(item.month) && validCount(item.count))
    && Array.isArray(snapshot.fuelBreakdown)
    && snapshot.fuelBreakdown.every((item) => item && typeof item.fuelType === "string" && validCount(item.count));
  const selected = { scope, snapshot: validSnapshot ? { ...snapshot, filters: scope } : null };
  if (pending) {
    try { history.replaceState({ ...history.state, dashboardComparison: selected }, ""); } catch { /* Optional on reload. */ }
  }
  return selected;
}

function previousPeriodScope() {
  const from = comparisonScopes.left?.from, to = comparisonScopes.left?.to;
  if (!fromDashboard || currentMode !== "month" || rightQuery.value.trim()
      || !monthPattern.test(from) || !monthPattern.test(to) || from > to || Number(from.slice(0, 4)) < 2) return null;
  const shifted = (month) => `${String(Number(month.slice(0, 4)) - 1).padStart(4, "0")}${month.slice(4)}`;
  return { ...comparisonScopes.left, from: shifted(from), to: shifted(to) };
}

function updateCompareReady() {
  if (!fromDashboard) return;
  const ready = Boolean(leftQuery.value.trim() && rightQuery.value.trim());
  compareBtn.disabled = !ready;
  if (swapQueriesBtn) swapQueriesBtn.disabled = !ready;
  suggestPriorPeriod.hidden = !previousPeriodScope();
}

function showDashboardBaseline() {
  for (const prefix of ["left", "right"]) {
    const snapshot = comparisonSnapshots[prefix];
    if (snapshot) renderSide(prefix, (prefix === "left" ? leftQuery : rightQuery).value.trim(), snapshot, "From dashboard");
  }
  updateCompareReady();
}

function setText(id, value) {
  const el = document.querySelector(`#${id}`);
  if (el) el.textContent = value;
}

function resetSide(prefix, query, status = "Waiting") {
  const statusEl = document.querySelector(`#${prefix}Status`);
  if (statusEl) {
    statusEl.textContent = status;
    statusEl.className = "status-pill";
  }
  setText(`${prefix}QueryLabel`, query || `${prefix === "left" ? "Left" : "Right"} query`);
  setText(`${prefix}ResultMeta`, "");
  setText(`${prefix}Total`, "—");
  document.querySelector(`#${prefix}QuickTotal`).hidden = true;
  setText(`${prefix}QuickFilters`, "");
  setText(`${prefix}Average`, "-");
  setText(`${prefix}Peak`, "-");
  setText(`${prefix}Rows`, "-");
  const warningsEl = document.querySelector(`#${prefix}Warnings`);
  if (warningsEl) {
    warningsEl.hidden = true;
    warningsEl.innerHTML = "";
  }
  comparisonEvidence[prefix] = null;
  document.querySelector(`#${prefix}Evidence`).hidden = true;
  document.querySelector(`#${prefix}Trend`).replaceChildren();
  document.querySelector(`#${prefix}Fuel`).replaceChildren();
}

function setDraftNote(message = "") {
  draftNote.hidden = !message;
  draftNote.textContent = message;
}

function resetCompareState(message = "Run both queries to compare totals.") {
  ComparisonChart.clear();
  setDraftNote();
  comparisonResults.left = comparisonResults.right = null;
  deltaSummary.textContent = message;
  compareInsight.hidden = true;
  chartPanel.hidden = evidencePanel.hidden = sideDetails.hidden = quickTotals.hidden = sharedFilters.hidden = true;
  evidencePanel.open = sideDetails.open = false;
  doubleBarChart.replaceChildren();
  resetSide("left", leftQuery.value.trim());
  resetSide("right", rightQuery.value.trim());
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function extractBracketMeta(query) {
  const match = query.match(/in\s+(.+?)\s+from\s+(.+?)\s+to\s+(.+)/i);
  if (!match) return "";
  const [, location, from, to] = match;
  return ` [${location.trim()} | ${from.trim()} - ${to.trim()}]`;
}

function setMode(nextMode) {
  if (!fromDashboard) comparisonScopes.left = comparisonScopes.right = null;
  activeCompareRun += 1;
  compareBtn.disabled = false;
  compareBtn.textContent = "Compare";
  currentMode = nextMode;
  monthModeBtn.classList.toggle("active", nextMode === "month");
  locationModeBtn.classList.toggle("active", nextMode === "location");
  monthModeBtn.setAttribute("aria-pressed", String(nextMode === "month"));
  locationModeBtn.setAttribute("aria-pressed", String(nextMode === "location"));
  modeHelp.textContent = modeConfig[nextMode].help;
  leftQuery.placeholder = modeConfig[nextMode].left;
  rightQuery.placeholder = modeConfig[nextMode].right;
  if (!fromDashboard) {
    if (!leftDirty) leftQuery.value = modeConfig[nextMode].left;
    if (!rightDirty) rightQuery.value = modeConfig[nextMode].right;
  } else {
    leftQuery.placeholder = "Choose baseline filters";
    rightQuery.placeholder = "Choose filters or enter a query";
  }
  resetCompareState(fromDashboard ? "Choose what to compare against your baseline." : "Press Compare to run this view.");
  if (fromDashboard) showDashboardBaseline();
}

function formatChange(value) {
  if (value === null) return "n/a";
  return `${value > 0 ? "+" : ""}${fmt.format(value)}`;
}

function formatPct(value) {
  if (value === null) return "n/a";
  return `${value > 0 ? "+" : ""}${value.toFixed(1)}%`;
}

function displayMonthList(items) {
  return (items ?? []).join(", ");
}

function dataWarnings(data) {
  const statusMessages = {
    fetch_failed: "Fresh data could not be fetched, and no saved rows matched this query.",
    stale: "Showing saved data because live VAHAN refresh failed.",
    refreshing: `Showing saved data while VAHAN refresh runs for ${displayMonthList(data.liveRefresh?.requiredMonths) || "the requested months"}.`,
    partial: "Some requested months are missing from saved data.",
    missing: "No saved rows cover the requested months yet.",
    live: "Fresh VAHAN rows are displayed while they are saved.",
  };
  const scraperMessage = data.scraper?.failedRuns?.length
    ? `Live VAHAN fetch failed for ${data.scraper.failedRuns.length} run(s).`
    : null;
  return [
    ...new Set(
      [statusMessages[data.dataStatus], scraperMessage, ...(data.warnings ?? [])]
        .filter(Boolean)
        .filter((message) => !/(decode.*failed.*fallback|gemini.*decode.*failed)/i.test(message)),
    ),
  ];
}

function statusLabel(data) {
  if (data.liveRefresh?.status === "pending") return "Refreshing";
  if (data.dataStatus === "fetch_failed") return "Fetch failed";
  if (data.dataStatus === "stale") return "Stale";
  if (data.dataStatus === "partial") return "Partial";
  if (data.dataStatus === "missing") return "Missing";
  if (data.dataStatus === "live") return "Live";
  return "Loaded";
}

function statusClass(data) {
  if (data.liveRefresh?.status === "pending") return "pending";
  if (["fetch_failed", "missing"].includes(data.dataStatus)) return "error";
  if (["stale", "partial"].includes(data.dataStatus)) return "warning";
  if (data.dataStatus === "live") return "success";
  return "ready";
}

function renderEvidenceWarnings(element, warnings, tag) {
  element.replaceChildren(...warnings.map((warning) => {
    const item = document.createElement(tag);
    item.textContent = warning;
    return item;
  }));
  element.hidden = warnings.length === 0;
}

function renderBars(target, items, emptyText) {
  const el = document.querySelector(target);
  if (!items.length) {
    el.innerHTML = `<p class="compare-empty">${emptyText}</p>`;
    return;
  }
  if (items.length === 1) {
    const item = items[0];
    el.innerHTML = `
      <div class="single-trend">
        <span>${escapeHtml(item.month ?? item.fuelType)}</span>
        <strong>${fmt.format(item.count)}</strong>
      </div>
    `;
    return;
  }
  const max = Math.max(1, ...items.map((item) => item.count));
  el.innerHTML = items
    .map(
      (item) => `
        <div class="bar">
          <span>${escapeHtml(item.month ?? item.fuelType)}</span>
          <span class="bar-track"><span class="bar-fill" style="width:${(item.count / max) * 100}%"></span></span>
          <strong>${fmt.format(item.count)}</strong>
        </div>
      `,
    )
    .join("");
}

function renderFuel(target, items, emptyText) {
  const el = document.querySelector(target);
  if (!items.length) {
    el.innerHTML = `<p class="compare-empty">${emptyText}</p>`;
    return;
  }
  el.innerHTML = items
    .map(
      (item) => `
        <div class="fuel-item">
          <span>${escapeHtml(item.fuelType)}</span>
          <strong>${fmt.format(item.count)}</strong>
        </div>
      `,
    )
    .join("");
}

function renderDoubleBars(leftData, rightData, leftQueryText = "", rightQueryText = "") {
  chartPanel.hidden = !(leftData.trend?.length || rightData.trend?.length);
  if (!chartPanel.hidden) ComparisonChart.render(leftData, rightData, leftQueryText, rightQueryText);
}

function renderEvidence(prefix, data, status) {
  evidencePanel.hidden = false;
  document.querySelector(`#${prefix}Evidence`).hidden = false;
  const refreshedAt = Date.parse(data.freshness?.lastFetchedAt);
  const time = Number.isFinite(refreshedAt) ? refreshedAt : null;
  const when = (timestamp) => new Intl.DateTimeFormat("en-IN", {
    day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata",
  }).format(timestamp) + " IST";
  comparisonEvidence[prefix] = { status, source: data.freshness?.source, time, warnings: dataWarnings(data) };
  const { left, right } = comparisonEvidence;
  const sharedSource = left?.source && left.source === right?.source ? left.source : "";
  const shared = document.querySelector("#compareSharedSource");
  const sharedTime = left?.time != null && left.time === right?.time ? left.time : null;
  shared.textContent = [sharedSource, sharedTime != null && `Fetched ${when(sharedTime)}`].filter(Boolean).join(" · ");
  shared.hidden = !shared.textContent;
  const sharedWarnings = left?.warnings.filter((warning) => right?.warnings.includes(warning)) ?? [];
  renderEvidenceWarnings(document.querySelector("#compareSharedWarnings"), sharedWarnings, "li");
  for (const side of ["left", "right"]) {
    const entry = comparisonEvidence[side];
    if (!entry) continue;
    setText(`${side}Source`, [entry.status, !sharedSource && entry.source, sharedTime == null && entry.time != null && `Fetched ${when(entry.time)}`].filter(Boolean).join(" · "));
    renderEvidenceWarnings(document.querySelector(`#${side}Warnings`),
      entry.warnings.filter((warning) => !sharedWarnings.includes(warning)), "div");
  }
}

function periodLabel(filters = {}) {
  if (![filters.from, filters.to].every((value)=>monthPattern.test(value))) return "";
  const month = (value) => monthNames.format(new Date(`${value}-01T00:00:00Z`));
  return filters.from === filters.to ? month(filters.from) : `${month(filters.from)} – ${month(filters.to)}`;
}

function monthsInScope(filters = {}) {
  if (!monthPattern.test(filters.from) || !monthPattern.test(filters.to) || filters.from > filters.to) return null;
  const index = (value) => Number(value.slice(0,4)) * 12 + Number(value.slice(5));
  return index(filters.to) - index(filters.from) + 1;
}

const scopeQualifierGroups = [
  ["Fuel", ["selectedFuelTypes", "fuelFilters", "fuelType", "fuelSegment"], "excludedFuelTypes"],
  ["Group", ["selectedVehicleGroups"], "excludedVehicleGroups"],
  ["Class", ["selectedVehicleClasses", "vehicleClasses"], "excludedVehicleClasses"],
  ["Category", ["selectedVehicleCategories", "vehicleCategories"], "excludedVehicleCategories"],
  ["Norm", ["selectedNorms", "norms"], "excludedNorms"],
];

function scopeQualifiers(filters) {
  if (!filters) return null;
  const labels = (value) => (Array.isArray(value) ? value : [value])
    .filter((item) => typeof item === "string" && item.trim() && !/^(all|any|none)$/i.test(item.trim()))
    .map(item => item.trim()).sort();
  return scopeQualifierGroups.flatMap(([label, included, excluded]) => {
    const include = included.map((key) => labels(filters[key])).find((values) => values.length);
    const exclude = labels(filters[excluded]);
    return [
      include && `${label}: ${include.join(", ")}`,
      exclude.length && `Exclude ${label.toLowerCase()}: ${exclude.join(", ")}`,
    ].filter(Boolean);
  });
}

function renderScopeQualifiers() {
  const a = scopeQualifiers(comparisonResults.left?.filters);
  const b = scopeQualifiers(comparisonResults.right?.filters);
  const common = a && b ? a.filter(label => b.includes(label)) : [];
  sharedFilters.hidden = !common.length;
  sharedFilters.textContent = common.length ? `Both · ${common.join(" · ")}` : "";
  for (const [side, values, other] of [["left", a, b], ["right", b, a]]) {
    const specific = values?.filter(label => !common.includes(label));
    setText(`${side}QuickFilters`, specific?.join(" · ") || (values?.length === 0 && other?.length ? "No additional filters" : ""));
  }
}

function renderSide(prefix, query, data, status = statusLabel(data)) {
  comparisonResults[prefix] = data;
  const statusEl = document.querySelector(`#${prefix}Status`);
  if (statusEl) {
    statusEl.textContent = status;
    statusEl.className = `status-pill ${statusClass(data)}`;
    statusEl.hidden = status === "Loaded" || status === "Live";
  }
  setText(`${prefix}QueryLabel`, query);
  setText(`${prefix}ResultMeta`, extractBracketMeta(query));
  const trusted = !["missing","fetch_failed"].includes(data.dataStatus) && !(data.dataStatus === "refreshing" && !data.rows?.length);
  setText(`${prefix}Total`, trusted ? fmt.format(data.summary.total) : "—");
  const scope = data.filters ?? {};
  const location = scope.rto && !/^all\b/i.test(scope.rto) ? scope.rto : scope.state;
  setText(`${prefix}QuickScope`, [location, periodLabel(scope)].filter(Boolean).join(" · "));
  renderScopeQualifiers();
  quickTotals.hidden = false;
  document.querySelector(`#${prefix}QuickTotal`).hidden = false;
  setText(`${prefix}Average`, trusted ? fmt.format(Math.round(data.summary.monthlyAverage)) : "—");
  setText(`${prefix}Peak`, data.summary.peakMonth ? `${data.summary.peakMonth}` : "-");
  setText(`${prefix}Rows`, fmt.format(data.rowCount ?? data.rows?.length ?? 0));
  renderEvidence(prefix, data, status);
  sideDetails.hidden = false;
  const emptyText = data.dataStatus === "fetch_failed"
    ? "Could not fetch fresh data for this query."
    : "No monthly trend for this query.";
  renderBars(`#${prefix}Trend`, data.trend, emptyText);
  renderFuel(`#${prefix}Fuel`, data.fuelBreakdown, data.dataStatus === "fetch_failed" ? emptyText : "No fuel breakdown for this query.");
}

async function fetchQuery(query) {
  const response = await fetch("/api/query", {
    method: "POST",
    cache: "no-store",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(typeof query === "string" ? { query } : query),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error ?? `Query failed: ${response.status}`);
  }
  return response.json();
}

async function pollQueryRefresh(jobId) {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 2500));
    const response = await fetch(`/api/query-refresh/${encodeURIComponent(jobId)}`, { cache: "no-store" });
    if (!response.ok) throw new Error(`Live refresh failed: ${response.status}`);
    const data = await response.json();
    if (data.liveRefresh?.status !== "pending") return data;
  }
  throw new Error("Live VAHAN refresh is still running. Compare again in a few minutes for the latest data.");
}

function computeDelta(left, right) {
  const diff = right.summary.total - left.summary.total;
  const pct = left.summary.total === 0
    ? null
    : ((diff / left.summary.total) * 100);
  return { diff, pct };
}

function renderDelta(leftData, rightData) {
  const sides = [leftData, rightData];
  const unavailable = (data) => ["missing", "fetch_failed"].includes(data.dataStatus)
    || (data.dataStatus === "refreshing" && !data.rows?.length);
  compareInsight.hidden = true;
  if (sides.some(unavailable)) {
    deltaSummary.textContent = "Difference unavailable until both results have data.";
    return;
  }
  const { diff, pct } = computeDelta(leftData, rightData);
  const provisional = sides.some((data) => ["partial", "stale", "refreshing"].includes(data.dataStatus) || data.liveRefresh?.status === "pending");
  deltaSummary.innerHTML = `
    <div class="compare-verdict">
      <strong>${provisional ? "Difference in available data" : diff ? `${formatChange(diff)} registrations` : "Same total"}</strong>
      <span>${provisional ? formatChange(diff) : pct === null ? "Percentage unavailable (A is zero)" : `${formatPct(pct)} vs A`}</span>
    </div>`;
  const [leftMonths,rightMonths] = sides.map(({ filters }) => monthsInScope(filters));
  if (provisional || (leftMonths && rightMonths && leftMonths !== rightMonths)) {
    compareInsight.hidden = false;
    compareInsight.textContent = provisional
      ? "A result is incomplete or updating. Check Source & coverage before using this difference."
      : `Different periods: A covers ${leftMonths} month${leftMonths === 1 ? "" : "s"}, B covers ${rightMonths} month${rightMonths === 1 ? "" : "s"}.`;
  }
}

async function refreshPendingCompare(runId, leftQueryText, rightQueryText, leftData, rightData) {
  const refresh = async (data) => {
    if (data.liveRefresh?.status !== 'pending' || !data.liveRefresh.jobId) return data;
    try { return await pollQueryRefresh(data.liveRefresh.jobId); }
    catch (error) {
      return {...data, dataStatus: data.rows?.length ? 'stale' : 'fetch_failed', liveRefresh: {...data.liveRefresh, status:'failed'}, warnings:[...(data.warnings ?? []), `Refresh failed; showing saved data. ${error.message}`]};
    }
  };
  const [leftFinal,rightFinal] = await Promise.all([refresh(leftData),refresh(rightData)]);
  if (activeCompareRun !== runId) return;
  renderSide('left',leftQueryText,leftFinal);
  renderSide('right',rightQueryText,rightFinal);
  renderDoubleBars(leftFinal,rightFinal,leftQueryText,rightQueryText);
  renderDelta(leftFinal,rightFinal);
}

function unavailableSide(message) {
  return {
    dataStatus: "fetch_failed",
    warnings: [message],
    scraper: { failedRuns: [] },
    summary: { total: 0, monthlyAverage: 0 },
    rows: [], trend: [], fuelBreakdown: [],
  };
}

async function runCompare(event, { throwOnError = false } = {}) {
  event.preventDefault();
  if (fromDashboard && (!leftQuery.value.trim() || !rightQuery.value.trim())) return;
  const runId = ++activeCompareRun;
  setDraftNote();
  ComparisonChart.clear();
  compareBtn.disabled = true;
  compareBtn.textContent = "Comparing...";
  deltaSummary.textContent = "Comparing registrations…";
  compareInsight.hidden = true;
  chartPanel.hidden = evidencePanel.hidden = sideDetails.hidden = quickTotals.hidden = sharedFilters.hidden = true;
  doubleBarChart.replaceChildren();

  const left = leftQuery.value.trim();
  const right = rightQuery.value.trim();
  leftQuery.value = left;
  rightQuery.value = right;
  resetSide("left", left || "Left query", "Loading");
  resetSide("right", right || "Right query", "Loading");

  try {
    if (!left || !right) {
      throw new Error("Enter both queries before comparing.");
    }
    const getSide = (side, query) => comparisonSnapshots[side]
      ?? fetchQuery(comparisonScopes[side] ? { filters: comparisonScopes[side] } : query);
    const outcomes = await Promise.allSettled([getSide("left", left), getSide("right", right)]);
    if (activeCompareRun !== runId) return;
    const [leftData, rightData] = outcomes.map((entry) => entry.status === "fulfilled"
      ? entry.value : unavailableSide(entry.reason?.message ?? "The query could not be loaded."));
    renderSide("left", left, leftData);
    renderSide("right", right, rightData);
    renderDoubleBars(leftData, rightData, left, right);
    renderDelta(leftData, rightData);

    if (leftData.liveRefresh?.status === "pending" || rightData.liveRefresh?.status === "pending") {
      refreshPendingCompare(runId, left, right, leftData, rightData);
    }
  } catch (error) {
    if (activeCompareRun !== runId) return;
    deltaSummary.textContent = error.message;
    chartPanel.hidden = true;
    if (throwOnError) throw error;
  } finally {
    if (activeCompareRun !== runId) return;
    compareBtn.disabled = false;
    compareBtn.textContent = "Compare";
    updateCompareReady();
  }
}

document.querySelector('#barChartMode').addEventListener('click', () => ComparisonChart.setMode('bar'));
document.querySelector('#lineChartMode').addEventListener('click', () => ComparisonChart.setMode('line'));

monthModeBtn.addEventListener("click", () => setMode("month"));
locationModeBtn.addEventListener("click", () => setMode("location"));
swapQueriesBtn?.addEventListener("click", () => {
  const leftValue = leftQuery.value;
  leftQuery.value = rightQuery.value;
  rightQuery.value = leftValue;
  const leftScope = comparisonScopes.left;
  comparisonScopes.left = comparisonScopes.right;
  comparisonScopes.right = leftScope;
  [comparisonSnapshots.left, comparisonSnapshots.right] = [comparisonSnapshots.right, comparisonSnapshots.left];
  leftDirty = rightDirty = true;
  runCompare(new Event("submit"));
});
function onCompareInput(prefix) {
  comparisonScopes[prefix] = comparisonSnapshots[prefix] = null;
  if (prefix === "left") leftDirty = true;
  else rightDirty = true;
  if (!fromDashboard) {
    if (compareBtn.disabled) {
      activeCompareRun += 1;
      compareBtn.disabled = false;
      compareBtn.textContent = "Compare";
      resetCompareState("Press Compare to run the updated queries.");
    } else if (comparisonResults.left || comparisonResults.right) {
      // Keep the previous evidence and its chart together; draft text is not a result.
      activeCompareRun += 1;
      setDraftNote("Showing the previous result. Press Compare to apply your edits.");
    }
    return;
  }
  if (comparisonResults[prefix] || compareBtn.textContent === "Comparing...") {
    activeCompareRun += 1;
    compareBtn.textContent = "Compare";
    resetCompareState("Press Compare to use the new selection.");
    showDashboardBaseline();
  } else {
    updateCompareReady();
  }
}
suggestPriorPeriod.addEventListener("click", () => {
  const scope = previousPeriodScope();
  if (!scope) return;
  comparisonScopes.right = scope;
  comparisonSnapshots.right = null;
  rightDirty = true;
  rightQuery.value = VahanUI.describeScope(scope);
  updateCompareReady();
  compareBtn.focus();
});

leftQuery.addEventListener("input", () => onCompareInput("left"));
rightQuery.addEventListener("input", () => onCompareInput("right"));
compareForm.addEventListener("submit", runCompare);

if (appFrame && sidebarTrigger && featureSidebar) {
  let closeSidebarTimer = null;

  const openSidebar = () => {
    clearTimeout(closeSidebarTimer);
    appFrame.classList.add("sidebar-open");
    sidebarTrigger.setAttribute("aria-expanded", "true");
  };

  const closeSidebar = () => {
    closeSidebarTimer = setTimeout(() => {
      const activeElement = document.activeElement;
      if (sidebarTrigger.matches(":hover, :focus-visible") || featureSidebar.matches(":hover") || featureSidebar.contains(activeElement)) return;
      appFrame.classList.remove("sidebar-open");
      sidebarTrigger.setAttribute("aria-expanded", "false");
    }, 120);
  };

  sidebarTrigger.setAttribute("aria-haspopup", "true");
  sidebarTrigger.setAttribute("aria-expanded", "false");
  sidebarTrigger.addEventListener("mouseenter", openSidebar);
  sidebarTrigger.addEventListener("pointerenter", openSidebar);
  sidebarTrigger.addEventListener("focus", openSidebar);
  sidebarTrigger.addEventListener("mouseleave", closeSidebar);
  sidebarTrigger.addEventListener("pointerleave", closeSidebar);
  sidebarTrigger.addEventListener("blur", closeSidebar);
  featureSidebar.addEventListener("mouseenter", openSidebar);
  featureSidebar.addEventListener("pointerenter", openSidebar);
  featureSidebar.addEventListener("mouseleave", closeSidebar);
  featureSidebar.addEventListener("pointerleave", closeSidebar);
  featureSidebar.addEventListener("focusin", openSidebar);
  featureSidebar.addEventListener("focusout", closeSidebar);
}

if (fromDashboard) {
  const handoff = readDashboardHandoff();
  comparisonScopes.left = handoff?.scope ?? null;
  comparisonSnapshots.left = handoff?.snapshot ?? null;
  leftQuery.value = handoff ? VahanUI.describeScope(handoff.scope) : "";
  rightQuery.value = "";
}
setMode("month");
if (!fromDashboard) runCompare(new Event("submit"));

for (const prefix of ['left','right']) {
  const input = document.querySelector(`#${prefix}Query`);
  const button = document.createElement('button');
  button.type = 'button'; button.className = 'text-action compare-filters';
  button.textContent = "Edit filters";
  button.setAttribute("aria-label", `Edit ${prefix} filters`);
  const label = input.parentElement;
  const wrapper = document.createElement("div");
  wrapper.className = "compare-scope-field";
  label.htmlFor = input.id;
  label.before(wrapper);
  wrapper.append(label, button, input);
  button.addEventListener('click', () => VahanUI.openFilters({
    title:`Edit ${prefix} comparison scope`,
    filters:comparisonScopes[prefix] ?? comparisonResults[prefix]?.filters
      ?? (fromDashboard && prefix === "right" && !rightQuery.value.trim() ? comparisonScopes.left : null) ?? {},
    onApply:async (filters) => {
      comparisonScopes[prefix] = filters;
      comparisonSnapshots[prefix] = null;
      input.value = VahanUI.describeScope(filters);
      if (fromDashboard) {
        activeCompareRun += 1;
        compareBtn.textContent = "Compare";
        resetCompareState("Filters are set. Press Compare when both sides are ready.");
        showDashboardBaseline();
      } else {
        await runCompare(new Event("submit"), { throwOnError: true });
      }
    },
  }));
}
