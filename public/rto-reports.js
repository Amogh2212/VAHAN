import { prepareRtoTrend, rtoTrendSegments, prepareRtoFuelScopes, prepareRtoPeriodEvidence, validMonthlyEvChange } from "./rto-trend-evidence.js";
const requestedCadences=new URLSearchParams(location.search).getAll("cadence");
const openingCadence=requestedCadences.length===1&&["daily","weekly","monthly"].includes(requestedCadences[0])?requestedCadences[0]:"daily";
const state = {
  cadence: openingCadence,
  batches: [],
  batch: null,
  reports: [],
  report: null,
  currentUser: null,
  csrfToken: null,
  draftExplanations: [],
  oemCategory: "2W",
  oemFuel: "EV",
  dailyOemCache: new Map(),
  searchTimer: null,
  readiness: null,
  requestId: 0,
  detailRequestId: 0,
  currentEvidenceMode: false,
  evidenceReadiness: null,
  trendFocus: null,
  trendMode: "date",
  scope: "fixed",
  periodSource: "registrations",
  selectedDate: "",
  sortMetric: "share",
  monitoredReports: [],
  monitoredReport: null,
  monitoredRequestId: 0,
};

const OEM_CATEGORIES = Object.freeze(["2W", "3W", "4W"]);

const batchDateButton = document.querySelector("#rtoReportBatchDate");
const calendar = document.querySelector("#rtoReportCalendar");
const calendarDays = document.querySelector("#rtoReportCalendarDays");
let calendarMonth = "";
const periodStatus = document.querySelector("#rtoReportPeriodStatus");
const periodLabel = document.querySelector("#rtoReportPeriodLabel");
const periodHelp = document.querySelector("#rtoReportPeriodHelp");
const periodSource = document.querySelector("#rtoReportPeriodSource");
const searchInput = document.querySelector("#rtoReportSearch");
const statusFilter = document.querySelector("#rtoReportStatusFilter");
const registrationSort = document.querySelector("#rtoRegistrationSortControl");
const reportList = document.querySelector("#rtoReportList");
const reportDetail = document.querySelector("#rtoReportDetail");

function apiJson(url, options = {}) {
  const method = String(options.method ?? "GET").toUpperCase();
  const headers = {
    accept: "application/json",
    ...(options.body ? { "content-type": "application/json" } : {}),
    ...(!["GET", "HEAD", "OPTIONS"].includes(method) && state.csrfToken
      ? { "x-csrf-token": state.csrfToken }
      : {}),
    ...(options.headers ?? {}),
  };
  return fetch(url, { credentials: "same-origin", ...options, method, headers }).then(async (response) => {
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || `Request failed with ${response.status}`);
    return body;
  });
}

function initSidebar() {
  const frame = document.querySelector(".app-frame");
  const sidebar = document.querySelector("#featureSidebar");
  const trigger = document.querySelector("#sidebarTrigger");
  if (!frame || !sidebar || !trigger) return;
  const close = () => frame.classList.remove("sidebar-open");
  trigger.addEventListener("click", () => frame.classList.toggle("sidebar-open"));
  document.addEventListener("click", (event) => {
    if (!frame.classList.contains("sidebar-open")) return;
    if (sidebar.contains(event.target) || trigger.contains(event.target)) return;
    close();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") close();
  });
}

async function loadInitialState() {
  try {
    const [readiness, batchesBody, me] = await Promise.all([
      apiJson("/api/rto-reports/readiness"),
      apiJson("/api/rto-reports/batches?limit=300"),
      apiJson("/api/me"),
    ]);
    state.currentUser = me.user ?? null;
    state.csrfToken = me.csrfToken ?? null;
    state.batches = batchesBody.batches ?? [];
    state.readiness = readiness;
    renderReadiness();
    if (location.hash === "#my-rtos" && state.scope !== "monitored") selectRtoScope("monitored");
    else selectCadence(state.cadence);
  } catch (error) {
    renderError(error.message);
  }
}

function renderReadiness() {
  document.body.classList.remove("rto-reports-source-error");
  for (const tab of document.querySelectorAll(".rto-report-tab")) {
    tab.disabled = false;
    tab.removeAttribute("aria-disabled");
  }

  // Keep the heading tied to the latest collection, not the selected report.
  const readiness = state.readiness;
  const run = readiness?.run;
  const lastFetched = document.querySelector("#rtoReportLastFetched");
  const coverage = document.querySelector("#rtoReportFetchCoverage");
  const observedAt = Math.max(...(readiness?.currentCycleEvidence ?? [])
    .map((entry) => Date.parse(entry.observedAt)).filter(Number.isFinite));
  const completedAt = Date.parse(run?.completedAt);
  const fetchTime = Number.isFinite(observedAt) ? observedAt
    : readiness?.completeRtos > 0 ? completedAt : NaN;
  if (Number.isFinite(fetchTime)) {
    const date = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" }).format(fetchTime);
    lastFetched.textContent = `Last fetched: ${date}`;
  } else {
    lastFetched.textContent = run?.snapshotDate
      ? `Latest snapshot: ${longDate(run.snapshotDate)}`
      : "No fetch recorded yet";
  }

  const source = VahanRtoReadiness.summarize(readiness);
  const meter = document.querySelector("#rtoReportCoverageMeter");
  const note = document.querySelector("#rtoReportCoverageNote");
  coverage.hidden = !source.hasCoverage;
  coverage.textContent = source.hasCoverage ? `${fmt(source.complete)} of ${fmt(source.expected)} RTOs complete` : "";
  meter.hidden = !source.hasCoverage;
  if (source.hasCoverage) {
    meter.max = source.expected;
    meter.value = source.complete;
    meter.dataset.status = source.status;
    meter.setAttribute("aria-valuetext", coverage.textContent);
  }
  note.hidden = !source.note;
  note.textContent = source.note;
  note.dataset.status = source.status;
  VahanRtoReadiness.setupReview?.(readiness);
}

function activeEvidenceReadiness() {
  return state.evidenceReadiness ?? state.readiness;
}

function activateEvidence(readiness) {
  state.evidenceReadiness = readiness;
  state.currentEvidenceMode = true;
  state.batch = null;
  state.reports = readiness.currentCycleEvidence ?? [];
  state.report = orderedRtoReports()[0] ?? null;
  batchDateButton.disabled = false;
  setPeriodDate(readiness.run?.snapshotDate);
  statusFilter.disabled = true;
  statusFilter.value = "";
  if (periodLabel) periodLabel.textContent = "Snapshot date";
  if (periodHelp) periodHelp.textContent = "Saved month-to-date figures, not a full Daily registration report.";
  updatePeriodStatus(null);
  renderBatch();
  renderReportList();
  renderCurrentEvidenceDetail(state.report);
}

function selectCadence(cadence) {
  state.cadence = cadence;
  state.evidenceReadiness = null;
  if (state.readiness) renderReadiness();
  ++state.requestId;
  ++state.detailRequestId;
  for (const tab of document.querySelectorAll(".rto-report-tab")) {
    const active = tab.dataset.cadence === cadence;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", String(active));
  }
  if (state.scope === "monitored") {
    loadSelectedRtoReports();
    return;
  }
  updatePeriodSourceControl();
  if (periodHelp) periodHelp.hidden = true;
  const matching = batchesForCadence(cadence);
  renderPeriodPicker(matching);
  const currentEvidence = cadence === "daily" ? (state.readiness?.currentCycleEvidence ?? []) : [];
  if (currentEvidence.length) {
    activateEvidence(state.readiness);
    return;
  }
  state.currentEvidenceMode = false;
  statusFilter.disabled = false;
  if (periodLabel) periodLabel.textContent = "Report period";
  if (periodHelp) periodHelp.textContent = "Select a generated report period.";
  if (!matching.length) {
    state.batch = null;
    state.reports = [];
    state.report = null;
    setPeriodInputDate(null);
    updatePeriodStatus(null);
    renderBatch();
    renderReportList();
    renderEmptyDetail(
      state.batches.length ? `No ${cadence} reports yet` : "No reports generated yet",
      state.batches.length
        ? `Choose another cadence to view an available batch.`
        : "Daily reports appear after all six EV/ICE and 2W/3W/4W monthly-registration observations are stored for every frozen RTO. Missing or incompatible comparisons remain unavailable rather than becoming zero.",
    );
    return;
  }
  const preferred =
    matching.find((batch) => batch.id === state.batch?.id) ??
    findBatchForDate(state.selectedDate, matching) ??
    matching[0];
  setPeriodInputDate(preferred);
  selectBatch(preferred.id);
}

async function selectBatch(batchId) {
  state.batch = state.batches.find((batch) => batch.id === Number(batchId)) ?? null;
  state.report = null;
  setPeriodInputDate(state.batch);
  updatePeriodStatus(state.batch);
  renderBatch();
  await loadReports();
}

async function loadReports() {
  if (state.scope === "monitored") {
    renderReportList();
    return;
  }
  if (state.currentEvidenceMode) {
    const q = searchInput.value.trim().toLowerCase();
    state.reports = (activeEvidenceReadiness()?.currentCycleEvidence ?? []).filter((entry) => !q || `${entry.state} ${entry.rto}`.toLowerCase().includes(q));
    renderReportList();
    const selected = state.reports.find((entry) => entry.rto === state.report?.rto && entry.state === state.report?.state) ?? orderedRtoReports()[0];
    state.report = selected ?? null;
    renderCurrentEvidenceDetail(state.report);
    return;
  }
  if (!state.batch) return;
  const requestId = ++state.requestId;
  const batchId = state.batch.id;
  ++state.detailRequestId;
  reportList.innerHTML = `<p class="result-empty">Loading ${escapeHtml(state.cadence)} reports.</p>`;
  const params = new URLSearchParams({ limit: "100" });
  const q = searchInput.value.trim();
  const status = statusFilter.value;
  if (q) params.set("q", q);
  if (status) params.set("status", status);
  try {
    const body = await apiJson(`/api/rto-reports/batches/${state.batch.id}/reports?${params}`);
    if (requestId !== state.requestId || batchId !== state.batch?.id) return;
    state.reports = body.reports ?? [];
    renderReportList();
    const stillSelected = state.reports.find((report) => report.id === state.report?.id);
    if (stillSelected) await selectReport(stillSelected.id);
    else if (state.reports.length) await selectReport(orderedRtoReports()[0].id);
    else renderEmptyDetail(
      "No reports match these filters",
      "Try a different RTO name or clear the status filter.",
    );
  } catch (error) {
    if (requestId !== state.requestId || batchId !== state.batch?.id) return;
    renderError(error.message);
  }
}

function renderBatch() {
  const strip = document.querySelector("#rtoReportBatchStrip");
  const download = document.querySelector("#rtoReportBatchCsv");
  // Current-cycle evidence is displayed in the normal list/detail workspace even
  // though it has not yet produced a generated Daily report batch.
  document.body.classList.toggle("rto-reports-no-batch", !state.batch && !state.currentEvidenceMode && state.scope !== "monitored");
  document.body.classList.toggle("rto-reports-current-evidence", state.currentEvidenceMode);
  document.body.classList.toggle("rto-reports-monitored-scope", state.scope === "monitored");
  renderMonitoredAccess();
  if (!state.batch) {
    strip.hidden = true;
    download.hidden = true;
    document.querySelector("#rtoReportListMeta").textContent = state.currentEvidenceMode ? "Current verified source evidence" : "No generated batch";
    return;
  }
  const ready = Math.max(0, state.batch.reportCount - state.batch.warningCount - state.batch.reviewCount);
  strip.hidden = false;
  document.querySelector("#rtoReportCoverageLabel").textContent = state.batch.isRegistrationPeriod ? "All days verified" : "Available";
  document.querySelector("#rtoReportGeneratedCount").textContent = `${fmt(state.batch.coverageCount)} / ${fmt(state.batch.cohortSize)}`;
  document.querySelector("#rtoReportReadyCount").textContent = fmt(ready);
  document.querySelector("#rtoReportWarningCount").textContent = fmt(state.batch.warningCount);
  document.querySelector("#rtoReportReviewCount").textContent = fmt(state.batch.reviewCount);
  document.querySelector("#rtoReportRevision").textContent = `r${state.batch.revision}`;
  document.querySelector("#rtoReportListMeta").textContent = `${periodOption(state.batch)} | ${statusLabel(state.batch.status)}`;
  download.href = `/api/rto-reports/batches/${state.batch.id}.csv`;
  download.hidden = false;
}

