import { RTO_DAILY_CATEGORY_FILTERS, RTO_DAILY_FUEL_FILTERS, strictRegistrationCount } from "./rto-registration-scopes.mjs";
export const DAILY_REGISTRATION_METRIC_KIND = "registration_month_to_date";
export const DAILY_REGISTRATION_SOURCE_CONTRACT = "public-registration-mtd-v1";
export const DAILY_REGISTRATION_REASON = "Daily registrations require compatible, consecutive Public Dashboard monthly-registration observations. Missing, mixed-month, stale, or invalid evidence is never converted to zero.";
export const DAILY_REGISTRATION_TIMEZONE = "Asia/Kolkata";

const categories = ["2W", "3W", "4W"];
const fuelGroups = ["EV", "ICE"];

export function buildDailyRegistrationEvidence({ date, rows = [], state=null, rto=null } = {}) {
  const expected={state,rto};
  rows=Array.isArray(rows)?rows.filter(row=>row&&typeof row==="object"):[];
  const previousDate = addDays(date, -1);
  const twoDaysAgo = addDays(date, -2);
  const currentRows = rows.filter((row) => row.snapshotDate === date);
  const previousRows = rows.filter((row) => row.snapshotDate === previousDate);
  const priorRows = rows.filter((row) => row.snapshotDate === twoDaysAgo);
  const currentValidation = validateObservationSet(currentRows, date,expected);
  const sourceMonthToDate = totalsForRows(currentValidation.valid ? currentRows : []);
  const today = compareObservationSets(currentRows, previousRows, date, previousDate,expected);
  const priorDay = compareObservationSets(previousRows, priorRows, previousDate, twoDaysAgo,expected);
  const categoryRows = categories.map((vehicleCategory) => {
    const ev = today.values.get(`EV|${vehicleCategory}`) ?? null;
    const ice = today.values.get(`ICE|${vehicleCategory}`) ?? null;
    return { vehicleCategory, period: metricSet(ev, ice), status: ev === null || ice === null ? "unavailable" : correctionStatus(ev, ice), reason: today.reason };
  });
  const todayTotals = totalsFromValues(today.values);
  const previousTotals = totalsFromValues(priorDay.values);
  const categoryCorrection=categoryRows.some(row=>row.status==="correction");
  const verifiedShare=categoryCorrection?null:share(todayTotals.ev,todayTotals.total);
  const todayReason = today.eligible ? null : today.reason;
  const previousReason = priorDay.eligible ? null : priorDay.reason;
  const oemEvidence = currentRows.map((row) => row.qualityFlags?.sourceEvidence?.oem).filter(Boolean);
  const oemVerified = currentValidation.valid && oemEvidence.length === 6 && oemEvidence.every((item) => item.status === "verified");
  const oemReason = oemVerified ? null : oemEvidence.find((item) => item.status === "unavailable")?.reason
    || "The monthly maker source contract is not verified for all six RTO segments.";
  return {
    status: today.eligible ? categoryCorrection?"correction":correctionStatus(todayTotals.ev, todayTotals.ice) : "unavailable",
    reason: todayReason,
    date,
    timezone: DAILY_REGISTRATION_TIMEZONE,
    baselineEligible: today.eligible,
    previousDayEligible: priorDay.eligible,
    sourceMonthToDate,
    sourceScopes: currentValidation.valid ? currentRows.map((row) => ({ fuelGroup: row.fuelGroup, vehicleCategory: row.vehicleCategory, total: strictRegistrationCount(row.reportTotal) })) : [],
    comparisonScopes: today.eligible ? categories.flatMap(vehicleCategory=>fuelGroups.map(fuelGroup=>{
      const key=`${fuelGroup}|${vehicleCategory}`,current=currentRows.find(row=>scopeKey(row)===key);
      const prior=String(date).endsWith("-01")?null:previousRows.find(row=>scopeKey(row)===key);
      const currentProof=sourceEvidence(current).validation,priorProof=prior?sourceEvidence(prior).validation:null;
      return {fuelGroup,vehicleCategory,current:strictRegistrationCount(current.reportTotal),
        prior:prior?strictRegistrationCount(prior.reportTotal):null,
        priorDate:prior?previousDate:null,requestHash:currentProof.requestHash,
        responseHash:currentProof.responseHash,priorResponseHash:priorProof?.responseHash??null,
        priorObservedAt:priorProof?.observedAt??null};
    })) : [],
    todayBreakdown: todayTotals,
    previousDayBreakdown: previousTotals,
    previousDayRegistrations: field(previousTotals.total, previousDate, previousReason),
    evRegistrations: field(todayTotals.ev, date, todayReason),
    iceRegistrations: field(todayTotals.ice, date, todayReason),
    evShare: field(verifiedShare, date, todayReason ?? (verifiedShare===null?"EV share is unavailable for a zero denominator or signed source correction.":null)),
    rank: field(null, date, "Rank is published only when daily EV registration changes are valid for all 100 frozen RTOs."),
    rankDefinition: "Rank by today's EV registration change across the complete frozen 100-RTO cohort",
    categories: categoryRows,
    oem: { status: oemVerified ? "verified" : "unavailable", reason: oemReason },
    freshness: {
      status: today.eligible ? (String(date).endsWith("-01") ? "month_start_observation_verified" : "comparison_verified") : "unverified",
      reason: today.reason,
      requestHashes: currentRows.map((row) => sourceEvidence(row)?.validation?.requestHash).filter(Boolean),
      responseHashes: currentRows.map((row) => sourceEvidence(row)?.validation?.responseHash).filter(Boolean),
      collectedAt: currentRows.map((row) => row.scrapedAt).filter(Boolean).sort(),
    },
  };
}

