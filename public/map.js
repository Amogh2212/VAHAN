const mapSvg = document.querySelector("#indiaMap");
const mapStateSelect = document.querySelector("#mapStateSelect");
const mapTooltip = document.querySelector("#mapTooltip");
const mapHoverHint = document.querySelector("#mapHoverHint");
const coverageText = document.querySelector("#coverageText");
const mapFilters = document.querySelector("#mapFilters");
const mapQueryInput = document.querySelector("#mapQueryInput");
const mapFromInput = document.querySelector("#mapFrom");
const mapToInput = document.querySelector("#mapTo");
const mapPanelTitle = document.querySelector(".map-panel-head h2");
const mapLegend = document.querySelector(".map-legend");
const mapColorToggle = document.querySelector(".map-color-toggle");
const mapVehicles = document.querySelector("#mapVehicles");
const mapTrendSlot = document.querySelector("#mapTrendSlot");
const mapCompareHandoff = document.querySelector("#mapCompareHandoff");
const fetchAllStatesBtn = document.querySelector("#fetchAllStatesBtn");
const mapFetchStatus = document.querySelector("#mapFetchStatus");
const mapFetchProgress = document.querySelector("#mapFetchProgress");
const mapParsedFilters = document.querySelector("#mapParsedFilters");
const mapProgressLabel = document.querySelector("#mapProgressLabel");
const mapProgressCount = document.querySelector("#mapProgressCount");
const mapProgressFill = document.querySelector("#mapProgressFill");
const mapCurrentState = document.querySelector("#mapCurrentState");
const mapRemainingStates = document.querySelector("#mapRemainingStates");
const mapProgressList = document.querySelector("#mapProgressList");
const resetMapBtn = document.querySelector("#resetMapBtn");
const mapZoomOutBtn = document.querySelector("#mapZoomOutBtn");
const selectedStateTitle = document.querySelector("#selectedStateTitle");
const stateSummary = document.querySelector("#stateSummary");
const mapBucketList = document.querySelector("#mapBucketList");
const rtoList = document.querySelector("#rtoList");
const appFrame = document.querySelector(".app-frame");
const sidebarTrigger = document.querySelector("#sidebarTrigger");
const featureSidebar = document.querySelector("#featureSidebar");

const autoMapCoverage = window.VahanMapAutoCoverage.create();
const fmt = new Intl.NumberFormat("en-IN");
const pctFmt = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 });
let stateSelectionRequest = 0;
let mapSummaryRequest = 0;
let appliedMapParams = null;
let dateControlOverride = false;
const mapDateHint = document.querySelector("#mapDateHint");
function useDateControls(value) {
  dateControlOverride = value;
  if (mapDateHint) mapDateHint.hidden = !value;
}
mapFromInput?.addEventListener("input", () => useDateControls(true));
mapToInput?.addEventListener("input", () => useDateControls(true));
mapQueryInput?.addEventListener("input", () => useDateControls(false));
let pendingMapSummary = null;
let autoCoverageNotice = false;
let mapCoverage = null;
let vehicleSegment = "";
let previousMap = null;
let previousStates = new Map();
let changeStatus = "";
const CLIENT_FETCH_STATES = [
  "Andaman and Nicobar Islands",
  "Andhra Pradesh",
  "Arunachal Pradesh",
  "Assam",
  "Bihar",
  "Chandigarh",
  "Chhattisgarh",
  "Delhi",
  "Goa",
  "Gujarat",
  "Haryana",
  "Himachal Pradesh",
  "Jammu & Kashmir",
  "Jharkhand",
  "Karnataka",
  "Kerala",
  "Ladakh",
  "Lakshadweep",
  "Madhya Pradesh",
  "Maharashtra",
  "Manipur",
  "Meghalaya",
  "Mizoram",
  "Nagaland",
  "Odisha",
  "Puducherry",
  "Punjab",
  "Rajasthan",
  "Sikkim",
  "Tamil Nadu",
  "Telangana",
  "Tripura",
  "Dadra and Nagar Haveli",
  "Uttar Pradesh",
  "Uttarakhand",
  "West Bengal",
];
let stateData = new Map();
let selectedState = null;
let activeMapJobId = null;
let latestMapFilters = null;
let latestMapStates = [];
let latestMapRefreshStatus = null;
let latestMapEvidenceSource = "Saved Map observation";
let selectedLegendLevels = new Set();
let currentLegendMetric = null;
let currentLegendMode = null;
let mapColorMode = "heat";
let activeTooltipState = null;
let latestStateDetailData = null;
const mapTableDialog = document.querySelector("#mapStateTableDialog");
const mapTableTrigger = document.querySelector("#openMapStateTable");
const mapTableSearch = document.querySelector("#mapStateTableSearch");
const mapTableSort = document.querySelector("#mapStateTableSort");
const mapTableRows = document.querySelector("#mapStateTableRows");
const mapTableExport = document.querySelector("#mapTableExport");
const mapTableExportNote = document.querySelector("#mapTableExportNote");
let mapTableSelectedOnClose = false;

function tableMetric(item) {
  if (!item) return null;
  if (mapColorMode === "change") return mapChange(item)?.share ?? null;
  if (mapColorMode === "compare") return comparisonDelta(item);
  return mapValue(item);
}
function tableMetricLabel() {
  if (mapColorMode === "change") return "EV share change";
  if (mapColorMode === "compare") return "Vs " + benchmarkLabel().toLowerCase();
  return metricLabel();
}
function tableMetricText(value) {
  if (!Number.isFinite(value)) return "—";
  if (mapColorMode === "change") return changeValue(value);
  if (mapColorMode === "compare") return formatComparisonDelta(value);
  return formatMapValue(value);
}
function stateEvidenceCsv() {
  if (pendingMapSummary || !window.VahanMapStateTable || !window.VahanMapPeriod) return null;
  return window.VahanMapStateTable.buildCsv(CLIENT_FETCH_STATES,latestMapStates,latestMapFilters,mapCoverage,{
    currentMonth:window.VahanMapPeriod.currentIndiaMonth(),refreshStatus:latestMapRefreshStatus,source:latestMapEvidenceSource
  });
}
mapTableExport?.addEventListener("click",()=>{
  const csv=stateEvidenceCsv();
  if(!csv)return;
  const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
  const link=document.createElement("a");link.href=url;link.download=`vahan-map-evidence-${latestMapFilters.from}-${latestMapFilters.to}.csv`;
  document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
});
function renderStateTable() {
  if (!mapTableDialog?.open || !window.VahanMapStateTable) return;
  const focused = document.activeElement?.dataset?.tableState;
  const { rows, completeCount, reportedCount, totalCount, shownCount } = window.VahanMapStateTable.buildRows(
    CLIENT_FETCH_STATES, latestMapFilters?.state?latestMapStates.filter(row=>row?.state===latestMapFilters.state):latestMapStates, {
      metricValue: tableMetric, metricKind: mapMetric(), selectedState, sort: mapTableSort.value, query: mapTableSearch.value
    }
  );
  const dates = latestMapFilters?.from ? dateRange(latestMapFilters) : "No period loaded";
  const mode = mapColorMode === "change" && previousMap ? " · vs " + dateRange(previousMap.filters) : "";
  document.querySelector("#mapStateTablePeriod").textContent = dates + mode;
  document.querySelector("#mapStateTableMetric").textContent = tableMetricLabel();
  const canExport=Boolean(stateEvidenceCsv());
  if(mapTableExport)mapTableExport.disabled=!canExport;
  if(mapTableExportNote)mapTableExportNote.textContent=canExport?"CSV includes all 36 states for the current saved EV-share period, not the search or prior-year view.":"CSV requires exact all-state EV-share evidence with a valid observation window and no active refresh.";
  document.querySelector("#mapStateTableCoverage").textContent = mapMetric()==="registrations"
    ? (completeCount ? `${fmt.format(completeCount)} of ${fmt.format(mapCoverage?.totalStates??totalCount)} states have complete matching counts · ${fmt.format(shownCount)} shown. EV adoption share is not calculated for this scope.` : `${fmt.format(reportedCount)} of ${fmt.format(totalCount)} states have reported counts · ${fmt.format(shownCount)} shown. Completeness and EV counts are not verified for these reported rows.`)
    : `${fmt.format(completeCount)} of ${fmt.format(totalCount)} states have complete saved counts · ${fmt.format(shownCount)} shown`;
  mapTableRows.innerHTML = rows.length ? rows.map(row => `<tr data-complete="${row.complete}" data-selected="${row.selected}">
    <th scope="row"><button type="button" data-table-state="${escapeHtml(row.state)}">${escapeHtml(row.state)}</button></th>
    <td>${escapeHtml(tableMetricText(row.metric))}</td>
    <td>${row.total === null ? "—" : fmt.format(row.total)}</td>
    <td>${row.ev === null ? "—" : fmt.format(row.ev)}</td>
    <td>${escapeHtml(row.status)}</td></tr>`).join("") : '<tr><td colspan="5">No state matches your search.</td></tr>';
  if (focused) [...mapTableRows.querySelectorAll("[data-table-state]")].find(button=>button.dataset.tableState===focused)?.focus({preventScroll:true});
}
mapTableTrigger?.addEventListener("click", () => {
  mapTableSelectedOnClose = false;
  mapTableSearch.value = "";
  mapTableSort.value = "metric";
  mapTableDialog.showModal();
  renderStateTable();
  mapTableSearch.focus();
});
document.querySelector("#closeMapStateTable")?.addEventListener("click",()=>mapTableDialog.close());
mapTableDialog?.addEventListener("click", event=>{
  if(event.target!==mapTableDialog)return;
  const rect=mapTableDialog.getBoundingClientRect();
  if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)mapTableDialog.close();
});
mapTableDialog?.addEventListener("close",()=>{if(!mapTableSelectedOnClose)mapTableTrigger.focus();});
mapTableSearch?.addEventListener("input",renderStateTable);
mapTableSort?.addEventListener("change",renderStateTable);
mapTableRows?.addEventListener("click",event=>{
  const button=event.target.closest("[data-table-state]");
  if(!button)return;
  mapTableSelectedOnClose=true;
  mapTableDialog.close();
  void selectState(button.dataset.tableState);
  selectedStateTitle.focus();
});