function batchesForCadence(cadence = state.cadence, allSources = false) {
  return state.batches
    .filter((batch) => batch.cadence === cadence && (cadence === "daily" || allSources
      || Boolean(batch.isRegistrationPeriod) === (periodSource.value === "registrations")))
    .sort((a, b) => String(b.periodEnd ?? "").localeCompare(String(a.periodEnd ?? "")));
}

function updatePeriodSourceControl() {
  const batches = batchesForCadence(state.cadence, true);
  const hasRegistrations = batches.some((batch) => batch.isRegistrationPeriod);
  const hasArchive = batches.some((batch) => !batch.isRegistrationPeriod);
  periodSource.closest("label").hidden = state.cadence === "daily" || !hasRegistrations || !hasArchive;
  periodSource.value = hasRegistrations && (state.periodSource === "registrations" || !hasArchive) ? "registrations" : "archive";
}

function renderPeriodPicker(batches) {
  batchDateButton.disabled = !batches.length
    && !(state.cadence === "daily" && state.readiness?.currentCycleEvidence?.length);
  setDateMessage();
}

function setPeriodDate(date = "", batch = null) {
  state.selectedDate = date;
  batchDateButton.dataset.date = date;
  document.querySelector("#rtoReportDateValue").textContent = batch && batch.cadence !== "daily"
    ? periodOption(batch) : date ? longDate(date) : "Choose date";
}

function setPeriodInputDate(batch) {
  setPeriodDate(batch?.periodEnd ?? batch?.sourceSnapshotDate ?? batch?.periodStart ?? "", batch);
  setDateMessage();
}

function setDateMessage(message = "") {
  const element = document.querySelector("#rtoReportDateMessage");
  element.textContent = message;
  element.hidden = !message;
}

function findBatchForDate(date, batches = batchesForCadence()) {
  if (!date) return null;
  return batches.find((batch) => {
    const start = batch.periodStart ?? batch.periodEnd;
    const end = batch.periodEnd ?? batch.periodStart;
    return start && end && date >= start && date <= end;
  }) ?? null;
}

function updatePeriodStatus(batch) {
  if (!periodStatus) return;
  periodStatus.hidden = state.currentEvidenceMode;
  periodStatus.className = `status-pill ${batch ? statusClass(batch.status) : ""}`;
  periodStatus.textContent = batch ? statusLabel(batch.status) : "No report";
  if (batch && batch.cadence !== "daily" && periodHelp) {
    periodHelp.hidden = false;
    periodHelp.textContent = batch.isRegistrationPeriod
      ? "Choose a report date to change periods."
      : "Archived active-stock report. Choose a report date to change periods.";
  }
}

function shiftCalendarMonth(month, step) {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + step);
  return date.toISOString().slice(0, 7);
}

function calendarDateBounds() {
  const dates = batchesForCadence().flatMap((batch) => [batch.periodStart, batch.periodEnd].filter(Boolean));
  if (state.cadence === "daily" && state.readiness?.run?.snapshotDate) dates.push(state.readiness.run.snapshotDate);
  dates.sort();
  return { earliest: state.cadence === "daily" ? "1900-01-01" : dates[0], latest: dates.at(-1) };
}

function renderCalendar() {
  const first = new Date(`${calendarMonth}-01T00:00:00Z`);
  const blank = (first.getUTCDay() + 6) % 7;
  const end = new Date(`${shiftCalendarMonth(calendarMonth, 1)}-01T00:00:00Z`);
  end.setUTCDate(0);
  const { earliest, latest } = calendarDateBounds();
  const daily = state.cadence === "daily";
  const batches = batchesForCadence();
  document.querySelector("#rtoReportCalendarMonth").textContent = new Intl.DateTimeFormat("en-IN", {
    month: "long", year: "numeric", timeZone: "UTC",
  }).format(first);
  calendar.querySelector('[data-calendar-month="-1"]').disabled = calendarMonth <= earliest?.slice(0, 7);
  calendar.querySelector('[data-calendar-month="1"]').disabled = calendarMonth >= latest?.slice(0, 7);
  document.querySelector("#rtoReportCalendarHelp").textContent = daily
    ? "Choose a date to see whether a Daily report or saved evidence is available."
    : `Choose a day in an available ${state.cadence === "weekly" ? "week" : "month"}.`;
  calendarDays.replaceChildren(...Array.from({ length: blank }, () => document.createElement("span")));
  for (let day = 1; day <= end.getUTCDate(); day++) {
    const date = `${calendarMonth}-${String(day).padStart(2, "0")}`;
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.calendarDate = date;
    button.textContent = day;
    button.setAttribute("aria-label", longDate(date));
    if (date === state.selectedDate) button.setAttribute("aria-current", "date");
    button.disabled = date < earliest || date > latest || (!daily && !findBatchForDate(date, batches));
    calendarDays.append(button);
  }
}

function openDatePicker() {
  if (batchDateButton.disabled || calendar.open) return;
  const date = state.selectedDate || calendarDateBounds().latest;
  if (!date) return;
  calendarMonth = date.slice(0, 7);
  renderCalendar();
  calendar.showModal();
  (calendarDays.querySelector('[aria-current="date"]:not(:disabled)') ?? calendarDays.querySelector("button:not(:disabled)"))?.focus();
}

function registrationSortActive() {
  if (state.scope !== "fixed") return false;
  if (state.cadence === "daily") return state.currentEvidenceMode || state.batch?.cadence === "daily";
  return state.batch?.cadence === state.cadence && state.batch.isRegistrationPeriod === true;
}

function registrationShareMetrics(ev, ice) {
  if (!Number.isSafeInteger(ev) || !Number.isSafeInteger(ice) || ev < 0 || ice < 0 || !Number.isSafeInteger(ev + ice)) {
    return { ev: null, total: null, share: null };
  }
  const total = ev + ice;
  return { ev, total, share: total > 0 ? ev / total * 100 : null };
}

function registrationSortMetrics(report) {
  if (state.currentEvidenceMode) {
    const daily = report.daily;
    if (daily?.status !== "available" || daily.total !== daily.ev + daily.ice) return registrationShareMetrics();
    return registrationShareMetrics(daily.ev, daily.ice);
  }
  if (state.cadence === "weekly") {
    const coverage = report.source?.coverage;
    if (!coverage || coverage.expectedDays !== 7 || coverage.verifiedDays !== 7) return registrationShareMetrics();
  }
  if(state.cadence==="monthly"){
    const source=report.source??{},coverage=source.coverage;
    const from=state.batch?.periodStart,to=state.batch?.periodEnd;
    const days=(Date.parse(to)-Date.parse(from))/86400000+1;
    const checked=Date.parse(source.fullMonthObservedAt);
    const sourceMonth=Number.isFinite(checked)?new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit"}).format(new Date(checked)):null;
    const official=source.fullMonthSource==="official_vahan"&&["full_receipts","saved_scope_summaries"].includes(source.fullMonthReceiptKind)&&sourceMonth!==null&&sourceMonth>String(to??"").slice(0,7);
    const dailyRollup=source.fullMonthSource!=="official_vahan"&&coverage&&[28,29,30,31].includes(days)&&coverage.expectedDays===days&&coverage.verifiedDays===days;
    if(!official&&!dailyRollup)return registrationShareMetrics();
  }
  return registrationShareMetrics(report.periodEv, report.periodIce);
}

function orderedRtoReports() {
  if (!registrationSortActive()) return state.reports;
  const field = state.sortMetric;
  return [...state.reports].sort((a, b) => {
    const av = registrationSortMetrics(a);
    const bv = registrationSortMetrics(b);
    return (bv[field] ?? -1) - (av[field] ?? -1)
      || ((bv.total ?? -1) - (av.total ?? -1))
      || (a.selectionRank ?? 0) - (b.selectionRank ?? 0)
      || a.state.localeCompare(b.state) || a.rto.localeCompare(b.rto);
  });
}

function registrationSortRank(report, index, fallback = "--") {
  if (registrationSortActive() && state.sortMetric === "share" && registrationSortMetrics(report).share !== null) {
    return `<span class="rto-report-rank" title="EV-share position in the shown list">#${index + 1}</span>`;
  }
  return `<span class="rto-report-rank">${escapeHtml(fallback)}</span>`;
}

