// Shared read-only national snapshot verification, used by the scheduled checker and review page.
// Keep these exact scope constants in sync with lib/map-evidence.mjs (contract-tested).
export const MAP_EV_FUELS = Object.freeze(["ELECTRIC(BOV)", "PURE EV"]);
export const MAP_EV_FUEL_CONTEXT = MAP_EV_FUELS.join("|");
export const MAP_ALL_RTO = "All Vahan4 Running Office";
const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;
const validCount = v => Number.isSafeInteger(v) && v >= 0;
export function validEvidenceDate(value){
  if(typeof value!=="string")return false;
  const match=/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/.exec(value);
  const time=Date.parse(value);
  return Boolean(match&&Number.isFinite(time)&&new Date(time).toISOString()===match[1]+"."+(match[2]??"").padEnd(3,"0")+"Z");
}
const validDate=validEvidenceDate;
const afterClosedMonth=(month,value)=>monthPattern.test(month)&&validDate(value)&&Date.parse(value)>=Date.UTC(+month.slice(0,4),+month.slice(5),1)-19800000;
export function validEvidenceRecord(record,month=null){
  return Boolean(record&&validCount(record.total)&&validCount(record.ev)&&record.ev<=record.total&&
    validDate(record.from)&&validDate(record.to)&&Date.parse(record.from)<=Date.parse(record.to)&&
    (!month||afterClosedMonth(month,record.from)));
}
const require = (ok, message) => { if (!ok) throw new Error(message); };
const empty = (filters, keys) => keys.every(k => filters[k] == null || filters[k] === '');
const emptyLists = (filters, keys) => keys.every(k => Array.isArray(filters[k]) && filters[k].length === 0);
const exactList = (a, b) => Array.isArray(a) && JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
export const STATE_EVIDENCE_NAMES = Object.freeze(["Andaman and Nicobar Islands","Andhra Pradesh","Arunachal Pradesh","Assam","Bihar","Chandigarh","Chhattisgarh","Dadra and Nagar Haveli","Delhi","Goa","Gujarat","Haryana","Himachal Pradesh","Jammu & Kashmir","Jharkhand","Karnataka","Kerala","Ladakh","Lakshadweep","Madhya Pradesh","Maharashtra","Manipur","Meghalaya","Mizoram","Nagaland","Odisha","Puducherry","Punjab","Rajasthan","Sikkim","Tamil Nadu","Telangana","Tripura","Uttar Pradesh","Uttarakhand","West Bengal"]);
const states=STATE_EVIDENCE_NAMES;
const side = ['vehicleCategories','norms','vehicleClasses'];
const identity = ['rto','rtoSearch','locationText','unresolvedLocation','fuelSegment','fuelType'];
const optionalSide=['selectedVehicleGroups','selectedVehicleClasses','selectedVehicleCategories','selectedNorms','excludedFuelTypes','excludedVehicleGroups','excludedVehicleClasses','excludedVehicleCategories','excludedNorms','ambiguousRtos'];
const optionalEmptyLists=(filters,keys)=>keys.every(key=>filters[key]==null||Array.isArray(filters[key])&&!filters[key].length);
const num = text => {
  require(/^(?:\d+|\d{1,2}(?:,\d{2})*,\d{3})$/.test(text), 'Invalid report count');
  const count = Number(text.replaceAll(',',''));
  require(validCount(count), 'Invalid report count');
  return count;
};
const toWindow = dates => ({
  from: new Date(Math.min(...dates.map(Date.parse))).toISOString(),
  to: new Date(Math.max(...dates.map(Date.parse))).toISOString()
});
export function publishedEditions(manifest, limit=2) {
  require(manifest?.version === 1 && Array.isArray(manifest.editions) && monthPattern.test(manifest.latest), 'Invalid edition manifest');
  const editions = manifest.editions.filter(e=>e.status === 'published');
  require(editions.length > 0 && new Set(editions.map(e=>e.month)).size === editions.length &&
    new Set(editions.map(e=>e.path)).size === editions.length, 'Missing or duplicate published editions');
  for(const e of editions) require(monthPattern.test(e.month) &&
    e.path === (e.month === manifest.latest ? '/insights.html' : '/insights-'+e.month+'.html'), 'Unexpected edition path');
  editions.sort((a,b)=>b.month.localeCompare(a.month));
  require(editions[0].month===manifest.latest,'Latest edition mismatch');
  return editions.slice(0,limit).reverse();
}
export function registrationEvidence(month, all, ev) {
  for (const [p,isEv] of [[all,false],[ev,true]]) {
    const f = p?.filters;
    require(f?.state==='INDIA TOTAL' && f.from===month && f.to===month && empty(f,identity) &&
      emptyLists(f,side) && optionalEmptyLists(f,optionalSide)&&!f.cappedFutureDateRange&&
      (f.selectedFuelTypes==null||exactList(f.selectedFuelTypes,isEv?MAP_EV_FUELS:[]))&&exactList(f.fuelFilters,isEv?MAP_EV_FUELS:[]), 'Dashboard/Compare filters differ');
    require(p?.freshness?.latestMonth===month && validDate(p.freshness.lastFetchedAt) && Array.isArray(p.rows) &&
      p.rows.length===(isEv?2:1), 'Dashboard/Compare evidence incomplete');
    require(exactList(p.rows.map(r=>r.fuel_type),isEv?MAP_EV_FUELS:['ALL']), 'Dashboard/Compare fuel rows missing or duplicated');
    require(p.rows.every(r=>r.year===+month.slice(0,4)&&r.month===+month.slice(5)&&r.state==='INDIA TOTAL'&&
      r.rto===MAP_ALL_RTO && r.fuel_filter===(isEv?MAP_EV_FUEL_CONTEXT:'ALL')&&
      ['vehicle_category_filter','norms_filter','vehicle_class_filter'].every(k=>r[k]==='ALL') &&
      afterClosedMonth(month,r.scraped_at)&&validCount(r.vehicle_count)), 'Dashboard/Compare row scope or freshness invalid');
    require(validCount(p.summary?.total)&&p.summary.total===p.rows.reduce((sum,r)=>sum+r.vehicle_count,0) &&
      p.freshness.lastFetchedAt===toWindow(p.rows.map(r=>r.scraped_at)).from,'Dashboard/Compare row totals or timestamp disagree');
  }
  require(ev.summary.total<=all.summary.total,'Dashboard/Compare EV exceeds total');
  return {total:all.summary.total,ev:ev.summary.total,...toWindow([...all.rows,...ev.rows].map(r=>r.scraped_at))};
}
export function mapEvidence(month,p) {
  const f=p?.filters,c=p?.coverage,w=c?.observationWindow;
  require(f?.from===month&&f.to===month&&f.metric==='ev_share'&&empty(f,['state','vehicleSegment',...identity])&&emptyLists(f,['fuelFilters',...side])&&optionalEmptyLists(f,[...optionalSide,'selectedFuelTypes'])&&!f.cappedFutureDateRange,'Map filters differ');
  require(c?.availableStates===36&&c.totalStates===36&&c.rowCount===108&&c.latestMonth===month&&w?.completeStates===36&&w.totalStates===36&&afterClosedMonth(month,w.from)&&validDate(w.to)&&Date.parse(w.from)<=Date.parse(w.to),'Map coverage incomplete');
  require(Array.isArray(p.states)&&p.states.length===36&&exactList(p.states.map(r=>r.state),states)&&
    p.states.every(r=>typeof r.state==='string'&&r.state.trim()&&r.state!=='INDIA TOTAL'&&r.status==='complete'&&r.rowCount===3&&
    Array.isArray(r.missingMonths)&&!r.missingMonths.length&&validCount(r.total)&&validCount(r.evTotal)&&r.evTotal<=r.total&&
    afterClosedMonth(month,r.evidenceFrom)&&validDate(r.evidenceThrough)&&Date.parse(r.evidenceFrom)<=Date.parse(r.evidenceThrough)&&Date.parse(r.evidenceFrom)>=Date.parse(w.from)&&Date.parse(r.evidenceThrough)<=Date.parse(w.to)), 'Map state evidence incomplete or duplicated');
  const exactWindow=toWindow(p.states.flatMap(r=>[r.evidenceFrom,r.evidenceThrough]));
  const result={total:p.states.reduce((s,r)=>s+r.total,0),ev:p.states.reduce((s,r)=>s+r.evTotal,0),from:w.from,to:w.to};
  require(Date.parse(exactWindow.from)===Date.parse(w.from)&&Date.parse(exactWindow.to)===Date.parse(w.to)&&validEvidenceRecord(result,month),'Map aggregate or observation window invalid');
  return result;
}
export function insightEvidence(month,html) {
  require(monthPattern.test(month),'Insights edition differs');
  const monthCode=+month.slice(5);
  const labels=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const badgeNames=monthCode===9?['Sep','Sept']:[labels[monthCode-1]];
  require(badgeNames.some(name=>html.includes(name+' '+month.slice(0,4)+' · Verified edition')),'Insights edition differs');
  const hero = html.match(/<article class="hero">([\s\S]*?)<\/article>/)?.[1];
  require(hero?.includes('Monthly market brief · India'),'Insights national scope unavailable');
  const count = label => {
    const matches = [...hero.matchAll(new RegExp(label+'<br><b>([\\d,]+)</b>','g'))];
    require(matches.length===1,'Insights exact count unavailable: '+label);
    return num(matches[0][1]);
  };
  const stamps=[...html.matchAll(/National data last verified:\s*(\d{1,2}) ([A-Za-z]{3,4}) (\d{4}), (\d{1,2}):(\d{2}) ([ap]m) IST/gi)];
  require(stamps.length===1,'Insights verification date unavailable or repeated');
  const [,day,monthName,year,hour,minute,half]=stamps[0],m=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'].indexOf(monthName.toLowerCase()==='sept'?'sep':monthName.toLowerCase());
  require(m>=0&&+year>=2000&&+day>=1&&+day<=new Date(Date.UTC(+year,m+1,0)).getUTCDate()&&+hour>=1&&+hour<=12&&+minute<60,'Invalid Insights verification date');
  const parsed=Date.UTC(+year,m,+day,+hour%12+(half.toLowerCase()==='pm'?12:0),+minute)-19800000;
  const total=count('Reported registrations'),ev=count('Battery-electric registrations');
  require(ev<=total&&afterClosedMonth(month,new Date(parsed).toISOString()),'Insights EV exceeds total or the month was not yet closed');
  return {total,ev,from:new Date(parsed).toISOString(),to:new Date(parsed+59999).toISOString()};
}
export function compare(month,sources,issues=[]) {
  const invalid=Object.entries(sources).filter(([name,value])=>!['dashboardCompare','map','insights'].includes(name)||!validEvidenceRecord(value,month));
  if(invalid.length)issues=[...issues,...invalid.map(([name])=>'Invalid observation: '+name)];
  if(invalid.length)sources=Object.fromEntries(Object.entries(sources).filter(([name])=>!invalid.some(([bad])=>bad===name)));
  if(issues.length || Object.keys(sources).length!==3) return {month,status:'not_comparable',sources,issues};
  const values=Object.values(sources);
  const same=values.every(v=>v.total===values[0].total&&v.ev===values[0].ev);
  if(same)return {month,status:'match',sources,issues};
  const differences=[];
  const names=Object.keys(sources);
  for(let i=0;i<names.length;i++)for(let j=i+1;j<names.length;j++){
    const a=sources[names[i]],b=sources[names[j]];
    if(a.total===b.total&&a.ev===b.ev) continue;
    const overlappingWindows=Math.max(Date.parse(a.from),Date.parse(b.from))<=Math.min(Date.parse(a.to),Date.parse(b.to));
    differences.push({left:names[i],right:names[j],totalDelta:b.total-a.total,evDelta:b.ev-a.ev,overlappingWindows});
  }
  return {month,status:differences.some(d=>d.overlappingWindows)?'mismatch_overlapping_windows':'mismatch_different_windows',sources,issues,differences};
}
export async function checkNationalConsistency(read) {
  const before=await read('/health');
  require(before.status==='ok'&&before.storage==='postgres'&&before.database?.status==='ok'&&before.buildCommit,'Production health or deployment gate failed');
  const manifest=await read('/insights-editions.json');
  const editions=publishedEditions(manifest);
  const results=[];
  // A successful health check alone cannot prove that a later Map read did
  // not fall back to CSV. Require each saved evidence response to attest PG.
  const readSaved=async path=>{const payload=await read(path);require(payload?.storage==='postgres','Authoritative PostgreSQL evidence is unavailable');return payload;};
  for(const {month,path} of editions){
    const q=new URLSearchParams({state:'INDIA TOTAL',from:month,to:month,savedStorage:'postgres'});
    const all='/api/registrations?'+q;
    for(const fuel of MAP_EV_FUELS)q.append('fuelFilters',fuel);
    const sources={},issues=[];
    for(const [name,fn] of [
      ['dashboardCompare',async()=>registrationEvidence(month,await readSaved(all),await readSaved('/api/registrations?'+q))],
      ['map',async()=>mapEvidence(month,await readSaved('/api/map/summary?'+new URLSearchParams({from:month,to:month,metric:'ev_share',savedStorage:'postgres'})))],
      ['insights',async()=>insightEvidence(month,await read(path,'html'))]
    ])try{sources[name]=await fn();}catch(e){issues.push(name+': '+e.message);}
    results.push({...compare(month,sources,issues),editionPath:path});
  }
  const after=await read('/health'),afterManifest=await read('/insights-editions.json');
  require(after.status==='ok'&&after.storage==='postgres'&&after.database?.status==='ok'&&after.buildCommit===before.buildCommit&&
    JSON.stringify(publishedEditions(afterManifest))===JSON.stringify(editions),'Deployment or published editions changed during check; retry later');
  return {checkedAt:new Date().toISOString(),buildCommit:before.buildCommit,results};
}
