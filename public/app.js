/* ========================================================================
   VAHAN Dashboard - Frontend Logic
   ======================================================================== */

const form = document.querySelector("#queryForm");
const input = document.querySelector("#queryInput");
const warnings = document.querySelector("#warnings");
const submitBtn = document.querySelector("#submitBtn");
const app = document.querySelector("#app");
const appFrame = document.querySelector(".app-frame");
const sidebarShell = document.querySelector("#sidebarShell");
const sidebarTrigger = document.querySelector("#sidebarTrigger");
const featureSidebar = document.querySelector("#featureSidebar");
const downloadCsvBtn = document.querySelector("#downloadCsvBtn");
const downloadPdfBtn = document.querySelector("#downloadPdfBtn");
const copyAnswerBtn = document.querySelector("#copyAnswerSummary");
const answerCopyDialog = document.querySelector("#answerCopyDialog");
const downloadMenu = document.querySelector(".download-menu");
const downloadMenuBtn = document.querySelector("#downloadMenuBtn");
const queryShortcutButtons = document.querySelectorAll("[data-query]");
const querySuggestions = document.querySelector("#querySuggestions");
const querySuggestionButtons = document.querySelectorAll("[data-query-suggestion]");

const queryLauncher = document.querySelector("#queryLauncher");
const queryPanel = document.querySelector("#queryPanel");
const queryChatBody = document.querySelector("#queryChatBody");
const queryChatLog = document.querySelector("#queryChatLog");
const queryChatStatus = document.querySelector("#queryChatStatus");
const queryChatStatusText = document.querySelector("#queryChatStatusText");
const queryChatStates = {
  idle: "Ready",
  thinking: "Thinking…",
  clarify: "Waiting for your reply",
  refreshing: "Updating data…",
  answered: "Result ready",
  unavailable: "Data unavailable",
  stale: "Showing saved data",
  revise: "Revise your question",
  error: "Query couldn’t complete",
};

function setQueryChatStatus(state) {
  if (queryChatStatus.dataset.state === state) return;
  queryChatStatus.dataset.state = state;
  queryChatStatusText.textContent = queryChatStates[state];
}

function scrollQueryChat() {
  queryChatBody.scrollTop = queryChatBody.scrollHeight;
}

let queryChatOpener;

function setQueryChatOpen(open, { restoreFocus = true, opener } = {}) {
  if (open && queryPanel.hidden) queryChatOpener = opener ?? queryLauncher;
  queryPanel.hidden = !open;
  queryLauncher.hidden = open;
  queryLauncher.setAttribute("aria-expanded", String(open));
  if (open) {
    input.focus();
    scrollQueryChat();
  } else if (restoreFocus) {
    const target = queryChatOpener?.getClientRects().length ? queryChatOpener : queryLauncher;
    target.focus();
  }
}

queryLauncher.addEventListener("click", () => setQueryChatOpen(true));
const overviewQueryForm = document.querySelector("#overviewQueryForm");
const overviewQueryInput = document.querySelector("#overviewQueryInput");
overviewQueryForm?.addEventListener("submit", (event) => {
  event.preventDefault();
  const query = overviewQueryInput.value.trim();
  if (!query) { overviewQueryInput.focus(); return; }
  input.value = query;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  setQueryChatOpen(true, { opener: overviewQueryInput });
  form.requestSubmit();
});
document.querySelectorAll("[data-overview-query]").forEach((button) => {
  button.addEventListener("click", () => {
    overviewQueryInput.value = button.dataset.overviewQuery;
    overviewQueryInput.dispatchEvent(new Event("input", { bubbles: true }));
    overviewQueryInput.focus();
  });
});
document.querySelector("#minimizeQuery").addEventListener("click", () => setQueryChatOpen(false));
document.querySelector("#skipToQuery").addEventListener("click", (event) => {
  event.preventDefault();
  // On the welcome screen, skip to the visible question box. After a
  // result replaces it, the chat remains the accessible next-query entry.
  if (overviewQueryInput?.getClientRects().length) { overviewQueryInput.focus(); return; }
  setQueryChatOpen(true, { opener: event.currentTarget });
});
queryPanel.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !event.isComposing) {
    event.preventDefault();
    event.stopPropagation();
    setQueryChatOpen(false);
  }
});

function addQueryChatMessage(text, { user = false, dashboardLink = false, recoveryActions = [] } = {}) {
  const message = document.createElement("div");
  message.className = user ? "query-chat-message is-user" : "query-chat-message";
  const line = document.createElement("p");
  line.textContent = text;
  const speaker = document.createElement("span");
  speaker.className = "query-chat-speaker";
  speaker.textContent = user ? "You" : "Vahan";
  message.append(speaker, line);
  if (dashboardLink) {
    const view = document.createElement("button");
    view.type = "button";
    view.className = "text-action";
    view.textContent = "View on dashboard";
    view.addEventListener("click", () => {
      setQueryChatOpen(false, { restoreFocus: false });
      document.querySelector("#answerHeading").focus();
    });
    // The dashboard displays only the most recent result.
    queryChatLog.querySelector(".text-action")?.remove();
    message.append(view);
  }
  if(!user&&recoveryActions.length){
    const box=document.createElement("div");box.className="query-recovery-actions";
    for(const item of recoveryActions){
      if(item.kind==="route"){
        const link=document.createElement("a");link.href=item.href;link.textContent=item.label+" →";box.append(link);
      }else if(item.kind==="stage"){
        const button=document.createElement("button");button.type="button";button.textContent=item.label;
        button.addEventListener("click",()=>{input.value=item.query;input.dispatchEvent(new Event("input",{bubbles:true}));setQueryChatStatus("idle");input.focus();});
        box.append(button);
      }
    }
    message.append(box);
  }
  queryChatLog.append(message);
  scrollQueryChat();
}

const fmt = new Intl.NumberFormat("en-IN");
const comparisonNumberFmt = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 });
const comparisonChangeFmt = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1, signDisplay: "exceptZero" });
const monthFmt = new Intl.DateTimeFormat("en", { month: "short", year: "numeric" });
let activeRefreshJobId = null;
let activeRefreshController = null;
let activeQueryController = null;
let activeQueryRequestId = 0;
let chatStatusRequestId = null;
let activeSubmissionToken = null;
let showZeroResultRows = false;
let latestData = null;
let latestResult = null;
let selectedDistributionMonth = null;
let showPriorYearTrend = false;
let priorYearController = null;
let priorYearAnswer = null;
let priorYearMessage = "";
let comparisonLoad = null;
let showAllFuelLabels = false;
let warningToastTimers = [];
const DASHBOARD_STATE_KEY = "vahan-dashboard:last-answer:v2";

async function configureQuerySuggestions() {
  if (!querySuggestions) return;
  try {
    const response = await fetch("/api/me", { credentials: "same-origin" });
    const session = await response.json();
    querySuggestions.hidden = Boolean(session.authenticated);
  } catch {
    // Keep suggestions visible when session status cannot be checked.
    querySuggestions.hidden = false;
  }
}

querySuggestionButtons.forEach((button) => {
  button.addEventListener("click", () => {
    input.value = button.dataset.querySuggestion ?? "";
    input.focus();
  });
});

configureQuerySuggestions();

/* Helpers */

function setText(id, value) {
  const el = document.querySelector(`#${id}`);
  if (!el) return;
  el.textContent = value;
}

function escapeAttribute(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function escapeHtml(value) {
  return escapeAttribute(value);
}

function rowMonth(row) {
  return `${row.year}-${String(row.month).padStart(2, "0")}`;
}

function displayMonth(value) {
  const [year, month] = String(value).split("-").map(Number);
  if (!year || !month) return value;
  return monthFmt.format(new Date(year, month - 1, 1));
}

function displayMonthList(items) {
  return (items ?? []).map(displayMonth).join(", ");
}

function formatTimestamp(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString("en-IN");
}

function dataStatusLabel(status) {
  const labels = {
    complete: "Complete",
    live: "Fresh scrape",
    refreshing: "Refreshing",
    partial: "Partial",
    stale: "Stale",
    missing: "Missing",
    fetch_failed: "Fetch failed",
  };
  return labels[status] ?? "Complete";
}

function persistLatestResult(result) {
  try {
    sessionStorage.setItem(DASHBOARD_STATE_KEY, JSON.stringify({
      query: result.query,
      data: result.data,
    }));
  } catch {
    // If a new answer cannot fit, never let the previous scope reappear on
    // navigation. The in-page result remains usable even if storage is denied.
    try { sessionStorage.removeItem(DASHBOARD_STATE_KEY); } catch { /* unavailable */ }
  }
}

function readPersistedResult() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(DASHBOARD_STATE_KEY) ?? "null");
    if (typeof saved?.query !== "string" || !saved.query.trim() || !validRefreshAnswer(saved.data)) {
      sessionStorage.removeItem(DASHBOARD_STATE_KEY);
      return null;
    }
    return saved;
  } catch {
    return null;
  }
}

function isUntrustedStatus(status) {
  return ["stale", "partial", "missing", "fetch_failed"].includes(status);
}

function hasSideFilterContext(filters = {}) {
  return Boolean(
    filters.selectedFuelTypes?.length ||
    filters.fuelFilters?.length ||
    filters.selectedVehicleCategories?.length ||
    filters.vehicleCategories?.length ||
    filters.selectedNorms?.length ||
    filters.norms?.length ||
    filters.selectedVehicleClasses?.length ||
    filters.vehicleClasses?.length ||
    filters.excludedVehicleCategories?.length ||
    filters.excludedNorms?.length ||
    filters.excludedVehicleClasses?.length
  );
}

function selectedVehicleCategoryText(filters = {}) {
  return filters.selectedVehicleCategories?.length
    ? filters.selectedVehicleCategories.join(", ")
    : filters.vehicleCategories?.length
      ? filters.vehicleCategories.join(", ")
      : "";
}

function reliabilityMessage(data) {
  const status = data.dataStatus ?? "complete";
  if (data.liveRefresh?.status === "deferred" && data.liveRefresh.reason==="scope_budget")
    return data.rows?.length
      ? (status==="partial"?"Showing an incomplete saved total.":"Showing saved data only.")+" For live data, choose a smaller period or fewer fuel labels."
      : "No matching saved data. For live data, choose a smaller period or fewer fuel labels.";
  if (data.liveRefresh?.status === "deferred") return data.rows?.length
    ? status==="partial" ? "Live refresh is busy. Showing an incomplete saved total. Search again later." : "Live refresh is busy. Showing saved data only. Search again later."
    : "Live refresh is busy and no saved data matches this query. Search again later.";
  if (status === "stale") {
    return "Showing saved data because the VAHAN refresh failed.";
  }
  if (status === "partial") {
    return "Some requested months are missing.";
  }
  if (status === "missing") {
    return "No saved data matches these filters.";
  }
  if (status === "fetch_failed") {
    return "VAHAN didn’t return fresh data, and no saved answer is available.";
  }
  return null;
}