function compareObservationSets(currentRows, previousRows, currentDate, previousDate,expected) {
  const current = validateObservationSet(currentRows, currentDate,expected);
  if (!current.valid) return { eligible: false, reason: current.reason, values: new Map() };
  // On the first calendar day, an explicit current-month observation covers
  // that day alone. No previous-month subtraction or invented zero is needed.
  if (String(currentDate).endsWith("-01")) {
    return { eligible: true, reason: null, values: new Map(currentRows.map((row) => [scopeKey(row), strictRegistrationCount(row.reportTotal)])) };
  }
  const previous = validateObservationSet(previousRows, previousDate,expected);
  if (!previous.valid) return { eligible: false, reason: previous.reason, values: new Map() };
  if (current.identity!==previous.identity)return {eligible:false,reason:"Consecutive observations use different RTO identities.",values:new Map()};
  if (String(currentDate).slice(0, 7) !== String(previousDate).slice(0, 7)) {
    return { eligible: false, reason: "Month-boundary baseline: Daily values remain unavailable until the next valid same-month observation.", values: new Map() };
  }
  const previousIndex = new Map(previousRows.map((row) => [scopeKey(row), row]));
  const values = new Map();
  for (const row of currentRows) {
    const prior = previousIndex.get(scopeKey(row));
    const currentEvidence = sourceEvidence(row);
    const priorEvidence = sourceEvidence(prior);
    if (!prior || row.targetMonth !== prior.targetMonth || filterIdentity(row) !== filterIdentity(prior)
      || currentEvidence.validation.requestHash !== priorEvidence.validation.requestHash) {
      return { eligible: false, reason: "Consecutive observations use incompatible RTO, fuel, category, month, archive, or status filters.", values: new Map() };
    }
    const delta = strictRegistrationCount(row.reportTotal) - strictRegistrationCount(prior.reportTotal);
    if (delta !== 0 && currentEvidence.validation.responseHash === priorEvidence.validation.responseHash) {
      return { eligible: false, reason: "A registration total changed without a changed source response; the comparison cannot be verified.", values: new Map() };
    }
    values.set(scopeKey(row), delta);
  }
  return { eligible: true, reason: null, values };
}


const isHash=value=>typeof value==="string"&&/^[a-f0-9]{64}$/.test(value);
const validText=value=>typeof value==="string"&&value.trim()===value&&value.length>0;
const matchesLabels=(actual,wanted)=>Array.isArray(actual)&&Array.isArray(wanted)&&actual.every(validText)&&
  JSON.stringify([...actual].sort())===JSON.stringify([...wanted].sort());