function setFetchButtonBusy(isBusy) {
  fetchAllStatesBtn.disabled = isBusy;
  fetchAllStatesBtn.textContent = isBusy ? "Fetching..." : "Fetch all states";
}

function setMapStatus(message, kind = "info") {
  mapFetchStatus.textContent = message;
  mapFetchStatus.className = `map-fetch-status ${kind}`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function percent(value) {
  return value === null || value === undefined ? "No data" : `${pctFmt.format(value * 100)}%`;
}

function mapIssueLabel(issue) {
  return ({
    missing_total: "total registrations missing",
    missing_ev_fuels: "EV fuel counts missing",
    ev_exceeds_total: "EV count exceeds total",
    duplicate_total_scope: "conflicting total rows",
    duplicate_ev_scope: "conflicting EV rows",
    missing_selected_fuels: "selected fuel counts missing",
    duplicate_registration_scope: "conflicting registration rows",
    invalid_count: "invalid saved count",
    missing_capture_time: "source date missing",
    future_capture_time: "source date is in the future",
    unclosed_month_capture: "saved before the requested month ended",
    scope_timestamp_mismatch: "matching counts were saved at different times",
    scope_source_mismatch: "matching counts came from different saved sources",
    stale_current_month: "current month needs a refresh",
  })[issue] ?? "source evidence incomplete";
}

function signedPercentPoints(value) {
  if (value === null || value === undefined) return "No data";
  const sign = value > 0 ? "+" : "";
  return `${sign}${pctFmt.format(value * 100)} pts`;
}

function signedCount(value) {
  if (value === null || value === undefined) return "No data";
  const sign = value > 0 ? "+" : "";
  return `${sign}${fmt.format(Math.round(value))}`;
}

function mapValue(item, filters = latestMapFilters) {
  if (!item || item.status === "incomplete" || item.rowCount === 0) return null;
  const normalized=window.VahanMapStateTable.normalizeRow(item,mapMetric(filters));
  if(!normalized||normalized.status==="incomplete")return null;
  return mapMetric(filters) === "registrations" ? normalized.total : normalized.evShare;
}

function comparisonBaseline(filters = latestMapFilters) {
  const loaded = [...stateData.values()].filter((item) => Number.isFinite(mapValue(item, filters)));
  if (!loaded.length) return null;
  if (mapMetric(filters) === "registrations") {
    const total = loaded.reduce((sum, item) => sum + item.total, 0);
    return total / loaded.length;
  }
  const total = loaded.reduce((sum, item) => sum + item.total, 0);
  const evTotal = loaded.reduce((sum, item) => sum + item.evTotal, 0);
  return total > 0 ? evTotal / total : null;
}

function comparisonDelta(item, filters = latestMapFilters) {
  const baseline = comparisonBaseline(filters);
  const value = mapValue(item, filters);
  if (baseline === null || value === null) return null;
  return value - baseline;
}

function formatMapValue(value, filters = latestMapFilters) {
  if (value === null || value === undefined) return "No data";
  return mapMetric(filters) === "registrations" ? fmt.format(Math.round(value)) : percent(value);
}

function formatComparisonDelta(delta, filters = latestMapFilters) {
  if (delta === null || delta === undefined) return "No data";
  return mapMetric(filters) === "registrations" ? signedCount(delta) : signedPercentPoints(delta);
}

function mapChange(item) {
  const prior = previousStates.get(item?.state);
  const current=window.VahanMapStateTable.normalizeRow(item,"ev_share");
  const previous=window.VahanMapStateTable.normalizeRow(prior,"ev_share");
  if (current?.status !== "complete" || previous?.status !== "complete" ||
      ![current.evShare, previous.evShare, current.evTotal, previous.evTotal].every(Number.isFinite)) return null;
  return { share: (current.evShare - previous.evShare) * 100, evs: current.evTotal - previous.evTotal, prior:previous };
}

function changeValue(value) {
  if (!Number.isFinite(value)) return "No comparison";
  const clean = Math.abs(value) < .05 ? 0 : value;
  return `${clean > 0 ? "+" : ""}${pctFmt.format(clean)} pp`;
}

function visibleValue(item) {
  return mapColorMode === "change" ? mapChange(item)?.share ?? null : mapValue(item);
}

function visibleFormatted(item) {
  return mapColorMode === "change" ? changeValue(visibleValue(item)) : formatMapValue(visibleValue(item));
}

function changeLevel(item) {
  const change = mapChange(item);
  if (!change) return "is-empty";
  if (change.share <= -5 + 1e-9) return "compare-lowest";
  if (change.share <= -1 + 1e-9) return "compare-low";
  if (change.share >= 5 - 1e-9) return "compare-highest";
  if (change.share >= 1 - 1e-9) return "compare-high";
  return "compare-mid";
}

function dateRange(filters) {
  return filters?.from === filters?.to ? filters?.from : `${filters?.from} to ${filters?.to}`;
}

function changeNote() {
  if (!previousMap) return changeStatus || "Loading prior-year data…";
  const matched = [...stateData.values()].filter(mapChange).length;
  return `${dateRange(latestMapFilters)} vs ${dateRange(previousMap.filters)} · ${matched}/${mapCoverage.totalStates} matched`;
}

function levelFor(item) {
  if (mapColorMode === "change") return changeLevel(item);
  if (!Number.isFinite(mapValue(item))) return "is-empty";
  if (mapColorMode === "compare") return comparisonLevelFor(item);
  if (mapMetric() === "registrations") return "level-2";
  if (item.evShare >= 0.3) return "level-4";
  if (item.evShare >= 0.15) return "level-3";
  if (item.evShare >= 0.05) return "level-2";
  return "level-1";
}

function comparisonLevelFor(item) {
  const delta = comparisonDelta(item);
  const baseline = comparisonBaseline();
  if (!item || item.rowCount === 0 || delta === null || baseline === null) return "is-empty";
  if (mapMetric() === "registrations") {
    const ratio = baseline > 0 ? delta / baseline : 0;
    if (ratio <= -0.3) return "compare-lowest";
    if (ratio < -0.1) return "compare-low";
    if (ratio <= 0.1) return "compare-mid";
    if (ratio < 0.3) return "compare-high";
    return "compare-highest";
  }
  if (delta <= -0.1) return "compare-lowest";
  if (delta < -0.02) return "compare-low";
  if (delta <= 0.02) return "compare-mid";
  if (delta < 0.1) return "compare-high";
  return "compare-highest";
}

function legendLevelFor(item) {
  return levelFor(item);
}

function legendAllows(item) {
  return selectedLegendLevels.size === 0 || selectedLegendLevels.has(legendLevelFor(item));
}

function legendItems(filters = latestMapFilters) {
  const nextMetric = mapMetric(filters);
  if (mapColorMode === "change") {
    return [["is-empty", "No match"], ["compare-lowest", "≤ −5 pp"], ["compare-low", "−5 to −1 pp"],
      ["compare-mid", "Less than 1 pp"], ["compare-high", "+1 to +5 pp"], ["compare-highest", "≥ +5 pp"]];
  }
  if (mapColorMode === "compare") {
    return [
      ["is-empty", "No data"],
      ["compare-lowest", "Far below"],
      ["compare-low", "Below"],
      ["compare-mid", "Near average"],
      ["compare-high", "Above"],
      ["compare-highest", "Far above"],
    ];
  }
  if (nextMetric === "registrations") {
    return [
      ["is-empty", "No data"],
      ["level-2", "Matching rows"],
    ];
  }
  return [
    ["is-empty", "No data"],
    ["level-1", "0-5%"],
    ["level-2", "5-15%"],
    ["level-3", "15-30%"],
    ["level-4", "30%+"],
  ];
}

function legendLabel(level, filters = latestMapFilters) {
  return legendItems(filters).find(([itemLevel]) => itemLevel === level)?.[1] ?? level;
}

function mapMetric(filters = latestMapFilters) {
  return filters?.metric === "registrations" ? "registrations" : "ev_share";
}

function metricLabel(filters = latestMapFilters) {
  return mapMetric(filters) === "registrations" ? "Registrations" : "EV share";
}

function currentParams() {
  const params = new URLSearchParams();
  const query = mapQueryInput?.value.trim();
  const from = mapFromInput?.value.trim();
  const to = mapToInput?.value.trim();
  if (query) params.set("query", query);
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  if (vehicleSegment) params.set("vehicleSegment", vehicleSegment);
  if (dateControlOverride) params.set("dateSource", "controls");
  return params;
}
function acceptMapDates(params, filters, updateInputs = false) {
  const effective = new URLSearchParams(params);
  const { from, to } = filters ?? {};
  if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(from) || !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(to) || from > to) {
    return effective;
  }
  effective.set("from", from);
  effective.set("to", to);
  // A response can update the submitted dates, not a newer draft or a background scope.
  if (updateInputs) {
    const draft = currentParams();
    if (["query", "from", "to", "dateSource"].every(key => draft.get(key) === params.get(key))) {
      if (mapFromInput) mapFromInput.value = from;
      if (mapToInput) mapToInput.value = to;
    }
  }
  return effective;
}