function csvCell(value) {
  let text = String(value ?? "");
  // Spreadsheet programs can evaluate formulas even inside quoted CSV cells.
  // Preserve actual numeric values; treat untrusted text as plain text.
  const formulaLike = typeof value !== "number" && (/^[\t\r\n]/.test(text) || /^\s*[=+@\-]/u.test(text));
  if (formulaLike) text = "'" + text;
  return formulaLike || /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function slugifyFilename(value) {
  return (
    String(value ?? "vahan-report")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "vahan-report"
  );
}

function filterEntries(filters = {}) {
  return [
    ["Interpreted intent", filters.semanticIntent ?? "Standard filter parse"],
    ["Semantic confidence", filters.semanticConfidence !== null && filters.semanticConfidence !== undefined ? `${Math.round(filters.semanticConfidence * 100)}%` : "Not scored"],
    ["Semantic explanation", filters.semanticExplanation ?? "-"],
    ["AI provider", filters.aiProvider ?? "Local rules"],
    ["Selected fuel labels", filters.selectedFuelTypes?.length ? filters.selectedFuelTypes.join(", ") : "All"],
    ["Selected vehicle groups", filters.selectedVehicleGroups?.length ? filters.selectedVehicleGroups.join(", ") : "All"],
    ["Selected vehicle classes", filters.selectedVehicleClasses?.length ? filters.selectedVehicleClasses.join(", ") : "All"],
    ["Selected vehicle categories", filters.selectedVehicleCategories?.length ? filters.selectedVehicleCategories.join(", ") : "All"],
    ["Selected norms", filters.selectedNorms?.length ? filters.selectedNorms.join(", ") : "All"],
    ["Excluded fuel labels", filters.excludedFuelTypes?.length ? filters.excludedFuelTypes.join(", ") : "None"],
    ["Excluded vehicle groups", filters.excludedVehicleGroups?.length ? filters.excludedVehicleGroups.join(", ") : "None"],
    ["Excluded vehicle classes", filters.excludedVehicleClasses?.length ? filters.excludedVehicleClasses.join(", ") : "None"],
    ["Excluded vehicle categories", filters.excludedVehicleCategories?.length ? filters.excludedVehicleCategories.join(", ") : "None"],
    ["Excluded norms", filters.excludedNorms?.length ? filters.excludedNorms.join(", ") : "None"],
    ["Fuel segment", filters.fuelSegment ?? "All"],
    ["Fuel type", filters.fuelType ?? "All"],
    ["Fuel checkbox", filters.fuelFilters?.length ? filters.fuelFilters.join(", ") : "All"],
    ["Vehicle category", filters.vehicleCategories?.length ? filters.vehicleCategories.join(", ") : "All"],
    ["Norms", filters.norms?.length ? filters.norms.join(", ") : "All"],
    ["Vehicle class", filters.vehicleClasses?.length ? filters.vehicleClasses.join(", ") : "All"],
    ["State", filters.state ?? "All loaded states"],
    ["RTO", filters.rto ?? filters.locationText ?? "All loaded RTOs"],
    ["RTO resolution", filters.rtoResolution?.status ?? "not needed"],
    ["Interpreted place", filters.repairedPlaceHint ? `"${filters.repairedPlaceHint}" → ${filters.rto ?? filters.state}` : null],
    ["From", filters.from ?? "-"],
    ["To", filters.to ?? "-"],
  ];
}

function usefulFilterEntries(filters = {}) {
  return filterEntries(filters).filter(([key, value]) => {
    if (["Semantic confidence", "Semantic explanation", "AI provider", "RTO resolution"].includes(key)) return false;
    if (key === "Interpreted intent") return true;
    const normalized = String(value ?? "").trim();
    return Boolean(normalized) && !/^(?:all\b|none$|not scored$|not needed$|local rules$|-)$/.test(normalized.toLowerCase());
  });
}

const filterPresentationLabels = {
  "Interpreted intent": "Question",
  "Selected fuel labels": "Fuel",
  "Selected vehicle groups": "Vehicle group",
  "Selected vehicle classes": "Vehicle class",
  "Selected vehicle categories": "Vehicle",
  "Selected norms": "Norm",
  "Excluded fuel labels": "Excluded fuel",
  "Excluded vehicle groups": "Excluded vehicle group",
  "Excluded vehicle classes": "Excluded vehicle class",
  "Excluded vehicle categories": "Excluded vehicle category",
  "Excluded norms": "Excluded norm",
  "Fuel segment": "Fuel segment",
  "Fuel type": "Fuel type",
  "Fuel checkbox": "Fuel",
  "Vehicle category": "Category",
  Norms: "Norm",
  "Vehicle class": "Class",
  State: "State",
  RTO: "RTO coverage",
  From: "From",
  To: "To",
};

function setExportButtonsEnabled(enabled) {
  if(latestResult&&window.VahanAnswerCoverage?.hasConflict(latestResult.data))enabled=false;
  downloadCsvBtn.disabled = !enabled;
  downloadPdfBtn.disabled = !enabled;
  const canCopy=Boolean(latestResult&&window.VahanAnswerSummary?.build(latestResult.data,latestResult.query));
  if(copyAnswerBtn)copyAnswerBtn.disabled=!canCopy;
  downloadMenuBtn.disabled = !enabled&&!canCopy;
  if (!enabled&&!canCopy) {
    downloadMenu.classList.remove("open");
    downloadMenuBtn.setAttribute("aria-expanded", "false");
  }
}

function setMetricDisplay(id, value, { trusted = true } = {}) {
  const el = document.querySelector(`#${id}`);
  if (!el) return;
  if (!trusted) {
    el.textContent = "—";
    return;
  }
  if (value === null || value === undefined) {
    el.textContent = "—";
    return;
  }
  el.textContent = fmt.format(value);
}

/* Renderers */

function renderFilters(filters) {
  const el = document.querySelector("#filters");
  const entries = usefulFilterEntries(filters).filter(([label]) => label !== "Interpreted intent");
  el.innerHTML = entries
    .map(([key, value]) => `<div><dt>${escapeHtml(filterPresentationLabels[key] ?? key)}</dt><dd>${escapeHtml(value)}</dd></div>`)
    .join("");
}

function hasCompleteDashboardData(data) {
  return ["complete", "live"].includes(data?.dataStatus)
    && (!data.liveRefresh || data.liveRefresh.status === "complete") && !window.VahanAnswerCoverage?.hasConflict(data);
}

function alignPriorTrend(data) {
  if (!hasCompleteDashboardData(data) || (data.trend?.length ?? 0) < 2) return [];
  const previousTrend = priorYearAnswer?.data === data
    ? priorYearAnswer.trend : data.comparisons?.yearOverYear?.previousTrend;
  if (!Array.isArray(previousTrend)) return [];
  const start = data.trend[0].month;
  const end = data.trend.at(-1).month;
  const aligned = new Map();
  for (const point of previousTrend) {
    const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(point?.month);
    if (!match || !Number.isFinite(point.count) || point.count < 0) continue;
    const month = `${String(Number(match[1]) + 1).padStart(4, "0")}-${match[2]}`;
    if (month >= start && month <= end) aligned.set(month, { month, previousMonth: point.month, count: point.count });
  }
  return [...aligned.values()].sort((a, b) => a.month.localeCompare(b.month));
}

function renderTrend(trend, data = latestData) {
  const el = document.querySelector("#trend");
  const prior = alignPriorTrend(data);
  const toggle = document.querySelector("#togglePriorYear");
  toggle.hidden = !prior.length && !(hasCompleteDashboardData(data) && trend.length >= 2 && priorYearScope(data.filters) && data.comparisonEvidence);
  toggle.disabled = Boolean(priorYearController);
  toggle.textContent = priorYearController ? "Loading comparisons…" : "Prior year";
  if (toggle.hidden) showPriorYearTrend = false;
  const status = document.querySelector("#priorYearStatus");
  status.hidden = toggle.hidden || !priorYearMessage;
  if (status.textContent !== priorYearMessage) status.textContent = priorYearMessage;
  toggle.setAttribute("aria-pressed", String(showPriorYearTrend));
  document.querySelector("#trendLegend").hidden = !showPriorYearTrend || !prior.length;
  if (!trend.length) {
    el.innerHTML = `<p style="color:var(--text-muted)">No trend data for these filters.</p>`;
    return;
  }
  el.innerHTML = buildTrendLineChart(trend, {
    compact: true, priorTrend: showPriorYearTrend ? prior : [], omitBiggestGap: priorYearAnswer?.data === data && !priorYearAnswer.yearOverYear,
  });
  el.querySelectorAll('.trend-month-hit').forEach((point) => point.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      setFuelMixSelection(selectedDistributionMonth === point.dataset.month ? null : point.dataset.month);
    }
  }));
}

function renderFuelBreakdown(items) {
  const el = document.querySelector("#fuelBreakdown");
  items = (items ?? []).filter((item) => String(item.fuelType ?? "").trim().toUpperCase() !== "ALL");
  const toggle = document.querySelector("#toggleFuelLabels");
  toggle.hidden = items.length <= 5;
  toggle.setAttribute("aria-expanded", String(showAllFuelLabels && !toggle.hidden));
  toggle.textContent = showAllFuelLabels ? "Show fewer fuels" : `Show all ${items.length} fuels`;
  if (!items.length) {
    el.innerHTML = `<p class="result-empty">Fuel breakdown unavailable. The registration total can still be shown without a verified split.</p>`;
    return;
  }
  const total = items.reduce((sum, item) => sum + item.count, 0);
  const colors = { PETROL:'#535e8d', 'ELECTRIC(BOV)':'#137c73', 'PURE EV':'#7258ac', 'PETROL(E20)':'#ad602f', 'CNG ONLY':'#2f718c' };
  el.innerHTML = (showAllFuelLabels ? items : items.slice(0, 5))
    .map(
      (item) => `
      <div class="fuel-item">
        <span>${escapeHtml(item.fuelType)}</span>
        <strong>${fmt.format(item.count)}</strong><div class="fuel-track" aria-hidden="true"><i style="width:${total ? item.count / total * 100 : 0}%;--fuel-color:${colors[item.fuelType] || '#737987'}"></i></div>
      </div>
    `,
    )
    .join("");
}

function fuelBreakdownForMonth(rows = [], month) {
  if (rows.some((row) => rowMonth(row) === month && String(row.fuel_type ?? "").trim().toUpperCase() === "ALL")) return [];
  const byFuel = new Map();
  for (const row of rows) {
    if (rowMonth(row) !== month) continue;
    byFuel.set(row.fuel_type, (byFuel.get(row.fuel_type) ?? 0) + Number(row.vehicle_count ?? 0));
  }
  return [...byFuel.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([fuelType, count]) => ({ fuelType, count }));
}

function setFuelMixSelection(month = null) {
  if (selectedDistributionMonth !== month) showAllFuelLabels = false;
  selectedDistributionMonth = month;
  const note = document.querySelector("#fuelMixSelection");
  note.textContent = month ? `Fuel breakdown for ${displayMonth(month)}` : "";
  document.querySelector("#fuelMonth").value = month ?? "";
  const selection = document.querySelector("#trendSelection");
  const point = month && latestData?.trend?.find((item) => item.month === month);
  selection.hidden = !point;
  const previous = point && showPriorYearTrend ? alignPriorTrend(latestData).find((item) => item.month === month) : null;
  const priorCaption = previous ? ` · ${fmt.format(previous.count)} in ${displayMonth(previous.previousMonth)}` : "";
  const caption = point ? `${displayMonth(month)} · ${fmt.format(point.count)} registrations${priorCaption}` : "";
  if (selection.textContent !== caption) selection.textContent = caption;
  const items = month ? fuelBreakdownForMonth(latestData?.rows ?? [], month) : latestData?.fuelBreakdown ?? [];
  renderFuelBreakdown(items);
  document.querySelectorAll("#trend .trend-month-hit, .monthly-evidence-row").forEach((item) => {
    const active = item.dataset.month === month;
    item.classList.toggle("is-selected", active);
    const button = item.matches(".trend-month-hit") ? item : item.querySelector(".month-fuel-link");
    button?.setAttribute("aria-pressed", String(active));
  });
}

document.querySelector("#trend")?.addEventListener("click", (event) => {
  const monthHit = event.target.closest(".trend-month-hit");
  if (!monthHit) return;
  event.stopPropagation();
  const month = monthHit.dataset.month;
  setFuelMixSelection(selectedDistributionMonth === month ? null : month);
});

function renderResultCards(rows, dataStatus) {
  const el = document.querySelector("#rowChart");
  if (!rows.length) {
    const message =
      dataStatus === "fetch_failed"
        ? "Could not fetch fresh VAHAN data for this query."
        : "No rows matched this query.";
    el.innerHTML = `<p class="result-empty">${message}</p>`;
    return;
  }

  const groups = new Map();
  for (const row of rows) {
    const month = rowMonth(row);
    if (!groups.has(month)) groups.set(month, []);
    groups.get(month).push(row);
  }

  const cards = [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, monthRows], index) => {
      const visibleRows = showZeroResultRows
        ? monthRows
        : monthRows.filter((row) => row.vehicle_count !== 0);
      const hiddenZeroCount = monthRows.length - visibleRows.length;
      const total = monthRows.reduce((sum, row) => sum + row.vehicle_count, 0);
      const location = [monthRows[0]?.state, monthRows[0]?.rto].filter(Boolean).join(" | ");
      const context = [
        monthRows[0]?.vehicle_category_filter && monthRows[0].vehicle_category_filter !== "ALL" ? monthRows[0].vehicle_category_filter : null,
        monthRows[0]?.vehicle_class_filter && monthRows[0].vehicle_class_filter !== "ALL" ? monthRows[0].vehicle_class_filter : null,
        monthRows[0]?.norms_filter && monthRows[0].norms_filter !== "ALL" ? monthRows[0].norms_filter : null,
      ].filter(Boolean).join(" | ");

      return `
        <article class="result-card" style="animation: fadeSlideIn 0.4s var(--ease-out) ${index * 0.03}s both">
          <div class="result-card-head">
            <div>
              <span>${displayMonth(month)}</span>
              <small>${escapeHtml(location)}</small>
              ${context ? `<small>${escapeHtml(context)}</small>` : ""}
            </div>
            <strong>${fmt.format(total)}</strong>
          </div>
          <div class="result-card-rows">
            ${
              visibleRows.length
                ? visibleRows
                    .sort((a, b) => b.vehicle_count - a.vehicle_count || a.fuel_type.localeCompare(b.fuel_type))
                    .map((row) => `
                      <div class="result-card-row ${row.vehicle_count === 0 ? "is-zero" : ""}">
                        <span>${escapeHtml(row.fuel_type)}</span>
                        <strong>${fmt.format(row.vehicle_count)}</strong>
                      </div>
                    `)
                    .join("")
                : `<p class="result-empty small">Only zero-count rows for this month.</p>`
            }
            ${
              hiddenZeroCount > 0
                ? `<p class="result-hidden">${hiddenZeroCount} zero-count row${hiddenZeroCount === 1 ? "" : "s"} hidden</p>`
                : ""
            }
          </div>
        </article>
      `;
    })
    .join("");

  el.innerHTML = `
    <div class="result-card-toolbar">
      <span>${fmt.format(groups.size)} month${groups.size === 1 ? "" : "s"} returned</span>
      <label class="zero-toggle">
        <input id="zeroRowsToggle" type="checkbox" ${showZeroResultRows ? "checked" : ""} />
        <span>Show zero rows</span>
      </label>
    </div>
    <div class="result-card-grid">
      ${cards}
    </div>
  `;

  document.querySelector("#zeroRowsToggle")?.addEventListener("change", (event) => {
    showZeroResultRows = event.target.checked;
    renderResultCards(rows, dataStatus);
  });
}