function renderReportList() {
  registrationSort.hidden = !registrationSortActive();
  if (state.scope === "monitored") {
    document.querySelector("#rtoReportListTitle").textContent = "My selected RTOs";
    const q = searchInput.value.trim().toLowerCase();
    const reports = state.monitoredReports.filter((entry) => !q || `${entry.state} ${entry.rto}`.toLowerCase().includes(q));
    document.querySelector("#rtoReportListMeta").textContent = `${fmt(reports.length)} shown | ${state.cadence} reports`;
    if (!state.currentUser) {
      reportList.innerHTML = '<p class="result-empty">Sign in to view reports for your selected RTOs.</p>';
      return;
    }
    reportList.innerHTML = reports.map((entry) => {
      const selected = entry.reportId && entry.reportId === state.monitoredReport?.id;
      const period = entry.periodEnd ? `${entry.periodEnd} · ${entry.summary ?? ""}` : "Awaiting the next scheduled collection";
      const supporting = entry.fixed ? "In the fixed 100" : period;
      const status = entry.fixed ? "Fixed 100" : entry.status === "ready" ? "Ready" : entry.status === "needs_review" ? "Review" : "Awaiting";
      return `<div class="rto-selected-rto-row"><button type="button" class="rto-report-list-item${selected ? " active" : ""}" ${entry.reportId && !entry.fixed ? `data-monitored-report="${entry.reportId}"` : "disabled"}>
        <span class="rto-report-rank">${entry.fixed ? "100" : "•"}</span>
        <span class="rto-report-list-copy"><strong>${escapeHtml(entry.rto)}</strong><small>${escapeHtml(entry.state)} | ${escapeHtml(supporting)}</small></span>
        <span class="rto-report-list-status ${status === "Ready" ? "status-ready" : status === "Review" ? "status-needs-review" : ""}">${status}</span>
      </button><button type="button" class="rto-selected-rto-remove" data-monitored-remove="${entry.pinId}" aria-label="Remove ${escapeHtml(entry.rto)} from My selected RTOs">Remove</button></div>`;
    }).join("") || `<p class="result-empty">${state.monitoredReports.length ? "No selected RTOs match this search." : "No RTOs selected yet. Add an RTO above."}</p>`;
    for (const button of reportList.querySelectorAll("[data-monitored-report]")) {
      button.addEventListener("click", () => selectMonitoredReport(Number(button.dataset.monitoredReport)));
    }
    for (const button of reportList.querySelectorAll("[data-monitored-remove]")) {
      button.addEventListener("click", async () => {
        button.disabled = true;
        try {
          await apiJson(`/api/rto-daily/pins/${button.dataset.monitoredRemove}`, { method: "DELETE" });
          showMonitoredMessage("RTO removed from My selected RTOs.");
          await loadSelectedRtoReports();
        } catch (error) {
          showMonitoredMessage(error.message);
          button.disabled = false;
        }
      });
    }
    return;
  }
  if (state.currentEvidenceMode) {
    document.querySelector("#rtoReportListTitle").textContent = "Current RTO evidence";
    document.querySelector("#rtoReportListMeta").textContent = `${fmt(state.reports.length)} shown | month-to-date source evidence`;
    reportList.innerHTML = orderedRtoReports().map((entry, index) => `
      <button type="button" class="rto-report-list-item${entry.rto === state.report?.rto && entry.state === state.report?.state ? " active" : ""}" data-current-rto="${escapeHtml(entry.rto)}" data-current-state="${escapeHtml(entry.state)}">
        ${registrationSortRank(entry, index, `${fmt(entry.verifiedScopes)}/6`)}
        <span class="rto-report-list-copy"><strong>${escapeHtml(entry.rto)}</strong><small>${escapeHtml(entry.state)} | ${escapeHtml(reportEvLabel(entry))} | MTD ${fmt(entry.totalMonthToDate)}</small></span>
        <span class="rto-report-list-status ${entry.verifiedScopes === 6 ? "status-ready" : "status-needs-review"}">${entry.verifiedScopes === 6 ? "Verified" : "Partial"}</span>
      </button>
    `).join("") || `<p class="result-empty">No RTO evidence matches this search.</p>`;
    for (const button of reportList.querySelectorAll("[data-current-rto]")) {
      button.addEventListener("click", () => {
        state.report = state.reports.find((entry) => entry.rto === button.dataset.currentRto && entry.state === button.dataset.currentState) ?? null;
        renderReportList();
        renderCurrentEvidenceDetail(state.report);
      });
    }
    return;
  }
  document.querySelector("#rtoReportListTitle").textContent = "Individual RTO reports";
  if (!state.batch) {
    reportList.innerHTML = `<p class="result-empty">No report batch has been generated yet.</p>`;
    return;
  }
  document.querySelector("#rtoReportListMeta").textContent = `${fmt(state.reports.length)} shown | ${periodOption(state.batch)}`;
  if (!state.reports.length) {
    reportList.innerHTML = `<p class="result-empty">No RTO reports match the current filters.</p>`;
    return;
  }
  reportList.innerHTML = orderedRtoReports().map((report, index) => `
    <button type="button" class="rto-report-list-item${report.id === state.report?.id ? " active" : ""}" data-report-id="${report.id}">
      ${registrationSortRank(report, index, !registrationSortActive() && report.cohortRank ? `#${report.cohortRank}` : "--")}
      <span class="rto-report-list-copy">
        <strong>${escapeHtml(report.rto)}</strong>
        <small>${escapeHtml(report.state)} | ${escapeHtml(reportEvLabel(report))}</small>
      </span>
      <span class="rto-report-list-status ${statusClass(report.status)}">${escapeHtml(shortStatus(report.status))}</span>
    </button>
  `).join("");
  for (const button of reportList.querySelectorAll("[data-report-id]")) {
    button.addEventListener("click", () => selectReport(Number(button.dataset.reportId)));
  }
}

async function selectReport(reportId) {
  const requestId = ++state.detailRequestId;
  const batchId = state.batch?.id;
  try {
    const { report } = await apiJson(`/api/rto-reports/${reportId}`);
    if (requestId !== state.detailRequestId || batchId !== state.batch?.id) return;
    const draftsBody = state.currentUser?.role === "admin" && report.factorContext?.status !== "disabled"
      ? await apiJson(`/api/admin/rto-factor-explanations?reportId=${encodeURIComponent(reportId)}&status=draft`).catch(() => null)
      : null;
    if (requestId !== state.detailRequestId || batchId !== state.batch?.id) return;
    state.report = report;
    state.draftExplanations = draftsBody?.explanations ?? [];
    renderReportList();
    renderReportDetail(state.report);
  } catch (error) {
    if (requestId !== state.detailRequestId || batchId !== state.batch?.id) return;
    renderError(error.message);
  }
}

function dailyReportEvidence(report) {
  const payload = report.payload ?? {};
  const daily = payload.dailyRegistration ?? report.dailyRegistration ?? {};
  const totals = payload.metrics?.sourceMonthToDate ?? daily.sourceMonthToDate ?? {};
  const status = daily.baselineEligible === true ? daily.status : "unavailable";
  const ev = daily.evRegistrations?.value ?? daily.todayBreakdown?.ev;
  const ice = daily.iceRegistrations?.value ?? daily.todayBreakdown?.ice;
  return {
    ...report,
    reportApiBase: report.monitored ? `/api/rto-reports/monitored/${report.id}` : `/api/rto-reports/${report.id}`,
    evidenceDate: payload.period?.end ?? report.periodEnd ?? daily.date,
    verifiedScopes: payload.quality?.currentCoverage === true ? 6 : (daily.sourceScopes ?? []).length,
    observedAt: payload.source?.collectedTo,
    evMonthToDate: totals.ev ?? null, iceMonthToDate: totals.ice ?? null,
    totalMonthToDate: totals.total ?? null,
    scopes: daily.sourceScopes ?? [],
    trend: payload.trend ?? [],
    daily: { status, ev, ice, total: daily.todayBreakdown?.total ?? ([ev, ice].every(Number.isFinite) ? ev + ice : null), reason: daily.reason },
  };
}

function renderReportDetail(report) {
  if ((report.payload?.cadence ?? report.cadence) === "daily") {
    renderCurrentEvidenceDetail(dailyReportEvidence(report));
    return;
  }
  if (report.payload?.coverage) {
    renderPeriodRegistrationDetail(report);
    return;
  }
  const payload = report.payload ?? {};
  const metrics = payload.metrics ?? {};
  const isDaily = payload.cadence === "daily";
  const isMonitored = report.monitored === true;
  const isRegistrationTrend = isDaily || isMonitored;
  const daily = payload.dailyRegistration;
  const categories = payload.categories ?? [];
  const oems = payload.oems ?? [];
  const selectedOemRows = oemRowsForCategory(oems, state.oemCategory, isDaily);
  const warnings = payload.quality?.warnings ?? [];
  const explanations = report.explanations ?? [];
  const reportApiBase = isMonitored ? `/api/rto-reports/monitored/${report.id}` : `/api/rto-reports/${report.id}`;
  reportDetail.innerHTML = `
    <header class="rto-report-detail-head">
      <div>
        <span class="panel-kicker">${escapeHtml(report.state)} | ${escapeHtml(payload.period?.label ?? "")}</span>
        <h2>${escapeHtml(report.rto)}</h2>
        <p>${escapeHtml(report.summary)}</p>
      </div>
      <div class="rto-report-detail-actions">
        <span class="status-pill ${statusClass(report.status)}">${escapeHtml(statusLabel(report.status))}</span>
        <a class="secondary-action" href="${reportApiBase}/csv">CSV</a>
        <a class="secondary-action" href="${reportApiBase}/pdf">PDF</a>
      </div>
    </header>

    <section class="rto-report-evidence rto-annual-oem" id="rtoTopMakers"></section>

    ${isDaily && report.insightSummary ? `<section class="rto-report-insight" aria-label="What changed today"><span class="panel-kicker">Daily insight</span><h3>What changed today?</h3><p>${escapeHtml(report.insightSummary.text)}</p><small>${report.insightSummary.source === "groq" ? "AI-assisted wording from verified VAHAN figures" : "Summary from verified VAHAN figures"}</small></section>` : ""}

    <section class="rto-report-metrics" aria-label="Headline metrics">
      ${isDaily
        ? `${dailyMetricBlock("Previous-day registrations", daily?.previousDayRegistrations)}
           ${dailyMetricBlock("Today's EV registrations", daily?.evRegistrations)}
           ${dailyMetricBlock("Today's ICE registrations", daily?.iceRegistrations)}
           ${dailyMetricBlock("Today's EV share", daily?.evShare, "percent")}
           ${dailyMetricBlock("Today's rank", daily?.rank, "rank")}`
        : isMonitored
          ? `${metricBlock("EV registrations", metrics.period?.ev, "For the selected report period")}
             ${metricBlock("ICE registrations", metrics.period?.ice, "For the selected report period")}
             ${metricBlock("Total registrations", metrics.period?.total, "Unavailable when source coverage is incomplete")}`
          : `${metricBlock("Active EV stock", metrics.stock?.ev, `Net stock change: ${signed(metrics.period?.ev)}`)}
           ${metricBlock("Active ICE stock", metrics.stock?.ice, `Net stock change: ${signed(metrics.period?.ice)}`)}
           ${metricBlock("EV stock share", percent(metrics.stock?.evShare), "Share of the selected stock categories")}
           ${metricBlock("EV stock rank", payload.rto?.cohortRank ? `#${payload.rto.cohortRank}` : "N/A", payload.rto?.previousRank ? `Previous #${payload.rto.previousRank}` : "No prior rank")}`}
    </section>
    <p class="rto-report-quality">${escapeHtml(isDaily
      ? (daily?.reason ?? "Daily values are calculated from consecutive, compatible Public Dashboard monthly-registration observations.")
      : isMonitored
        ? (payload.source?.limitation ?? "Registrations are based on saved evidence for this selected RTO.")
      : (payload.source?.limitation ?? "Active-stock observations are not daily registration counts. Unchanged stock does not establish source freshness."))}</p>

    ${isDaily ? `
      <section class="rto-report-evidence">
        <div class="rto-report-section-head">
          <div><h3>Source month-to-date registrations</h3><span>Accepted Public Dashboard totals for ${escapeHtml(payload.source?.targetMonth ?? payload.period?.end?.slice(0, 7) ?? "the target month")}; these are source observations, not Daily values</span></div>
        </div>
        <div class="rto-report-metrics">
          ${metricBlock("EV month to date", metrics.sourceMonthToDate?.ev, "Public Dashboard monthly-registration observation")}
          ${metricBlock("ICE month to date", metrics.sourceMonthToDate?.ice, "Public Dashboard monthly-registration observation")}
          ${metricBlock("Combined month to date", metrics.sourceMonthToDate?.total, "EV + ICE across 2W, 3W and 4W")}
        </div>
      </section>
    ` : ""}

    ${warnings.length ? `
      <section class="rto-report-quality">
        <div class="rto-report-section-head"><h3>Data quality</h3></div>
        <ul>${warnings.map((warning) => `<li>${escapeHtml(warning)}</li>`).join("")}</ul>
      </section>
    ` : ""}

    ${renderFactorContextAvailability(report.factorContext)}
    ${renderApprovedExplanations(explanations)}
    ${state.currentUser?.role === "admin" ? renderDraftExplanations(state.draftExplanations) : ""}

    <section class="rto-report-evidence">
      <div class="rto-report-section-head">
        <div><h3>${isRegistrationTrend ? "Registrations during the report period" : "Observed active stock"}</h3><span>${isRegistrationTrend ? "Verified daily registrations for each calendar day (IST)" : "EV and ICE snapshot totals; gaps mean no verified observation"}</span></div>
      </div>
      <div class="rto-report-trend">${trendSvg(payload.trend ?? [], isRegistrationTrend)}</div>
    </section>

    ${isDaily ? `<section class="rto-report-evidence">
      <div class="rto-report-section-head">
        <div><h3>Vehicle categories</h3><span>Daily registration contribution from compatible month-to-date observations</span></div>
      </div>
      <div class="rto-report-category-bars">${categoryBars(categories, true)}</div>
    </section>` : isMonitored ? "" : `<section class="rto-report-evidence">
      <div class="rto-report-section-head">
        <div><h3>Vehicle categories</h3><span>${isDaily ? "Daily registration contribution" : "2W, 3W, and 4W stock contribution"}</span></div>
      </div>
      <div class="rto-report-category-bars">${categoryBars(categories, isDaily)}</div>
    </section>

    <section class="rto-report-evidence">
      <div class="rto-report-section-head">
        <div><h3>OEM stock</h3><span>Source top five per fuel and category. N/A means not reported, not zero.</span></div>
        <div class="rto-report-oem-category-filter" role="group" aria-label="OEM vehicle category">
          ${OEM_CATEGORIES.map((category) => `<button type="button" class="${state.oemCategory === category ? "active" : ""}" data-oem-category="${category}" aria-pressed="${state.oemCategory === category}">${category} OEMs</button>`).join("")}
        </div>
      </div>
      <div class="rto-report-table-wrap" role="region" aria-label="Manufacturer stock evidence table" tabindex="0">
        <table class="rto-report-table">
          <thead><tr><th>OEM</th><th>EV stock</th><th>ICE stock</th><th>Reported stock</th><th>Previous stock</th><th>Net change</th></tr></thead>
          <tbody>${selectedOemRows.length ? selectedOemRows.map((row) => `
            <tr>
              <td>${escapeHtml(row.oem)}</td>
              <td>${fmt(row.stock?.ev)}</td>
              <td>${fmt(row.stock?.ice)}</td>
              <td>${fmt(row.stock?.total)}</td>
              <td>${fmt(row.previousPeriod?.total)}</td>
              <td class="${movementClass(row.change?.total?.absolute)}">${signed(row.change?.total?.absolute)}</td>
            </tr>
          `).join("") : `<tr><td colspan="6" class="result-empty">No OEM observation is available for ${escapeHtml(state.oemCategory)} in this period.</td></tr>`}</tbody>
        </table>
      </div>
    </section>`}

    <footer class="rto-report-source">
      ${isDaily ? `<span>Report date: ${escapeHtml(daily?.date ?? payload.period?.end)} · Asia/Kolkata</span><span>${escapeHtml(payload.source?.freshnessReason ?? "Upstream freshness is unverified.")}</span>` : ""}
      <span>Totals: ${escapeHtml(payload.source?.totalsTable ?? "Unavailable")}</span>
      <span>OEMs: ${escapeHtml(payload.source?.oemTable ?? "Unavailable under the current source contract")}</span>
      <span>${isMonitored ? "Personal selection · outside the fixed 100-RTO ranking" : `Cohort ${escapeHtml(report.cohortHash?.slice(0, 10) ?? "unknown")}`} | revision ${fmt(report.revision)}</span>
    </footer>
  `;
  mountDailyOemPanel(report, report.payload?.period?.end ?? report.periodEnd, report.dailyOem);
  for (const button of reportDetail.querySelectorAll("[data-oem-category]")) {
    button.addEventListener("click", () => {
      state.oemCategory = button.dataset.oemCategory;
      renderReportDetail(state.report);
    });
  }
  for (const button of reportDetail.querySelectorAll("[data-factor-review]")) {
    button.addEventListener("click", () => reviewExplanation({
      explanationId: Number(button.dataset.explanationId),
      decision: button.dataset.factorReview,
    }));
  }
}

function renderPeriodRegistrationDetail(report) {
  const { period, quality, cadence } = report.payload;
  const evidence=prepareRtoPeriodEvidence(report.payload);
  if(!evidence){renderEmptyDetail("Registration evidence unavailable","The saved report does not provide a valid complete calendar period.");return;}
  const {complete,official,values,rows,verifiedDays,expectedDays,declaredMatches}=evidence;
  const label=official||complete?"":"Verified days only";
  const totalSource=official?"Source: VAHAN monthly total":verifiedDays?"Source: Verified VAHAN daily records":"Source: Daily evidence unavailable";
  const observedAt=report.payload.source?.fullMonthObservedAt,kind=report.payload.source?.fullMonthReceiptKind;
  const checked=official&&Number.isFinite(Date.parse(observedAt))?new Intl.DateTimeFormat("en-IN",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Kolkata"}).format(new Date(observedAt)):null;
  const sourceDetails=official?`Full-month VAHAN Public Dashboard total for active two-, three- and four-wheelers. Six ${kind==="full_receipts"?"source receipts":"saved source-scope summaries"} reconcile. ${checked?`Checked ${checked} (IST). `:""}Daily coverage is shown separately below.`
    :complete?"Sum of the verified daily records for the full period.":"Subtotal from verified days only. Missing days are not counted as zero.";
  const periodShare=official||complete?registrationShareMetrics(values.ev,values.ice).share:null;
  const apiBase=report.monitored?"/api/rto-reports/monitored":"/api/rto-reports";
  const warnings=Array.isArray(quality?.warnings)?quality.warnings.filter(value=>typeof value==="string"):[];
  if(!declaredMatches)warnings.push("Saved daily coverage or subtotal does not reconcile. Only verified matching daily rows are shown.");
  if(report.payload.source?.fullMonthSource==="official_vahan"&&!official)warnings.push("The previous official monthly total lacks reconciled source-receipt evidence and is withheld.");
  const summary=official?`${fmt(values.total)} full-month registrations reconciled from six saved VAHAN source scopes. ${verifiedDays} of ${expectedDays} Daily days verified.`:complete?`${fmt(values.total)} registrations across all ${expectedDays} verified days.`:
    values.total!==null?`${fmt(values.total)} registrations across ${verifiedDays} of ${expectedDays} verified days.`:`No verified registration subtotal for this saved period.`;
  const offset=(new Date(rows[0].date+"T00:00:00Z").getUTCDay()+6)%7;
  const displayStatus=!official&&!complete&&(!declaredMatches||verifiedDays===0)?"needs_review":report.status;
  reportDetail.innerHTML=`
    <header class="rto-report-detail-head">
      <div><span class="panel-kicker">${escapeHtml(report.state)} | ${escapeHtml(period.label)}</span>
        <h2>${escapeHtml(report.rto)}</h2><p>${escapeHtml(summary)}</p></div>
      <div class="rto-report-detail-actions">
        <span class="status-pill ${statusClass(displayStatus)}">${escapeHtml(statusLabel(displayStatus))}</span>
        <a class="secondary-action" href="${apiBase}/${report.id}/csv">CSV</a>
        <a class="secondary-action" href="${apiBase}/${report.id}/pdf">PDF</a>
      </div>
    </header>
    <section class="rto-report-metrics" aria-label="Headline metrics">
      ${metricBlock(official||complete?"Total registrations":"Registration subtotal",values.total,totalSource,sourceDetails)}
      ${metricBlock("EV registrations",values.ev,label)}
      ${metricBlock("ICE registrations",values.ice,label)}
      ${metricBlock(cadence==="monthly"?"Full-month EV share":"Full-week EV share",periodShare===null?"Unavailable":`${periodShare.toFixed(2)}%`,"Active 2W, 3W and 4W")}
    </section>
    ${warnings.map(warning=>`<p class="rto-report-quality">${escapeHtml(warning)}</p>`).join("")}
    ${cadence==="monthly"?renderMonthlyEvChange(official&&validMonthlyEvChange(report.payload.evCategoryChange,values.ev,period.end.slice(0,7))?report.payload.evCategoryChange:null):""}
    <section class="rto-report-evidence">
      <div class="rto-report-section-head"><div><h3>${escapeHtml(cadence==="weekly"?"Weekly registrations":"Monthly registrations")}</h3>
      <span>${fmt(verifiedDays)} of ${fmt(expectedDays)} days verified · Calendar dates in IST</span></div></div>
      <div class="rto-evidence-calendar">
        <h4>Daily evidence calendar</h4>
        <p>Select a day to inspect its exact saved row. Grey days have no verified Daily evidence.</p>
        <div class="rto-evidence-calendar-grid" role="group" aria-label="Daily evidence by date">
          ${["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].map(day=>`<span class="rto-evidence-weekday" aria-hidden="true">${day}</span>`).join("")}
          ${Array.from({length:offset},()=>`<span aria-hidden="true"></span>`).join("")}
          ${rows.map(row=>`<button type="button" class="rto-evidence-day ${row.status}" data-period-day="${row.date}" aria-label="${escapeHtml(longDate(row.date)+": "+(row.status==="unavailable"?"Unavailable":row.status==="correction"?"Source correction "+signed(row.total):fmt(row.total)+" verified registrations"))}"><span>${Number(row.date.slice(-2))}</span><strong>${row.total===null?"—":escapeHtml(fmt(row.total))}</strong></button>`).join("")}
        </div>
        <div class="rto-evidence-calendar-legend"><span>Verified</span><span>Source correction</span><span>Unavailable</span></div>
      </div>
      ${verifiedDays?`<details class="rto-period-trend"><summary>View Daily registration trend</summary><div class="rto-report-trend">${trendSvg(rows,true)}</div></details>`:""}
      <div class="rto-report-table-wrap" role="region" aria-label="Daily registration evidence table" tabindex="0"><table class="rto-report-table">
        <thead><tr><th>Date</th><th>EV</th><th>ICE</th><th>Total</th><th>Evidence</th></tr></thead>
        <tbody>${rows.map(point=>`<tr tabindex="-1" data-period-row="${point.date}"><th scope="row">${escapeHtml(longDate(point.date))}</th>
          <td>${fmt(point.ev)}</td><td>${fmt(point.ice)}</td><td>${fmt(point.total)}</td>
          <td>${escapeHtml(point.reason)}</td>
        </tr>`).join("")}</tbody>
      </table></div>
    </section>`;
  for(const button of reportDetail.querySelectorAll("[data-period-day]"))button.addEventListener("click",()=>{
    const row=reportDetail.querySelector(`[data-period-row="${button.dataset.periodDay}"]`);
    if(!row)return;
    for(const old of reportDetail.querySelectorAll(".rto-period-day-selected"))old.classList.remove("rto-period-day-selected");
    row.classList.add("rto-period-day-selected");row.focus();row.scrollIntoView({block:"nearest"});
  });
  for(const button of reportDetail.querySelectorAll("[data-trend-focus]")){
    bindTrendKeyboard(button);
    button.addEventListener("click",()=>{
    const focus=button.dataset.trendFocus||null;
    state.trendFocus=state.trendFocus===focus?null:focus;
    renderPeriodRegistrationDetail(report);
    const details=reportDetail.querySelector(".rto-period-trend");if(details)details.open=true;
    reportDetail.querySelector(`button[data-trend-focus="${focus??""}"]`)?.focus();
    });
  }
}

function bindTrendKeyboard(control){
  if(control.tagName.toLowerCase()==="button")return;
  control.addEventListener("keydown",event=>{
    if(event.key!=="Enter"&&event.key!==" ")return;
    event.preventDefault();control.dispatchEvent(new MouseEvent("click",{bubbles:true}));
  });
}

function renderMonthlyEvChange(change) {
  return `<section class="rto-report-evidence">
    <div class="rto-report-section-head"><h3>What drove the EV change?</h3></div>
    ${change ? `<p>EV registrations by vehicle category versus ${escapeHtml(change.priorMonth)}.</p>
      <div class="rto-report-table-wrap" role="region" aria-label="Monthly EV contribution evidence table" tabindex="0"><table class="rto-report-table">
        <thead><tr><th>Vehicle type</th><th>Previous month</th><th>This month</th><th>Change</th></tr></thead>
        <tbody>${change.categories.map((row) => `<tr><th scope="row">${escapeHtml(row.category)}</th>
          <td>${fmt(row.prior)}</td><td>${fmt(row.current)}</td><td>${signed(row.delta)}</td></tr>`).join("")}</tbody>
      </table></div>`
    : "<p>Available when both months have matching, verified VAHAN figures.</p>"}
  </section>`;
}

function renderFactorContextAvailability(context = {}) {
  if (context.status !== "unavailable") return "";
  return `
    <section class="rto-report-quality" aria-live="polite">
      <div class="rto-report-section-head"><h3>Possible-driver context unavailable</h3></div>
      <p>${escapeHtml(context.message ?? "Reviewed context is temporarily unavailable. Active-stock facts remain available.")}</p>
    </section>
  `;
}

function renderApprovedExplanations(explanations = []) {
  if (!explanations.length) return "";
  return `
    <section class="rto-report-evidence rto-factor-context">
      <div class="rto-report-section-head">
        <div><h3>Possible drivers behind the numbers</h3><span>Reviewed context; association is not proof of causation</span></div>
      </div>
      <div class="rto-factor-context-list">
        ${explanations.map((explanation) => factorExplanationCard(explanation)).join("")}
      </div>
    </section>
  `;
}

function renderDraftExplanations(explanations = []) {
  if (!explanations.length) return "";
  return `
    <section class="rto-report-evidence rto-factor-review">
      <div class="rto-report-section-head">
        <div><h3>Context drafts awaiting review</h3><span>Visible only to administrators</span></div>
      </div>
      ${explanations.map((explanation) => `
        <article class="rto-factor-draft">
          <strong>${escapeHtml(explanation.heading ?? explanation.headline ?? explanation.title ?? "Possible driver")}</strong>
          <span class="status-pill">${escapeHtml(factorStatus(explanation))}</span>
          <textarea data-factor-body="${explanation.id}" aria-label="Review explanation text">${escapeHtml(explanation.body ?? explanation.narrative ?? "")}</textarea>
          ${factorSourceList(explanation.citations ?? explanation.sources ?? explanation.documents ?? [])}
          <div class="rto-factor-review-actions">
            <button type="button" class="secondary-action" data-factor-review="approved" data-explanation-id="${explanation.id}">Approve</button>
            <button type="button" class="secondary-action" data-factor-review="needs_more_data" data-explanation-id="${explanation.id}">Needs more data</button>
            <button type="button" class="secondary-action danger-action" data-factor-review="rejected" data-explanation-id="${explanation.id}">Reject</button>
          </div>
        </article>
      `).join("")}
    </section>
  `;
}

function factorExplanationCard(explanation = {}) {
  const limitations = Array.isArray(explanation.limitations) ? explanation.limitations : [];
  return `
    <article class="rto-factor-card">
      <div class="rto-factor-card-head">
        <strong>${escapeHtml(explanation.finalHeading ?? explanation.heading ?? explanation.headline ?? explanation.title ?? "Possible driver")}</strong>
        <span class="status-pill status-ready">${escapeHtml(factorStatus(explanation))}</span>
      </div>
      <p>${escapeHtml(explanation.finalBody ?? explanation.body ?? explanation.narrative ?? explanation.summary ?? "")}</p>
      ${limitations.length ? `<p class="rto-factor-limit">${limitations.map((item) => escapeHtml(item)).join(" ")}</p>` : ""}
      ${factorSourceList(explanation.citations ?? explanation.sources ?? explanation.documents ?? [])}
    </article>
  `;
}

function factorSourceList(sources = []) {
  if (!sources.length) return "";
  return `<ul class="rto-factor-sources">${sources.map((source) => {
    const document = source.document ?? source;
    const href = safeHttpUrl(document.url ?? document.sourceUrl ?? document.canonicalUrl);
    const label =
      source.citationLabel ??
      document.title ??
      document.source?.publisher ??
      document.publisher ??
      `Source ${document.id ?? source.documentId ?? ""}`.trim();
    return href
      ? `<li><a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a></li>`
      : `<li>${escapeHtml(label)}</li>`;
  }).join("")}</ul>`;
}

async function reviewExplanation({ explanationId, decision }) {
  const textarea = reportDetail.querySelector(`[data-factor-body="${explanationId}"]`);
  const explanation = state.draftExplanations.find((entry) => Number(entry.id) === Number(explanationId));
  if (!explanation) return;
  const originalBody = String(explanation.body ?? explanation.narrative ?? "").trim();
  const editedBody = textarea?.value?.trim() || "";
  const changed = editedBody !== originalBody;
  const reviewDecision = decision === "approved" && changed ? "edited_and_approved" : decision;
  let note = "";
  if (["needs_more_data", "rejected"].includes(reviewDecision)) {
    note = window.prompt(
      reviewDecision === "rejected" ? "Why reject this explanation?" : "What data is missing?",
      "",
    )?.trim() ?? "";
    if (!note) {
      window.alert("Enter a reason to continue.");
      return;
    }
  }
  try {
    await apiJson(`/api/admin/rto-factor-explanations/${explanationId}/review`, {
      method: "POST",
      body: JSON.stringify({
        decision: reviewDecision,
        editedHeading: reviewDecision === "edited_and_approved"
          ? explanation.heading ?? explanation.headline ?? explanation.title ?? "Possible driver"
          : null,
        editedBody: reviewDecision === "edited_and_approved" ? editedBody : null,
        reason: note || null,
      }),
    });
    await selectReport(state.report.id);
  } catch (error) {
    window.alert(`Review failed: ${error.message || "Please try again."}`);
  }
}

function factorStatus(explanation = {}) {
  return String(
    explanation.validationStatus ??
    explanation.validationDecisionStatus ??
    explanation.decisionStatus ??
    explanation.evidenceStatus ??
    explanation.reviewStatus ??
    explanation.status ??
    "reviewed",
  )
    .replaceAll("_", " ");
}

function safeHttpUrl(value) {
  try {
    const url = new URL(String(value ?? ""), window.location.origin);
    return ["http:", "https:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

function metricBlock(label, value, comparison, sourceDetails) {
  const display = typeof value === "string" ? value : fmt(value);
  return `<article><span>${escapeHtml(label)}</span><strong>${escapeHtml(display)}</strong><small>${escapeHtml(comparison ?? "")}</small>
    ${sourceDetails ? `<details class="rto-report-total-source"><summary>View source details</summary><p>${escapeHtml(sourceDetails)}</p></details>` : ""}</article>`;
}

function sourceEvidenceMetricBlock(label, total, daily, comparison = "Current cycle") {
  const dailyValue = daily?.value;
  const verified = daily?.status === "available" || daily?.status === "correction";
  const isCorrection = Number(dailyValue) < 0;
  const arrow = isCorrection ? "↓" : "↑";
  const change = verified
    ? `<b class="rto-current-daily-change ${isCorrection ? "is-down" : "is-up"}" aria-label="${escapeHtml(`${arrow} ${signed(dailyValue)} verified Daily change`)}">${arrow} ${escapeHtml(signed(dailyValue))}</b>`
    : "";
  return `<article><span>${escapeHtml(label)}</span><strong>${escapeHtml(fmt(total))}${change}</strong><small>${escapeHtml(verified ? `${comparison} · verified Daily change` : comparison)}</small></article>`;
}

function dailyMetricBlock(label, field, format = "number") {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  if (field?.date !== today) label = label.replace("Today's ", "");
  const value = field?.value;
  const display = field?.status === "unavailable" || !Number.isFinite(value)
    ? "Unavailable"
    : format === "percent"
      ? percent(value)
      : format === "rank"
        ? `#${fmt(value)}`
        : signed(value);
  const stateText = field?.status === "correction" ? "Correction preserved" : field?.status === "available" ? "Verified comparison" : field?.reason;
  return metricBlock(label, display, `${field?.date ?? "Selected date"} (IST) · ${stateText ?? "Unavailable"}`);
}

function renderCurrentEvidenceDetail(entry) {
  if (!entry) return renderEmptyDetail("No current evidence matches this search", "Clear the RTO search to see the collected source evidence.");
  const evidenceReadiness = activeEvidenceReadiness();
  const complete = entry.verifiedScopes === 6;
  const daily = entry.daily ?? { status: "unavailable" };
  const dailyAvailable = daily.status === "available" || daily.status === "correction";
  const date = entry.evidenceDate ?? evidenceReadiness?.run?.snapshotDate ?? "Selected date";
  const fetchedAt = entry.observedAt && Number.isFinite(Date.parse(entry.observedAt))
    ? new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(entry.observedAt)) + " IST"
    : "Fetch time unavailable";
  const refreshNote = entry.refreshStatus === "failed"
    ? "Refresh failed; showing saved evidence."
    : ["queued", "retrying", "running"].includes(entry.refreshStatus) ? "Refresh in progress; showing saved evidence." : "";
  reportDetail.innerHTML = `
    <header class="rto-report-detail-head"><div><span class="panel-kicker">Source evidence · ${escapeHtml(date)}</span><h2>${escapeHtml(entry.rto)}</h2></div><span class="status-pill ${complete ? "status-ready" : "status-needs-review"}">${complete ? "Six scopes collected" : "Partial evidence"}</span></header>
    ${entry.summary ?? entry.payload?.summary ? `<p>${escapeHtml(entry.summary ?? entry.payload.summary)}</p>` : ""}
    ${entry.id ? `<div class="rto-report-detail-actions"><a class="secondary-action" href="${entry.reportApiBase}/csv">CSV</a><a class="secondary-action" href="${entry.reportApiBase}/pdf">PDF</a></div>` : ""}
    ${refreshNote ? `<p class="result-empty" role="status">${escapeHtml(refreshNote)}</p>` : ""}
    <section class="rto-report-metrics" aria-label="Month-to-date source totals">
      ${sourceEvidenceMetricBlock("EV registrations", entry.evMonthToDate, { value: daily.ev, status: daily.status })}
      ${sourceEvidenceMetricBlock("ICE registrations", entry.iceMonthToDate, { value: daily.ice, status: daily.status })}
      ${metricBlock("Total registrations", entry.totalMonthToDate, complete ? "Source: VAHAN month-to-date snapshot" : "Source: VAHAN snapshot · partial coverage",
        `${entry.state} · ${fmt(entry.verifiedScopes)}/6 verified monthly-registration scopes. Fetched: ${fetchedAt}. VAHAN refresh time unconfirmed.`)}
      ${metricBlock("Daily total", dailyAvailable ? signed(daily.total) : "Unavailable", dailyAvailable ? (daily.status === "correction" ? "Source correction · verified vs. previous day" : "Verified vs. previous day") : daily.reason ?? "Daily comparison unavailable")}
    </section>
    ${dailyAvailable ? "" : `<section class="rto-report-quality"><strong>Daily value unavailable</strong><p>${escapeHtml(daily.reason ?? "The matching source observations could not verify a Daily change.")}</p></section>`}
    <section class="rto-report-evidence rto-annual-oem" id="rtoTopMakers"></section>
    ${renderCurrentFuelDistribution(entry)}
    <section class="rto-report-evidence">
      <div class="rto-report-section-head"><div><h3>Registration trend</h3><span>${state.trendMode === "date" ? "Daily registration history" : "Current-cycle month-to-date registrations by vehicle category"}; click a line or legend item to focus it.</span></div><div class="rto-report-trend-toggle" role="radiogroup" aria-label="Trend grouping" data-mode="${state.trendMode}"><button type="button" role="radio" data-trend-mode="date" aria-checked="${state.trendMode === "date"}" tabindex="${state.trendMode === "date" ? "0" : "-1"}">Date</button><button type="button" role="radio" data-trend-mode="category" aria-checked="${state.trendMode === "category"}" tabindex="${state.trendMode === "category" ? "0" : "-1"}">Vehicle category</button></div></div>
      <div class="rto-report-trend">${trendSvg(currentEvidenceTrend(entry, state.trendMode), true,{categoryMode:state.trendMode==="category"})}</div>
    </section>
  `;
  if (entry.payload) {
    reportDetail.insertAdjacentHTML("beforeend", renderFactorContextAvailability(entry.factorContext) + renderApprovedExplanations(entry.explanations ?? []) + (state.currentUser?.role === "admin" ? renderDraftExplanations(state.draftExplanations) : ""));
    for (const button of reportDetail.querySelectorAll("[data-factor-review]")) button.addEventListener("click", () => reviewExplanation({ explanationId: Number(button.dataset.explanationId), decision: button.dataset.factorReview }));
  }
  mountDailyOemPanel(entry, date, entry.dailyOem);
  for (const button of reportDetail.querySelectorAll("[data-trend-focus]")) {
    bindTrendKeyboard(button);
    button.addEventListener("click", () => {
      const focus = button.dataset.trendFocus || null;
      state.trendFocus = state.trendFocus === focus ? null : focus;
      renderCurrentEvidenceDetail(entry);
      reportDetail.querySelector(`button[data-trend-focus="${focus??""}"]`)?.focus();
    });
  }
  for (const button of reportDetail.querySelectorAll("[data-trend-mode]")) {
    button.addEventListener("click", () => {
      state.trendMode = button.dataset.trendMode === "category" ? "category" : "date";
      state.trendFocus = null;
      renderCurrentEvidenceDetail(entry);
    });
    button.addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
      event.preventDefault();
      state.trendMode = state.trendMode === "date" ? "category" : "date";
      state.trendFocus = null;
      renderCurrentEvidenceDetail(entry);
      reportDetail.querySelector(`[data-trend-mode="${state.trendMode}"]`)?.focus();
    });
  }
}

function mountDailyOemPanel(entry, date, savedData) {
  if (!entry || !date) return;
  const params = { state: entry.state, rto: entry.rto, date };
  const key = JSON.stringify(params);
  const host = reportDetail.querySelector("#rtoTopMakers") ?? document.createElement("section");
  host.className = "rto-report-evidence rto-annual-oem rto-daily-oem";
  host.dataset.dailyKey = key;
  const footer = reportDetail.querySelector(".rto-report-source");
  if (!host.isConnected) { if (footer) footer.before(host); else reportDetail.append(host); }
  if (savedData?.date === date && savedData.state === entry.state && savedData.rto === entry.rto) {
    state.dailyOemCache.set(key, { data: savedData.baselineId ? savedData : { ...savedData, annualOem: entry.annualOem } });
  }
  const cached = state.dailyOemCache.get(key);
  renderDailyOemPanel(host, cached?.data, params);
  if (cached?.data && (cached.data.baselineId || cached.data.annualOem || cached.data.error)) return;
  const promise = cached?.promise ?? apiJson(`/api/rto-reports/oem-daily?${new URLSearchParams(params)}`)
    .then((data) => data.date === date && data.state === entry.state && data.rto === entry.rto
      ? data : { ...params, error: "The saved OEM response does not match this RTO and report date.", segments: [] })
    .then(async (data) => {
      if (data.baselineId || data.error) return data;
      const annualOem = entry.annualOem ?? await apiJson(`/api/rto-reports/oem-rankings?${new URLSearchParams(params)}`)
        .catch((error) => ({ ...params, error: error.message, segments: [] }));
      return { ...data, annualOem };
    })
    .catch((error) => ({ ...params, error: error.message, segments: [] }));
  state.dailyOemCache.set(key, { promise });
  promise.then((data) => {
    state.dailyOemCache.set(key, { data });
    if (host.isConnected && host.dataset.dailyKey === key) renderDailyOemPanel(host, data, params);
  });
}

function renderDailyOemPanel(host, data, params) {
  host.dataset.fuel = state.oemFuel;
  const segment = data?.segments?.find((item) => item.fuelGroup === state.oemFuel && item.vehicleCategory === state.oemCategory);
  const makers = [...(segment?.makers ?? [])].sort((a, b) => a.rank - b.rank);
  const selectionYear = data?.selectionYear ?? 2025;
  const selectionPeriod = segment?.selectionDate ? new Intl.DateTimeFormat("en-IN", {
    day:"numeric",month:"short",year:"numeric",timeZone:"UTC"
  }).format(new Date(`${segment.selectionDate}T00:00:00Z`)) : String(selectionYear);
  const selectionLabel = segment?.selectionDate ? `Local chart shortlist · Picked ${selectionPeriod}` : `${selectionYear} shortlist (fallback)`;
  if (data && !data.baselineId && data.annualOem) {
    renderAnnualOemSupportingPanel(host, data.annualOem, params);
    return;
  }
  const usable = (maker) => ["available", "correction"].includes(maker.status) && Number.isFinite(maker.dailyChange);
  const max = Math.max(1, ...makers.filter(usable).map((maker) => Math.abs(maker.dailyChange)));
  const controls = (values, selected, name, label) => `<div class="rto-oem-selector" role="radiogroup" aria-label="${label}">${values.map((value) => `<button type="button" role="radio" aria-checked="${value === selected}" tabindex="${value === selected ? 0 : -1}" data-annual-${name}="${value}">${value}</button>`).join("")}</div>`;
  host.innerHTML = `<div class="rto-report-section-head"><div><h3>Daily registrations for tracked makers</h3><span>${escapeHtml(selectionLabel)} · Observed change for ${escapeHtml(params.date)} (IST)</span></div></div>
    <div class="rto-oem-controls">${controls(["EV", "ICE"], state.oemFuel, "fuel", "OEM fuel group")}
    ${controls(OEM_CATEGORIES, state.oemCategory, "category", "OEM vehicle category")}</div>
    <div class="rto-annual-oem-result" aria-live="polite" aria-busy="${!data}">
      <h4>${state.oemFuel} · ${state.oemCategory}</h4>
      ${makers.length ? `<p class="rto-annual-oem-note">OEM counts fetched (IST): ${escapeHtml(oemObservationTime(makers.map(m=>m.observedAt).filter(Boolean).sort().at(-1)))}. Compare with the registration fetch time in the report, when available.</p>` : ""}
      ${segment?.refresh?.status === 'failed' ? `<p class="rto-annual-oem-note">Refresh failed at ${escapeHtml(oemObservationTime(segment.refresh.attemptedAt))}; showing saved counts. ${escapeHtml(segment.refresh.reason ?? '')}</p>` : ""}
      ${!data ? `<p>Loading saved daily OEM evidence…</p>` : !makers.length
        ? `<p class="result-empty"><strong>${segment?.explicitZero ? `No OEMs selected in ${escapeHtml(selectionPeriod)}` : "Daily comparison unavailable"}</strong> · ${escapeHtml(segment?.reason ?? data.error ?? (segment?.explicitZero ? `The source confirmed zero registrations for this scope in ${selectionPeriod}.` : "No saved OEM baseline for this selection."))}</p>`
        : `${!segment.rankingComplete ? `<p class="rto-annual-oem-note">${makers.length} named makers saved. ${segment.sourceAccountedRanking ? `They account for the full ${escapeHtml(selectionPeriod)} source total.` : `The ${escapeHtml(selectionPeriod)} ranking is incomplete.`}</p>` : ""}
          ${segment.reason ? `<p class="rto-annual-oem-note">${escapeHtml(segment.reason)}</p>` : ""}
          <ol class="rto-oem-ranking">${makers.map((maker) => {
            const available = usable(maker);
            const reason = maker.reason ?? (maker.status === "unconfirmed_no_change" ? "No observed change; freshness unconfirmed" : available ? (maker.status === "correction" ? "Source correction preserved" : "Comparable consecutive observations") : "Daily comparison unavailable");
            return `<li data-oem-status="${escapeHtml(maker.status ?? "unavailable")}"><div class="rto-oem-ranking-label"><span><b>#${fmt(maker.rank)}</b> ${escapeHtml(maker.name)}</span><strong class="rto-oem-daily-value">${available ? signed(maker.dailyChange) : "Unavailable"}</strong></div>
              ${available ? `<div class="rto-oem-bar" aria-hidden="true"><i style="width:${Math.max(0, Math.min(100, 100 * Math.abs(maker.dailyChange) / max))}%"></i></div>` : ""}
              <p class="rto-oem-row-reason">${escapeHtml(reason)}</p>
              <details class="rto-oem-observations"><summary>${escapeHtml(selectionPeriod)} rank and source observations</summary><dl>
                <div><dt>${segment?.selectionDate ? "Chart source registrations" : `${escapeHtml(selectionYear)} registrations`} · rank #${fmt(maker.rank)}</dt><dd>${Number.isFinite(maker.baselineCount) ? fmt(maker.baselineCount) : "Unavailable"}</dd></div>
                <div><dt>${Number(params.date.slice(0, 4))} cumulative registrations</dt><dd>${Number.isFinite(maker.currentCount) ? fmt(maker.currentCount) : "Unavailable"}</dd></div>
                <div><dt>Previous-day cumulative registrations</dt><dd>${Number.isFinite(maker.previousCount) ? fmt(maker.previousCount) : "Unavailable"}</dd></div>
                <div><dt>Current observation (IST)</dt><dd>${escapeHtml(oemObservationTime(maker.observedAt))}</dd></div>
                <div><dt>Previous observation (IST)</dt><dd>${escapeHtml(oemObservationTime(maker.previousObservedAt))}</dd></div>
              </dl></details></li>`;
          }).join("")}</ol>`}
      ${data?.error ? `<button type="button" class="secondary-action" data-oem-retry>Retry OEM evidence</button>` : ""}
      <p class="rto-annual-oem-provenance"><a href="https://analytics.parivahan.gov.in/analytics/publicdashboard/vahan?lang=en" target="_blank" rel="noopener">VAHAN Public Dashboard</a> · Net change between consecutive calendar-year observations. Collection times may differ; source corrections are preserved.</p>
    </div>`;
  host.querySelector("[data-oem-retry]")?.addEventListener("click", () => {
    state.dailyOemCache.delete(host.dataset.dailyKey);
    mountDailyOemPanel({ state: params.state, rto: params.rto }, params.date);
  });
  for (const name of ["fuel", "category"]) {
    const values = name === "fuel" ? ["EV", "ICE"] : OEM_CATEGORIES;
    const property = name === "fuel" ? "oemFuel" : "oemCategory";
    for (const button of host.querySelectorAll(`[data-annual-${name}]`)) {
      const select = (value) => {
        state[property] = value;
        renderDailyOemPanel(host, data, params);
        host.querySelector(`[data-annual-${name}="${value}"]`)?.focus();
      };
      button.addEventListener("click", () => select(button.getAttribute(`data-annual-${name}`)));
      button.addEventListener("keydown", (event) => {
        if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const index = values.indexOf(state[property]);
        const next = event.key === "Home" ? 0 : event.key === "End" ? values.length - 1 : (index + (["ArrowLeft", "ArrowUp"].includes(event.key) ? -1 : 1) + values.length) % values.length;
        select(values[next]);
      });
    }
  }
}

function renderAnnualOemSupportingPanel(host, data, params) {
  const segment = data?.segments?.find((item) => item.fuelGroup === state.oemFuel && item.vehicleCategory === state.oemCategory);
  const makers = segment?.status === "verified" ? segment.makers ?? [] : [];
  const max = Math.max(1, ...makers.map((maker) => maker.count));
  const year = data?.year ?? Number(params.date.slice(0, 4));
  const controls = (values, selected, name, label) => `<div class="rto-oem-selector" role="radiogroup" aria-label="${label}">${values.map((value) => `<button type="button" role="radio" aria-checked="${value === selected}" tabindex="${value === selected ? 0 : -1}" data-annual-${name}="${value}">${value}</button>`).join("")}</div>`;
  host.innerHTML = `<div class="rto-report-section-head"><div><h3>Top 5 makers</h3><span>Calendar year ${escapeHtml(year)} · Supporting annual evidence</span></div></div>
    <p class="rto-annual-oem-note"><strong>Daily OEM comparison unavailable for this report date.</strong> These counts are calendar-year registrations.</p>
    <div class="rto-oem-controls">${controls(["EV", "ICE"], state.oemFuel, "fuel", "OEM fuel group")}${controls(OEM_CATEGORIES, state.oemCategory, "category", "OEM vehicle category")}</div>
    <div class="rto-annual-oem-result" aria-live="polite"><h4>${state.oemFuel} · ${state.oemCategory}</h4>
    ${segment?.status !== "verified" ? `<p class="result-empty"><strong>Daily comparison unavailable</strong> · ${escapeHtml(segment?.reason ?? data.error ?? "No saved annual evidence for this selection.")}</p>`
      : segment.explicitZero ? `<p>Confirmed zero calendar-year registrations in this selection.</p>`
      : `${!segment.rankingComplete ? `<p class="rto-annual-oem-note">${makers.length} named makers reported. The source ranking is incomplete.</p>` : ""}<ol class="rto-oem-ranking">${makers.map((maker) => `<li><div class="rto-oem-ranking-label"><span><b>#${fmt(maker.rank)}</b> ${escapeHtml(maker.name)}</span><strong>${fmt(maker.count)}</strong></div><div class="rto-oem-bar" aria-hidden="true"><i style="width:${Math.max(0, Math.min(100, 100 * maker.count / max))}%"></i></div></li>`).join("")}</ol>`}
    <p class="rto-annual-oem-provenance">${segment?.observationDate ? `Observed ${escapeHtml(segment.observationDate)} (IST) · ` : ""}<a href="https://analytics.parivahan.gov.in/analytics/publicdashboard/vahan?lang=en" target="_blank" rel="noopener">VAHAN Public Dashboard</a> · Calendar-year registrations.</p></div>`;
  for (const name of ["fuel", "category"]) {
    const values = name === "fuel" ? ["EV", "ICE"] : OEM_CATEGORIES;
    const property = name === "fuel" ? "oemFuel" : "oemCategory";
    for (const button of host.querySelectorAll(`[data-annual-${name}]`)) {
      const select = (value) => {
        state[property] = value;
        host.dataset.fuel = state.oemFuel;
        renderAnnualOemSupportingPanel(host, data, params);
        host.querySelector(`[data-annual-${name}="${value}"]`)?.focus();
      };
      button.addEventListener("click", () => select(button.getAttribute(`data-annual-${name}`)));
      button.addEventListener("keydown", (event) => {
        if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const index = values.indexOf(state[property]);
        const next = event.key === "Home" ? 0 : event.key === "End" ? values.length - 1 : (index + (["ArrowLeft", "ArrowUp"].includes(event.key) ? -1 : 1) + values.length) % values.length;
        select(values[next]);
      });
    }
  }
}

function oemObservationTime(value) {
  const date = new Date(value ?? "");
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(date)
    : "Unavailable";
}

function currentEvidenceTrend(entry, mode = "date") {
  if (mode === "date") return Array.isArray(entry.trend) ? entry.trend : [];
  return prepareRtoFuelScopes(entry.scopes);
}

function renderCurrentFuelDistribution(entry) {
  const rows = prepareRtoFuelScopes(entry.scopes).map(({label:vehicleCategory,ev,ice,total}) => {
    const hasShare=total!==null&&total>0;
    const evWidth=hasShare?100*ev/total:0;
    const iceWidth=hasShare?100*ice/total:0;
    return `
      <div class="rto-current-fuel-row">
        <strong>${vehicleCategory}</strong>
        <div class="rto-current-fuel-content">
          <div class="rto-current-fuel-values"><span class="ev"><i></i><small>EV</small><b>${ev!==null ? fmt(ev) : "Unavailable"}</b></span><span class="ice"><i></i><small>ICE</small><b>${ice!==null ? fmt(ice) : "Unavailable"}</b></span></div>
          ${hasShare ? `<div class="rto-current-fuel-bar" aria-label="${vehicleCategory}: EV ${fmt(ev)}, ICE ${fmt(ice)}"><i class="ev" style="width:${evWidth}%"></i><i class="ice" style="width:${iceWidth}%"></i></div>` : `<span class="rto-current-fuel-unavailable">${total===0?"Verified zero registrations · share unavailable":ev===null&&ice===null?"Both fuel scopes unavailable":"Fuel share unavailable · incomplete scopes"}</span>`}
        </div>
      </div>`;
  }).join("");
  return `
    <section class="rto-report-evidence rto-current-fuel-distribution">
      <div class="rto-report-section-head"><div><h3>Fuel distribution by vehicle class</h3><span>Verified month-to-date registrations. Missing scopes are not treated as zero.</span></div></div>
      <div class="rto-current-fuel-legend"><span><i class="ev"></i>EV</span><span><i class="ice"></i>ICE</span></div>
      <div class="rto-current-fuel-rows">${rows}</div>
    </section>`;
}

function reportEvLabel(report) {
  if (registrationSortActive()) {
    const metrics = registrationSortMetrics(report);
    const coverage = report.source?.coverage;
    const cadence = state.cadence;
    const days = coverage ? ` | ${coverage.verifiedDays}/${coverage.expectedDays} days verified` : "";
    const period = cadence === "daily" ? "daily" : cadence === "weekly" ? "full-week" : "full-month";
    if (metrics.share === null) {
      if (metrics.total === 0) return `Unranked · 0 registrations${days}`;
      const ev = state.currentEvidenceMode ? report.daily?.ev : report.periodEv;
      const ice = state.currentEvidenceMode ? report.daily?.ice : report.periodIce;
      if (ev < 0 || ice < 0) return `Unranked · source correction${days}`;
      return `Unranked · ${period} total unavailable${days}`;
    }
    if (cadence === "daily") {
      return `${metrics.share.toFixed(2)}% EV · Daily EV ${signed(metrics.ev)} of ${fmt(metrics.total)} registrations`;
    }
    return `${metrics.share.toFixed(2)}% EV · ${fmt(metrics.ev)} of ${fmt(metrics.total)} registrations${days}`;
  }
  return `EV stock ${fmt(report.mtdEv)}`;
}

function oemRowsForCategory(oems, category, isDaily = false) {
  return oems.flatMap((source) => {
    if (source.oem === "Other / untracked") return [];
    const row = source.categories?.find((item) => item.vehicleCategory === category);
    const values = isDaily ? row?.period : row?.stock;
    if (!row || ![values?.ev, values?.ice].some(Number.isFinite)) return [];
    return [{ oem: source.oem, ...row }];
  });
}

function categoryBars(categories, isDaily = false) {
  return categories.map((category) => {
    const row = { ...category, period: isDaily ? category.period : category.stock };
    const values = [row.period?.ev, row.period?.ice].filter(Number.isFinite);
    const max = Math.max(1, ...values);
    return `
    <div class="rto-report-category-row" aria-label="${escapeHtml(`${row.vehicleCategory}: EV ${fmt(row.period?.ev)}, ICE ${fmt(row.period?.ice)}`)}">
      <strong>${escapeHtml(row.vehicleCategory)}</strong>
      <div class="rto-report-bar-pair">
        <span><i class="ev" style="width:${barWidth(row.period?.ev, max)}%"></i></span>
        <span><i class="ice" style="width:${barWidth(row.period?.ice, max)}%"></i></span>
      </div>
      <div><span>EV ${fmt(row.period?.ev)}</span><span>ICE ${fmt(row.period?.ice)}</span></div>
    </div>
  `;
  }).join("");
}

function trendSvg(rows, isDaily = false,{categoryMode=false}={}) {
  const usable=prepareRtoTrend(rows,{categoryMode});
  const observed=usable.filter(row=>[row.ev,row.ice,row.total].some(Number.isFinite)).length;
  if (!observed) return `<p class="result-empty">${isDaily ? "Not enough compatible consecutive monthly-registration observations for a Daily trend." : "Not enough comparable dates."}</p>`;
  const width = 760;
  const height = 268;
  const pad = { top: 22, right: 24, bottom: 42, left: 48 };
  const chartWidth = width - pad.left - pad.right;
  const chartHeight = height - pad.top - pad.bottom;
  const fields = ["ev", "ice", "total"];
  const focus = fields.includes(state.trendFocus) ? state.trendFocus : null;
  const visibleFields = focus ? [focus] : fields;
  const values = usable.flatMap((row) => visibleFields.map((field) => row[field])).filter(Number.isFinite);
  const min = Math.min(0, ...values);
  const max = Math.max(1, ...values);
  const tickStep = Math.max(1, Math.ceil((max - min) / 4));
  const yMax = Math.max(tickStep, Math.ceil(max / tickStep) * tickStep);
  const yMin = Math.min(0, Math.floor(min / tickStep) * tickStep);
  const yRange = yMax - yMin || 1;
  const x = (index) => pad.left + (index / Math.max(1, usable.length - 1)) * chartWidth;
  const y = (value) => pad.top + (1 - ((value - yMin) / yRange)) * chartHeight;
  const points = (field) => rtoTrendSegments(usable,field,x,y);
  const yTicks = [];
  for (let value = yMin; value <= yMax; value += tickStep) {
    yTicks.push(`<line class="trend-grid" x1="${pad.left}" x2="${width - pad.right}" y1="${y(value)}" y2="${y(value)}"></line><text class="trend-y-label" x="${pad.left - 10}" y="${y(value) + 4}" text-anchor="end">${escapeHtml(fmt(value))}</text>`);
  }
  const xLabelIndexes = usable.length <= 10
    ? usable.map((_, index) => index)
    : [...new Set([0, Math.floor((usable.length - 1) / 2), usable.length - 1])];
  const xLabels = xLabelIndexes.map((index) => `<text class="trend-x-label" x="${x(index)}" y="${height - 10}" text-anchor="middle">${escapeHtml(usable[index].label ?? shortDate(usable[index].date))}</text>`).join("");
  const dateHoverGroups = usable.map((row, index) => {
    const pointX = x(index);
    const pointsForDate = [
      Number.isFinite(row.ev) ? { field: "ev", label: "EV registrations", value: row.ev, pointY: y(row.ev) } : null,
      Number.isFinite(row.ice) ? { field: "ice", label: "ICE registrations", value: row.ice, pointY: y(row.ice) } : null,
      Number.isFinite(row.total) ? { field: "total", label: "Total registrations", value: row.total, pointY: y(row.total) } : null,
    ].filter((point) => point && visibleFields.includes(point.field));
    if (!pointsForDate.length) return "";

    const pointLabel = row.label ?? shortDate(row.date);
    const tooltipWidth = 230;
    const tooltipHeight = 38;
    const shouldCombine = pointsForDate.length > 1
      && Math.abs(pointsForDate[0].pointY - pointsForDate[1].pointY) < tooltipHeight + 10;
    const tooltipX = Math.min(width - tooltipWidth - 8, Math.max(8, pointX - tooltipWidth / 2));
    const guideTop = Math.max(pad.top, Math.min(...pointsForDate.map((point) => point.pointY)) - 10);
    const guideBottom = Math.min(pad.top + chartHeight, Math.max(...pointsForDate.map((point) => point.pointY)) + 10);
    const pointMarkup = pointsForDate.map((point) => {
      const valueLabel = `${point.label}: ${fmt(point.value)}`;
      return `<g class="trend-point-group ${point.field}" tabindex="0" role="img" aria-label="${escapeHtml(pointLabel)}, ${escapeHtml(valueLabel)}"><title>${escapeHtml(pointLabel)}: ${escapeHtml(valueLabel)}</title><circle class="trend-point" cx="${pointX}" cy="${point.pointY}" r="5"></circle></g>`;
    }).join("");
    const combinedHeight = 31 + pointsForDate.length * 16;
    const combinedY = Math.max(6, Math.min(height - combinedHeight - 6, guideTop - combinedHeight - 8));
    const tooltipMarkup = shouldCombine
      ? `<g class="trend-point-tooltip combined" pointer-events="none"><rect x="${tooltipX}" y="${combinedY}" width="${tooltipWidth}" height="${combinedHeight}" rx="7"></rect><text class="trend-point-tooltip-date" x="${tooltipX + 10}" y="${combinedY + 17}">${escapeHtml(pointLabel)}</text>${pointsForDate.map((point, pointIndex) => `<text class="trend-point-tooltip-value" x="${tooltipX + 10}" y="${combinedY + 35 + pointIndex * 16}">${escapeHtml(`${point.label}: ${fmt(point.value)}`)}</text>`).join("")}</g>`
      : pointsForDate.map((point) => {
        const tooltipY = Math.max(6, point.pointY - tooltipHeight - 14);
        const valueLabel = `${point.label}: ${fmt(point.value)}`;
        return `<g class="trend-point-tooltip ${point.field}" pointer-events="none"><rect x="${tooltipX}" y="${tooltipY}" width="${tooltipWidth}" height="${tooltipHeight}" rx="7"></rect><text class="trend-point-tooltip-date" x="${tooltipX + 10}" y="${tooltipY + 15}">${escapeHtml(pointLabel)}</text><text class="trend-point-tooltip-value" x="${tooltipX + 10}" y="${tooltipY + 31}">${escapeHtml(valueLabel)}</text></g>`;
      }).join("");
    return `<g class="trend-date-group" tabindex="-1"><rect class="trend-date-hit" x="${Math.max(pad.left, pointX - 14)}" y="${pad.top}" width="${Math.min(28, width - pad.right - Math.max(pad.left, pointX - 14))}" height="${chartHeight}"></rect><line class="trend-hover-guide" x1="${pointX}" x2="${pointX}" y1="${guideTop}" y2="${guideBottom}"></line>${pointMarkup}${tooltipMarkup}</g>`;
  }).join("");
  return `
    <svg viewBox="0 0 ${width} ${height}" role="group" aria-label="${escapeHtml(`${focus ? `${focus === "ev" ? "EV" : focus === "ice" ? "ICE" : "Total"} registrations focused` : "EV, ICE, and total registrations"} trend`)}">
      <rect class="trend-chart-bg" x="${pad.left}" y="${pad.top}" width="${chartWidth}" height="${chartHeight}" rx="8"></rect>
      ${yTicks.join("")}
      <line class="trend-axis" x1="${pad.left}" x2="${pad.left}" y1="${pad.top}" y2="${pad.top + chartHeight}"></line>
      <line class="trend-axis" x1="${pad.left}" x2="${width - pad.right}" y1="${pad.top + chartHeight}" y2="${pad.top + chartHeight}"></line>
      ${fields.map((field) => `<path class="trend-${field}${focus && focus !== field ? " is-dimmed" : ""}" d="${points(field)}" data-trend-focus="${field}" tabindex="0" role="button" aria-pressed="${focus===field}" aria-label="Focus ${field === "ev" ? "EV registrations" : field === "ice" ? "ICE registrations" : "Total registrations"}"></path>`).join("")}
      ${dateHoverGroups}
      ${xLabels}
    </svg>
    ${usable.some(row=>visibleFields.some(field=>!Number.isFinite(row[field])))?`<p class="rto-report-trend-note">${observed} of ${usable.length} ${categoryMode?"categories":"calendar days"} contain saved figures. Gaps mean unavailable evidence, not zero.</p>`:""}
    <div class="rto-report-legend" role="group" aria-label="Trend series focus">
      ${fields.map((field) => `<button type="button" class="${focus === field ? "active" : ""}" data-trend-focus="${field}" aria-pressed="${focus === field}"><i class="${field}"></i>${field === "ev" ? "EV registrations" : field === "ice" ? "ICE registrations" : "Total registrations"}</button>`).join("")}
      ${focus ? `<button type="button" class="trend-reset" data-trend-focus="">Show all</button>` : ""}
    </div>
  `;
}

function renderDailyOemEvidence(evidence = {}) {
  if (evidence.status !== "verified") {
    return `
      <section class="rto-report-evidence" aria-live="polite">
        <div class="rto-report-section-head">
          <div><h3>OEM distribution unavailable</h3><span>Headline Daily registration calculations remain independent of maker evidence</span></div>
          <span class="status-pill status-needs-review">Contract unverified</span>
        </div>
        <p class="result-empty">${escapeHtml(evidence.reason ?? "The monthly maker source contract is not verified for all six RTO segments.")}</p>
      </section>
    `;
  }
  const segments = (evidence.segments ?? []).filter((segment) => segment.vehicleCategory === state.oemCategory);
  return `
    <section class="rto-report-evidence">
      <div class="rto-report-section-head">
        <div><h3>Top-five OEM evidence</h3><span>Month-to-date evidence for the five makers returned in each segment</span></div>
        <div class="rto-report-oem-category-filter" role="group" aria-label="OEM vehicle category">
          ${OEM_CATEGORIES.map((category) => `<button type="button" class="${state.oemCategory === category ? "active" : ""}" data-oem-category="${category}" aria-pressed="${state.oemCategory === category}">${category} OEMs</button>`).join("")}
        </div>
      </div>
      <div class="rto-report-table-wrap" role="region" aria-label="Top-five manufacturer evidence table" tabindex="0">
        <table class="rto-report-table">
          <thead><tr><th>Fuel</th><th>Rank</th><th>OEM</th><th>Month-to-date registrations</th><th>Evidence</th></tr></thead>
          <tbody>${segments.flatMap((segment) => segment.topFive.map((row) => `<tr><td>${escapeHtml(segment.fuelGroup)}</td><td>#${fmt(row.rank)}</td><td>${escapeHtml(row.name)}</td><td>${fmt(row.count)}</td><td>Source top five</td></tr>`)).join("")}</tbody>
        </table>
      </div>
    </section>
  `;
}

function delta(current, previous) {
  return Number.isFinite(current) && Number.isFinite(previous) ? current - previous : null;
}

function renderEmptyDetail(
  title = "No generated RTO report is selected",
  message = "Choose an available period and RTO to open its report.",
) {
  reportDetail.innerHTML = `
    <div class="rto-report-empty">
      <span class="panel-kicker">Report detail</span>
      <h2>${escapeHtml(title)}</h2>
      <p>${escapeHtml(message)}</p>
    </div>
  `;
}

function renderError(message) {
  console.error("RTO report source request failed.", message);
  document.body.classList.add("rto-reports-no-batch", "rto-reports-source-error");
  registrationSort.hidden = true;
  document.querySelector("#rtoReportLastFetched").textContent = "Fetch status unavailable";
  document.querySelector("#rtoReportFetchCoverage").hidden = true;
  document.querySelector("#rtoReportCoverageMeter").hidden = true;
  document.querySelector("#rtoReportCoverageNote").hidden = true;
  VahanRtoReadiness.setupReview?.(null);
  for (const tab of document.querySelectorAll(".rto-report-tab")) {
    tab.disabled = true;
    tab.setAttribute("aria-disabled", "true");
  }
  reportDetail.innerHTML = `
    <div class="rto-report-empty rto-report-error atlas-prerequisite">
      <span class="panel-kicker">Source prerequisite</span>
      <h2>RTO reports cannot be loaded right now.</h2>
      <p>Restore database access before using readiness, cohort, or report evidence.</p>
      <a class="secondary-action" href="/rto-reports.html">Retry report source</a>
    </div>
  `;
}

function periodOption(batch) {
  if (batch.cadence === "daily") return longDate(batch.periodEnd);
  if (batch.cadence === "weekly") return `${shortDate(batch.periodStart)} - ${shortDate(batch.periodEnd)}`;
  return new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${batch.periodEnd}T00:00:00Z`));
}