function currentBody() {
  return {
    query: mapQueryInput?.value.trim() ?? "",
    from: mapFromInput?.value.trim() || null,
    to: mapToInput?.value.trim() || null,
    vehicleSegment,
    ...(dateControlOverride ? { dateSource: "controls" } : {}),
    vehicleCategories: [],
    norms: [],
    vehicleClasses: [],
  };
}

function monthKeyNumber(value) {
  const [year, month] = String(value ?? "").split("-").map(Number);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return null;
  return year * 100 + month;
}

function validateMonthRange() {
  const from = mapFromInput?.value.trim();
  const to = mapToInput?.value.trim();
  const validMonth = month => /^20\d{2}-(?:0[1-9]|1[0-2])$/.test(month ?? "");
  if (!validMonth(from) || !validMonth(to)) return "Enter both months in YYYY-MM format.";
  if (dateControlOverride && to > window.VahanMapPeriod.currentIndiaMonth()) return "Choose dates no later than the current month.";
  const fromNumber = monthKeyNumber(from);
  const toNumber = monthKeyNumber(to);
  if (!fromNumber || !toNumber) return "Enter both months in YYYY-MM format.";
  if (fromNumber > toNumber) return `From month ${from} is after To month ${to}. Swap them or choose an earlier From month.`;
  return null;
}

function dashboardHref(state,rto=null) {
  return window.VahanMapCompareHandoff.dashboardHref(latestMapFilters,state,rto);
}

function renderMapSkeleton() {
  mapSvg.innerHTML = `
    <g class="india-map-layer">
      ${window.INDIA_STATE_GEOMETRY.map((shape) => `
        <g class="map-state-group" data-state="${escapeHtml(shape.state)}">
          <path class="map-state is-empty" d="${shape.d}" tabindex="0" role="button" aria-label="${escapeHtml(shape.state)}"></path>
          <text class="map-label" x="${shape.labelX}" y="${shape.labelY}">${escapeHtml(shape.label)}</text>
        </g>
      `).join("")}
    </g>
  `;

  const groups = [...mapSvg.querySelectorAll(".map-state-group")]
    .sort((a,b)=>a.dataset.state.localeCompare(b.dataset.state,"en-IN"));
  const paths = groups.map(group=>group.querySelector("path"));
  function setTabStop(index) {
    paths.forEach((path,i)=>path.setAttribute("tabindex",i===index?"0":"-1"));
  }
  const initialIndex = groups.findIndex(group=>group.dataset.state==="Delhi");
  setTabStop(Math.max(0,initialIndex));
  for (const [index,group] of groups.entries()) {
    const path = paths[index];
    const activate = () => {
      setTabStop(index);
      if (selectedState === group.dataset.state) resetZoom();
      else selectState(group.dataset.state);
    };
    path.addEventListener("click", activate);
    path.addEventListener("focus", () => {
      setTabStop(index);
      showTooltip(group.dataset.state);
    });
    path.addEventListener("blur", () => {
      if(activeTooltipState===group.dataset.state)hideTooltip();
    });
    path.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        activate();
        return;
      }
      let next=null;
      if(event.key==="ArrowRight"||event.key==="ArrowDown")next=(index+1)%paths.length;
      if(event.key==="ArrowLeft"||event.key==="ArrowUp")next=(index-1+paths.length)%paths.length;
      if(event.key==="Home")next=0;
      if(event.key==="End")next=paths.length-1;
      if(next!==null){
        event.preventDefault();
        setTabStop(next);
        paths[next].focus();
      }
    });
  }
}

function applyMapData(states) {
  const normalized=window.VahanMapStateTable.normalizeRows(CLIENT_FETCH_STATES,states,mapMetric(),latestMapFilters?.state);
  stateData = new Map(normalized.map(item=>[item.state,item]));
  for (const group of mapSvg.querySelectorAll(".map-state-group")) {
    const item = stateData.get(group.dataset.state);
    const path = group.querySelector("path");
    const classes = [
      "map-state",
      levelFor(item),
      selectedState === group.dataset.state ? "selected" : "",
      legendAllows(item) ? "" : "is-muted",
    ].filter(Boolean);
    path.className.baseVal = classes.join(" ");
    path.setAttribute("aria-pressed", String(selectedState === group.dataset.state));
    path.setAttribute(
      "aria-label",
      `${group.dataset.state}: ${Number.isFinite(visibleValue(item)) ? `${mapColorMode === "change" ? "EV share change" : metricLabel()} ${visibleFormatted(item)}` : "no data"}`,
    );
  }
  renderBucketList();
  if (!selectedState) renderMapRankings();
  renderStateTable();
}

function showTooltip(state) {
  const item = stateData.get(state);
  activeTooltipState = state;
  const change = mapColorMode === "change" ? mapChange(item) : null;
  const primaryLabel = mapColorMode === "change" ? "EV share change" : metricLabel();
  const primaryValue = visibleFormatted(item);
  const baseline = comparisonBaseline();
  const delta = comparisonDelta(item);
  const comparisonRows = mapColorMode === "compare" && Number.isFinite(delta)
    ? `<span>${escapeHtml(formatComparisonDelta(delta))} vs ${escapeHtml(benchmarkLabel().toLowerCase())} (${escapeHtml(formatMapValue(baseline))})</span>`
    : "";
  mapTooltip.innerHTML = `
    <strong>${escapeHtml(state)}</strong>
    <div class="map-tooltip-value"><span>${escapeHtml(primaryLabel)}</span><b>${escapeHtml(primaryValue)}</b></div>
    ${comparisonRows}
    ${change
      ? `<span>${percent(change.prior.evShare)} → ${percent(item.evShare)} · ${signedCount(change.evs)} EVs</span>`
      : mapColorMode !== "change" && mapMetric() === "ev_share" && Number.isFinite(mapValue(item))
        ? `<span>${fmt.format(item.evTotal)} EVs / ${fmt.format(item.total)} registrations</span>` : ""}
  `;
  mapTooltip.hidden = false;
  mapHoverHint.hidden = true;
}

function hideTooltip() {
  activeTooltipState = null;
  mapTooltip.hidden = true;
  mapHoverHint.hidden = false;
}

function stateFromPointer(event) {
  for (const group of mapSvg.querySelectorAll(".map-state-group")) {
    const path = group.querySelector(".map-state");
    if (pointerIsInsidePath(event, path)) return group.dataset.state;
  }
  return null;
}