function dashboardSetupHref(data) {
  const scope=window.VahanCompareShare?.appliedScope(data?.filters,VahanUI.editableScope);
  return scope?window.VahanCompareShare.buildDashboard(scope):null;
}

function dashboardCompareScope(data) {
  const filters = data?.filters;
  if (!hasCompleteDashboardData(data) || !filters || filters.unresolvedLocation || filters.ambiguousRtos?.length
      || (!filters.rto && filters.rtoSearch) || filters.selectedVehicleGroups?.length || filters.excludedVehicleGroups?.length
      || !Array.isArray(data.rows) || !data.rows.length || !Array.isArray(data.trend)
      || !Number.isFinite(data.summary?.total) || data.summary.total < 0) return null;
  const monthPattern = /^\d{4}-(?:0[1-9]|1[0-2])$/;
  if (!monthPattern.test(filters.from) || !monthPattern.test(filters.to) || filters.from > filters.to) return null;
  const scope = VahanUI.editableScope({ ...filters, fuelType: /^all$/i.test(filters.fuelType ?? "") ? null : filters.fuelType });
  if (/^(?:all vahan4 running office|all rtos?)$/i.test(scope.rto?.trim() ?? "")) scope.rto = null;
  if (/^india total$/i.test(scope.state?.trim() ?? "")) scope.state = null;
  if (scope.rto && !scope.state) return null;
  if (scope.fuelSegment === "ICE") scope.fuelSegment = "NON_EV";
  if (scope.fuelSegment && !["EV", "NON_EV"].includes(scope.fuelSegment)) return null;
  return scope;
}

function priorYearScope(filters) {
  if (!filters || filters.unresolvedLocation || filters.ambiguousRtos?.length || (!filters.rto && filters.rtoSearch)) return null;
  const scope = VahanUI.editableScope({ ...filters, fuelType: /^all$/i.test(filters.fuelType ?? "") ? null : filters.fuelType });
  if (/^(?:all vahan4 running office|all rtos?)$/i.test(scope.rto ?? "")) scope.rto = null;
  if (/^india total$/i.test(scope.state ?? "")) scope.state = null;
  if (scope.fuelSegment === "ICE") scope.fuelSegment = "NON_EV";
  if (scope.fuelSegment && !["EV", "NON_EV"].includes(scope.fuelSegment)) return null;
  if (scope.rto && !scope.state) return null;
  for (const key of Object.keys(scope)) if (Array.isArray(scope[key])) scope[key].sort();
  return scope;
}

function precedingYear(month) {
  return `${String(Number(month.slice(0, 4)) - 1).padStart(4, "0")}${month.slice(4)}`;
}

function resetPriorYear() {
  priorYearController?.abort();
  priorYearController = null;
  priorYearAnswer = null;
  comparisonLoad = null;
  priorYearMessage = "";
  showPriorYearTrend = false;
}

function updatePriorYearView() {
  if (!latestData) return;
  renderAnswerComparisons(latestData);
  renderTrend(latestData.trend);
  setFuelMixSelection(selectedDistributionMonth);
}

async function fetchComparisonScope(filters, signal) {
  const fetchJson = async (url, options) => {
    const response = await fetch(url, { ...options, signal, cache: "no-store" });
    if (!response.ok) throw new Error("Couldn’t load the comparison scope.");
    return response.json();
  };
  const initial = await fetchJson("/api/query", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ filters, includePriorYearEvidence: true }),
  });
  const jobId = initial.liveRefresh?.jobId;
  if (initial.liveRefresh?.status !== "pending" || !jobId) return initial;
  for (let attempt = 0; attempt < 48; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 2500));
    if (signal.aborted) throw signal.reason;
    try {
      const result = await fetchJson(`/api/query-refresh/${encodeURIComponent(jobId)}`);
      if (result?.liveRefresh?.jobId !== jobId) throw new Error("The returned comparison job did not match.");
      if (result.liveRefresh.status !== "pending") return result;
    } catch (error) {
      if (signal.aborted) throw error;
      break;
    }
  }
  return { ...initial, liveRefresh: { status: "failed" } };
}

function compareLoadedPriorYear(data, historical, requestedScope) {
  const negotiatedScope = priorYearScope(historical.filters);
  if (JSON.stringify(negotiatedScope) !== JSON.stringify(requestedScope)) {
    throw new Error("VAHAN returned different filters for the prior year.");
  }
  const evidence = data.comparisonEvidence;
  const expectedPrior = evidence.months.map(precedingYear);
  const allowed = new Set(expectedPrior);
  const historicalEvidence = historical.comparisonEvidence;
  const trend = historicalEvidence?.closed
    ? historicalEvidence.trend.filter(({ month, count }) => allowed.has(month) && Number.isSafeInteger(count) && count >= 0)
    : [];
  const priorMonths = new Set(trend.map(({ month }) => month));
  const currentTrend = new Map(data.trend.map(({ month, count }) => [month, count]));
  const currentMonths = new Set(evidence.trend.filter(({ month, count }) => currentTrend.get(month) === count).map(({ month }) => month));
  const priorMissing = expectedPrior.filter((month) => !priorMonths.has(month));
  const currentMissing = evidence.months.filter((month) => !currentMonths.has(month));
  const refreshFailed = historical.liveRefresh?.status === "failed";
  const notes = [];
  if (refreshFailed) notes.push("VAHAN couldn’t refresh the prior year. Showing any verified saved months.");
  if (priorMissing.length) notes.push(`Unverified prior-year months: ${priorMissing.map(displayMonth).join(", ")}.`);
  if (currentMissing.length) notes.push(`Unverified selected-period months: ${currentMissing.map(displayMonth).join(", ")}.`);
  const previousTotal = trend.reduce((sum, { count }) => sum + count, 0);
  const currentTotal = evidence.trend.reduce((sum, { count }) => sum + count, 0);
  const yearOverYear = !refreshFailed && !priorMissing.length && !currentMissing.length
    && Number.isSafeInteger(previousTotal) && currentTotal === data.summary.total ? {
      previousFrom: requestedScope.from, previousTo: requestedScope.to, previousTotal,
      percentChange: previousTotal > 0 ? 100 * (currentTotal - previousTotal) / previousTotal : null,
    } : null;
  return { data, trend, yearOverYear, message: notes.join(" ") };
}

function verifiedComparisonTotals(result, scope, months) {
  if (JSON.stringify(priorYearScope(result?.filters)) !== JSON.stringify(scope)
      || !hasCompleteDashboardData(result) || !result.comparisonEvidence?.closed) return null;
  const { trend } = result.comparisonEvidence;
  if (trend.length !== months.length) return null;
  const values = new Map(trend.map(({ month, count }) => [month, count]));
  if (values.size !== months.length || !months.every((month) => Number.isSafeInteger(values.get(month)) && values.get(month) >= 0)) return null;
  const total = trend.reduce((sum, { count }) => sum + count, 0);
  return Number.isSafeInteger(total) && total === result.summary?.total ? { total, values } : null;
}

function coversComparisonTotals(whole, part) {
  return whole && part && whole.values.size === part.values.size
    && [...part.values].every(([month, count]) => whole.values.get(month) >= count);
}

function comparisonPlan(data, scope) {
  const saved = data.comparisons ?? {};
  const state = !saved.stateShare && scope.state && scope.rto ? { ...scope, rto: null } : null;
  const ev = !saved.evShareChange && !scope.selectedFuelTypes.length && !scope.fuelSegment && data.summary?.total > 0
    ? { ...scope, selectedFuelTypes: ["ELECTRIC(BOV)", "PURE EV"] } : null;
  return { saved, state, ev };
}

async function loadDashboardComparisons(data, scope, controller) {
  const evidence = data.comparisonEvidence;
  const priorScope = { ...scope, from: precedingYear(scope.from), to: precedingYear(scope.to) };
  const priorMonths = evidence.months.map(precedingYear);
  const { saved, state, ev } = comparisonPlan(data, scope);
  const priorEv = ev && { ...ev, from: priorScope.from, to: priorScope.to };
  const currentTotal = verifiedComparisonTotals(data, scope, evidence.months);
  const read = (filters) => filters ? fetchComparisonScope(filters, controller.signal).catch(() => null) : Promise.resolve(null);
  // A single click starts every missing eligible scope. Existing results stay visible.
  const stateRequest = read(state);
  const evRequests = Promise.all([read(ev), read(priorEv)]);
  const historical = saved.yearOverYear ? null : await read(priorScope);
  const isCurrent = () => priorYearController === controller && latestData === data;
  if (!isCurrent()) return;
  let prior = null;
  try {
    if (historical) prior = compareLoadedPriorYear(data, historical, priorScope);
  } catch {
    // A mismatching response is treated as unavailable, not reused.
  }
  if (prior) priorYearAnswer = prior;
  showPriorYearTrend = alignPriorTrend(data).length > 0;
  updatePriorYearView();

  let previousTotal = verifiedComparisonTotals(historical, priorScope, priorMonths);
  if (!previousTotal && saved.yearOverYear) {
    const y = saved.yearOverYear;
    previousTotal = verifiedComparisonTotals({
      filters: priorScope, dataStatus: "complete", summary: { total: y.previousTotal }, trend: y.previousTrend,
      comparisonEvidence: { closed: true, months: priorMonths, trend: y.previousTrend },
    }, priorScope, priorMonths);
  }
  const [stateResult, [currentEvResult, previousEvResult]] = await Promise.all([stateRequest, evRequests]);
  if (!isCurrent()) return;
  const notes = [prior?.message || (!saved.yearOverYear && !prior ? "Couldn’t load matching prior-year data." : "")];
  const additions = {};
  if (state) {
    const stateTotal = verifiedComparisonTotals(stateResult, state, evidence.months);
    if (coversComparisonTotals(stateTotal, currentTotal) && stateTotal.total > 0) {
      additions.stateShare = { state: scope.state, stateTotal: stateTotal.total, percent: 100 * currentTotal.total / stateTotal.total };
    } else notes.push("Share of state unavailable: matching totals couldn’t be verified.");
  }
  if (ev) {
    const currentEv = verifiedComparisonTotals(currentEvResult, ev, evidence.months);
    const previousEv = verifiedComparisonTotals(previousEvResult, priorEv, priorMonths);
    if (coversComparisonTotals(currentTotal, currentEv) && coversComparisonTotals(previousTotal, previousEv)
        && currentTotal.total > 0 && previousTotal.total > 0) {
      const currentPercent = 100 * currentEv.total / currentTotal.total;
      const previousPercent = 100 * previousEv.total / previousTotal.total;
      additions.evShareChange = { previousFrom: priorScope.from, previousTo: priorScope.to,
        currentPercent, previousPercent, percentagePointChange: currentPercent - previousPercent };
    } else notes.push("EV share change unavailable: matching EV counts and totals couldn’t be verified for both periods.");
  }
  const message = notes.filter(Boolean).join(" ");
  comparisonLoad = { data, additions, message };
  priorYearMessage = message;
}