function statusLabel(value) {
  if (value === "ready_with_warnings") return "Ready with warnings";
  if (value === "needs_review") return "Needs review";
  return value ? value[0].toUpperCase() + value.slice(1) : "Unknown";
}

function shortStatus(value) {
  if (value === "ready_with_warnings") return "Warnings";
  if (value === "needs_review") return "Review";
  return "Ready";
}

function statusClass(value) {
  return value ? `status-${value.replaceAll("_", "-")}` : "";
}

function movementClass(value) {
  if (!Number.isFinite(value) || value === 0) return "";
  return value > 0 ? "movement-up" : "movement-down";
}

function changeText(change) {
  if (!change || !Number.isFinite(change.absolute)) return "No prior comparison";
  const percentText = Number.isFinite(change.percent) ? ` (${change.percent > 0 ? "+" : ""}${change.percent.toFixed(1)}%)` : "";
  return `${signed(change.absolute)}${percentText} vs previous`;
}

function signed(value) {
  if (!Number.isFinite(value)) return "N/A";
  return `${value > 0 ? "+" : ""}${fmt(value)}`;
}

function percent(value) {
  return Number.isFinite(value) ? `${value.toFixed(1)}%` : "N/A";
}

function barWidth(value, max) {
  return Number.isFinite(value) ? Math.max(0, Math.min(100, (Math.abs(value) / max) * 100)).toFixed(2) : 0;
}

