const comparisonScopes = {left:null, right:null};
const comparisonResults = {left:null, right:null};
const comparisonSnapshots = {left:null, right:null};
const comparisonEvidence = {left:null, right:null};
const compareParams = new URLSearchParams(location.search);
const compareOrigin = compareParams.get("from");
const fromShare = compareParams.getAll("from").includes("share");
const fromRecovery = !fromShare && compareParams.getAll("from").includes("recovery");
const fromNav = !fromShare && !fromRecovery && compareParams.getAll("from").includes("nav");
const fromDashboard = !fromShare && !fromRecovery && !fromNav && compareOrigin === "dashboard";
const fromMap = !fromShare && !fromRecovery && !fromNav && compareOrigin === "map";
const isStagedHandoff = fromDashboard || fromMap || fromShare || fromRecovery || fromNav;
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
const downloadCompareCsv = document.querySelector("#downloadCompareCsv");
const printCompare = document.querySelector("#printCompare");
const copyCompareSetup = document.querySelector("#copyCompareSetup");
const compareShareNote = document.querySelector("#compareShareNote");
const compareShareDialog = document.querySelector("#compareShareDialog");
const compareShareUrl = document.querySelector("#compareShareUrl");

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
let comparisonController = null;
function invalidateCompareRun() {
  activeCompareRun += 1;
  comparisonController?.abort();
  comparisonController = null;
  return activeCompareRun;
}
const driversPanel = document.querySelector("#compareDrivers");
const driversButton = document.querySelector("#loadCompareDrivers");
const driversTable = document.querySelector("#compareDriversTable");
let driversController = null;

function resetDrivers() {
  driversController?.abort();
  driversController = null;
  driversPanel.hidden = driversTable.hidden = true;
  document.querySelector("#compareDriversBasis").hidden = document.querySelector("#compareDriversSample").hidden = true;
  driversButton.hidden = false;
  driversButton.disabled = false;
  driversButton.textContent = "Load vehicle breakdown";
  setText("compareDriversNote", "See which vehicle segments account for the change.");
}

const dateMatchPanel = document.querySelector("#compareDateMatch");
const dateMatchButton = document.querySelector("#matchCompareDates");
const evPanel = document.querySelector("#compareEv");
let offeredDateMatch = null;

function resolvedCompareScope(data) {
  const filters = data?.filters;
  if (!filters || filters.unresolvedLocation || filters.ambiguousRtos?.length || (!filters.rto && filters.rtoSearch)
    || filters.excludedVehicleGroups?.length || !monthPattern.test(filters.from) || !monthPattern.test(filters.to)
    || filters.from > filters.to) return null;
  const sorted = values => [...new Set((values ?? []).map(value=>String(value).trim().toUpperCase()))].sort().join("|");
  // The structured API cannot express a distinct checkbox fuel context.
  if (filters.fuelFilters?.length && sorted(filters.fuelFilters) !== sorted(filters.selectedFuelTypes)) return null;
  const scope = VahanUI.editableScope({...filters,fuelType:/^all$/i.test(filters.fuelType ?? "") ? null : filters.fuelType});
  if (/^(?:all vahan4 running office|all rtos?)$/i.test(scope.rto ?? "")) scope.rto = null;
  if (/^india total$/i.test(scope.state ?? "")) scope.state = null;
  if (scope.fuelSegment === "ICE") scope.fuelSegment = "NON_EV";
  if ((scope.rto && !scope.state) || (scope.fuelSegment && !["EV","NON_EV"].includes(scope.fuelSegment))) return null;
  return scope;
}

function resetDateMatch() {
  offeredDateMatch = null;
  dateMatchPanel.hidden = true;
}

function renderDateMatch(left, right) {
  resetDateMatch();
  if (!draftNote.hidden) return;
  const a=resolvedCompareScope(left), b=resolvedCompareScope(right);
  const match=CompareDates.matchPeriods(a,b);
  if (!match) return;
  offeredDateMatch = [{...a,...match.a},{...b,...match.b}];
  setText("compareMatchedDates", match.calendar
    ? `A: ${periodLabel(match.a)} · B: ${periodLabel(match.b)}`
    : `Both: ${periodLabel(match.a)}`);
  dateMatchPanel.hidden = false;
}