function pointerIsInsidePath(event, path) {
  if (!path?.getScreenCTM) return false;
  const matrix = path.getScreenCTM();
  if (!matrix) return false;
  const point = path.ownerSVGElement.createSVGPoint();
  point.x = event.clientX;
  point.y = event.clientY;
  return typeof path.isPointInFill === "function" && path.isPointInFill(point.matrixTransform(matrix.inverse()));
}

document.querySelector("#mapStage")?.addEventListener("pointermove", (event) => {
  if (event.pointerType === "touch") return;
  const state = stateFromPointer(event);
  if (state === activeTooltipState) return;
  if (state) showTooltip(state);
  else hideTooltip();
});

document.querySelector("#mapStage")?.addEventListener("pointerleave", hideTooltip);

mapSvg.addEventListener("click", (event) => {
  if (event.target?.classList?.contains("map-state")) return;
  if (selectedState) resetZoom();
});

function zoomToState(state) {
  const path = mapSvg.querySelector(`[data-state="${CSS.escape(state)}"] path`);
  if (!path) return;
  const box = path.getBBox();
  const pad = 42;
  mapSvg.setAttribute("viewBox", `${box.x - pad} ${box.y - pad} ${box.width + pad * 2} ${box.height + pad * 2}`);
}

function setZoomOutVisible(isVisible) {
  if (!mapZoomOutBtn) return;
  mapZoomOutBtn.hidden = !isVisible;
  mapZoomOutBtn.disabled = !isVisible;
  resetMapBtn.disabled = !isVisible;
}

function renderMapHandoff() {
  window.VahanMapCompareHandoff?.render(mapCompareHandoff, selectedState, latestMapFilters);
}

function renderTrendControl(state, request) {
  mapTrendSlot.replaceChildren();
  mapTrendSlot.hidden = !state || mapMetric() !== "ev_share" ||
    !!latestMapFilters?.rto || (!!latestMapFilters?.state && latestMapFilters.state !== state);
  if (mapTrendSlot.hidden) return;
  const details = document.createElement("details");
  const summary = document.createElement("summary");
  summary.textContent = "12-month EV share trend";
  const body = document.createElement("div");
  details.append(summary, body);
  mapTrendSlot.append(details);
  let started = false;
  details.addEventListener("toggle", async () => {
    if (!details.open || started) return;
    started = true;
    body.textContent = "Loading saved monthly data…";
    try {
      const params = appliedMapParams ?? currentParams();
      const expected={state,filters:structuredClone(latestMapFilters),currentMonth:window.VahanMapPeriod.currentIndiaMonth()};
      const response = await fetch(`/api/map/state/${encodeURIComponent(state)}/trend?${params}`);
      if (!response.ok) throw new Error("Trend unavailable for these filters.");
      const payload = await response.json();
      if (request === stateSelectionRequest && details.isConnected) {
        window.VahanMapStateTrend.render(body, payload, expected);
      }
    } catch (error) {
      if (request === stateSelectionRequest && details.isConnected) {
        body.textContent = error.message;
        started = false;
      }
    }
  });
}

function resetZoom() {
  stateSelectionRequest += 1;
  selectedState = null;
  if (mapStateSelect) mapStateSelect.value = "";
  latestStateDetailData = null;
  renderMapHandoff();
  renderTrendControl(null, stateSelectionRequest);
  mapSvg.setAttribute("viewBox", "0 0 620 760");
  setZoomOutVisible(false);
  applyMapData([...stateData.values()]);
  hideTooltip();
  rtoList.innerHTML = "";
}

async function selectState(state) {
  if(latestMapFilters?.state && latestMapFilters.state!==state){
    if(mapStateSelect)mapStateSelect.value=selectedState??"";
    setMapStatus(`The applied query is limited to ${latestMapFilters.state}. Change it to explore another state.`,"warning");
    return;
  }
  const request = ++stateSelectionRequest;
  selectedState = state;
  latestStateDetailData = null;
  renderMapHandoff();
  renderTrendControl(state, request);
  hideTooltip();
  if (mapStateSelect) mapStateSelect.value = CLIENT_FETCH_STATES.includes(state) ? state : "";
  zoomToState(state);
  setZoomOutVisible(true);
  applyMapData([...stateData.values()]);
  selectedStateTitle.textContent = state;
  stateSummary.innerHTML = `<p class="compare-empty">Loading saved state data.</p>`;
  rtoList.innerHTML = "";
  try {
    const params = appliedMapParams ?? currentParams();
    const response = await fetch(`/api/map/state/${encodeURIComponent(state)}/rtos?${params}`);
    if (!response.ok) throw new Error(`RTO drill-down failed: ${response.status}`);
    const data = await response.json();
    if (request !== stateSelectionRequest) return;
    renderStateDetail(data);
  } catch (error) {
    if (request !== stateSelectionRequest) return;
    stateSummary.innerHTML = `<p class="compare-empty">${escapeHtml(error.message)}</p>`;
  }
}

function renderStateDetail(data) {
  const item=window.VahanMapStateTable.normalizeRow(data.state,mapMetric(data.filters));
  const sameFilters=latestMapFilters&&data.filters&&["from","to","metric"].every(key=>data.filters[key]===latestMapFilters[key])
    && ["fuelFilters","selectedFuelTypes","vehicleCategories","vehicleClasses","norms"].every(key=>JSON.stringify([...(data.filters[key]??[])].sort())===JSON.stringify([...(latestMapFilters[key]??[])].sort()));
  if(!item||item.state!==selectedState||!sameFilters){
    stateSummary.textContent="Saved state detail does not match the selected state and filters.";
    return;
  }
  latestStateDetailData = data;
  selectedStateTitle.textContent = item.state;
  const dashboardDraft = dashboardHref(item.state);
  const primaryLabel = metricLabel(data.filters);
  const primaryValue = formatMapValue(mapValue(item, data.filters), data.filters);
  const baseline = comparisonBaseline(data.filters);
  const delta = comparisonDelta(item, data.filters);
  const comparisonMetrics = mapColorMode === "compare"
    ? `
      <div class="metric"><span>${escapeHtml(benchmarkLabel())}</span><strong>${escapeHtml(formatMapValue(baseline, data.filters))}</strong></div>
      <div class="metric"><span>Diff vs avg</span><strong>${escapeHtml(formatComparisonDelta(delta, data.filters))}</strong></div>
    `
    : "";
  const change = mapColorMode === "change" ? mapChange(stateData.get(item.state)) : null;
  const changeDetails = mapColorMode === "change" ? (change
    ? `<p class="map-rank-note"><strong>${escapeHtml(changeValue(change.share))}</strong> EV share (${percent(change.prior.evShare)} → ${percent(stateData.get(item.state).evShare)}), <strong>${signedCount(change.evs)}</strong> EV registrations vs the same months a year earlier.</p>`
    : '<p class="map-rank-note">No year-over-year comparison for this state.</p>') : "";
  stateSummary.innerHTML = `
    ${changeDetails}
    <div class="map-metric-grid">
      <div class="metric"><span>${escapeHtml(primaryLabel)}</span><strong>${escapeHtml(primaryValue)}</strong></div>
      ${mapMetric(data.filters)==="registrations" ? `<div class="metric"><span>Evidence</span><strong>${item.status==="incomplete"?"Incomplete":item.registrationEvidence&&item.status==="complete"?"Complete saved scope":"Reported count"}</strong></div>` : `<div class="metric"><span>EV registrations</span><strong>${item.evTotal == null ? "Unavailable" : fmt.format(item.evTotal)}</strong></div>
      <div class="metric"><span>Total</span><strong>${item.total == null ? "Unavailable" : fmt.format(item.total)}</strong></div>`}
      <div class="metric"><span>Saved RTOs</span><strong>${Number.isSafeInteger(item.rtoCount) ? fmt.format(item.rtoCount) : "Unavailable"}</strong></div>
      ${comparisonMetrics}
    </div>
    ${dashboardDraft ? `<a class="secondary-action map-query-link" href="${escapeHtml(dashboardDraft)}">Open Dashboard filters</a><small class="map-rank-note">Explore the underlying registrations; review the filters before applying.</small>` : ""}
  `;
  if (Array.isArray(item.missingMonths)&&item.missingMonths.length) {
    const missing = item.missingMonths.filter(entry=>entry&&typeof entry.month==="string").map((entry) => `${entry.month}: ${(Array.isArray(entry.issues)?entry.issues:[]).map(mapIssueLabel).join(", ")}`).join("; ");
    stateSummary.insertAdjacentHTML("beforeend", `<p class="compare-empty">State figure unavailable. ${escapeHtml(missing)}. Refresh the missing months before comparing with VAHAN.</p>`);
  }

  if (data.rtoEvidenceStatus === "not_included") {
    rtoList.innerHTML = '<p class="map-rank-note">RTO-level observations are not included in this captured state aggregate.</p>';
    return;
  }
  if (mapMetric(data.filters) === "registrations") {
    const rows=Array.isArray(data.rtos)?data.rtos.filter(row=>typeof row?.rto==="string"&&row.rto.trim()):[];
    const names=new Map();for(const row of rows)names.set(row.rto,(names.get(row.rto)??0)+1);
    rtoList.innerHTML = rows.length ? rows.map(row => {
      const link = dashboardHref(item.state, row.rto);
      return `<article class="rto-card">
        <strong>${escapeHtml(row.rto)}</strong>
        <span>${row.registrationEvidence!==true||row.status!=="complete"||!Number.isSafeInteger(row.total)||row.total<0||names.get(row.rto)!==1||row.missingMonths?.length ? "Unavailable · incomplete saved scope" : `${fmt.format(row.total)} matching registrations`}</span>
        ${link ? `<a class="secondary-action map-query-link" href="${escapeHtml(link)}">Open Dashboard filters</a>` : ""}
      </article>`;
    }).join("") : '<p class="map-rank-note">No saved RTO rows match these filters.</p>';
    return;
  }
  window.VahanMapHotspots.render(rtoList, data.rtos, {
    hrefFor: rto => dashboardHref(item.state,rto),
    range: data.filters,
  });
}