function fmt(value) {
  return Number.isFinite(Number(value)) && value !== null ? new Intl.NumberFormat("en-IN").format(Number(value)) : "N/A";
}

function shortDate(value) {
  if (!value) return "";
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${value}T00:00:00Z`));
}

function longDate(value) {
  if (!value) return "";
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}T00:00:00Z`));
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

document.querySelectorAll(".rto-report-tab").forEach((tab) => {
  tab.addEventListener("click", () => selectCadence(tab.dataset.cadence));
});
periodSource.addEventListener("change", () => {
  state.periodSource = periodSource.value;
  selectCadence(state.cadence);
});
batchDateButton.addEventListener("click", openDatePicker);
calendar.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button || button.disabled) return;
  if (button.id === "rtoReportCalendarClose") return calendar.close();
  if (button.dataset.calendarMonth) {
    calendarMonth = shiftCalendarMonth(calendarMonth, Number(button.dataset.calendarMonth));
    renderCalendar();
    if (button.disabled) (calendarDays.querySelector("button:not(:disabled)") ?? calendar.querySelector("#rtoReportCalendarClose")).focus();
  }
  if (button.dataset.calendarDate) {
    calendar.close();
    choosePeriodDate(button.dataset.calendarDate);
  }
});
calendarDays.addEventListener("keydown", (event) => {
  const steps = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
  if (!(event.key in steps) || !event.target.dataset.calendarDate) return;
  event.preventDefault();
  const days = [...calendarDays.querySelectorAll("button")];
  const step = steps[event.key];
  for (let index = days.indexOf(event.target) + step; index >= 0 && index < days.length; index += step) {
    if (!days[index].disabled) {
      days[index].focus();
      break;
    }
  }
});