dateMatchButton.addEventListener("click", () => {
  if (!offeredDateMatch || compareBtn.disabled) return;
  const [a,b] = offeredDateMatch;
  invalidateCompareRun();
  comparisonScopes.left=a; comparisonScopes.right=b;
  const keepSnapshot = (side,scope) => {
    const current=comparisonResults[side];
    // Keep an unchanged, complete answer if the match only narrowed the other side.
    return current?.filters?.from===scope.from && current?.filters?.to===scope.to
      && current.dataStatus==="complete" && !current.liveRefresh ? current : null;
  };
  comparisonSnapshots.left=keepSnapshot("left",a);
  comparisonSnapshots.right=keepSnapshot("right",b);
  leftQuery.value=VahanUI.describeScope(a);
  rightQuery.value=VahanUI.describeScope(b);
  leftDirty=rightDirty=true;
  resetDateMatch();
  setDraftNote("Matched dates are ready. Press Compare to apply them.");
  updateCompareReady();
  compareBtn.focus();
});

const monthZoom = window.CompareMonthZoom?.bind(document.querySelector("#compareMonthZoom"),{
  getSides:()=>[comparisonResults.left,comparisonResults.right],
  buildScope:result=>driverScope(result)?.scope ?? null,
});

const makerPanel = window.CompareMakers?.bind(document.querySelector("#compareMakers"));

function makerComparisonSide(data) {
  const scope = resolvedCompareScope(data);
  const f = data?.filters;
  if (!scope || !["complete","live"].includes(data.dataStatus) || data.liveRefresh?.status === "pending"
    || f.cappedFutureDateRange || !Number.isSafeInteger(data?.summary?.total) || data.summary.total < 0
    || monthsInScope(scope) > 24 || scope.from < "2015-01" || scope.to >= new Intl.DateTimeFormat("sv-SE",
      {year:"numeric", month:"2-digit", timeZone:"Asia/Kolkata"}).format(new Date())
    || ["excludedFuelTypes","excludedVehicleClasses","excludedVehicleCategories","excludedNorms"].some(key => scope[key]?.length)
    || (scope.fuelSegment === "NON_EV" && !scope.selectedFuelTypes?.length)) return null;
  return { scope, total: data.summary.total };
}

function resetCompareExtras() {
  resetDateMatch();
  window.CompareEV?.render(evPanel,null,null);
  monthZoom?.reset();
  makerPanel?.reset();
}

function driverScope(data) {
  const filters = data?.filters;
  if (!filters || window.VahanAnswerCoverage?.hasConflict(data) || !["complete","live"].includes(data.dataStatus) || data.liveRefresh?.status === "pending"
    || filters.unresolvedLocation || filters.ambiguousRtos?.length || (!filters.rto && filters.rtoSearch)
    || filters.cappedFutureDateRange || !Number.isSafeInteger(data.summary?.total)
    || !monthPattern.test(filters.from) || !monthPattern.test(filters.to) || !Array.isArray(data.trend) || data.trend.length > 24
    || filters.excludedVehicleGroups?.length
    || (filters.fuelFilters?.length && !filters.selectedFuelTypes?.length)) return null;
  const scope = resolvedCompareScope(data);
  if (!scope || [
    "selectedVehicleGroups","selectedVehicleCategories","selectedVehicleClasses",
    "excludedFuelTypes","excludedVehicleCategories","excludedVehicleClasses","excludedNorms",
  ].some(key => scope[key]?.length)) return null;
  return {scope, total:data.summary.total, trend:data.trend.map(({month,count})=>({month,count}))};
}

function showDriverOption() {
  const {left,right} = comparisonResults;
  if (!left || !right) return;
  driversPanel.hidden = false;
  if (!driverScope(left) || !driverScope(right)) {
    driversButton.hidden = true;
    setText("compareDriversNote", "This breakdown needs two complete results without vehicle segment filters.");
  } else if (!driversController && driversTable.hidden) {
    driversButton.hidden = false;
    setText("compareDriversNote", "See which vehicle segments account for the change.");
  }
}