function benchmarkLabel() {
  if (mapMetric() === "registrations") return "Average per covered state or UT";
  return mapCoverage?.totalStates === CLIENT_FETCH_STATES.length &&
    [...stateData.values()].filter((item) => Number.isFinite(mapValue(item))).length === CLIENT_FETCH_STATES.length
    ? "India EV share" : "Covered-state EV share";
}

function renderMapRankings() {
  const focusedState = stateSummary.contains(document.activeElement) ? document.activeElement.dataset.rankState : null;
  const isChange = mapColorMode === "change";
  selectedStateTitle.textContent = isChange ? "Biggest movers" : "State rankings";
  if (selectedLegendLevels.size) {
    stateSummary.innerHTML = '<p class="map-rank-note">Select a result from the color filter below.</p>';
    return;
  }
  const ranked = [...stateData.values()]
    .filter((item) => Number.isFinite(visibleValue(item)))
    .sort((a, b) => (isChange ? Math.abs(visibleValue(b)) - Math.abs(visibleValue(a)) : visibleValue(b) - visibleValue(a))
      || a.state.localeCompare(b.state)).slice(0, 5);
  stateSummary.innerHTML = ranked.length
    ? `<p class="map-rank-note">${isChange ? "Largest rises or falls in EV share, with EV registration changes." : `Top ${ranked.length} by ${mapMetric() === "registrations" ? "registrations" : "EV share"} among states and UTs with data.`}</p>
        <ol class="map-rankings">${ranked.map((item, index) =>
          `<li><button class="map-bucket-state" type="button" data-rank-state="${escapeHtml(item.state)}">
            <span class="map-rank-name"><span class="map-rank-number" aria-hidden="true">${index + 1}</span>${escapeHtml(item.state)}</span>
            <strong>${escapeHtml(visibleFormatted(item))}${isChange ? `<small>${signedCount(mapChange(item).evs)} EVs</small>` : ""}</strong>
          </button></li>`).join("")}</ol>`
    : `<p class="map-rank-note">${escapeHtml(isChange ? (previousMap ? "No states have comparable saved data for both periods." : changeNote()) : "No states or UTs have a value for these filters.")}</p>`;
  if (focusedState) [...stateSummary.querySelectorAll("[data-rank-state]")]
    .find((button) => button.dataset.rankState === focusedState)?.focus({ preventScroll: true });
}

stateSummary.addEventListener("click", (event) => {
  const button = event.target.closest("[data-rank-state]");
  if (!button) return;
  selectState(button.dataset.rankState);
  selectedStateTitle.focus();
});

function renderBucketList() {
  if (!mapBucketList) return;
  if (!selectedLegendLevels.size) {
    mapBucketList.innerHTML = "";
    return;
  }

  const activeLevels = [...selectedLegendLevels];
  const matchingStates = [...stateData.values()]
    .filter((item) => selectedLegendLevels.has(legendLevelFor(item)))
    .sort((left, right) => {
      const leftValue = visibleValue(left);
      const rightValue = visibleValue(right);
      if (leftValue === null && rightValue === null) return left.state.localeCompare(right.state);
      if (leftValue === null) return 1;
      if (rightValue === null) return -1;
      return rightValue - leftValue || left.state.localeCompare(right.state);
    });
  const title = activeLevels.map((level) => legendLabel(level)).join(", ");
  const statesMarkup = matchingStates.length
    ? matchingStates
      .map((item) => `
        <button type="button" class="map-bucket-state${selectedState === item.state ? " active" : ""}" data-bucket-state="${escapeHtml(item.state)}">
          <span>${escapeHtml(item.state)}</span>
          <strong>${escapeHtml(visibleFormatted(item))}</strong>
        </button>
      `)
      .join("")
    : `<p class="compare-empty">No states fall in this selected category for the current map data.</p>`;

  mapBucketList.innerHTML = `
    <section class="map-bucket-card">
      <div class="map-bucket-head">
        <span class="eyebrow">Selected bucket</span>
        <strong>${escapeHtml(title)}</strong>
        <small>${fmt.format(matchingStates.length)} state${matchingStates.length === 1 ? "" : "s"}</small>
      </div>
      <div class="map-bucket-states" role="region" aria-label="States in selected map colors" tabindex="0">
        ${statesMarkup}
      </div>
    </section>
  `;
}

async function loadMap(baseParams = null, syncDates = !baseParams) {
  const rangeError = baseParams ? null : validateMonthRange();
  if (rangeError) {
    setMapStatus(rangeError, "error");
    return;
  }
  autoMapCoverage.cancel();
  const request = ++mapSummaryRequest;
  activeMapJobId = null;
  setFetchButtonBusy(false);
  if (mapFetchProgress) mapFetchProgress.hidden = true;
  const params = new URLSearchParams(baseParams ?? currentParams());
  pendingMapSummary = { params, syncDates };
  autoCoverageNotice = false;
  const requestParams = new URLSearchParams(params);
  const needPrior = mapColorMode === "change";
  if (needPrior) requestParams.set("compare", "prior-year");
  setMapStatus("Loading saved map…", "pending");
  try {
    let response = await fetch(`/api/map/summary?${requestParams}`);
    let unavailable = "";
    if (needPrior && !response.ok) {
      const detail = await response.json().catch(() => null);
      unavailable = response.status === 400 ? detail?.error || "Choose an all-states EV-share query for up to 12 closed months."
        : "Prior-year data could not be loaded. Try Apply again.";
      if (request !== mapSummaryRequest) return;
      response = await fetch(`/api/map/summary?${params}`);
    }
    if (!response.ok) {
      const detail=[400,422].includes(response.status)?await response.json().catch(()=>null):null;
      throw new Error(typeof detail?.error==="string"?detail.error:`Map summary failed: ${response.status}`);
    }
    const data = await response.json();
    data.changeStatus = unavailable;
    if (request !== mapSummaryRequest) return;
    pendingMapSummary = null;
    appliedMapParams = acceptMapDates(params, data.filters, syncDates);
    renderMapData(data);
    if (needPrior) {
      autoMapCoverage.consider({
        mode: mapColorMode, current: data, prior: data.prior,
        isCurrent: () => request === mapSummaryRequest && mapColorMode === "change",
        run: ({ isCurrent, writeStatus }) => repairMapCoverage(writeStatus, { isCurrent, automatic: true }),
        writeStatus: (message, tone) => {
          autoCoverageNotice = true;
          setMapStatus(message, tone);
        },
      });
    }
    if (selectedState) await selectState(selectedState);
  } catch (error) {
    if (request !== mapSummaryRequest) return;
    pendingMapSummary = null;
    vehicleSegment = appliedMapParams?.get("vehicleSegment") ?? "";
    syncMapVehicles();
    setMapStatus(error.message, "error");
    if (!mapCoverage) {
      coverageText.textContent = "Saved coverage unavailable";
      stateSummary.innerHTML = '<p class="map-rank-note">Rankings unavailable. Try Apply again.</p>';
    }
  }
}