const indiaDateFormatter=new Intl.DateTimeFormat("sv-SE",{timeZone:DAILY_REGISTRATION_TIMEZONE,year:"numeric",month:"2-digit",day:"2-digit"});
const indiaDate=value=>{
  if(!(typeof value==="string"||value instanceof Date))return null;
  const time=Date.parse(value);
  return Number.isFinite(time)?indiaDateFormatter.format(new Date(time)):null;
};
function validateObservationSet(rows, date,expected={}) {
  if (!date || rows.length !== 6) return { valid: false, reason: `Six accepted registration scopes are required for ${date ?? "the selected date"}.` };
  const expectedMonth = String(date).slice(0, 7);
  const keys = new Set(),identities=new Set();
  let sum=0;
  for (const row of rows) {
    const evidence = sourceEvidence(row),v=evidence.validation,filters=evidence.filters, mapping=v?.mapping;
    const key = scopeKey(row),count=strictRegistrationCount(row.reportTotal);
    if (keys.has(key)) return { valid: false, reason: `Duplicate registration scope ${key} was rejected for ${date}.` };
    keys.add(key);
    const category=categories.includes(row.vehicleCategory)?RTO_DAILY_CATEGORY_FILTERS[row.vehicleCategory]:null;
    const fuel=fuelGroups.includes(row.fuelGroup)?RTO_DAILY_FUEL_FILTERS[row.fuelGroup]:null;
    if (!fuel || !category || !validText(row.state)||!validText(row.rto)||
      expected.state!=null&&expected.state!==row.state||expected.rto!=null&&expected.rto!==row.rto||
      row.metricKind !== DAILY_REGISTRATION_METRIC_KIND || row.source !== "vahan-public-dashboard" ||
      row.targetMonth !== expectedMonth || count===null || indiaDate(row.scrapedAt)!==date ||
      v?.contract !== DAILY_REGISTRATION_SOURCE_CONTRACT || v.targetMonth !== expectedMonth ||
      !isHash(v.requestHash)||!isHash(v.responseHash)||!isHash(mapping?.catalogHash)||
      mapping?.state!==row.state||mapping?.rto!==row.rto||
      !validText(filters?.stateCode)||!validText(filters?.rtoCode)||mapping.stateCode!==filters.stateCode||mapping.rtoCode!==filters.rtoCode||
      indiaDate(v.observedAt)!==date||!Number.isSafeInteger(v.monthToDateTotal)||v.monthToDateTotal!==count||
      (count===0&&v.zeroConfirmed!==true)||
      filters.archiveScope!=="ACTIVE_ONLY"||filters.targetMonth!==expectedMonth||
      filters.calendarType!=="3"||filters.timePeriod!=="0"||v.calendarType!=="3"||v.timePeriod!=="0"||
      !matchesLabels(filters.vehicleCategories,category.vehicleCategories)||
      !matchesLabels(filters.vehicleClasses,category.vehicleClasses)||
      !matchesLabels(filters.fuels,fuel)) {
      return { valid: false, reason: `Invalid or mixed monthly-registration evidence was rejected for ${date}.` };
    }
    identities.add(JSON.stringify([row.state,row.rto,filters.stateCode,filters.rtoCode]));
    sum+=count;
    if(!Number.isSafeInteger(sum))return {valid:false,reason:`Registration counts exceed the safe integer range for ${date}.`};
  }
  if(identities.size!==1)return {valid:false,reason:`Mixed RTO identities were rejected for ${date}.`};
  return { valid: keys.size === 6, identity:[...identities][0], reason: keys.size === 6 ? null : `Six distinct registration scopes are required for ${date}.` };
}

function sourceEvidence(row) {
  return row?.qualityFlags?.sourceEvidence ?? row?.evidence ?? {};
}