function renderAnswerComparisons(data) {
  const container = document.querySelector("#answerComparisons");
  const comparisons = hasCompleteDashboardData(data) ? (data.comparisons ?? {}) : {};
  const { stateShare, evShareChange } = comparisonLoad?.data === data
    ? { ...comparisons, ...comparisonLoad.additions } : comparisons;
  const yearOverYear = priorYearAnswer?.data === data ? priorYearAnswer.yearOverYear : comparisons.yearOverYear;
  const monthRange = (from, to) => {
    if (![from, to].every((month) => /^\d{4}-(?:0[1-9]|1[0-2])$/.test(month))) return null;
    return from === to ? displayMonth(from) : `${displayMonth(from)} – ${displayMonth(to)}`;
  };
  const percent = (value) => `${comparisonNumberFmt.format(value)}%`;
  const inPercentRange = (value) => Number.isFinite(value) && value >= 0 && value <= 100;
  const entries = [];
  const priorYear = monthRange(yearOverYear?.previousFrom, yearOverYear?.previousTo);
  if (priorYear && Number.isFinite(yearOverYear.percentChange)
      && Number.isFinite(yearOverYear.previousTotal) && yearOverYear.previousTotal > 0) {
    entries.push(["year-over-year", "Year over year", `${comparisonChangeFmt.format(yearOverYear.percentChange)}%`,
      `vs ${priorYear} (${fmt.format(yearOverYear.previousTotal)})`]);
  }
  if (stateShare?.state && inPercentRange(stateShare.percent)
      && Number.isFinite(stateShare.stateTotal) && stateShare.stateTotal > 0) {
    entries.push(["state-share", "Share of state", percent(stateShare.percent),
      `of ${stateShare.state} · ${fmt.format(stateShare.stateTotal)} statewide`]);
  }
  const evPrior = monthRange(evShareChange?.previousFrom, evShareChange?.previousTo);
  if (evPrior && inPercentRange(evShareChange.currentPercent) && inPercentRange(evShareChange.previousPercent)
      && Number.isFinite(evShareChange.percentagePointChange)) {
    entries.push(["ev-share-change", "EV share change",
      `${comparisonChangeFmt.format(evShareChange.percentagePointChange)} percentage points`,
      `(${percent(evShareChange.currentPercent)} vs ${percent(evShareChange.previousPercent)} in ${evPrior})`]);
  }
  container.replaceChildren(...entries.map(([kind, label, value, context]) => {
    const group = document.createElement("div");
    group.dataset.comparison = kind;
    const term = document.createElement("dt");
    term.textContent = label;
    const detail = document.createElement("dd");
    const amount = document.createElement("strong");
    amount.textContent = value;
    detail.append(amount, ` ${context}`);
    group.append(term, detail);
    return group;
  }));
  container.hidden = !entries.length;
}