function renderDrivers(data, totals) {
  if (!Array.isArray(data.rows) || data.rows.length !== 4 || new Set(data.rows.map(row=>row?.label)).size !== 4
    || data.rows.some(row => !row || typeof row.label !== "string" || ![row.a,row.b].every(n=>Number.isSafeInteger(n) && n>=0))
    || ["a","b"].some((key,i)=>data.rows.reduce((sum,row)=>sum+row[key],0)!==totals[i])) return false;
  const rows = data.rows.map(row=>({...row, change:row.b-row.a})).sort((a,b)=>Math.abs(b.change)-Math.abs(a.change));
  const body = document.querySelector("#compareDriversRows"), foot = document.querySelector("#compareDriversTotal");
  body.replaceChildren();
  foot.replaceChildren();
  function addRow(section, {label,a,b,change}) {
    const row = section.insertRow(), heading = document.createElement("th");
    heading.scope = "row"; heading.textContent = label; row.append(heading);
    row.insertCell().textContent = fmt.format(a);
    row.insertCell().textContent = fmt.format(b);
    const changeCell = row.insertCell();
    changeCell.textContent = formatChange(change);
    changeCell.className = change < 0 ? "drivers-down" : change > 0 ? "drivers-up" : "";
  }
  for (const row of rows) addRow(body,row);
  addRow(foot,{label:"Total",a:totals[0],b:totals[1],change:totals[1]-totals[0]});
  const [lead] = rows;
  const offset = rows.find(row=>row.change && Math.sign(row.change)!==Math.sign(lead.change));
  setText("compareDriversNote", !lead.change ? "The totals match across all vehicle segments."
    : `${lead.label} ${lead.change < 0 ? "fell" : "rose"} by ${fmt.format(Math.abs(lead.change))}.${offset ? ` ${offset.label} moved the other way by ${fmt.format(Math.abs(offset.change))}.` : ""}`);
  document.querySelector("#compareDriversSample").hidden = data.basis !== "fixture";
  document.querySelector("#compareDriversBasis").hidden = false;
  driversTable.hidden = false;
  driversButton.hidden = true;
  return true;
}

driversButton.addEventListener("click", async () => {
  const sides = [driverScope(comparisonResults.left),driverScope(comparisonResults.right)];
  if (sides.some(side=>!side) || driversController) return;
  const controller = new AbortController();
  driversController = controller;
  driversButton.disabled = true;
  setText("compareDriversNote", "Checking saved registrations…");
  try {
    const response = await fetch("/api/compare/segment-drivers", {
      method:"POST",cache:"no-store",headers:{"content-type":"application/json"},
      body:JSON.stringify({sides}),signal:controller.signal,
    });
    const data = await response.json();
    if (driversController !== controller) return;
    if (!response.ok) throw new Error("Breakdown unavailable");
    if (data.status !== "ready" || !renderDrivers(data,sides.map(side=>side.total))) {
      setText("compareDriversNote", "No saved breakdown matches both totals and date ranges.");
      driversButton.hidden = true;
    }
  } catch {
    if (driversController !== controller) return;
    setText("compareDriversNote", "Couldn’t load the breakdown. Try again.");
    driversButton.textContent = "Try again";
  } finally {
    if (driversController === controller) { driversController = null; driversButton.disabled = false; }
  }
});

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
  copyCompareSetup.hidden = !shareSetupLink();
  if (!isStagedHandoff) return;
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
  setText(`${prefix}Total`, "—");
  document.querySelector(`#${prefix}QuickTotal`).hidden = true;
  setText(`${prefix}QuickFilters`, "");
  setText(`${prefix}Observed`, "");
  const warningsEl = document.querySelector(`#${prefix}Warnings`);
  if (warningsEl) {
    warningsEl.hidden = true;
    warningsEl.innerHTML = "";
  }
  comparisonEvidence[prefix] = null;
  const coverage=document.querySelector(`#${prefix}MonthlyCoverage`);if(coverage){coverage.open=false;coverage.hidden=true;coverage.replaceChildren();}
  document.querySelector(`#${prefix}CoverageText`).hidden=true;
  document.querySelector(`#${prefix}Evidence`).hidden = true;
}

function setDraftNote(message = "") {
  downloadCompareCsv.hidden = true;
  if(printCompare)printCompare.hidden=true;
  copyCompareSetup.hidden = true;
  compareShareNote.hidden = true;
  compareShareNote.textContent = "";
  draftNote.hidden = !message;
  draftNote.textContent = message;
  if (message) makerPanel?.reset();
  copyCompareSetup.hidden = !shareSetupLink();
}