function filterIdentity(row) {
  const filters = sourceEvidence(row)?.filters ?? {};
  return JSON.stringify({
    stateCode: filters.stateCode,
    rtoCode: filters.rtoCode,
    vehicleCategories: [...(filters.vehicleCategories ?? [])].sort(),
    vehicleClasses: [...(filters.vehicleClasses ?? [])].sort(),
    fuels: [...(filters.fuels ?? [])].sort(),
    archiveScope: filters.archiveScope,
    calendarType: filters.calendarType,
    timePeriod: filters.timePeriod,
    targetMonth: filters.targetMonth,
  });
}

function scopeKey(row) { return `${row?.fuelGroup}|${row?.vehicleCategory}`; }
function addDays(date, amount) {
  const time=typeof date==="string"&&/^20\d{2}-\d{2}-\d{2}$/.test(date)?Date.parse(date+"T00:00:00Z"):NaN;
  return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===date?new Date(time+amount*86400000).toISOString().slice(0,10):null;
}
function metricSet(ev, ice) { return { ev, ice, total: Number.isFinite(ev) && Number.isFinite(ice) ? ev + ice : null }; }
function totalsFromValues(values) {
  const sum = (fuel) => {
    const parts = categories.map((category) => values.get(`${fuel}|${category}`));
    return parts.every(Number.isFinite) ? parts.reduce((total, value) => total + value, 0) : null;
  };
  return metricSet(sum("EV"), sum("ICE"));
}
function totalsForRows(rows) {
  const values = new Map(rows.map((row) => [scopeKey(row), strictRegistrationCount(row.reportTotal)]));
  return totalsFromValues(values);
}
function share(part, total) { return Number.isSafeInteger(part) && Number.isSafeInteger(total) && part >= 0 && total > 0 && part<=total ? part / total * 100 : null; }
function correctionStatus(...values) { return values.some((value) => Number.isFinite(value) && value < 0) ? "correction" : "available"; }
function field(value, date, reason = null) {
  return { value: Number.isFinite(value) ? value : null, date, timezone: DAILY_REGISTRATION_TIMEZONE,
    status: Number.isFinite(value) ? (value < 0 ? "correction" : "available") : "unavailable", reason };
}

export function unavailableDailyRegistrationReport(report,{force=false,reasonOverride=null}={}) {
  const payload = report.payload ?? {};
  if ((report.cadence ?? payload.cadence) !== "daily") return report;
  if ((payload.source?.validationContract ?? report.validationContract) === DAILY_REGISTRATION_SOURCE_CONTRACT
    && payload.dailyRegistration && !force) return report;
  const date = report.periodEnd ?? payload.period?.end ?? null;
  const previousDate = addDays(date,-1);
  const source = payload.source ?? report.source ?? {};
  const reason = reasonOverride ?? (source.validationContract === "public-stock-v2" || report.validationContract === "public-stock-v2"
    ? DAILY_REGISTRATION_REASON
    : "No verified daily registration evidence exists for this RTO and date. Historical or unverified observations are excluded; collection must use a verified daily registration source.");
  const empty = () => ({ ev: null, ice: null, total: null, evShare: null });
  const field = (fieldDate, why = reason) => ({ value: null, date: fieldDate, timezone: DAILY_REGISTRATION_TIMEZONE, status: "unavailable", reason: why });
  const dailyRegistration = {
    status: "unavailable", reason, date, timezone: DAILY_REGISTRATION_TIMEZONE,
    baselineEligible: false,
    previousDayRegistrations: field(previousDate), evRegistrations: field(date), iceRegistrations: field(date),
    evShare: field(date), rank: field(date, "Daily rank requires verified daily EV registrations for all 100 cohort RTOs. " + reason),
    rankDefinition: "Rank by daily EV registrations across the complete frozen 100-RTO cohort",
  };
  const summary = `Daily registrations unavailable for ${date ?? "the selected date"}. ${reason}`;
  const heldSource={ ...source, registrationFlowAvailable: false, dailyBaselineEligible: false,
    limitation: reason, sourceAsOf: null, freshnessStatus: "unverified",
    freshnessReason: "Collection time records when the response was fetched; the source does not confirm its data refresh time." };
  return { ...report, status: "needs_review", summary, currentCoverage: false, source:heldSource,
    explanations: [], insightSummary:null,
    cohortRank: null, previousRank: null, periodEv: null, periodIce: null, mtdEv: null, mtdIce: null, evShare: null,
    dailyRegistration,
    payload: { ...payload, cadence: "daily", kind: "rto-daily-registration-report", status: "needs_review", summary,
      period: { ...payload.period, start: date, end: date, label: date ?? "Selected date", comparisonStart: previousDate, comparisonEnd: previousDate },
      rto: { ...payload.rto, cohortRank: null, previousRank: null },
      dailyRegistration,
      metrics: { period: empty(), previousPeriod: empty(), stock: empty(), change: { ev: {absolute:null,percent:null}, ice: {absolute:null,percent:null}, total: {absolute:null,percent:null} } },
      categories: ["2W", "3W", "4W"].map(vehicleCategory => ({ vehicleCategory, period: empty(), previousPeriod: empty(), stock: empty() })),
      oems: [], trend: [], explanations: [],
      quality: { ...payload.quality, currentCoverage: false, registrationCoverage: 0,
        sourceCollectionCoverage: payload.quality?.sourceCollectionCoverage ?? payload.quality?.currentCoverage ?? null,
        warnings: [reason], sourceFlags: ["daily_registration_source_unavailable"] },
      source: heldSource,
    },
  };
}

