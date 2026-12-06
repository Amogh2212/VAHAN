const comparisonScopes = {left:null, right:null};
const comparisonResults = {left:null, right:null};
const comparisonSnapshots = {left:null, right:null};
const fromDashboard = new URLSearchParams(location.search).get("from") === "dashboard";
const dashboardHandoffKey = "vahan:compare-from-dashboard:v1";
const monthPattern = /^\d{4}-(?:0[1-9]|1[0-2])$/;
const fmt = new Intl.NumberFormat("en-IN");

const modeHelp = document.querySelector("#modeHelp");
const compareHint = document.querySelector("#compareHint");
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
const verticalBarChart = document.querySelector("#verticalBarChart");
const doubleBarChart = document.querySelector("#doubleBarChart");
const appFrame = document.querySelector(".app-frame");
const sidebarTrigger = document.querySelector("#sidebarTrigger");
const featureSidebar = document.querySelector("#featureSidebar");

const modeConfig = {
  month: {
    help: "Use the same state or RTO in both queries and change only the month or date range.",
    hint: "Example: compare Maharashtra fork lift diesel registrations for Jan 2024 and Feb 2024.",
    left: "Light Motor Vehicle registrations in Maharashtra in Jan 2026",
    right: "light motor vehicle registrations in Maharashtra in Feb 2026",
  },
  location: {
    help: "Use two different states or RTOs for the same month, so the location difference is obvious.",
    hint: "Example: compare e-rickshaw registrations in Delhi and Haryana for Jan 2025.",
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

function updateCompareReady() {
  if (!fromDashboard) return;
  const ready = Boolean(leftQuery.value.trim() && rightQuery.value.trim());
  compareBtn.disabled = !ready;
  if (swapQueriesBtn) swapQueriesBtn.disabled = !ready;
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
  setText(`${prefix}Total`, "-");
  setText(`${prefix}Average`, "-");
  setText(`${prefix}Peak`, "-");
  setText(`${prefix}Rows`, "-");
  const warningsEl = document.querySelector(`#${prefix}Warnings`);
  if (warningsEl) {
    warningsEl.hidden = true;
    warningsEl.innerHTML = "";
  }
  renderBars(`#${prefix}Trend`, [], "Run this query to see its monthly trend.");
  renderFuel(`#${prefix}Fuel`, [], "Run this query to see its fuel breakdown.");
}

function resetCompareState(message = "Run two queries to see the difference in totals, average, and peak month.") {
  ComparisonChart.clear();
  comparisonResults.left = comparisonResults.right = null;
  deltaSummary.textContent = message;
  if (compareInsight) compareInsight.textContent = "Your comparison insight will appear here after both queries load.";
  verticalBarChart.innerHTML = '<p class="compare-empty">Run two queries to compare monthly totals as vertical bars.</p>';
  doubleBarChart.innerHTML = '<p class="compare-empty">Run two queries to compare monthly totals side by side.</p>';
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

function extractQueryLocation(query) {
  const match = query.match(/in\s+(.+?)\s+from\s+.+?\s+to\s+.+/i);
  return match ? match[1].trim() : "";
}

function queryLabel(baseLabel, query) {
  const location = extractQueryLocation(query);
  return location ? `${baseLabel} (${location})` : baseLabel;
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
  compareHint.textContent = modeConfig[nextMode].hint;
  leftQuery.placeholder = modeConfig[nextMode].left;
  rightQuery.placeholder = modeConfig[nextMode].right;
  if (!fromDashboard) {
    if (!leftDirty) leftQuery.value = modeConfig[nextMode].left;
    if (!rightDirty) rightQuery.value = modeConfig[nextMode].right;
  } else {
    leftQuery.placeholder = "Choose baseline filters";
    rightQuery.placeholder = "Choose filters or enter a query";
    compareHint.textContent = "Use Edit right filters to choose a period or location, then press Compare.";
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

function renderSideWarnings(prefix, data) {
  const el = document.querySelector(`#${prefix}Warnings`);
  if (!el) return;
  const warnings = dataWarnings(data);
  el.hidden = warnings.length === 0;
  el.innerHTML = warnings.map((item) => `<div>${escapeHtml(item)}</div>`).join("");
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
  const labels = [queryLabel("Left query", leftQueryText), queryLabel("Right query", rightQueryText)];
  verticalBarChart.innerHTML = `<div class="scope-total-comparison" aria-label="Total registrations by scope">${[leftData,rightData].map((data,index) => {
    const available = !['missing','fetch_failed'].includes(data.dataStatus) && !(data.dataStatus === 'refreshing' && !data.rows?.length);
    return `<div><span>${index ? 'B' : 'A'} · ${escapeHtml(labels[index])}</span><strong>${available ? fmt.format(data.summary.total) : '—'}</strong></div>`;
  }).join('')}</div>`;
  ComparisonChart.render(leftData, rightData, leftQueryText, rightQueryText);
}

function renderSide(prefix, query, data, status = statusLabel(data)) {
  comparisonResults[prefix] = data;
  const statusEl = document.querySelector(`#${prefix}Status`);
  if (statusEl) {
    statusEl.textContent = status;
    statusEl.className = `status-pill ${statusClass(data)}`;
  }
  setText(`${prefix}QueryLabel`, query);
  setText(`${prefix}ResultMeta`, extractBracketMeta(query));
  const trusted = !["missing","fetch_failed"].includes(data.dataStatus) && !(data.dataStatus === "refreshing" && !data.rows.length);
  setText(`${prefix}Total`, trusted ? fmt.format(data.summary.total) : "—");
  setText(`${prefix}Average`, trusted ? fmt.format(Math.round(data.summary.monthlyAverage)) : "—");
  setText(`${prefix}Peak`, data.summary.peakMonth ? `${data.summary.peakMonth}` : "-");
  setText(`${prefix}Rows`, fmt.format(data.rowCount ?? data.rows.length));
  renderSideWarnings(prefix, data);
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
  if ([leftData,rightData].some((data) => ['missing','fetch_failed'].includes(data.dataStatus) || (data.dataStatus === 'refreshing' && !data.rows?.length))) {
    deltaSummary.textContent = 'A comparison needs available data for both scopes. Review the source status above.';
    if (compareInsight) compareInsight.textContent = "Resolve the unavailable scope before interpreting the difference.";
    return;
  }
  const { diff, pct } = computeDelta(leftData, rightData);
  const direction = diff > 0 ? "higher" : diff < 0 ? "lower" : "the same as";
  const magnitude = Math.abs(diff);
  deltaSummary.innerHTML = `
    <div class="compare-verdict"><strong>B is ${direction}${diff === 0 ? "" : " than"} A</strong><span>${formatChange(diff)} registrations · ${formatPct(pct)}</span></div>
    <div class="compare-delta-details"><span><strong>A:</strong> ${fmt.format(leftData.summary.total)}</span><span><strong>B:</strong> ${fmt.format(rightData.summary.total)}</span></div>
  `;
  if (compareInsight) {
    const peakA = leftData.summary.peakMonth ? `A peaks in ${leftData.summary.peakMonth}` : "A has no peak month";
    const peakB = rightData.summary.peakMonth ? `B peaks in ${rightData.summary.peakMonth}` : "B has no peak month";
    compareInsight.textContent = magnitude === 0
      ? `Both scopes return the same total. ${peakA}; ${peakB}.`
      : `${magnitude.toLocaleString("en-IN")} registrations separate the scopes. ${peakA}; ${peakB}. Explore the chart or monthly values below to see where it comes from.`;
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

async function runCompare(event, { throwOnError = false } = {}) {
  event.preventDefault();
  if (fromDashboard && (!leftQuery.value.trim() || !rightQuery.value.trim())) return;
  const runId = ++activeCompareRun;
  ComparisonChart.clear();
  compareBtn.disabled = true;
  compareBtn.textContent = "Comparing...";
  deltaSummary.textContent = "Loading both queries...";
  verticalBarChart.innerHTML = '<p class="compare-empty">Building vertical comparison chart...</p>';
  doubleBarChart.innerHTML = '<p class="compare-empty">Building comparison chart...</p>';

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
    const [leftData, rightData] = await Promise.all([getSide("left", left), getSide("right", right)]);
    if (activeCompareRun !== runId) return;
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
    const message = escapeHtml(error.message);
    verticalBarChart.innerHTML = `<p class="compare-empty">${message}</p>`;
    doubleBarChart.innerHTML = `<p class="compare-empty">${message}</p>`;
    const fallbackData = {
      dataStatus: "fetch_failed",
      warnings: [error.message],
      scraper: { failedRuns: [] },
      summary: { total: 0, monthlyAverage: 0 },
      rows: [],
      trend: [],
      fuelBreakdown: [],
    };
    renderSide("left", left || "Left query", fallbackData, "Error");
    renderSide("right", right || "Right query", fallbackData, "Error");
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
  if (!fromDashboard) return;
  if (comparisonResults[prefix] || compareBtn.textContent === "Comparing...") {
    activeCompareRun += 1;
    compareBtn.textContent = "Compare";
    resetCompareState("Press Compare to use the new selection.");
    showDashboardBaseline();
  } else {
    updateCompareReady();
  }
}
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
  button.type = 'button'; button.className = 'text-action compare-filters'; button.textContent = `Edit ${prefix} filters`;
  const wrapper = document.createElement('div');
  input.parentElement.before(wrapper);
  wrapper.append(input.parentElement,button);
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