function resetCompareState(message = "Run both queries to compare totals.") {
  ComparisonChart.clear();
  resetDrivers();
  resetCompareExtras();
  setDraftNote();
  comparisonResults.left = comparisonResults.right = null;
  copyCompareSetup.hidden = !shareSetupLink();
  deltaSummary.textContent = message;
  compareInsight.hidden = true;
  chartPanel.hidden = evidencePanel.hidden = sideDetails.hidden = quickTotals.hidden = sharedFilters.hidden = true;
  evidencePanel.open = sideDetails.open = false;
  doubleBarChart.replaceChildren();
  resetSide("left", leftQuery.value.trim());
  resetSide("right", rightQuery.value.trim());
}

function setMode(nextMode) {
  if (!isStagedHandoff) comparisonScopes.left = comparisonScopes.right = null;
  invalidateCompareRun();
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
  if (!isStagedHandoff || fromNav) {
    if (!leftDirty) leftQuery.value = modeConfig[nextMode].left;
    if (!rightDirty) rightQuery.value = modeConfig[nextMode].right;
  } else {
    leftQuery.placeholder = fromRecovery?"Enter baseline query or choose filters":"Choose baseline filters";
    rightQuery.placeholder = "Choose filters or enter a query";
  }
  resetCompareState(fromMap
    ? (leftQuery.value && rightQuery.value ? "States and filters are set from the map. Press Compare to run." : "This map selection is unavailable. Edit both filters or return to the map.")
    : fromDashboard ? "Choose what to compare against your baseline." : fromShare
      ? (leftQuery.value&&rightQuery.value ? "Shared filters are ready. Review them, then press Compare." : "This shared setup could not be verified. Edit both filters.")
      : fromRecovery ? "Enter both registration scopes, then press Compare. Nothing has been fetched yet." : fromNav ? "Review the example queries or edit both scopes. Press Compare to fetch results." : "Press Compare to run this view.");
  if (isStagedHandoff) showDashboardBaseline();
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
      [data.liveRefresh?.status==="deferred" ? null : statusMessages[data.dataStatus], scraperMessage, ...(data.warnings ?? [])]
        .filter(Boolean)
        .filter((message) => !/(decode.*failed.*fallback|gemini.*decode.*failed)/i.test(message)),
    ),
  ];
}