function renderMapData(data) {
  hideTooltip();
  syncMapVehicles();
  latestMapFilters = data.filters ?? null;
  latestMapStates = Array.isArray(data.states)?data.states:[];
  latestMapRefreshStatus = data.liveRefresh?.status ?? null;
  latestMapEvidenceSource = typeof data.freshness?.source==="string"?data.freshness.source:"Saved Map observation";
  mapCoverage = data.coverage;
  previousMap = data.prior ?? null;
  previousStates = new Map(window.VahanMapStateTable.normalizeRows(CLIENT_FETCH_STATES,previousMap?.states,"ev_share",previousMap?.filters?.state).map(item=>[item.state,item]));
  changeStatus = data.changeStatus ?? "";
  renderMapHandoff();
  const normalized=window.VahanMapStateTable.normalizeRows(CLIENT_FETCH_STATES,latestMapStates,mapMetric(),latestMapFilters?.state);
  const verifiedCount=normalized.filter(row=>row.status==="complete").length;
  const reportedCount=normalized.filter(row=>row.status==="reported").length;
  const totalStates=latestMapFilters?.state?1:CLIENT_FETCH_STATES.length;
  const availableStates=verifiedCount;
  mapCoverage={...data.coverage,availableStates,totalStates};
  window.VahanMapCoverage.render({...data,states:normalized,coverage:mapCoverage},previousMap?{...previousMap,states:[...previousStates.values()]}:null,appliedMapParams?.toString()??"",repairMapCoverage);
  const range = latestMapFilters?.from === latestMapFilters?.to
    ? latestMapFilters?.from : [latestMapFilters?.from, latestMapFilters?.to].filter(Boolean).join(" to ");
  coverageText.textContent = `${fmt.format(availableStates)} / ${fmt.format(totalStates)} states & UTs covered${range ? ` · ${range}` : ""}${latestMapFilters?.state?` · Scope: ${latestMapFilters.state}`:""}`;
  if(reportedCount)coverageText.textContent += ` · ${reportedCount} reported-only counts`;
  if(availableStates!==data.coverage.availableStates)coverageText.textContent += " · Source coverage could not be fully verified";
  const observed = data.coverage.observationWindow;
  if (observed) {
    const times=observed.completeStates>0?window.VahanUI?.formatObservationWindow(observed.from,observed.to):null;
    coverageText.textContent += ` · Saved observations: ${times??"unavailable"}`;
    if (availableStates < totalStates) coverageText.textContent += " · Partial coverage, not a national total";
    else if(latestMapFilters?.state) coverageText.textContent += " · Not a national total";
  }
  stateData=new Map(normalized.map(row=>[row.state,row]));
  if(selectedState&&latestMapFilters?.state&&selectedState!==latestMapFilters.state)resetZoom();
  renderMapHeading(data.filters);
  applyMapData(data.states);
  renderParsedFilters(data.filters);
  renderFetchProgress(data.liveRefresh);
  if (data.liveRefresh?.status === "pending") {
    const savedCount = data.liveRefresh.savedStateCount;
    const fetchCount = data.liveRefresh.fetchStateCount ?? data.liveRefresh.progress?.totalStates;
    setMapStatus(savedCount !== null && savedCount !== undefined && fetchCount !== null && fetchCount !== undefined
      ? `Showing saved map while VAHAN fetches in the background. Updating ${fmt.format(fetchCount)} state${fetchCount === 1 ? "" : "s"} as each fetch completes; ${fmt.format(savedCount)} saved state${savedCount === 1 ? "" : "s"} ${savedCount === 1 ? "is" : "are"} visible now.`
      : `Showing saved map while VAHAN fetches ${(data.liveRefresh.requiredMonths??[]).join(", ")} in the background.`, "pending");
  } else if (data.liveRefresh?.status === "complete") {
    const rows = data.liveRefresh.scraper?.runs?.reduce((sum, run) => sum + (run.rowsScraped ?? 0), 0) ?? 0;
    const complete = availableStates === totalStates && data.coverage.availableStates===availableStates;
    const evidenceLabel=mapMetric()==="registrations"?"registration evidence":"EV evidence";
    setMapStatus(complete
      ? (data.liveRefresh.source === "saved" ? "Saved data covers every requested state and month." : `Fetch complete. Received ${fmt.format(rows)} source rows for the map.`)
      : `${data.liveRefresh.source==="saved"?"Saved coverage is incomplete":"Fetch finished"}, but only ${fmt.format(availableStates)} of ${fmt.format(totalStates)} requested states have complete ${evidenceLabel}. Unavailable states need another source refresh.`,
    complete ? "success" : "warning");
  } else if (data.liveRefresh?.status === "failed") {
    setMapStatus(data.liveRefresh.error
      ? `Fetch failed: ${data.liveRefresh.error}`
      : "Fetch finished with errors. Saved rows are still shown.", "error");
  } else if (availableStates === 0) {
    setMapStatus("No complete saved data matches. Check Source & coverage to refresh.", "warning");
  } else {
    setMapStatus("");
  }
}

function renderMapHeading(filters = {}) {
  const nextMetric = mapMetric(filters);
  if (nextMetric !== currentLegendMetric || mapColorMode !== currentLegendMode) {
    currentLegendMetric = nextMetric;
    currentLegendMode = mapColorMode;
    selectedLegendLevels = new Set();
  }
  if (mapPanelTitle) {
    const baseTitle = nextMetric === "registrations"
      ? "Matching registrations by state"
      : "EV share by state";
    mapPanelTitle.textContent = baseTitle;
  }
  if (!mapLegend) return;
  const items = legendItems(filters);
  const baseline = comparisonBaseline(filters);
  const note = mapColorMode === "change" ? changeNote() : mapColorMode === "compare"
    ? `${benchmarkLabel()}: ${formatMapValue(baseline, filters)}`
    : nextMetric === "registrations"
      ? ([...stateData.values()].some(row=>row.status==="reported")?"Color shows matching counts; reported-only rows lack full proof":"Color shows states with complete matching registration counts")
      : "Color shows EV share bucket";
  mapLegend.innerHTML = `
    <div class="map-legend-head">
      <strong>Map legend</strong>
      ${mapColorMode === "change" && previousMap
        ? `<button class="map-coverage-toggle" type="button" data-map-coverage-toggle aria-controls="mapCoverageDetails" aria-expanded="${window.VahanMapCoverage.isOpen}">${escapeHtml(note)}</button>`
        : `<small>${escapeHtml(note)}</small>`}
    </div>
    <div class="map-legend-items">
      ${items
    .map(([level, label]) => `
        <button type="button" class="${level}${selectedLegendLevels.has(level) ? " active" : ""}" data-level="${level}" aria-pressed="${selectedLegendLevels.has(level)}">
          ${escapeHtml(label)}
        </button>
      `)
    .join("")}
    </div>
  `;
}

function toggleLegendLevel(level) {
  if (!level) return;
  if (selectedLegendLevels.has(level)) {
    selectedLegendLevels.delete(level);
  } else {
    selectedLegendLevels.add(level);
  }
  renderMapHeading(latestMapFilters ?? {});
  applyMapData([...stateData.values()]);
  mapLegend.querySelector(`[data-level="${CSS.escape(level)}"]`)?.focus({ preventScroll: true });
}

mapLegend?.addEventListener("click", (event) => {
  if (event.target.closest("[data-map-coverage-toggle]")) {
    window.VahanMapCoverage.toggle();
    return;
  }
  const button = event.target.closest("button[data-level]");
  if (!button) return;
  toggleLegendLevel(button.dataset.level);
});

mapBucketList?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-bucket-state]");
  if (!button) return;
  selectState(button.dataset.bucketState);
});

function setMapColorMode(mode) {
  mapColorMode = ["compare", "change"].includes(mode) ? mode : "heat";
  if (mapColorMode !== "change") {
    autoMapCoverage.cancel();
    if (autoCoverageNotice) setMapStatus("");
    autoCoverageNotice = false;
    window.VahanMapCoverage.close();
  }
  hideTooltip();
  for (const button of mapColorToggle?.querySelectorAll("[data-map-color-mode]") ?? []) {
    const active = button.dataset.mapColorMode === mapColorMode;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
  renderMapHeading(latestMapFilters ?? {});
  applyMapData([...stateData.values()]);
  if (selectedState) {
    if (latestStateDetailData?.state?.state === selectedState) {
      renderStateDetail(latestStateDetailData);
    }
  }
}

mapColorToggle?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-map-color-mode]");
  if (!button) return;
  const mode = button.dataset.mapColorMode;
  if (mapColorMode === mode) return;
  setMapColorMode(mode);
  if (mode === "change") {
    void loadMap(pendingMapSummary?.params ?? appliedMapParams ?? currentParams(), pendingMapSummary?.syncDates ?? false);
  }
});