function choosePeriodDate(date) {
  setDateMessage();
  const currentEvidenceDate = state.cadence === "daily" && state.readiness?.currentCycleEvidence?.length
    ? state.readiness?.run?.snapshotDate
    : null;
  if (date === currentEvidenceDate) {
    selectCadence("daily");
    return;
  }
  const batch = findBatchForDate(date);
  if (!batch) {
    if (state.cadence === "daily" && date) {
      loadHistoricalEvidence(date);
      return;
    }
    setDateMessage(`No ${state.cadence} RTO report exists for this date.`);
    return;
  }
  state.currentEvidenceMode = false;
  state.evidenceReadiness = null;
  statusFilter.disabled = false;
  if (periodLabel) periodLabel.textContent = "Report period";
  if (periodHelp) periodHelp.textContent = "Select a generated report period.";
  if (state.readiness) renderReadiness();
  selectBatch(batch.id);
}

async function loadHistoricalEvidence(date) {
  const requestId = ++state.requestId;
  try {
    const readiness = await apiJson(`/api/rto-reports/evidence?date=${encodeURIComponent(date)}`);
    if (requestId !== state.requestId || state.cadence !== "daily") return;
    renderReadiness();
    activateEvidence(readiness);
  } catch (error) {
    if (requestId !== state.requestId) return;
    setDateMessage(error.message);
  }
}
statusFilter.addEventListener("change", loadReports);
registrationSort.addEventListener("click", (event) => {
  const metric = event.target.closest("button[data-rto-rank]")?.dataset.rtoRank;
  if (!metric || !registrationSortActive()) return;
  state.sortMetric = metric;
  for (const button of registrationSort.querySelectorAll("button[data-rto-rank]")) {
    const active = button.dataset.rtoRank === metric;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
  renderReportList();
});
searchInput.addEventListener("input", () => {
  clearTimeout(state.searchTimer);
  state.searchTimer = setTimeout(loadReports, 220);
});

const monitoredSection = document.querySelector("#monitoredRtoSection");
const monitoredSignIn = document.querySelector("#monitoredRtoSignIn");
const reportWorkspace = document.querySelector("#rtoReportWorkspace");
const reportSearchControl = searchInput.closest("label");
const monitoredSearch = document.querySelector("#monitoredRtoSearch");
const monitoredMatches = document.querySelector("#monitoredRtoMatches");
const monitoredMessage = document.querySelector("#monitoredRtoMessage");
let monitoredSearchTimer;

function showMonitoredMessage(message) {
  monitoredMessage.textContent = message;
  monitoredMessage.hidden = !message;
}

function renderMonitoredAccess() {
  const personal = state.scope === "monitored";
  const canManage = personal && Boolean(state.currentUser);
  const needsSignIn = personal && !canManage;
  monitoredSection.hidden = !canManage;
  monitoredSearch.disabled = !canManage;
  monitoredSignIn.hidden = !needsSignIn;
  reportWorkspace.hidden = needsSignIn;
  reportSearchControl.hidden = needsSignIn;
}

async function loadSelectedRtoReports() {
  periodSource.closest("label").hidden = true;
  if (periodHelp) periodHelp.hidden = true;
  const requestId = ++state.monitoredRequestId;
  ++state.requestId;
  ++state.detailRequestId;
  state.currentEvidenceMode = false;
  state.batch = null;
  state.report = null;
  state.monitoredReport = null;
  state.monitoredReports = [];
  statusFilter.disabled = true;
  batchDateButton.disabled = true;
  setPeriodDate();
  setDateMessage();
  registrationSort.hidden = true;
  if (periodLabel) periodLabel.textContent = "Report period";
  if (periodHelp) periodHelp.textContent = "Latest saved report for each selected RTO.";
  periodStatus.textContent = "Latest available";
  document.querySelector("#rtoReportBatchStrip").hidden = true;
  document.querySelector("#rtoReportBatchCsv").hidden = true;
  renderBatch();
  if (!state.currentUser) return;
  reportList.innerHTML = '<p class="result-empty">Loading your selected RTOs.</p>';
  try {
    const body = await apiJson(`/api/rto-reports/monitored?cadence=${encodeURIComponent(state.cadence)}`);
    if (requestId !== state.monitoredRequestId || state.scope !== "monitored") return;
    state.monitoredReports = body.reports ?? [];
    renderReportList();
    const firstReport = state.monitoredReports.find((entry) => entry.reportId && !entry.fixed);
    if (firstReport) await selectMonitoredReport(firstReport.reportId);
    else renderEmptyDetail("No selected RTO report is ready", state.monitoredReports.length
      ? "These selected RTOs are in the fixed 100. Switch to Fixed 100 to review their evidence."
      : "Add an RTO above; its report will appear after the next scheduled collection.");
  } catch (error) {
    if (requestId !== state.monitoredRequestId) return;
    renderReportList();
    renderError(error.message);
  }
}

async function selectMonitoredReport(id) {
  const requestId = ++state.detailRequestId;
  try {
    const { report } = await apiJson(`/api/rto-reports/monitored/${id}`);
    if (requestId !== state.detailRequestId || state.scope !== "monitored") return;
    state.monitoredReport = { ...report, summary: report.payload?.summary ?? "", monitored: true };
    state.report = state.monitoredReport;
    renderReportList();
    renderReportDetail(state.monitoredReport);
  } catch (error) {
    if (requestId !== state.detailRequestId) return;
    renderError(error.message);
  }
}

function selectRtoScope(scope) {
  if (scope === state.scope) return;
  state.scope = scope;
  for (const button of document.querySelectorAll("[data-rto-scope]")) {
    const active = button.dataset.rtoScope === scope;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
  const scopeLabel = document.querySelector("#rtoReportScopeLabel");
  const subtitle = document.querySelector("#rtoReportSubtitle");
  if (scopeLabel) scopeLabel.textContent = scope === "monitored" ? "Personal RTO selection" : "Fixed 100-RTO cohort";
  if (subtitle) subtitle.textContent = scope === "monitored"
    ? "Reports for the RTOs you selected, kept separate from fixed-cohort rankings."
    : "Daily, weekly, and monthly reports for each frozen cohort member.";
  searchInput.value = "";
  if (scope === "monitored") {
    return loadSelectedRtoReports();
  }
  state.monitoredReport = null;
  state.report = null;
  state.monitoredReports = [];
  renderBatch();
  if (state.readiness) selectCadence(state.cadence);
}

for (const button of document.querySelectorAll("[data-rto-scope]")) {
  button.addEventListener("click", () => selectRtoScope(button.dataset.rtoScope));
}

monitoredSearch?.addEventListener("input", () => {
  clearTimeout(monitoredSearchTimer);
  monitoredSearchTimer = setTimeout(async () => {
    if (state.scope !== "monitored" || !state.currentUser) return;
    const query = monitoredSearch.value.trim();
    if (query.length < 2) { monitoredMatches.innerHTML = ""; return; }
    try {
      const body = await apiJson(`/api/rto-daily/search?${new URLSearchParams({ q: query, limit: "8" })}`);
      monitoredMatches.innerHTML = (body.matches ?? []).map((match, index) =>
        `<button type="button" role="option" data-monitored-match="${index}">${escapeHtml(match.rto)} · ${escapeHtml(match.state)}</button>`).join("");
      for (const button of monitoredMatches.querySelectorAll("[data-monitored-match]")) {
        button.addEventListener("click", async () => {
          const match = body.matches[Number(button.dataset.monitoredMatch)];
          try {
            await apiJson("/api/rto-daily/pins", { method: "POST", body: JSON.stringify({ state: match.state, rto: match.rto }) });
            showMonitoredMessage(`${match.rto} added. It will enter the next scheduled collection.`);
            monitoredSearch.value = "";
            monitoredMatches.innerHTML = "";
            if (state.scope === "monitored") await loadSelectedRtoReports();
          } catch (error) { showMonitoredMessage(error.message); }
        });
      }
    } catch (error) { showMonitoredMessage(error.message); }
  }, 250);
});

initSidebar();
loadInitialState();