function statusLabel(data) {
  if (data.liveRefresh?.status === "deferred") return data.rows?.length ? data.dataStatus==="partial"?"Partial":"Saved only" : "Unavailable";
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

function verifiedFuelMap(data) {
  if (!data || window.VahanAnswerCoverage?.hasConflict(data) || !["complete", "live"].includes(data.dataStatus) || data.liveRefresh?.status === "pending") return null;
  const total = data.summary?.total;
  if (!Number.isSafeInteger(total) || total <= 0 || !Array.isArray(data.fuelBreakdown) || !data.fuelBreakdown.length) return null;
  const fuels = new Map();
  for (const {fuelType, count} of data.fuelBreakdown) {
    if (typeof fuelType !== "string" || !fuelType.trim() || !Number.isSafeInteger(count) || count < 0) return null;
    const key = fuelType.trim().toUpperCase();
    fuels.set(key, (fuels.get(key) ?? 0) + count);
  }
  return [...fuels.values()].reduce((sum, value) => sum + value, 0) === total ? {total, fuels} : null;
}

function renderFuelComparison() {
  const {left, right} = comparisonResults;
  sideDetails.hidden = !left || !right;
  const note = document.querySelector("#fuelCoverageNote");
  const table = document.querySelector("#compareFuelTable");
  const body = document.querySelector("#compareFuelRows");
  body.replaceChildren();
  const a = verifiedFuelMap(left), b = verifiedFuelMap(right);
  table.hidden = !a && !b;
  note.textContent = a && b ? "Share of each query’s registrations. Change is B minus A."
    : a || b ? `No verified fuel split for ${a ? "B" : "A"}.` : "Neither result has a verified fuel split.";
  const fuels = [...new Set([...(a?.fuels.keys() ?? []), ...(b?.fuels.keys() ?? [])])];
  const count = (side, fuel) => side ? side.fuels.get(fuel) ?? 0 : null;
  const share = (side, fuel) => side ? 100 * count(side, fuel) / side.total : null;
  const label = (side, fuel) => side ? `${fmt.format(count(side, fuel))} / ${share(side, fuel).toFixed(1)}%` : "Unavailable";
  fuels.sort((x,y) => Math.max(share(a,y) ?? 0,share(b,y) ?? 0) - Math.max(share(a,x) ?? 0,share(b,x) ?? 0));
  for (const fuel of fuels) {
    const row = body.insertRow(), title = document.createElement("th");
    title.scope = "row";
    title.textContent = fuel;
    row.append(title);
    const delta = a && b ? Number((share(b, fuel) - share(a, fuel)).toFixed(1)) : null;
    for (const value of [label(a,fuel), label(b,fuel), delta === null ? "—" : `${delta > 0 ? "+" : ""}${delta.toFixed(1)} pp`]) row.insertCell().textContent = value;
  }
}

function renderDoubleBars(leftData, rightData, leftQueryText = "", rightQueryText = "") {
  chartPanel.hidden = !(leftData.trend?.length || rightData.trend?.length);
  if (!chartPanel.hidden) ComparisonChart.render(leftData, rightData, leftQueryText, rightQueryText);
}

function renderEvidence(prefix, data, status) {
  evidencePanel.hidden = false;
  document.querySelector(`#${prefix}Evidence`).hidden = false;
  const time = window.VahanUI?.observationMillis(data.freshness?.lastFetchedAt) ?? null;
  const when = window.VahanUI?.formatObservation(data.freshness?.lastFetchedAt);
  window.VahanAnswerCoverage?.render(document.querySelector(`#${prefix}CoverageText`),document.querySelector(`#${prefix}MonthlyCoverage`),data,prefix==="left"?"Baseline A":"Comparison B");
  comparisonEvidence[prefix] = { status, source: data.freshness?.source, time, when, warnings: dataWarnings(data) };
  const { left, right } = comparisonEvidence;
  const sharedSource = left?.source && left.source === right?.source ? left.source : "";
  const shared = document.querySelector("#compareSharedSource");
  const sharedTime = left?.time != null && left.time === right?.time ? left.time : null;
  shared.textContent = [sharedSource, sharedTime != null && `Fetched ${left.when} (oldest snapshot)`].filter(Boolean).join(" · ");
  shared.hidden = !shared.textContent;
  const sharedWarnings = left?.warnings.filter((warning) => right?.warnings.includes(warning)) ?? [];
  renderEvidenceWarnings(document.querySelector("#compareSharedWarnings"), sharedWarnings, "li");
  for (const side of ["left", "right"]) {
    const entry = comparisonEvidence[side];
    if (!entry) continue;
    setText(`${side}Source`, [entry.status, !sharedSource && entry.source, sharedTime == null && entry.time != null && `Fetched ${entry.when} (oldest snapshot)`].filter(Boolean).join(" · "));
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
  if(window.VahanAnswerCoverage?.hasConflict(data))status="Evidence conflict";
  const statusEl = document.querySelector(`#${prefix}Status`);
  if (statusEl) {
    statusEl.textContent = status;
    statusEl.className = `status-pill ${status==="Evidence conflict"?"warning":statusClass(data)}`;
    statusEl.hidden = status === "Loaded" || status === "Live";
  }
  setText(`${prefix}QueryLabel`, query);
  const trusted = !["missing","fetch_failed"].includes(data.dataStatus) && !(data.dataStatus === "refreshing" && !data.rows?.length);
  setText(`${prefix}Total`, trusted ? fmt.format(data.summary.total) : "—");
  const observed=window.VahanUI?.formatObservation(data.freshness?.lastFetchedAt);
  setText(`${prefix}Observed`,trusted?(observed?"Oldest fetch: "+observed:"Fetch time unavailable"):"");
  const scope = data.filters ?? {};
  const location = scope.rto && !/^all\b/i.test(scope.rto) ? scope.rto : scope.state;
  setText(`${prefix}QuickScope`, [location, periodLabel(scope)].filter(Boolean).join(" · "));
  renderScopeQualifiers();
  quickTotals.hidden = false;
  document.querySelector(`#${prefix}QuickTotal`).hidden = false;
  renderEvidence(prefix, data, status);
  renderFuelComparison();
  showDriverOption();

}

async function fetchQuery(query, signal) {
  const response = await fetch("/api/query", {
    method: "POST",
    cache: "no-store",
    signal,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(typeof query === "string" ? { query } : query),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error ?? `Query failed: ${response.status}`);
  }
  return response.json();
}

async function pollQueryRefresh(jobId, signal) {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    signal.throwIfAborted();
    await new Promise((resolve) => setTimeout(resolve, 2500));
    signal.throwIfAborted();
    const response = await fetch(`/api/query-refresh/${encodeURIComponent(jobId)}`, { cache: "no-store", signal });
    if (!response.ok) throw new Error(`Live refresh failed: ${response.status}`);
    const data = await response.json();
    signal.throwIfAborted();
    if(data?.liveRefresh?.jobId !== jobId) throw new Error("Refresh response did not match this comparison.");
    if (data.liveRefresh.status === "pending") continue;
    if (!["complete","failed"].includes(data.liveRefresh.status) || !data.filters ||
        !Number.isSafeInteger(data.summary?.total) || data.summary.total < 0 ||
        !Array.isArray(data.rows) || !Array.isArray(data.trend) ||
        data.trend.some(point=>!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(point?.month??"")||!Number.isSafeInteger(point.count)||point.count<0) ||
        new Set(data.trend.map(point=>point.month)).size!==data.trend.length ||
        data.trend.reduce((sum,point)=>sum+point.count,0)!==data.summary.total) {
      throw new Error("Refresh response lacked valid registration evidence.");
    }
    return data;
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

function comparisonCsv() {
  if(!draftNote.hidden)return null;
  return window.VahanCompareExport?.build(comparisonResults.left,comparisonResults.right,leftQuery.value.trim(),rightQuery.value.trim())??null;
}

printCompare?.addEventListener("click",()=>{
  if(!draftNote.hidden||!comparisonCsv())return;
  window.VahanComparePrint?.print(comparisonResults.left,comparisonResults.right,leftQuery.value.trim(),rightQuery.value.trim());
});
downloadCompareCsv.addEventListener("click",()=>{
  const csv=comparisonCsv();
  if(!csv)return;
  const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
  const a=document.createElement("a");
  a.href=url;a.download="vahan-comparison.csv";
  document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
});

function shareSetupLink() {
 // Explicitly selected scopes can be shared without collection. If either side
 // is unparsed text, only an unedited resolved response can supply that scope.
 if(!leftQuery.value.trim()||!rightQuery.value.trim())return null;
 const scopeFor=side=>comparisonScopes[side]??(draftNote.hidden?resolvedCompareScope(comparisonResults[side]):null);
 const left=scopeFor("left"),right=scopeFor("right");
 return window.VahanCompareShare?.build(left,right,currentMode)??null;
}
copyCompareSetup.addEventListener("click",async()=>{
 const href=shareSetupLink();
 if(!href)return;
 const url=new URL(href,location.origin).href;
 try{
   if(!navigator.clipboard?.writeText)throw Error("Clipboard unavailable");
   await navigator.clipboard.writeText(url);
   compareShareNote.textContent=location.hostname==="localhost"||location.hostname==="127.0.0.1"?"Local preview link copied. It works only while this review server is running.":"Setup link copied. It opens editable filters, not saved results.";
   compareShareNote.hidden=false;
 }catch{
   compareShareUrl.value=url;
   compareShareDialog.showModal();
   compareShareUrl.focus();
   compareShareUrl.select();
 }
});
document.querySelector("#closeCompareShare").addEventListener("click",()=>compareShareDialog.close());
compareShareDialog.addEventListener("close",()=>copyCompareSetup.focus());
function renderDelta(leftData, rightData) {
  downloadCompareCsv.hidden = !comparisonCsv();
  if(printCompare)printCompare.hidden=downloadCompareCsv.hidden;
  copyCompareSetup.hidden = !shareSetupLink();
  const sides = [leftData, rightData];
  const unavailable = (data) => ["missing", "fetch_failed"].includes(data.dataStatus)
    || (data.dataStatus === "refreshing" && !data.rows?.length);
  compareInsight.hidden = true;
  const budgetNotice=sides.some(data=>data.liveRefresh?.reason==="scope_budget") ?
    "Choose a smaller period or fewer fuel labels to request live data." : "";
  const capacityNotice=sides.some(data=>data.liveRefresh?.reason==="queue_capacity") ?
    "Live refresh is busy; compare again later for updated data." : "";
  if(sides.some(data=>window.VahanAnswerCoverage?.hasConflict(data))){
    deltaSummary.textContent="Difference withheld because the monthly evidence needs checking.";
    compareInsight.textContent="Inspect Source & coverage for conflicting or malformed observations. No comparison CSV is available.";
    compareInsight.hidden=false;
    dateMatchPanel.hidden=true;window.CompareEV?.render(evPanel,null,null);makerPanel?.reset();
    chartPanel.hidden=true;driversPanel.hidden=true;return;
  }
  renderDateMatch(leftData,rightData);
  window.CompareEV?.render(evPanel,leftData,rightData);
  const makerSides = sides.map(makerComparisonSide);
  makerPanel?.setSides(draftNote.hidden && makerSides.every(Boolean) ? makerSides : null,
    sides.every(side => side.persistenceStatus === "fixture") || sides.some(side => /fixture/i.test(side.freshness?.source ?? "")));
  if (sides.some(unavailable)) {
    deltaSummary.textContent = "Difference unavailable until both results have data.";
    compareInsight.textContent=[budgetNotice,capacityNotice].filter(Boolean).join(" ");
    compareInsight.hidden=!compareInsight.textContent;
    return;
  }
  const { diff, pct } = computeDelta(leftData, rightData);
  const openMonth=sides.some(data=>window.VahanAnswerCoverage?.model(data)?.counts.provisional>0);
  const provisional = openMonth||sides.some((data) => ["partial", "stale", "refreshing"].includes(data.dataStatus) || ["pending","deferred"].includes(data.liveRefresh?.status));
  deltaSummary.innerHTML = `
    <div class="compare-verdict">
      <strong>${provisional ? "Difference in available data" : diff ? `${formatChange(diff)} registrations` : "Same total"}</strong>
      <span>${provisional ? formatChange(diff) : pct === null ? "Percentage unavailable (A is zero)" : `${formatPct(pct)} vs A`}</span>
    </div>`;
  const [leftMonths,rightMonths] = sides.map(({ filters }) => monthsInScope(filters));
  const unequal = leftMonths && rightMonths && leftMonths !== rightMonths;
  const notes = [
    unequal && `Different period lengths: A ${leftMonths} mo., B ${rightMonths} mo.`,
    provisional && "A result is incomplete, saved only, or updating. See Source & coverage.",
    openMonth && "At least one period includes the current month. Figures are provisional and percentage change is withheld.",
    budgetNotice,capacityNotice,
  ].filter(Boolean);
  compareInsight.hidden = !notes.length;
  compareInsight.textContent = notes.join(" ");
}

async function refreshPendingCompare(runId, signal, leftQueryText, rightQueryText, leftData, rightData) {
  // Identical A/B scopes can be attached to the same server job. Poll once,
  // while preserving each side's own cached fallback if the check fails.
  const jobs = new Map();
  const staleSide = (data,message,liveRefresh) => ({
    ...data, dataStatus: data.rows?.length ? "stale" : "fetch_failed",
    liveRefresh: liveRefresh ?? { ...data.liveRefresh, status:"failed" },
    warnings: [...new Set([...(data.warnings ?? []),message])],
  });
  const refresh = async (data) => {
    if (data.liveRefresh?.status !== "pending") return data;
    const jobId = data.liveRefresh.jobId;
    if (typeof jobId !== "string" || !jobId.trim() || jobId.length > 160)
      return staleSide(data,"The refresh identifier is unavailable. Compare again to retry.");
    try {
      if (!jobs.has(jobId)) jobs.set(jobId,pollQueryRefresh(jobId,signal));
      const result = await jobs.get(jobId);
      if (result.liveRefresh.status === "failed" && !result.rows.length && data.rows?.length)
        return staleSide(data,"Refresh failed; retained saved registration evidence.",result.liveRefresh);
      return result;
    } catch (error) {
      if (signal.aborted) return data;
      return staleSide(data,`Refresh could not be verified. ${error.message}`);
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
  if (isStagedHandoff && (!leftQuery.value.trim() || !rightQuery.value.trim())) return;
  const runId = invalidateCompareRun();
  const controller = new AbortController();
  comparisonController = controller;
  comparisonResults.left = comparisonResults.right = null;
  setDraftNote();
  ComparisonChart.clear();
  resetDrivers();
  resetCompareExtras();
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
      ?? fetchQuery(comparisonScopes[side] ? { filters: comparisonScopes[side] } : query, controller.signal);
    const outcomes = await Promise.allSettled([getSide("left", left), getSide("right", right)]);
    if (activeCompareRun !== runId) return;
    const [leftData, rightData] = outcomes.map((entry) => entry.status === "fulfilled"
      ? entry.value : unavailableSide(entry.reason?.message ?? "The query could not be loaded."));
    renderSide("left", left, leftData);
    renderSide("right", right, rightData);
    renderDoubleBars(leftData, rightData, left, right);
    renderDelta(leftData, rightData);

    if (leftData.liveRefresh?.status === "pending" || rightData.liveRefresh?.status === "pending") {
      refreshPendingCompare(runId, controller.signal, left, right, leftData, rightData);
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
document.querySelector('#differenceChartMode').addEventListener('click', () => ComparisonChart.setMode('difference'));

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
  if (fromMap || fromShare || fromRecovery || fromNav) {
    invalidateCompareRun();
    compareBtn.textContent = "Compare";
    resetCompareState(fromMap ? "States swapped. Press Compare to run." : "Scopes swapped. Press Compare to run.");
    updateCompareReady();
    return;
  }
  runCompare(new Event("submit"));
});
function onCompareInput(prefix) {
  resetDateMatch();
  compareShareNote.hidden = true;
  compareShareNote.textContent = "";
  comparisonScopes[prefix] = comparisonSnapshots[prefix] = null;
  if (prefix === "left") leftDirty = true;
  else rightDirty = true;
  if (!isStagedHandoff) {
    if (compareBtn.disabled) {
      invalidateCompareRun();
      compareBtn.disabled = false;
      compareBtn.textContent = "Compare";
      resetCompareState("Press Compare to run the updated queries.");
    } else if (comparisonResults.left || comparisonResults.right) {
      // Keep the previous evidence and its chart together; draft text is not a result.
      invalidateCompareRun();
      const wasRefreshing = Object.values(comparisonResults).some(result=>result?.liveRefresh?.status==="pending");
      setDraftNote(wasRefreshing ? "Showing the previous saved result. Live checking is paused for this draft. Press Compare to apply your edits." : "Showing the previous result. Press Compare to apply your edits.");
    }
    return;
  }
  if (comparisonResults[prefix] || compareBtn.textContent === "Comparing...") {
    invalidateCompareRun();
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
 } else if (fromShare) {
  const handoff = window.VahanCompareShare?.read(location.search);
  for(const [side,input] of [["left",leftQuery],["right",rightQuery]]){
    comparisonScopes[side]=handoff?.[side]??null;
    input.value=comparisonScopes[side]?VahanUI.describeScope(comparisonScopes[side]):"";
  }
  currentMode=handoff?.mode??"month";
 } else if (fromRecovery) {
  leftQuery.value="";rightQuery.value="";
} else if (fromMap) {
  const handoff = window.VahanMapCompareHandoff?.read(location.search);
  for (const [side, input] of [["left", leftQuery], ["right", rightQuery]]) {
    comparisonScopes[side] = handoff?.[side] ?? null;
    input.value = comparisonScopes[side] ? VahanUI.describeScope(comparisonScopes[side]) : "";
  }
}
setMode(fromMap ? "location" : fromShare ? currentMode : "month");
if (!isStagedHandoff) runCompare(new Event("submit"));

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
      if(prefix==="left") leftDirty=true; else rightDirty=true;
      input.value = VahanUI.describeScope(filters);
      if (isStagedHandoff) {
        invalidateCompareRun();
        compareBtn.textContent = "Compare";
        resetCompareState("Filters are set. Press Compare when both sides are ready.");
        showDashboardBaseline();
      } else {
        await runCompare(new Event("submit"), { throwOnError: true });
      }
    },
  }));
}