// A report can be loaded from an old saved payload or a list projection.
// Reconcile the six captured source receipts, the saved daily arithmetic,
// and the scope/date identity before presenting figures. No database access.
const metricFields=["ev","ice","total"];
const blankMetrics=()=>({ev:null,ice:null,total:null});
const reconciles=(value,{nonNegative=false}={})=>value&&metricFields.every(key=>Number.isSafeInteger(value[key])&&(!nonNegative||value[key]>=0))&&
  Number.isSafeInteger(value.ev+value.ice)&&value.ev+value.ice===value.total;
const equalMetrics=(a,b)=>metricFields.every(key=>(a?.[key]??null)===(b?.[key]??null));
const sameValues=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&JSON.stringify([...a].sort())===JSON.stringify([...b].sort());
const receiptTime=value=>value instanceof Date?value.getTime():typeof value==="string"?Date.parse(value):NaN;
const validScopeKey=scope=>fuelGroups.includes(scope?.fuelGroup)&&categories.includes(scope?.vehicleCategory)?scopeKey(scope):null;
const validDailyField=(item,value,date)=>item?.date===date&&item.timezone===DAILY_REGISTRATION_TIMEZONE&&item.value===value&&
  item.status===(value===null?"unavailable":value<0?"correction":"available");

function savedCurrentScopes(payload,report,date){
  const daily=payload.dailyRegistration,source=payload.source,expected={state:payload.rto?.state,rto:payload.rto?.name};
  if(!validText(expected.state)||!validText(expected.rto)||(report.state!=null&&report.state!==expected.state)||(report.rto!=null&&report.rto!==expected.rto)||
    !Array.isArray(payload.quality?.sourceFlags)||payload.quality.sourceFlags.length!==6)return null;
  const rows=[];
  for(const flags of payload.quality.sourceFlags){
    const proof=flags?.sourceEvidence,filters=proof?.filters,v=proof?.validation;
    const fuelGroup=fuelGroups.find(group=>matchesLabels(filters?.fuels,RTO_DAILY_FUEL_FILTERS[group]));
    const vehicleCategory=categories.find(category=>matchesLabels(filters?.vehicleCategories,RTO_DAILY_CATEGORY_FILTERS[category].vehicleCategories)&&matchesLabels(filters?.vehicleClasses,RTO_DAILY_CATEGORY_FILTERS[category].vehicleClasses));
    if(!fuelGroup||!vehicleCategory||!v)return null;
    rows.push({...expected,fuelGroup,vehicleCategory,targetMonth:date.slice(0,7),snapshotDate:date,
      metricKind:DAILY_REGISTRATION_METRIC_KIND,source:"vahan-public-dashboard",reportTotal:v.monthToDateTotal,scrapedAt:v.observedAt,
      evidence:proof});
  }
  if(!validateObservationSet(rows,date,expected).valid)return null;
  const totals=totalsForRows(rows);
  if(!reconciles(daily.sourceMonthToDate,{nonNegative:true})||!equalMetrics(daily.sourceMonthToDate,totals)||
    !reconciles(payload.metrics?.sourceMonthToDate,{nonNegative:true})||!equalMetrics(payload.metrics.sourceMonthToDate,totals))return null;
  const timestamps=rows.map(row=>receiptTime(row.scrapedAt));
  if(!Array.isArray(daily.freshness?.collectedAt)||!sameValues(daily.freshness.collectedAt.map(receiptTime),timestamps)||
    receiptTime(source.collectedFrom)!==Math.min(...timestamps)||receiptTime(source.collectedTo)!==Math.max(...timestamps))return null;
  const requests=rows.map(row=>row.evidence.validation.requestHash),responses=rows.map(row=>row.evidence.validation.responseHash);
  if(!sameValues(source.requestHashes,requests)||!sameValues(source.responseHashes,responses)||
     !sameValues(daily.freshness?.requestHashes,requests)||!sameValues(daily.freshness?.responseHashes,responses))return null;
  const scopes=rows.map(({fuelGroup,vehicleCategory,reportTotal})=>({fuelGroup,vehicleCategory,total:reportTotal}));
  if(daily.sourceScopes!=null){
    if(!Array.isArray(daily.sourceScopes)||daily.sourceScopes.length!==6)return null;
    const byScope=new Map(daily.sourceScopes.map(scope=>[validScopeKey(scope),scope.total]));
    if(byScope.size!==6||scopes.some(scope=>byScope.get(scopeKey(scope))!==scope.total))return null;
  }
  return {rows,scopes,totals};
}