mapVehicles?.addEventListener("click", event => {
  const button = event.target.closest("[data-map-vehicle]");
  if (!button || button.dataset.mapVehicle === vehicleSegment) return;
  vehicleSegment = button.dataset.mapVehicle;
  const params = new URLSearchParams(pendingMapSummary?.params ?? appliedMapParams ?? currentParams());
  if (vehicleSegment) params.set("vehicleSegment", vehicleSegment);
  else params.delete("vehicleSegment");
  void loadMap(params, pendingMapSummary?.syncDates ?? false);
});

function syncMapVehicles() {
  for (const button of mapVehicles?.querySelectorAll("[data-map-vehicle]") ?? []) {
    const active = button.dataset.mapVehicle === (appliedMapParams?.get("vehicleSegment") ?? "");
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
}

function renderParsedFilters(filters = {}) {
  if (!mapParsedFilters) return;
  const entries = [
    ["Metric", metricLabel(filters)],
    ["Fuel", filters.fuelType ?? filters.fuelSegment ?? (filters.fuelFilters?.length?"Selected fuels":"All fuels")],
    ["Exact fuel labels", filters.fuelFilters?.length ? filters.fuelFilters.join(", ") : mapMetric(filters)==="ev_share"?"Battery EV numerator; all-fuel denominator":"All"],
    ["Vehicle category", filters.vehicleCategories?.length ? filters.vehicleCategories.join(", ") : "All"],
    ["Vehicle class", filters.vehicleClasses?.length ? filters.vehicleClasses.join(", ") : "All"],
    ["Norms", filters.norms?.length ? filters.norms.join(", ") : "All"],
    ["Range", [filters.from, filters.to].filter(Boolean).join(" to ") || "Not set"],
  ];
  mapParsedFilters.innerHTML = `
    <div class="map-interpret-head">
      <span>Interpreted query</span>
    </div>
    <div class="map-interpret-grid">
    ${entries
    .map(([label, value]) => `
      <span class="map-filter-chip">
        <small>${escapeHtml(label)}</small>
        <strong>${escapeHtml(value)}</strong>
      </span>
    `)
    .join("")}
    </div>
  `;
}

function renderFetchProgress(liveRefresh) {
  if (!mapFetchProgress || !liveRefresh || !["pending", "complete", "failed"].includes(liveRefresh.status)) {
    if (mapFetchProgress && !activeMapJobId) mapFetchProgress.hidden = true;
    return;
  }

  const progress = liveRefresh.progress ?? {
    totalStates: CLIENT_FETCH_STATES.length,
    completedStates: 0,
    failedStates: liveRefresh.status === "failed" ? CLIENT_FETCH_STATES.length : 0,
    currentState: null,
    requiredMonths: liveRefresh.requiredMonths ?? [],
    states: CLIENT_FETCH_STATES.map((state) => ({
      state,
      status: liveRefresh.status === "failed" ? "failed" : "pending",
      rowsScraped: 0,
      error: liveRefresh.error ?? null,
    })),
  };
  const states = progress.states ?? [];
  const finished = (progress.completedStates ?? 0) + (progress.failedStates ?? 0);
  const total = progress.totalStates || states.length || 0;
  const pct = total ? Math.round((finished / total) * 100) : 0;
  const remaining = states.filter((item) => item.status === "pending");
  const running = states.find((item) => item.status === "running")?.state ?? progress.currentState;
  const failed = states.filter((item) => item.status === "failed");

  mapFetchProgress.hidden = false;
  mapProgressLabel.textContent =
    liveRefresh.status === "pending"
      ? liveRefresh.savedStateCount !== null && liveRefresh.savedStateCount !== undefined
        ? `Using ${fmt.format(liveRefresh.savedStateCount)} saved, fetching ${fmt.format(total)} missing`
        : `Fetching ${progress.requiredMonths?.join(", ") || "selected months"}`
      : liveRefresh.status === "complete"
        ? liveRefresh.source === "saved" ? "Using saved data" : "Fetch complete"
        : "Fetch finished with errors";
  mapProgressCount.textContent = `${fmt.format(finished)} / ${fmt.format(total)}`;
  mapProgressFill.style.width = `${pct}%`;
  mapCurrentState.textContent = running || (liveRefresh.status === "pending" ? "Starting browser" : "No active state");
  mapRemainingStates.textContent = remaining.length
    ? remaining.slice(0, 8).map((item) => item.state).join(", ") + (remaining.length > 8 ? `, +${remaining.length - 8} more` : "")
    : "None";

  mapProgressList.innerHTML = states
    .map((item) => `
      <span class="map-progress-chip ${escapeHtml(item.status)}" title="${escapeHtml(item.error ?? "")}">
        ${escapeHtml(item.state)}
      </span>
    `)
    .join("");

  if (failed.length && liveRefresh.status !== "pending") {
    mapRemainingStates.textContent = failed.slice(0, 5).map((item) => item.state).join(", ") + (failed.length > 5 ? `, +${failed.length - 5} failed` : "");
  }
}

function showStartingProgress() {
  const loadedStates = [...stateData.values()].filter((item) => item.status==="complete" || (item.registrationEvidence!==true&&item.status!=="incomplete"&&item.rowCount>0)).length;
  const missingStates = Math.max(CLIENT_FETCH_STATES.length - loadedStates, 0);
  const fallbackStates = CLIENT_FETCH_STATES.filter((state) => {
    const item=stateData.get(state);return !item||item.status==="incomplete"||(!item.status&&!item.rowCount);
  });
  renderFetchProgress({
    status: "pending",
    savedStateCount: loadedStates,
    fetchStateCount: missingStates,
    progress: {
      totalStates: missingStates,
      completedStates: 0,
      failedStates: 0,
      currentState: null,
      requiredMonths: currentParams().get("from") && currentParams().get("to")
        ? [`${currentParams().get("from")} to ${currentParams().get("to")}`]
        : [],
      states: fallbackStates.map((state) => ({
        state,
        status: "pending",
        rowsScraped: 0,
        error: null,
      })),
    },
    requiredMonths: currentParams().get("from") && currentParams().get("to")
      ? [`${currentParams().get("from")} to ${currentParams().get("to")}`]
      : [],
  });
}

function matchedMapStates(data) {
  const prior=new Map(window.VahanMapStateTable.normalizeRows(CLIENT_FETCH_STATES,data.prior?.states,"ev_share").map(row=>[row.state,row]));
  const valid=row=>row?.status==="complete"&&Number.isFinite(row.evShare);
  return window.VahanMapStateTable.normalizeRows(CLIENT_FETCH_STATES,data.states,"ev_share").filter(row=>valid(row)&&valid(prior.get(row.state))).length;
}

// An opaque job can only update the exact map scope that started it.
function mapScopeSignature(filters) {
  if(!filters||typeof filters!=="object"||Array.isArray(filters))return null;
  const stable=value=>Array.isArray(value)?value.map(stable).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))
    : value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])])):value;
  return JSON.stringify(stable(filters));
}
function matchesMapRefresh(data,jobId,expectedFilters,expectedPrior=null) {
  const expected=mapScopeSignature(expectedFilters),actual=mapScopeSignature(data?.filters);
  return Boolean(expected&&actual===expected&&data.liveRefresh?.jobId===jobId&&
    ["pending","complete","failed"].includes(data.liveRefresh.status)&&Array.isArray(data.states)&&data.coverage&&
    (!expectedPrior||(mapScopeSignature(data.prior?.filters)===mapScopeSignature(expectedPrior)&&Array.isArray(data.prior.states))));
}