function renderAnswerData(data) {
  const status = data.dataStatus ?? "complete";
  const pill = document.querySelector("#sourceStatusPill");
  const coverage=window.VahanAnswerCoverage?.model(data), conflict=window.VahanAnswerCoverage?.hasConflict(data);
  const provisional=coverage?.counts.provisional>0;
  pill.textContent = conflict ? "Evidence conflict" : provisional&&["complete","live"].includes(status) ? "Current month provisional" : data.liveRefresh?.status === "deferred" ? (data.rows?.length ? status==="partial"?"Partial":"Saved only" : "Unavailable") : dataStatusLabel(status);
  pill.classList.toggle("success", !conflict&&!provisional&&["complete", "live"].includes(status));
  pill.classList.toggle("warning", conflict||provisional||["stale", "partial", "refreshing"].includes(status));
  pill.classList.toggle("error", ["missing", "fetch_failed"].includes(status));

  const message = document.querySelector("#answerStatusMessage");
  const incompleteSavedScope = data.warnings?.includes("The saved total does not cover the full requested period.");
  const statusText = conflict ? "The monthly evidence needs checking. Reported data remains visible, but sharing and exports are held." : reliabilityMessage(data) ?? (status === "refreshing"
    ? (data.rows?.length
      ? incompleteSavedScope ? "Showing an incomplete saved total while VAHAN refreshes." : "Showing saved data while VAHAN refreshes."
      : "Waiting for VAHAN data.") : "");
  message.hidden = !statusText;
  message.textContent = statusText;

  const freshness = data.freshness ?? {};
  const observed=window.VahanUI?.formatObservation(freshness.lastFetchedAt);
  const badge=document.querySelector("#answerObserved");
  const hasAnswer=!["missing","fetch_failed"].includes(status)&&Boolean(data.trend?.length||data.rows?.length);
  if(badge){badge.hidden=!hasAnswer;badge.textContent=hasAnswer?(observed?"Oldest fetch: "+observed:"Fetch time unavailable"):"";}
  const entries = [
    ["Source", freshness.source],
    ["Latest month with data", freshness.latestMonth && displayMonth(freshness.latestMonth)],
    ["Months in answer", data.trend?.length || null],
    ["Last fetched (oldest snapshot)", observed],
    ["Storage", { pending: "Saving", failed: "Not saved", partial: "Saved locally only" }[data.persistenceStatus]],
  ].filter(([, value]) => value);
  document.querySelector("#freshness").innerHTML = entries
    .map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`)
    .join("");
}

// These backend messages repeat what the answer state or storage detail already says.
const duplicateAnswerMessages = [
  /^Live refresh queue is full\. No new fetch started\./i,
  /^This live refresh needs too many year-and-fuel scopes\./i,
  /^Showing saved data now\. Missing or latest months/i,
  /^Resolved .+ using the VAHAN RTO catalog\.$/i,
  /^Fetching \d+ missing\/latest months? from the Public Dashboard\./i,
  /^Public Dashboard refresh did not complete\./i,
  /^Public Dashboard fetch failed for this query\./i,
  /^Showing last known matching local data because the live fetch failed\./i,
  /^Some requested months are missing from local data\./i,
  /^This answer is missing one or more requested months from the local dataset\./i,
  /^Saved rows are being shown because the VAHAN refresh failed\./i,
  /^The saved total does not cover the full requested period\./i,
  /^Fresh Public Dashboard data is displayed now and is being saved/i,
];

function renderAnswerNotes(items = []) {
  const notes = [...new Set(items.filter(Boolean)
    .filter((item) => !duplicateAnswerMessages.some((pattern) => pattern.test(item)))
    .map((item) => item.replace(/ Counts come from VAHAN data\.$/i, "")))];
  document.querySelector("#answerNotes").hidden = !notes.length;
  setText("answerNote", notes[0] ?? "");
  const more = document.querySelector("#answerMoreNotes");
  more.hidden = notes.length < 2;
  if (more.hidden) more.open = false;
  const list = document.querySelector("#answerNoteList");
  list.replaceChildren(...notes.slice(1).map((note) => {
    const item = document.createElement("li");
    item.textContent = note;
    return item;
  }));
}

function renderWarnings(items) {
  const uniqueItems = [...new Set((items ?? []).filter(Boolean))]
    .filter((item) => !/^Showing saved data now\. Missing or latest months/i.test(item))
    .filter((item) => !/^Resolved .+ using the VAHAN RTO catalog\.$/i.test(item))
    .slice(0, 3);
  for (const timer of warningToastTimers) clearTimeout(timer);
  warningToastTimers = [];
  warnings.innerHTML = "";
  warnings.hidden = !uniqueItems.length;
  if (!uniqueItems.length) return;

  for (const item of uniqueItems) {
    const toast = document.createElement("div");
    toast.className = "warning-toast";
    toast.setAttribute("role", "status");
    toast.innerHTML = `
      <span>${escapeHtml(item)}</span>
      <button type="button" class="warning-toast-close" aria-label="Dismiss message">x</button>
    `;

    const removeToast = () => {
      toast.remove();
      warnings.hidden = warnings.children.length === 0;
    };
    toast.querySelector("button")?.addEventListener("click", removeToast);
    warningToastTimers.push(setTimeout(removeToast, 15_000));
    warnings.appendChild(toast);
  }
}

/* Main Render */

function render(data, query, requestId) {
  if (requestId !== activeQueryRequestId) return false;
  app.classList.add("has-answer");
  const hasEvidence = Boolean(data.rows?.length || data.trend?.length);
  const scope = data.filters ?? {};
  const singleMonth = Boolean(scope.from && scope.from === scope.to && data.trend?.length === 1);
  const answer = document.querySelector(".overview-answer");
  answer.dataset.hasEvidence = String(hasEvidence);
  answer.dataset.singleMonth = String(singleMonth);
  document.querySelector("#trendPanel").hidden = singleMonth;
  document.querySelector("#tablePanel").hidden = singleMonth && !data.rows?.length;
  const monthlySummary = document.querySelector("#monthlySummary");
  monthlySummary.hidden = singleMonth;
  setText("monthlyPanelTitle", singleMonth ? "Registration details" : "Monthly totals");
  const canExpand = (data.trend?.length ?? 0) > 3;
  document.querySelector("#rawBreakdown").hidden = !data.rows?.length;
  const evidenceToggle = document.querySelector("#toggleEvidence");
  evidenceToggle.hidden = !canExpand;
  if (!canExpand) {
    document.querySelector("#tablePanel").classList.remove("expanded");
    evidenceToggle.textContent = "View all months";
    evidenceToggle.setAttribute("aria-expanded", "false");
  }
  const periodTotal = (data.trend ?? []).reduce((sum, item) => sum + Number(item.count ?? 0), 0);
  const partialPeriod = data.dataStatus === "partial" || data.warnings?.includes("The saved total does not cover the full requested period.");
  const shareHeader = partialPeriod ? "Share shown" : "Period share";
  monthlySummary.innerHTML = data.trend?.length ? `<table class="monthly-summary"><caption class="sr-only">Monthly registrations, share of displayed registrations, and change from the previous calendar month</caption><thead><tr><th scope="col">Month</th><th scope="col">Registrations</th><th scope="col" title="Share of displayed registrations">${shareHeader}</th><th scope="col" title="Change from the previous calendar month">Change</th></tr></thead><tbody>${data.trend.map((item,index) => {
    const previous = data.trend[index-1];
    const date = new Date(`${item.month}-01T00:00:00Z`); date.setUTCMonth(date.getUTCMonth()-1);
    const consecutive = previous?.month === date.toISOString().slice(0,7);
    const change = consecutive && previous.count > 0 ? `${((item.count/previous.count-1)*100).toFixed(1)}%` : '—';
    const share = periodTotal ? `${(item.count / periodTotal * 100).toFixed(1)}%` : '—';
    const month = displayMonth(item.month);
    return `<tr class="monthly-evidence-row" data-month="${escapeAttribute(item.month)}"><th scope="row"><button class="month-fuel-link" type="button" aria-pressed="false" aria-label="Fuel breakdown for ${escapeAttribute(month)}">${escapeHtml(month)}</button></th><td>${fmt.format(item.count)}</td><td>${share}</td><td>${change}</td></tr>`;
  }).join('')}</tbody></table>` : '<p class="result-empty">No monthly totals for these filters.</p>';
  monthlySummary.querySelectorAll('.monthly-evidence-row').forEach((row) => {
    row.addEventListener('click', () => setFuelMixSelection(selectedDistributionMonth === row.dataset.month ? null : row.dataset.month));
  });
  const exactOffice = scope.rto && !/^all\b/i.test(scope.rto) ? scope.rto : "";
  const period = scope.from && scope.to
    ? scope.from === scope.to ? displayMonth(scope.from) : `${displayMonth(scope.from)} – ${displayMonth(scope.to)}`
    : "All saved months";
  const categoryText = selectedVehicleCategoryText(scope);
  const categoryLabels = new Set(categoryText.split(", ").map((label) => label.toUpperCase()));
  const category = categoryLabels.size === 2 && categoryLabels.has("TWO WHEELER(NT)") && categoryLabels.has("TWO WHEELER(T)")
    ? "Two-wheelers" : categoryText;
  const selectedVehicle = scope.selectedVehicleClasses?.join(", ") || category;
  const exactFuel = scope.fuelType && !/^all$/i.test(scope.fuelType) ? scope.fuelType : "";
  const fuel = scope.selectedFuelTypes?.join(", ") || exactFuel
    || ({ EV: "Electric", ICE: "Non-electric", NON_EV: "Non-electric" }[scope.fuelSegment]) || "";
  const scopeItems = [
    ["geography", exactOffice ? [exactOffice, scope.state].filter(Boolean).join(" · ")
      : scope.state ? `${scope.state} · All RTOs` : "All loaded states"],
    ["geography", period], ["vehicle", selectedVehicle],
    ["fuel", fuel || (scope.excludedFuelTypes?.length ? `Excludes ${scope.excludedFuelTypes.join(", ")}` : "")],
  ].filter(([, label]) => label);
  document.querySelector("#scopeSummary").innerHTML = scopeItems.map(([section, label]) =>
    `<button type="button" class="scope-chip" data-filter-section="${section}">${escapeHtml(label)}</button>`).join("");
  const sameRequest = latestResult?.requestId === requestId;
  const selectedMonth = sameRequest && data.trend?.some(({ month }) => month === selectedDistributionMonth)
    ? selectedDistributionMonth : null;
  if (!sameRequest) {
    showAllFuelLabels = false;
    resetPriorYear();
  }
  latestResult = Object.freeze({ query, data, requestId });
  const copyNotice=document.querySelector("#answerCopyNotice");if(copyNotice)copyNotice.hidden=true;
  persistLatestResult(latestResult);
  latestData = data;
  document.querySelector("#compareThisResult").hidden = !dashboardCompareScope(data);
  document.querySelector("#copyDashboardSetup").hidden = !dashboardSetupHref(data);
  setText("answerHeading", query);
  const status = data.dataStatus ?? "complete";
  if (chatStatusRequestId === requestId) {
    setQueryChatStatus(data.liveRefresh?.status === "pending" ? "refreshing"
      : data.liveRefresh?.status === "deferred" ? (data.rows?.length ? "stale" : "unavailable")
      : ["missing", "fetch_failed"].includes(status) ? "unavailable"
      : status === "stale" ? "stale" : "answered");
  }
  const hasTrustedRows = !isUntrustedStatus(status) && (data.rows?.length ?? 0) > 0;
  setExportButtonsEnabled(Boolean(latestData) && hasTrustedRows);
  document.querySelector("#summaryCards")?.classList.toggle("is-untrusted", isUntrustedStatus(status)||Boolean(window.VahanAnswerCoverage?.hasConflict(data)));
  const waitingForExactSideFilterRows = status === "refreshing" && (data.liveRefresh?.rolling || hasSideFilterContext(data.filters)) && !(data.rows?.length ?? 0);
  const showMetricNumbers = status !== "missing" && status !== "fetch_failed" && !waitingForExactSideFilterRows;
  setMetricDisplay("total", data.summary.total, { trusted: showMetricNumbers });
  setMetricDisplay("average", Math.round(data.summary.monthlyAverage), { trusted: showMetricNumbers });
  setMetricDisplay("rowCount", data.rows.length, { trusted: showMetricNumbers });

  setText("peak", showMetricNumbers && data.summary.peakMonth ? displayMonth(data.summary.peakMonth) : "—");
  const peakCount = document.querySelector("#peakCount");
  peakCount.hidden = !showMetricNumbers || !data.summary.peakMonth || data.summary.peakMonthCount == null;
  peakCount.textContent = peakCount.hidden ? "" : fmt.format(data.summary.peakMonthCount);

  // Result notes stay with these numbers, while transient action errors remain toasts.
  renderWarnings([]);
  renderAnswerNotes(data.warnings);
  renderAnswerComparisons(data);
  renderAnswerData(data);
  window.VahanAnswerCoverage?.render(document.querySelector("#answerCoverageText"),document.querySelector("#answerMonthlyCoverage"),data);
  renderFilters(data.filters);
  renderTrend(data.trend);
  const fuelMonth = document.querySelector("#fuelMonth");
  const months = data.trend ?? [];
  fuelMonth.hidden = months.length < 2;
  fuelMonth.replaceChildren(new Option("All months", ""), ...months.map(({ month }) => new Option(displayMonth(month), month)));
  setFuelMixSelection(selectedMonth);
  renderResultCards(data.rows, data.dataStatus);

  // Remove loading state
  app.classList.remove("loading");
  return true;
}

function buildReportCsv(data, query) {
  const lines = [];
  const generatedAt = new Date().toISOString();
  const coverage=window.VahanAnswerCoverage?.model(data);
  const metadata = [
    ["Report", "VAHAN Registration Dashboard"],
    ["Query", query],
    ["Generated at", generatedAt],
    ["Source", data.freshness?.source ?? ""],
    ["Latest loaded month", data.freshness?.latestMonth ?? ""],
    ["Last fetched (oldest snapshot)", data.freshness?.lastFetchedAt ?? ""],
    ["Refresh status", data.liveRefresh?.status ?? "not running"],
    ["Months in answer", data.trend?.length ?? ""],
    ["Closed months with verified evidence",coverage?.counts.verified??""],
    ["Provisional current month",coverage?.counts.provisional?"Included; figures may change":"Not present"],
    ["Data status", data.dataStatus ?? ""],
    ["Save status", data.persistenceStatus ?? ""],
    ["Total registrations", data.summary?.total ?? ""],
    ["Monthly average", data.summary?.monthlyAverage ?? ""],
    ["Peak month", data.summary?.peakMonth ?? ""],
    ["Peak month count", data.summary?.peakMonthCount ?? ""],
    ["Rows returned", data.rows?.length ?? 0],
  ];

  lines.push(["Metadata", "Value"].map(csvCell).join(","));
  for (const item of metadata) lines.push(item.map(csvCell).join(","));
  lines.push("");
  lines.push(["Parsed filter", "Value"].map(csvCell).join(","));
  for (const item of filterEntries(data.filters)) lines.push(item.map(csvCell).join(","));
  lines.push("");
  if (data.warnings?.length) {
    lines.push(["Warnings"].map(csvCell).join(","));
    for (const warning of data.warnings) lines.push([warning].map(csvCell).join(","));
    lines.push("");
  }

  const headers = [
    "year",
    "month",
    "state",
    "rto",
    "fuel_segment",
    "fuel_type",
    "fuel_filter",
    "vehicle_category_filter",
    "norms_filter",
    "vehicle_class_filter",
    "vehicle_count",
    "scraped_at",
    "source_url",
  ];
  // A calculated exclusion is not a direct official count. Preserve that
  // provenance on each exported derived row as well as in report warnings.
  if (data.rows?.some(row=>row.derived_from_exclusion===true)) headers.push("derived_from_exclusion");
  lines.push(headers.map(csvCell).join(","));
  for (const row of data.rows ?? []) {
    lines.push(headers.map((header) => csvCell(row[header])).join(","));
  }
  return lines.join("\r\n");
}

function downloadBlob(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function downloadCurrentCsv() {
  if (!latestResult || window.VahanAnswerCoverage?.hasConflict(latestResult.data)) return;
  const { data, query } = latestResult;
  const filename = `${slugifyFilename(query)}-${new Date().toISOString().slice(0, 10)}.csv`;
  downloadBlob(filename, buildReportCsv(data, query), "text/csv;charset=utf-8");
}

function tableRows(items, columns) {
  if (!items?.length) {
    return `<tr><td colspan="${columns.length}">No data available.</td></tr>`;
  }
  return items
    .map((item) => `
      <tr>
        ${columns.map((column) => `<td>${escapeHtml(column.render ? column.render(item) : item[column.key])}</td>`).join("")}
      </tr>
    `)
    .join("");
}

function compactChartNumber(value) {
  const number = Math.round(Number(value) || 0);
  const absolute = Math.abs(number);
  if (absolute >= 100000) {
    const lakhs = number / 100000;
    return `${Number.isInteger(lakhs) ? lakhs : lakhs.toFixed(lakhs >= 10 ? 0 : 1)}L`;
  }
  if (absolute >= 1000) {
    const thousands = number / 1000;
    return `${Number.isInteger(thousands) ? thousands : thousands.toFixed(thousands >= 10 ? 0 : 1)}k`;
  }
  return fmt.format(number);
}

function shortMonthLabel(value, includeYear = false) {
  const label = displayMonth(value);
  const [month, year] = label.split(" ");
  const shortMonth = (month || label).slice(0, 3);
  return includeYear && year ? `${shortMonth} ${year}` : shortMonth;
}

function clampChartValue(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function importantTrendIndexes(trend) {
  let peakIndex = 0;
  let lowIndex = 0;
  trend.forEach((item, index) => {
    if (item.count > trend[peakIndex].count) peakIndex = index;
    if (item.count < trend[lowIndex].count) lowIndex = index;
  });
  return new Set([peakIndex, lowIndex, trend.length - 1]);
}

function buildTrendLineChart(trend = [], options = {}) {
  if (!trend.length) {
    return `<p class="empty-chart">No trend data is available for a line chart.</p>`;
  }

  const compact = Boolean(options.compact);
  const narrow = compact && window.matchMedia('(max-width:767px)').matches;
  const width = compact ? Math.max(250, document.querySelector('#trend')?.clientWidth || 900) : Math.max(860, trend.length * 72);
  const height = compact ? (narrow ? 260 : 320) : 280;
  const padding = compact
    ? { top: 36, right: narrow ? 18 : 24, bottom: 36, left: narrow ? 39 : 48 }
    : { top: 42, right: 104, bottom: 50, left: 78 };
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;
  const average = trend.reduce((sum, item) => sum + item.count, 0) / trend.length;
  const priorTrend = compact ? (options.priorTrend ?? []) : [];
  const rawMax = Math.max(1, average, ...trend.map((item) => item.count), ...priorTrend.map((item) => item.count));
  const max = Math.ceil(rawMax * 1.14);
  const monthIndex = (value) => {
    const [year, month] = value.split("-").map(Number);
    return year * 12 + month - 1;
  };
  const slots = trend.map(({ month }, i) => compact ? monthIndex(month) : i);
  const startSlot = slots[0];
  const span = slots.at(-1) - startSlot;
  const xForSlot = (slot) => padding.left + (span > 0 ? (slot - startSlot) / span * plotWidth : plotWidth / 2);
  const xFor = (index) => xForSlot(slots[index]);
  const yFor = (count) => padding.top + plotHeight - (count / max) * plotHeight;
  const segmentIndexes = [];
  for (let i = 0; i < trend.length; i++) {
    if (!i || slots[i] !== slots[i - 1] + 1) segmentIndexes.push([]);
    segmentIndexes.at(-1).push(i);
  }
  const series = segmentIndexes.map((segment) => ({
    start: xFor(segment[0]),
    end: xFor(segment.at(-1)),
    points: segment.map((i) => `${xFor(i)},${yFor(trend[i].count)}`).join(" "),
    length: segment.length,
  }));
  const baseline = padding.top + plotHeight;
  const fills = series.filter((line) => line.length > 1).map((line) =>
    `<polygon points="${line.start},${baseline} ${line.points} ${line.end},${baseline}" class="line-area" />`).join("");
  const strokes = series.filter((line) => line.length > 1).map((line) =>
    `<polyline points="${line.points}" class="line-path" />`).join("");
  const priorByMonth = new Map(priorTrend.map((item) => [item.month, item]));
  let biggestGap = null;
  trend.forEach((item, index) => {
    const prior = priorByMonth.get(item.month);
    if (options.omitBiggestGap || !prior || !Number.isSafeInteger(item.count) || item.count < 0) return;
    const delta = item.count - prior.count;
    // Only compare matching observations. On a tie, keep the first month.
    if (delta !== 0 && (!biggestGap || Math.abs(delta) > Math.abs(biggestGap.delta))) {
      biggestGap = { item, prior, delta, index };
    }
  });
  const gapNote = biggestGap
    ? `<p class="trend-yoy-highlight"><strong>Biggest year-over-year difference</strong><span>${escapeHtml(displayMonth(biggestGap.item.month))}: ${fmt.format(Math.abs(biggestGap.delta))} ${biggestGap.delta > 0 ? "more" : "fewer"} registrations than ${escapeHtml(displayMonth(biggestGap.prior.previousMonth))}.</span></p>`
    : "";
  const gapMarker = biggestGap
    ? `<g class="trend-yoy-marker" aria-hidden="true" data-month="${escapeAttribute(biggestGap.item.month)}">
        <line x1="${xFor(biggestGap.index)}" x2="${xFor(biggestGap.index)}" y1="${yFor(biggestGap.item.count)}" y2="${yFor(biggestGap.prior.count)}" />
        <circle cx="${xFor(biggestGap.index)}" cy="${yFor(biggestGap.item.count)}" r="7" />
        <circle cx="${xFor(biggestGap.index)}" cy="${yFor(biggestGap.prior.count)}" r="4" />
      </g>`
    : "";
  const priorSegments = [];
  for (const item of priorTrend) {
    const slot = monthIndex(item.month);
    const previous = priorSegments.at(-1)?.at(-1);
    if (!previous || slot !== previous.slot + 1) priorSegments.push([]);
    priorSegments.at(-1).push({ slot, count: item.count });
  }
  const priorMarks = priorSegments.map((segment) => {
    if (segment.length === 1) {
      const point = segment[0];
      return `<circle cx="${xForSlot(point.slot)}" cy="${yFor(point.count)}" r="3" class="line-prior-point" />`;
    }
    return `<polyline points="${segment.map((point) => `${xForSlot(point.slot)},${yFor(point.count)}`).join(" ")}" class="line-prior-path" />`;
  }).join("");
  const averageY = yFor(average);
  const importantIndexes = importantTrendIndexes(trend);
  const peakIndex = [...importantIndexes].reduce((highest, index) => (trend[index].count > trend[highest].count ? index : highest), 0);
  const lastIndex = trend.length - 1;
  const firstItem = trend[0];
  const lastItem = trend[lastIndex];
  const peakItem = trend[peakIndex];
  const movement =
    lastItem.count > firstItem.count
      ? "increased"
      : lastItem.count < firstItem.count
        ? "decreased"
        : "remained level";
  const chartSummary =
    `Registrations ${movement} from ${fmt.format(firstItem.count)} in ${displayMonth(firstItem.month)} ` +
    `to ${fmt.format(lastItem.count)} in ${displayMonth(lastItem.month)}. ` +
    `The highest month was ${displayMonth(peakItem.month)} with ${fmt.format(peakItem.count)} registrations.`;
  const averageLabel = compact ? "Average" : `Avg ${compactChartNumber(average)}`;
  const averageChipWidth = Math.max(70, averageLabel.length * 7 + 18);
  const averageChipX = compact ? padding.left : padding.left + plotWidth + 10;
  const averageChipY = compact ? 2 : clampChartValue(averageY - 12, padding.top + 4, padding.top + plotHeight - 28);
  const gridLines = [0, 0.25, 0.5, 0.75, 1].map((ratio) => {
    const y = padding.top + plotHeight - ratio * plotHeight;
    const value = Math.round(max * ratio);
    return `
      <line x1="${padding.left}" y1="${y}" x2="${padding.left + plotWidth}" y2="${y}" class="chart-grid" />
      <text x="${padding.left - 10}" y="${y + 4}" class="axis-label y-axis-label" text-anchor="end">${compactChartNumber(value)}</text>
    `;
  }).join("");
  const spansYears = trend[0].month.slice(0, 4) !== trend.at(-1).month.slice(0, 4);
  const tickStep = Math.max(1, Math.ceil(trend.length / Math.min(12, Math.max(3, Math.floor(plotWidth / (spansYears ? 53 : 40))))));
  const labels = trend.map((item, index) => {
    const x = xFor(index);
    const y = yFor(item.count);
    const isImportant = importantIndexes.has(index) && (!narrow || index === peakIndex);
    const pointClass = [
      "line-point",
      index === peakIndex ? "peak-point" : "",
      index === lastIndex ? "latest-point" : "",
    ].filter(Boolean).join(" ");
    const labelAnchor = index === 0 ? "start" : index === lastIndex ? "end" : "middle";
    const labelX = index === 0 ? x + 8 : index === lastIndex ? x - 8 : x;
    const labelY = clampChartValue(y - 13, padding.top - 8, padding.top + plotHeight - 10);
    const xLabel = compact && spansYears ? `${shortMonthLabel(item.month, false)} ’${item.month.slice(2, 4)}`
      : shortMonthLabel(item.month, !compact && (index === 0 || index === lastIndex));
    const showTick = index === lastIndex
      || (index % tickStep === 0 && xFor(lastIndex) - x >= (spansYears ? 44 : 28));
    const tickAnchor = compact && index === 0 ? "start" : compact && index === lastIndex ? "end" : "middle";
    const previous = priorByMonth.get(item.month);
    const pointDescription = `${fmt.format(item.count)} registrations${previous ? `; ${fmt.format(previous.count)} in ${displayMonth(previous.previousMonth)}` : ""}`;
    return `
      <g class="trend-month-hit" data-month="${escapeAttribute(item.month)}" tabindex="0" role="button" aria-pressed="false" aria-label="Show fuel mix for ${escapeAttribute(displayMonth(item.month))}" aria-description="${escapeAttribute(pointDescription)}">
        <rect class="trend-month-hit-target" x="${x - Math.min(30, plotWidth / trend.length / 2)}" y="${padding.top}" width="${Math.min(60, plotWidth / trend.length)}" height="${plotHeight + 24}" fill="transparent" />
        <circle cx="${x}" cy="${y}" r="${index === peakIndex || index === lastIndex ? 5.5 : 4.5}" class="${pointClass}">
          <title>${escapeHtml(displayMonth(item.month))}: ${fmt.format(item.count)} registrations</title>
        </circle>
        ${isImportant ? `<text x="${labelX}" y="${labelY}" class="point-label" text-anchor="${labelAnchor}">${fmt.format(item.count)}</text>` : ""}
        ${showTick ? `<text x="${x}" y="${height - 10}" class="axis-label x-axis-label" text-anchor="${tickAnchor}">${escapeHtml(xLabel)}</text>` : ''}
      </g>
    `;
  }).join("");

  return `
    <p class="${compact ? "sr-only" : "chart-summary"}">${escapeHtml(chartSummary)}</p>
    ${compact && (segmentIndexes.length > 1 || priorSegments.length > 1) ? '<p class="trend-gap-note">Gaps are months without data, not zero registrations.</p>' : ""}
    ${gapNote}
    <div class="${compact ? "dashboard-line-chart-wrap" : "line-chart-wrap"}">
      <svg class="line-chart" viewBox="0 0 ${width} ${height}" role="${compact ? 'group' : 'img'}" aria-label="Monthly registrations line chart${priorTrend.length ? ", including prior year" : ""}">
        <rect x="0" y="0" width="${width}" height="${height}" rx="10" class="chart-bg" />
        ${fills}
        ${gridLines}
        <line x1="${padding.left}" y1="${padding.top + plotHeight}" x2="${padding.left + plotWidth}" y2="${padding.top + plotHeight}" class="chart-axis" />
        <line x1="${padding.left}" y1="${averageY}" x2="${padding.left + plotWidth}" y2="${averageY}" class="average-line" />
        <g class="average-chip" transform="translate(${averageChipX} ${averageChipY})">
          <rect width="${averageChipWidth}" height="24" rx="12" />
          <text x="${averageChipWidth / 2}" y="16" text-anchor="middle">${escapeHtml(averageLabel)}</text>
        </g>
        ${strokes}
        ${priorMarks ? `<g class="line-prior-series" aria-hidden="true">${priorMarks}</g>` : ""}
        ${labels}
        ${gapMarker}
      </svg>
    </div>
  `;
}

function openPrintableReport() {
  if (!latestResult || window.VahanAnswerCoverage?.hasConflict(latestResult.data)) return;
  const { data, query } = latestResult;
  const coverage=window.VahanAnswerCoverage?.model(data);
  const reportWindow = window.open("", "_blank");
  if (!reportWindow) {
    renderWarnings(["Allow pop-ups to open the printable report."]);
    return;
  }

  const filterTable = filterEntries(data.filters)
    .map(([key, value]) => `<tr><th>${escapeHtml(key)}</th><td>${escapeHtml(value)}</td></tr>`)
    .join("");
  const trendRows = tableRows(data.trend, [
    { key: "month", render: (item) => displayMonth(item.month) },
    { key: "count", render: (item) => fmt.format(item.count) },
  ]);
  const trendLineChart = buildTrendLineChart(data.trend);
  const fuelRows = tableRows(data.fuelBreakdown, [
    { key: "fuelType" },
    { key: "count", render: (item) => fmt.format(item.count) },
  ]);
  const resultRows = tableRows(data.rows, [
    { key: "year" },
    { key: "month" },
    { key: "state" },
    { key: "rto" },
    { key: "fuel_type" },
    { key: "vehicle_count", render: (item) => fmt.format(item.vehicle_count) },
    { key: "scraped_at", render: (item) => formatTimestamp(item.scraped_at) },
  ]);

  reportWindow.document.write(`
    <!doctype html>
    <html>
      <head>
        <meta charset="utf-8" />
        <title>VAHAN Report</title>
        <style>
          body { margin: 32px; color: #172033; font-family: Inter, Arial, sans-serif; line-height: 1.45; }
          h1 { margin: 0 0 6px; font-size: 28px; }
          h2 { margin: 28px 0 10px; font-size: 16px; text-transform: uppercase; letter-spacing: 0.06em; color: #526070; }
          p { margin: 4px 0; color: #526070; }
          .summary { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin: 20px 0; }
          .metric { border: 1px solid #d7dee8; border-radius: 8px; padding: 12px; }
          .metric span { display: block; color: #667085; font-size: 11px; text-transform: uppercase; }
          .metric strong { display: block; margin-top: 6px; font-size: 20px; color: #101828; }
          table { width: 100%; border-collapse: collapse; margin: 8px 0 18px; font-size: 12px; }
          th, td { border: 1px solid #d7dee8; padding: 7px 8px; text-align: left; vertical-align: top; }
          th { background: #f3f6fa; color: #344054; }
          .source { border-top: 2px solid #12b886; padding-top: 12px; margin-top: 16px; }
          .warnings { color: #9a6700; }
          .line-chart-wrap { margin: 8px 0 16px; overflow: hidden; }
          .line-chart { display: block; width: 100%; max-width: 820px; height: auto; }
          .chart-bg { fill: #f8fafc; stroke: #d7dee8; }
          .chart-grid { stroke: #e1e7ef; stroke-width: 1; }
          .chart-axis { stroke: #98a2b3; stroke-width: 1.2; }
          .line-area { fill: rgba(18, 184, 134, 0.12); }
          .line-path { fill: none; stroke: #12b886; stroke-width: 3; stroke-linecap: round; stroke-linejoin: round; }
          .line-point { fill: #0ca678; stroke: #ffffff; stroke-width: 2; }
          .average-line { stroke: #f08c00; stroke-width: 2; stroke-dasharray: 7 7; }
          .axis-label { fill: #667085; font-size: 11px; }
          .point-label { fill: #344054; font-size: 11px; font-weight: 700; }
          .average-label { fill: #b35c00; font-size: 11px; font-weight: 700; }
          .empty-chart { border: 1px dashed #d7dee8; border-radius: 8px; padding: 14px; color: #667085; }
          @media print {
            body { margin: 18mm; }
            button { display: none; }
            .summary { grid-template-columns: repeat(2, 1fr); }
            table { break-inside: auto; }
            tr { break-inside: avoid; }
          }
        </style>
        <link rel="stylesheet" href="/report-theme.css">
        <style>@font-face{font-family:"Plus Jakarta Sans";src:url('/fonts/plus-jakarta-sans.ttf') format('truetype');font-weight:200 800}</style>
      </head>
      <body>
        <h1>VAHAN Registration Report</h1>
        <p><strong>Query:</strong> ${escapeHtml(query)}</p>
        <p><strong>Generated:</strong> ${escapeHtml(formatTimestamp(new Date().toISOString()))}</p>
        <div class="source">
          <p><strong>Source:</strong> ${escapeHtml(data.freshness?.source ?? "")}</p>
          <p><strong>Latest loaded month:</strong> ${escapeHtml(data.freshness?.latestMonth ? displayMonth(data.freshness.latestMonth) : "not available")}</p>
          <p><strong>Last fetched (oldest snapshot):</strong> ${escapeHtml(window.VahanUI?.formatObservation(data.freshness?.lastFetchedAt) ?? "Not available")}</p>
          <p><strong>Status:</strong> ${escapeHtml(data.dataStatus ?? "unknown")} · Refresh: ${escapeHtml(data.liveRefresh?.status ?? "not running")}</p>
          ${coverage?`<p><strong>Coverage:</strong> ${coverage.returned}/${coverage.requested} months returned; ${coverage.counts.verified} verified closed. ${coverage.counts.provisional?"Includes the provisional current month; figures may change.":""}</p>`:""}
        </div>
        <div class="summary">
          <div class="metric"><span>Total registrations</span><strong>${fmt.format(data.summary.total)}</strong></div>
          <div class="metric"><span>Monthly average</span><strong>${fmt.format(data.summary.monthlyAverage)}</strong></div>
          <div class="metric"><span>Peak month</span><strong>${escapeHtml(data.summary.peakMonth ? displayMonth(data.summary.peakMonth) : "-")}</strong></div>
          <div class="metric"><span>Rows</span><strong>${fmt.format(data.rows.length)}</strong></div>
        </div>
        ${data.warnings?.length ? `<h2>Warnings</h2><p class="warnings">${data.warnings.map(escapeHtml).join("<br>")}</p>` : ""}
        <h2>Parsed Filters</h2>
        <table><tbody>${filterTable}</tbody></table>
        <h2>Monthly Trend</h2>
        ${trendLineChart}
        <table><thead><tr><th>Month</th><th>Registrations</th></tr></thead><tbody>${trendRows}</tbody></table>
        <h2>Fuel Breakdown</h2>
        <table><thead><tr><th>Fuel type</th><th>Registrations</th></tr></thead><tbody>${fuelRows}</tbody></table>
        <h2>Result Rows</h2>
        <table>
          <thead><tr><th>Year</th><th>Month</th><th>State</th><th>RTO</th><th>Fuel type</th><th>Count</th><th>Scraped at</th></tr></thead>
          <tbody>${resultRows}</tbody>
        </table>
        <script>window.addEventListener("load", () => { window.print(); });</script>
      </body>
    </html>
  `);
  reportWindow.document.close();
}

/* API Call */

const queryClarification = document.querySelector("#queryClarification");
const otherRtoForm = document.querySelector("#queryOtherRtoForm");
const otherRtoInput = document.querySelector("#queryOtherRto");

function clearQueryClarification() {
  if (!queryClarification) return;
  queryClarification.hidden = true;
}

function showQueryClarification(body, payload, label) {
  const choices=(Array.isArray(body.rtoChoices)?body.rtoChoices:[]).filter(choice=>choice&&typeof choice.label==="string"&&choice.label.trim()&&typeof choice.state==="string"&&choice.state.trim());
  if (!queryClarification||(!choices.length&&!(body.rtoPrompt&&otherRtoForm&&otherRtoInput))) return false;
  document.querySelector("#queryClarificationMessage").textContent = body.error;
  const options = document.querySelector("#queryClarificationChoices");
  options.replaceChildren();
  const { rtoChoice: previousChoice, rtoRepairId: previousRepair, ...original } = payload;
  const reply = { ...original, ...(body.rtoRepairId ? { rtoRepairId: body.rtoRepairId } : {}) };
  if (otherRtoForm) {
    otherRtoForm.hidden = true;
    otherRtoForm.onsubmit = null;
  }
  for (const choice of choices) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "secondary-action";
    button.textContent = `${choice.label} (${choice.state})`;
    button.addEventListener("click", () => {
      addQueryChatMessage(button.textContent, { user: true });
      input.focus();
      submitAnswer({ ...reply, rtoChoice: { state: choice.state, label: choice.label } }, label).catch(() => {});
    });
    options.appendChild(button);
  }
  if (body.rtoPrompt && otherRtoForm && otherRtoInput) {
    const other = document.createElement("button");
    other.type = "button";
    other.className = "secondary-action";
    other.textContent = "Other";
    other.addEventListener("click", () => {
      otherRtoForm.hidden = false;
      otherRtoInput.value = reply.rtoOther ?? "";
      otherRtoInput.focus();
      scrollQueryChat();
    });
    options.appendChild(other);
    otherRtoForm.onsubmit = (event) => {
      event.preventDefault();
      const rtoOther = otherRtoInput.value.trim();
      if (!rtoOther) { otherRtoInput.focus(); return; }
      addQueryChatMessage(rtoOther, { user: true });
      input.focus();
      submitAnswer({ ...reply, rtoOther }, label).catch(() => {});
    };
  }
  queryClarification.hidden = false;
  setQueryChatStatus("clarify");
  scrollQueryChat();
  renderWarnings([]);
  return true;
}

async function runQuery(query, payload = { query }) {
  clearQueryClarification();
  resetPriorYear();
  if (latestData) updatePriorYearView();
  stopRefreshPolling();
  activeQueryController?.abort();
  const requestId = ++activeQueryRequestId;
  chatStatusRequestId = payload.query ? requestId : null;
  const controller = new AbortController();
  activeQueryController = controller;

  try {
    const response = await fetch("/api/query", {
      method: "POST",
      cache: "no-store",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...payload, includeComparisons: true }),
      signal: controller.signal,
    });
    if (requestId !== activeQueryRequestId) return { status: "stale", requestId };
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      if (requestId !== activeQueryRequestId) return { status: "stale", requestId };
      if (response.status === 429) {
        const retryAfter = Number(response.headers.get("retry-after"));
        const retryHint = Number.isFinite(retryAfter) && retryAfter > 0
          ? ` Try again in ${retryAfter} second${retryAfter === 1 ? "" : "s"}.`
          : " Please try again shortly.";
        throw new Error(`${body.error ?? "Too many dashboard queries."}${retryHint}`);
      }
      if (body.code === "dashboard_query_clarification_required" && showQueryClarification(body, payload, query)) {
        return { status: "clarification", requestId };
      }
      const error=new Error(body.error ?? `Query failed: ${response.status}`);
      error.queryIssue={code:body.code,intent:body.unsupportedIntent,example:body.supportedExample};
      throw error;
    }
    const data = await response.json();
    if (!render(data, query, requestId)) return { status: "stale", requestId };
    if (data.liveRefresh?.status === "pending") startRefreshPolling(data, requestId, query);
    return { status: "rendered", requestId };
  } catch (error) {
    if (error.name === "AbortError" || requestId !== activeQueryRequestId) {
      return { status: "stale", requestId };
    }
    throw error;
  } finally {
    if (requestId === activeQueryRequestId && activeQueryController === controller) {
      activeQueryController = null;
    }
  }
}

// The same opaque job may be resumed after navigating to another page.
// Polling is read-only; abandoning a result never cancels server collection.
function validRefreshAnswer(data) {
  if (!data || !data.filters || typeof data.filters !== "object" || Array.isArray(data.filters) ||
      !data.summary || !Number.isSafeInteger(data.summary.total) || data.summary.total < 0 ||
      !Array.isArray(data.rows) || !Array.isArray(data.trend) || !Array.isArray(data.fuelBreakdown)) return false;
  const isCount = n => Number.isSafeInteger(n) && n >= 0;
  const months = new Set();
  for (const point of data.trend) {
    if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(point?.month ?? "") || !isCount(point.count) || months.has(point.month)) return false;
    months.add(point.month);
  }
  return data.trend.reduce((sum,point)=>sum+point.count,0)===data.summary.total &&
    data.rows.every(row=>row && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(rowMonth(row)) && typeof row.fuel_type==="string" && isCount(row.vehicle_count)) &&
    data.fuelBreakdown.every(item=>item && typeof item.fuelType==="string" && isCount(item.count));
}

function stopRefreshPolling() {
  activeRefreshController?.abort();
  activeRefreshController = null;
  activeRefreshJobId = null;
}

function refreshUnavailable(data, message) {
  return { ...data, dataStatus: data.rows?.length ? "stale" : "fetch_failed",
    liveRefresh: data.liveRefresh ? { ...data.liveRefresh, status: "failed", error: message } : null,
    warnings: [...new Set([...(data.warnings ?? []), message])] };
}

function failRefreshPoll(jobId, requestId, query, message) {
  if (requestId !== activeQueryRequestId || activeRefreshJobId !== jobId) return;
  const data = latestResult?.requestId === requestId ? latestData : null;
  stopRefreshPolling();
  if (data) render(refreshUnavailable(data, message), query, requestId);
  else renderWarnings([message]);
}

function startRefreshPolling(data, requestId, query) {
  if (requestId !== activeQueryRequestId) return;
  stopRefreshPolling();
  const jobId = data.liveRefresh?.jobId;
  if (typeof jobId !== "string" || !jobId.trim() || jobId.length > 160) {
    render(refreshUnavailable(data, "The refresh job identifier is unavailable. Search again to request fresh data."), query, requestId);
    return;
  }
  const controller = new AbortController();
  activeRefreshController = controller;
  activeRefreshJobId = jobId;
  pollLiveRefresh(jobId, requestId, query, controller.signal).catch(() => {
    if (controller.signal.aborted) return;
    failRefreshPoll(jobId, requestId, query, "Could not check for updated data. Search again to retry.");
  });
}

async function pollLiveRefresh(jobId, requestId, query, signal) {
  const current = () => !signal.aborted && requestId === activeQueryRequestId && activeRefreshJobId === jobId;
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (!current()) return;
    await new Promise(resolve => setTimeout(resolve, 2500));
    if (!current()) return;
    const response = await fetch(`/api/query-refresh/${encodeURIComponent(jobId)}`, { cache: "no-store", signal });
    if (!current()) return;
    if (!response.ok) {
      failRefreshPoll(jobId, requestId, query, response.status === 404
        ? "The original refresh is no longer available. Search again to request fresh data."
        : `Live refresh failed: ${response.status}`);
      return;
    }
    const data = await response.json();
    if (!current()) return;
    // A stale or mismatched job response must never replace the saved scope.
    if (data?.liveRefresh?.jobId !== jobId) {
      failRefreshPoll(jobId, requestId, query, "The refresh response could not be matched to this answer. Search again to verify.");
      return;
    }
    if (data.liveRefresh.status === "pending") continue;
    if (!["complete","failed"].includes(data.liveRefresh.status) || !validRefreshAnswer(data)) {
      failRefreshPoll(jobId, requestId, query, "The refresh response did not contain valid registration evidence. Search again to verify.");
      return;
    }
    stopRefreshPolling();
    if (data.liveRefresh.status === "failed" && !data.rows.length && latestData?.rows?.length) {
      render({ ...latestData, dataStatus: "stale", liveRefresh: data.liveRefresh,
        warnings: [...new Set([...(latestData.warnings ?? []), ...(data.warnings ?? [])])] }, query, requestId);
      return;
    }
    render(data, query, requestId);
    return;
  }
  failRefreshPoll(jobId, requestId, query, "Public Dashboard refresh timed out. Search again for the latest data.");
}

/* Events */

async function submitAnswer(payload, label) {
  const submissionToken = Symbol("query submission");
  activeSubmissionToken = submissionToken;
  setQueryChatStatus(payload.query ? "thinking" : "idle");
  app.classList.add("loading");
  app.setAttribute("aria-busy", "true");
  submitBtn.disabled = true;
  submitBtn.querySelector(".btn-text").textContent = "Loading answer…";
  renderWarnings([latestResult ? "Loading the new scope. The previous answer and its exports remain available below." : "Loading registrations for your scope…"]);
  try {
    const result = await runQuery(label, payload);
    if (result.status === "rendered" && payload.query && activeSubmissionToken === submissionToken) {
      const location = latestData?.filters?.rto;
      const matches = location ? ` for ${location}` : "";
      addQueryChatMessage(`Dashboard updated${matches}. Check the data status and registration totals there.`, { dashboardLink: true });
    } else if (result.status === "rendered" && !payload.query) {
      queryChatLog.querySelector(".text-action")?.remove();
    }
    return result;
  } catch (error) {
    if (activeSubmissionToken === submissionToken) {
      if (payload.query) {
        const recoveryActions=window.VahanQueryRecovery?.actions(error.queryIssue,payload.query)??[];
        setQueryChatStatus(recoveryActions.length?"revise":"error");
        addQueryChatMessage(error.message,{recoveryActions});
      }
      renderWarnings(!payload.query || queryPanel.hidden ? [error.message] : []);
    }
    throw error;
  }
  finally {
    if (activeSubmissionToken === submissionToken) {
      activeSubmissionToken = null;
      app.classList.remove("loading"); app.removeAttribute("aria-busy");
      submitBtn.disabled = false; submitBtn.querySelector(".btn-text").textContent = "Run query";
    }
  }
}
input.addEventListener("input", () => {
  clearQueryClarification();
  if (["clarify","revise"].includes(queryChatStatus.dataset.state)) setQueryChatStatus("idle");
});
form.addEventListener("submit", (event) => {
  event.preventDefault();
  const query = input.value.trim();
  if (!query) { addQueryChatMessage("Enter a registration question first."); input.focus(); return; }
  input.value = query;
  addQueryChatMessage(query, { user: true });
  submitAnswer({query},query).catch(() => {});
});
const editScope = (section) => VahanUI.openFilters({
  filters: latestData?.filters ?? {}, section,
  onApply: (filters) => submitAnswer({filters},VahanUI.describeScope(filters)),
});
document.querySelector('#openFilters').addEventListener('click', () => editScope());
document.querySelector('#scopeSummary').addEventListener('click', (event) => { const button = event.target.closest('[data-filter-section]'); if (button) editScope(button.dataset.filterSection); });
document.querySelector("#compareThisResult").addEventListener("click", (event) => {
  const scope = dashboardCompareScope(latestData);
  if (!scope) {
    event.preventDefault();
    renderWarnings(["Only a complete dashboard result can be carried into Compare."]);
    return;
  }
  try {
    sessionStorage.setItem("vahan:compare-from-dashboard:v1", JSON.stringify({
      scope,
      snapshot: {
        summary: latestData.summary,
        trend: latestData.trend,
        fuelBreakdown: latestData.fuelBreakdown ?? [],
        rowCount: latestData.rows.length,
        dataStatus: latestData.dataStatus,
      },
    }));
  } catch {
    event.preventDefault();
    renderWarnings(["Could not carry this result into Compare. You can open Compare and select the same filters manually."]);
  }
});
document.querySelector("#togglePriorYear").addEventListener("click", async () => {
  const data = latestData;
  if (!data || latestResult?.requestId !== activeQueryRequestId || priorYearController) return;
  const evidence = data.comparisonEvidence;
  const scope = priorYearScope(data.filters);
  const hasPrior = alignPriorTrend(data).length > 0;
  const plan = scope && comparisonPlan(data, scope);
  if (hasPrior && (comparisonLoad?.data === data || !evidence || (!plan?.state && !plan?.ev))) {
    showPriorYearTrend = !showPriorYearTrend;
    priorYearMessage = showPriorYearTrend ? (comparisonLoad?.message ?? priorYearAnswer?.message ?? "") : "";
    updatePriorYearView();
    return;
  }
  if (!evidence || !scope) return;
  if (!evidence.closed) {
    priorYearMessage = "Choose only completed months to compare with the prior year.";
    updatePriorYearView();
    return;
  }
  const controller = new AbortController();
  priorYearController = controller;
  showPriorYearTrend = hasPrior;
  priorYearMessage = "Checking the matching periods and filters…";
  updatePriorYearView();
  try {
    await loadDashboardComparisons(data, scope, controller);
  } catch {
    if (priorYearController !== controller || latestData !== data) return;
    priorYearMessage = "Couldn’t load the comparisons. Select Prior year to try again.";
  } finally {
    if (priorYearController === controller) {
      priorYearController = null;
      updatePriorYearView();
    }
  }
});
document.querySelector("#fuelMonth").addEventListener("change", (event) => setFuelMixSelection(event.target.value || null));
document.querySelector("#toggleFuelLabels").addEventListener("click", () => {
  showAllFuelLabels = !showAllFuelLabels;
  setFuelMixSelection(selectedDistributionMonth);
});
document.querySelector('#toggleEvidence').addEventListener('click', (event) => {
  const expanded = document.querySelector('#tablePanel').classList.toggle('expanded');
  event.currentTarget.textContent = expanded ? 'Show fewer months' : 'View all months';
  event.currentTarget.setAttribute('aria-expanded',String(expanded));
});
downloadMenuBtn.addEventListener('click', () => downloadMenuBtn.setAttribute('aria-expanded',String(downloadMenu.classList.toggle('open'))));
document.addEventListener('click', (event) => { if (!downloadMenu.contains(event.target)) { downloadMenu.classList.remove('open'); downloadMenuBtn.setAttribute('aria-expanded','false'); } });
downloadMenu.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') { downloadMenu.classList.remove('open'); downloadMenuBtn.setAttribute('aria-expanded','false'); downloadMenuBtn.focus(); }
  if (['ArrowDown','ArrowUp','Home','End'].includes(event.key)) {
    event.preventDefault();
    const items = [...downloadMenu.querySelectorAll('[role=menuitem]:not(:disabled)')];
    if (!items.length) return;
    downloadMenu.classList.add('open'); downloadMenuBtn.setAttribute('aria-expanded','true');
    const current = items.indexOf(document.activeElement);
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (current + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
    items[index].focus();
  }
});

downloadCsvBtn.addEventListener("click", downloadCurrentCsv);
downloadPdfBtn.addEventListener("click", openPrintableReport);
copyAnswerBtn?.addEventListener("click", async () => {
  if(!latestResult)return;
  const summary=window.VahanAnswerSummary?.build(latestResult.data,latestResult.query);
  if(!summary)return; // A pending, missing or changed result must never be copied as complete.
  const notice=document.querySelector("#answerCopyNotice");
  downloadMenu.classList.remove("open");downloadMenuBtn.setAttribute("aria-expanded","false");
  downloadMenuBtn.focus();notice.hidden=true;
  try{
    if(!navigator.clipboard?.writeText)throw Error("Clipboard unavailable");
    await navigator.clipboard.writeText(summary);
    notice.textContent="Answer summary copied.";notice.hidden=false;
  }catch{
    const field=answerCopyDialog.querySelector("#answerCopyText");field.value=summary;
    answerCopyDialog.showModal();field.focus();field.select();field.scrollTop=0;
  }
});
answerCopyDialog?.querySelector("#closeAnswerCopy")?.addEventListener("click",()=>answerCopyDialog.close());
answerCopyDialog?.addEventListener("close",()=>downloadMenuBtn.focus());
answerCopyDialog?.addEventListener("click",event=>{if(event.target!==answerCopyDialog)return;const rect=answerCopyDialog.getBoundingClientRect();if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)answerCopyDialog.close();});

const dashboardSetupDialog=document.querySelector("#dashboardSetupDialog");
const copyDashboardSetup=document.querySelector("#copyDashboardSetup");
copyDashboardSetup.addEventListener("click",async()=>{
  const href=dashboardSetupHref(latestResult?.data);if(!href)return;
  const url=new URL(href,location.origin).href,notice=document.querySelector("#answerCopyNotice");
  notice.hidden=true;
  try{
    if(!navigator.clipboard?.writeText)throw Error("Clipboard unavailable");
    await navigator.clipboard.writeText(url);
    notice.textContent=["localhost","127.0.0.1"].includes(location.hostname)
      ?"Local review setup link copied. It works only while this review server is running."
      :"Query setup link copied. It contains editable filters, not registration results.";
    notice.hidden=false;
  }catch{
    const field=dashboardSetupDialog.querySelector("#dashboardSetupUrl");
    field.value=url;dashboardSetupDialog.showModal();field.focus();field.select();
  }
});
dashboardSetupDialog.querySelector("#closeDashboardSetup").addEventListener("click",()=>dashboardSetupDialog.close());
dashboardSetupDialog.addEventListener("close",()=>copyDashboardSetup.focus());

downloadMenu?.addEventListener("focusout", (event) => {
  if (!downloadMenu.contains(event.relatedTarget)) {
    downloadMenu.classList.remove('open');
    downloadMenuBtn?.setAttribute("aria-expanded", "false");
  }
});

let chartResizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(chartResizeTimer);
  chartResizeTimer = setTimeout(() => {
    if (!latestData) return;
    const focusedMonth = document.activeElement?.closest("#trend .trend-month-hit")?.dataset.month;
    renderTrend(latestData.trend);
    setFuelMixSelection(selectedDistributionMonth);
    if (focusedMonth) {
      const matching = [...document.querySelectorAll("#trend .trend-month-hit")]
        .find((hit) => hit.dataset.month === focusedMonth);
      matching?.focus({ preventScroll: true });
    }
  }, 100);
});

queryShortcutButtons.forEach((button) => {
  button.addEventListener("click", () => {
    input.value = button.dataset.query;
    setQueryChatOpen(true, { opener: button });
  });
});

if (appFrame && sidebarTrigger && featureSidebar) {
  let closeSidebarTimer = null;
  let sidebarPinnedOpen = false;

  const openSidebar = () => {
    clearTimeout(closeSidebarTimer);
    appFrame.classList.add("sidebar-open");
    sidebarTrigger.setAttribute("aria-expanded", "true");
  };

  const closeSidebar = () => {
    if (sidebarPinnedOpen) return;
    closeSidebarTimer = setTimeout(() => {
      const activeElement = document.activeElement;
      if (
        sidebarTrigger.matches(":hover, :focus-visible") ||
        featureSidebar.matches(":hover") ||
        featureSidebar.contains(activeElement)
      ) {
        return;
      }
      appFrame.classList.remove("sidebar-open");
      sidebarTrigger.setAttribute("aria-expanded", "false");
    }, 120);
  };

  const closeSidebarImmediately = () => {
    clearTimeout(closeSidebarTimer);
    appFrame.classList.remove("sidebar-open");
    sidebarTrigger.setAttribute("aria-expanded", "false");
  };

  sidebarTrigger.setAttribute("aria-haspopup", "true");
  sidebarTrigger.setAttribute("aria-expanded", "false");
  sidebarTrigger.addEventListener("click", (event) => {
    event.stopPropagation();
    sidebarPinnedOpen = !sidebarPinnedOpen;
    if (sidebarPinnedOpen) {
      openSidebar();
    } else {
      closeSidebarImmediately();
    }
  });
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

  document.addEventListener("pointerdown", (event) => {
    if (!sidebarPinnedOpen || featureSidebar.contains(event.target) || sidebarTrigger.contains(event.target)) return;
    sidebarPinnedOpen = false;
    closeSidebarImmediately();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !appFrame.classList.contains("sidebar-open")) return;
    sidebarPinnedOpen = false;
    closeSidebarImmediately();
    sidebarTrigger.focus();
  });
}

setExportButtonsEnabled(false);
// A report/guide may stage an editable question, never trigger collection.
// A draft parameter takes precedence over any auto-run query and persisted answer.
const {draftRequested,draft:initialDraft,query:initialQuery} = VahanUI.parseDraftNavigation(window.location.search);
const shareDraftRequested = new URLSearchParams(location.search).getAll("from").includes("dashboard-share");
const shareDraft = shareDraftRequested ? window.VahanCompareShare?.readDashboard(location.search) : null;
const mapDraftRequested = new URLSearchParams(location.search).getAll("from").includes("map-dashboard");
const mapDraft = mapDraftRequested ? window.VahanMapCompareHandoff?.readDashboard(location.search) : null;

const navigationType = performance.getEntriesByType("navigation")[0]?.type;
if (!initialQuery && navigationType === "reload") {
  try {
    sessionStorage.removeItem(DASHBOARD_STATE_KEY);
  } catch {
    // Storage can be unavailable; there is no persisted answer to clear.
  }
}
if(shareDraftRequested){
  if(shareDraft){
    document.querySelector("#openFilters").focus();
    void VahanUI.openFilters({filters:shareDraft,title:"Review shared query setup",section:"geography",
      onApply:filters=>submitAnswer({filters},VahanUI.describeScope(filters))});
  }else renderWarnings(["The shared query setup could not be verified. No query was run. Choose Filters to prepare a scope."]);
} else if(mapDraftRequested){
  if(mapDraft){
    document.querySelector('#openFilters').focus();
    void VahanUI.openFilters({filters:mapDraft,title:"Review Map registration scope",section:"geography",
      onApply: filters=>submitAnswer({filters},VahanUI.describeScope(filters))});
  }else renderWarnings(["The Map filter link could not be verified. Use Filters to choose a registration scope."]);
} else if (draftRequested) {
  if (initialDraft && overviewQueryInput) {
    overviewQueryInput.value = initialDraft;
    overviewQueryInput.dispatchEvent(new Event("input", { bubbles: true }));
    overviewQueryInput.focus();
  }
} else if (initialQuery) {
  input.value = initialQuery;
  addQueryChatMessage(initialQuery, { user: true });
  submitAnswer({ query: initialQuery }, initialQuery).then((result) => {
    if (result.status === "clarification" && queryPanel.hidden) setQueryChatOpen(true);
  }).catch(() => {});
} else {
  const savedResult = readPersistedResult();
  if (savedResult) {
    const savedStructured = savedResult.data.filters?.aiProvider === "Filter editor";
    input.value = savedStructured ? "" : savedResult.query;
    const requestId = ++activeQueryRequestId;
    chatStatusRequestId = savedStructured ? null : requestId;
    if (savedResult.data.liveRefresh?.status === "pending") {
      const jobId = savedResult.data.liveRefresh.jobId;
      // Legacy sequential IDs might identify another job after a deployment.
      // Only reattach to a version-4 opaque ID issued by the updated server.
      if (typeof jobId === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(jobId)) {
        render(savedResult.data, savedResult.query, requestId);
        startRefreshPolling(savedResult.data, requestId, savedResult.query);
      } else {
        render(refreshUnavailable(savedResult.data, "The previous refresh cannot be resumed after a website update. Search again to request fresh data."), savedResult.query, requestId);
      }
    } else {
      render(savedResult.data, savedResult.query, requestId);
    }
  }
}