function savedDailyArithmetic(payload,date,current){
  const daily=payload.dailyRegistration,source=payload.source;
  if(daily.baselineEligible!==true||source.dailyBaselineEligible!==true||source.registrationFlowAvailable!==true||
    daily.freshness?.status!==(date.endsWith("-01")?"month_start_observation_verified":"comparison_verified")||
    !reconciles(daily.todayBreakdown)||!reconciles(payload.metrics?.period)||!equalMetrics(daily.todayBreakdown,payload.metrics.period)||
    !Array.isArray(daily.categories)||daily.categories.length!==3||!Array.isArray(payload.categories)||payload.categories.length!==3)return null;
  const totals=daily.todayBreakdown;
  if(!["available","correction"].includes(daily.status)||
    !validDailyField(daily.evRegistrations,totals.ev,date)||!validDailyField(daily.iceRegistrations,totals.ice,date))return null;
  const categoryMap=new Map(daily.categories.map(row=>[row?.vehicleCategory,row]));
  const payloadCategories=new Map(payload.categories.map(row=>[row?.vehicleCategory,row]));
  const sum=new Map();
  if(categoryMap.size!==3||payloadCategories.size!==3)return null;
  for(const category of categories){
    const row=categoryMap.get(category),other=payloadCategories.get(category);
    if(!reconciles(row?.period)||!reconciles(other?.period)||!equalMetrics(row.period,other.period)||
      row.status!==correctionStatus(row.period.ev,row.period.ice)||other.status!==row.status)return null;
    sum.set(`EV|${category}`,row.period.ev);
    sum.set(`ICE|${category}`,row.period.ice);
  }
  if(!equalMetrics(totalsFromValues(sum),totals)||!reconciles(totalsFromValues(sum)))return null;
  const correction=[...sum.values()].some(value=>value<0);
  // Older saved payloads marked only aggregate-sign corrections. The category
  // rows still expose their signed values, so preserve them on read.
  if(daily.status!==(correction?"correction":"available")&&daily.status!==correctionStatus(totals.ev,totals.ice))return null;
  if(date.endsWith("-01")&&!equalMetrics(totals,current.totals))return null;
  // Newly generated reports store the compact comparison inputs for replay.
  // Legacy saved reports retain the originally verified, internally reconciled
  // comparison (there is no independent previous receipt in their payload).
  if(daily.comparisonScopes!=null){
    if(!Array.isArray(daily.comparisonScopes)||daily.comparisonScopes.length!==6)return null;
    const proofs=new Map(daily.comparisonScopes.map(proof=>[validScopeKey(proof),proof]));
    if(proofs.size!==6)return null;
    for(const row of current.rows){
      const key=scopeKey(row),proof=proofs.get(key),receipt=row.evidence.validation,delta=sum.get(key);
      if(!proof||proof.current!==row.reportTotal||proof.requestHash!==receipt.requestHash||proof.responseHash!==receipt.responseHash)return null;
      if(date.endsWith("-01")){
        if(proof.prior!==null||proof.priorDate!==null||delta!==proof.current)return null;
      }else if(!Number.isSafeInteger(proof.prior)||proof.prior<0||proof.priorDate!==addDays(date,-1)||
        indiaDate(proof.priorObservedAt)!==proof.priorDate||!isHash(proof.priorResponseHash)||
        proof.current-proof.prior!==delta||(delta!==0&&proof.priorResponseHash===proof.responseHash))return null;
    }
  }
  return {totals,correction};
}