async function repairMapCoverage(writeStatus, { isCurrent = () => true, automatic = false } = {}) {
  if (!previousMap || mapColorMode !== "change" || !appliedMapParams || !isCurrent()) return;
  if (!automatic) autoMapCoverage.cancel();
  if (activeMapJobId || fetchAllStatesBtn.disabled) throw new Error("Another map refresh is running.");
  const scope = appliedMapParams.toString();
  const version = mapSummaryRequest;
  const stillViewing = () => isCurrent() && mapColorMode === "change" &&
    mapSummaryRequest === version && appliedMapParams?.toString() === scope;
  const load = async (url, options) => {
    const response = await fetch(url, options);
    const data = await response.json();
    if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : "Could not check the fetch.");
    return data;
  };
  const write = (message, tone) => { if (stillViewing()) writeStatus(message, tone); };
  const paint = data => renderMapData({ ...data, liveRefresh: null });
  let matched = [...stateData.values()].filter(mapChange).length;
  if (automatic) write(`Checking for missing data · ${matched} of ${mapCoverage.totalStates} states matched.`, "pending");
  let data = await load(`/api/map/coverage-repair?${scope}`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify(automatic ? { automatic: true } : {}),
  });
  const jobId=data.liveRefresh?.jobId;
  const expectedFilters=structuredClone(data.filters),expectedPrior=structuredClone(data.prior?.filters??null);
  if(data.liveRefresh?.status==="pending"&&(typeof jobId!=="string"||!jobId||!expectedPrior||!matchesMapRefresh(data,jobId,expectedFilters,expectedPrior)))
    throw new Error("The coverage refresh could not be matched to this map.");
  for (let i = 0; data.liveRefresh?.status === "pending" && (automatic || i < 240); i++) {
    if (!stillViewing()) return;
    const runs = data.liveRefresh.scraper?.runs?.length ?? 0;
    if (automatic) {
      const next = matchedMapStates(data);
      if (next !== matched) { paint(data); matched = next; }
      write(`Fetching missing data · ${matched} of ${data.coverage.totalStates} states matched.`, "pending");
    } else {
      write(`Fetching ${data.repair.queued} missing state-months${runs ? ` · ${runs} source checks finished` : ""}.`, "pending");
    }
    await new Promise(resolve => setTimeout(resolve, 2500));
    if (!stillViewing()) return;
    data = await load(`/api/map-refresh/${encodeURIComponent(jobId)}`);
    if(!stillViewing())return;
    if(!matchesMapRefresh(data,jobId,expectedFilters,expectedPrior))
      throw new Error("The coverage refresh response did not match this map. Saved evidence is unchanged.");
  }
  if (!stillViewing()) return;
  if (data.liveRefresh?.status === "pending") {
    write("VAHAN fetch is still running. Check again later to resume watching it.", "warning");
    return;
  }
  paint(data);
  if (selectedState) void selectState(selectedState);
  if (!automatic) {
    write(data.liveRefresh?.status === "failed"
      ? "Some source checks failed. Coverage shows what is still missing."
      : data.repair?.queued ? "Fetch finished. Any data that could not be verified is still marked missing."
        : "No missing state-months to fetch.");
    return;
  }
  matched = matchedMapStates(data);
  const total = data.coverage.totalStates;
  const progress = `${matched} of ${total} states matched.`;
  if (data.repair?.deferred) {
    write(`VAHAN was checked recently · ${progress} See comparison coverage to retry.`, "warning");
  } else if (matched === total) {
    write(`All ${total} state comparisons are now covered.`, "success");
  } else if (data.liveRefresh?.status === "failed") {
    write(`Some VAHAN checks failed · ${progress} See comparison coverage to retry.`, "warning");
  } else {
    write(`Automatic check finished · ${progress} See comparison coverage for remaining gaps.`, "warning");
  }
}

async function startAllStatesFetch() {
  activeMapJobId = null;
  const rangeError = validateMonthRange();
  if (rangeError) {
    setMapStatus(rangeError, "error");
    if (mapFetchProgress) mapFetchProgress.hidden = true;
    return;
  }
  autoMapCoverage.cancel();
  pendingMapSummary = null;
  autoCoverageNotice = false;
  const request = ++mapSummaryRequest;
  const params = currentParams();
  setFetchButtonBusy(true);
  showStartingProgress();
  setMapStatus("Showing saved map while the all-state VAHAN fetch runs in the background.", "pending");
  try {
    const response = await fetch("/api/map/query", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(currentBody()),
    });
    const data = await response.json();
    if (request !== mapSummaryRequest) return;
    if (!response.ok) throw Object.assign(new Error(data.error ?? `Map fetch failed: ${response.status}`),{status:response.status});
    if(data.liveRefresh?.status==="pending"&&(typeof data.liveRefresh.jobId!=="string"||!data.liveRefresh.jobId||!matchesMapRefresh(data,data.liveRefresh.jobId,data.filters)))
      throw new Error("The returned fetch could not be matched to the Map scope. Saved evidence is unchanged.");
    const expectedFilters=structuredClone(data.filters);
    appliedMapParams = acceptMapDates(params, data.filters, true);
    renderMapData(data);
    if (selectedState) void selectState(selectedState);
    if (!data.liveRefresh?.jobId && mapColorMode === "change") void loadMap(appliedMapParams);
    if (data.liveRefresh?.jobId) {
      activeMapJobId = data.liveRefresh.jobId;
      void pollMapRefresh(activeMapJobId,expectedFilters).catch((error) => {
        if (request !== mapSummaryRequest) return;
        activeMapJobId = null;
        setFetchButtonBusy(false);
        if (mapFetchProgress) mapFetchProgress.hidden = true;
        setMapStatus(error.message, "error");
      });
    }
  } catch (error) {
    if (request === mapSummaryRequest) {
      if (mapFetchProgress) mapFetchProgress.hidden = true;
      setMapStatus(error.message, [409,429].includes(error.status)?"warning":"error");
    }
  } finally {
    if (request === mapSummaryRequest && !activeMapJobId) {
      setFetchButtonBusy(false);
    }
  }
}

async function pollMapRefresh(jobId,expectedFilters) {
  for (let attempt = 0; attempt < 240; attempt += 1) {
    if (activeMapJobId !== jobId) return;
    await new Promise((resolve) => setTimeout(resolve, 2500));
    if (activeMapJobId !== jobId) return;
    const response = await fetch(`/api/map-refresh/${encodeURIComponent(jobId)}`);
    if (activeMapJobId !== jobId) return;
    if (!response.ok) {
      if (mapFetchProgress) mapFetchProgress.hidden = true;
      setMapStatus(response.status===404?"The original Map refresh is no longer available. Saved data is still shown; fetch again to retry.":`Map fetch status failed: ${response.status}`, response.status===404?"warning":"error");
      if (activeMapJobId === jobId) {
        activeMapJobId = null;
        setFetchButtonBusy(false);
      }
      return;
    }
    const data = await response.json();
    if (activeMapJobId !== jobId) return;
    if(!matchesMapRefresh(data,jobId,expectedFilters)){
      activeMapJobId=null;
      setFetchButtonBusy(false);
      if(mapFetchProgress)mapFetchProgress.hidden=true;
      setMapStatus("The fetch response did not match this map. Saved evidence is unchanged.","warning");
      return;
    }
    renderMapData(data);
    if (data.liveRefresh?.status !== "pending") {
      activeMapJobId = null;
      setFetchButtonBusy(false);
      if (mapColorMode === "change") await loadMap(appliedMapParams);
      else if (selectedState) await selectState(selectedState);
      return;
    }
  }
  if (activeMapJobId === jobId) {
    setMapStatus("Fetch is still running. Refresh the map page later to see saved rows.", "warning");
    activeMapJobId = null;
    setFetchButtonBusy(false);
  }
}

mapFilters.addEventListener("submit", async (event) => {
  event.preventDefault();
  await loadMap();
});

fetchAllStatesBtn.addEventListener("click", startAllStatesFetch);
resetMapBtn.addEventListener("click", resetZoom);
mapZoomOutBtn?.addEventListener("click", resetZoom);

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

if (mapStateSelect) {
  for (const state of [...CLIENT_FETCH_STATES].sort((a, b) => a.localeCompare(b))) {
    const option = document.createElement("option");
    option.value = state;
    option.textContent = state;
    mapStateSelect.append(option);
  }
  mapStateSelect.addEventListener("change", () => {
    if (mapStateSelect.value) selectState(mapStateSelect.value);
    else resetZoom();
  });
}

renderMapSkeleton();
async function initializeMapPeriod() {
  const period = window.VahanMapPeriod;
  const currentMonth = period.currentIndiaMonth();
  const link = period.read(location.search, currentMonth);
  const fallback = period.previousMonth(currentMonth);
  const setDates = month => { mapFromInput.value = month; mapToInput.value = month; };
  setDates(link.month ?? fallback);
  if (link.requested) {
    if (link.month) return loadMap();
    coverageText.textContent = "Choose a period";
    setMapStatus("Map period link could not be verified. Choose dates and Apply.", "warning");
    return;
  }
  // The manifest is static. Never use it after the visitor has changed or submitted the draft.
  const initialDraft = currentParams().toString();
  const request = mapSummaryRequest;
  const initialMode = mapColorMode;
  let latest = null;
  setMapStatus("Finding the latest published month…", "pending");
  try {
    const response = await fetch("/insights-editions.json", {
      method:"GET", credentials:"same-origin", redirect:"error",
      cache:"no-store", signal:AbortSignal.timeout(2500)
    });
    if (response.ok) latest = period.latestPublishedMonth(await response.json(), currentMonth);
  } catch {}
  if (mapSummaryRequest !== request) return;
  if (currentParams().toString() !== initialDraft || mapColorMode !== initialMode) {
    coverageText.textContent = "Choose a period";
    setMapStatus("Apply your chosen dates to show the saved map.", "info");
    return;
  }
  setDates(latest ?? fallback);
  return loadMap();
}
void initializeMapPeriod();