export function presentDailyRegistrationReport(report){
  const payload=report?.payload??{},daily=payload.dailyRegistration,source=payload.source;
  if((report?.cadence??payload.cadence)!=="daily")return report;
  if(source?.validationContract!==DAILY_REGISTRATION_SOURCE_CONTRACT||!daily)return unavailableDailyRegistrationReport(report);
  const date=payload.period?.end;
  if(payload.cadence!=="daily"||payload.kind!=="rto-daily-registration-report"||!addDays(date,0)||payload.period?.start!==date||(report.periodEnd!=null&&report.periodEnd!==date)||
    daily.date!==date||daily.timezone!==DAILY_REGISTRATION_TIMEZONE||payload.metricKind!==DAILY_REGISTRATION_METRIC_KIND||
    source.metricKind!==DAILY_REGISTRATION_METRIC_KIND||source.sourceSystem!=="vahan-public-dashboard"||source.targetMonth!==date.slice(0,7))
    return unavailableDailyRegistrationReport(report,{force:true,reasonOverride:"Saved Daily report scope or date does not reconcile."});
  const current=savedCurrentScopes(payload,report,date);
  if(!current)return unavailableDailyRegistrationReport(report,{force:true,reasonOverride:"Saved Daily source receipts do not reconcile; month-to-date and registration change are withheld."});
  const verifiedDay=savedDailyArithmetic(payload,date,current),day=verifiedDay?.totals??null;
  const previousDate=addDays(date,-1),previous=daily.previousDayEligible===true&&reconciles(daily.previousDayBreakdown)&&
    reconciles(payload.metrics?.previousPeriod)&&equalMetrics(daily.previousDayBreakdown,payload.metrics.previousPeriod)&&
    validDailyField(daily.previousDayRegistrations,daily.previousDayBreakdown.total,previousDate)?daily.previousDayBreakdown:null;
  const fullRankCohort=Number(report.cohortSize??source.rankCohortSize)===100;
  const rank=day&&fullRankCohort&&Number.isSafeInteger(daily.rank?.value)&&daily.rank.value>=1&&daily.rank.value<=100&&
    validDailyField(daily.rank,daily.rank.value,date)&&payload.rto.cohortRank===daily.rank.value&&
    (!Object.hasOwn(report,"cohortRank")||report.cohortRank===daily.rank.value)?daily.rank.value:null;
  const previousRank=previous&&fullRankCohort&&Number.isSafeInteger(payload.rto.previousRank)&&payload.rto.previousRank>=1&&payload.rto.previousRank<=100&&
    (!Object.hasOwn(report,"previousRank")||report.previousRank===payload.rto.previousRank)?payload.rto.previousRank:null;
  const dailyShare=day&&!verifiedDay.correction?share(day.ev,day.total):null;
  const reason=day?null:daily.baselineEligible===true?"Saved Daily comparison does not reconcile; the current month-to-date receipts remain verified.":daily.reason??DAILY_REGISTRATION_REASON;
  const priorReason=previous?null:"Previous-day registration evidence is unavailable or does not reconcile.";
  const adjustedDaily={...daily,status:day?verifiedDay.correction?"correction":"available":"unavailable",reason,baselineEligible:Boolean(day),previousDayEligible:Boolean(previous),
    sourceMonthToDate:current.totals,sourceScopes:current.scopes,comparisonScopes:day?daily.comparisonScopes??null:[],todayBreakdown:day??blankMetrics(),previousDayBreakdown:previous??blankMetrics(),
    previousDayRegistrations:field(previous?.total??null,previousDate,priorReason),
    evRegistrations:field(day?.ev??null,date,reason),iceRegistrations:field(day?.ice??null,date,reason),
    evShare:field(dailyShare,date,reason??(dailyShare===null?"EV share is unavailable for a zero denominator or signed source correction.":null)),
    rank:field(rank,date,rank===null?"Rank requires verified matching evidence across the frozen cohort.":null),
    categories:day?daily.categories:categories.map(vehicleCategory=>({vehicleCategory,period:blankMetrics(),status:"unavailable",reason})),
    freshness:{...daily.freshness,status:day?daily.freshness.status:"unverified",reason}};
  const format=value=>new Intl.NumberFormat("en-IN").format(value);
  const summary=day?`${payload.rto.name} recorded ${format(day.ev)} EV and ${format(day.ice)} ICE registrations on ${date}.${adjustedDaily.status==="correction"?" Source corrections are preserved.":""}`
    :`Daily registrations are unavailable for ${payload.rto.name} on ${date}. ${reason}`;
  const warnings=Array.isArray(payload.quality?.warnings)?payload.quality.warnings.filter(w=>typeof w==="string"):[];
  if(!day&&!warnings.includes(reason))warnings.push(reason);
  const status=day?(payload.status==="needs_review"||report.status==="needs_review"?"needs_review":payload.status==="ready_with_warnings"||warnings.length?"ready_with_warnings":"ready"):"needs_review";
  const trend=(Array.isArray(payload.trend)?payload.trend:[]).map(row=>row?.date===date?{...row,...(day??blankMetrics()),complete:Boolean(day),status:adjustedDaily.status,reason}:row);
  const adjustedPayload={...payload,status,summary,dailyRegistration:adjustedDaily,
    rto:{...payload.rto,cohortRank:rank,previousRank},
    metrics:{...payload.metrics,period:{...(day??blankMetrics()),evShare:dailyShare},
      previousPeriod:{...(previous??blankMetrics()),evShare:previous?share(previous.ev,previous.total):null},
      sourceMonthToDate:{...current.totals,evShare:share(current.totals.ev,current.totals.total)}},
    categories:adjustedDaily.categories,trend,quality:{...(payload.quality??{}),currentCoverage:true,registrationCoverage:day?6:0,comparisonEligible:Boolean(day),previousDayEligible:Boolean(previous),correction:Boolean(verifiedDay?.correction),warnings},
    source:{...source,registrationFlowAvailable:Boolean(day),dailyBaselineEligible:Boolean(day),limitation:reason,freshnessStatus:adjustedDaily.freshness.status,freshnessReason:reason}};
  return {...report,payload:adjustedPayload,source:adjustedPayload.source,status,summary,currentCoverage:true,
    dailyRegistration:adjustedDaily,periodEv:day?.ev??null,periodIce:day?.ice??null,mtdEv:current.totals.ev,mtdIce:current.totals.ice,
    evShare:dailyShare,cohortRank:rank,previousRank,...(!day?{explanations:[],insightSummary:null}: {}),
    ...(day&&((report.periodEv!=null&&report.periodEv!==day.ev)||(report.periodIce!=null&&report.periodIce!==day.ice)||daily.evShare?.value!==dailyShare)?{insightSummary:null}:{})};
}
