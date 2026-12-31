// Read-only monitor. No database access, scrape, refresh or publication.
import { pathToFileURL } from 'node:url';
import { MAP_ALL_RTO, MAP_EV_FUELS, MAP_EV_FUEL_CONTEXT } from '../lib/map-evidence.mjs';
const origin = 'https://vahan-to71.onrender.com';
const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;
const validCount = v => Number.isSafeInteger(v) && v >= 0;
const validDate = v => typeof v === 'string' && Number.isFinite(Date.parse(v));
const require = (ok, message) => { if (!ok) throw new Error(message); };
const empty = (filters, keys) => keys.every(k => filters[k] == null || filters[k] === '');
const emptyLists = (filters, keys) => keys.every(k => Array.isArray(filters[k]) && filters[k].length === 0);
const exactList = (a, b) => Array.isArray(a) && JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const states = ["Andaman and Nicobar Islands","Andhra Pradesh","Arunachal Pradesh","Assam","Bihar","Chandigarh","Chhattisgarh","Dadra and Nagar Haveli","Delhi","Goa","Gujarat","Haryana","Himachal Pradesh","Jammu & Kashmir","Jharkhand","Karnataka","Kerala","Ladakh","Lakshadweep","Madhya Pradesh","Maharashtra","Manipur","Meghalaya","Mizoram","Nagaland","Odisha","Puducherry","Punjab","Rajasthan","Sikkim","Tamil Nadu","Telangana","Tripura","Uttar Pradesh","Uttarakhand","West Bengal"];
const side = ['vehicleCategories','norms','vehicleClasses'];
const identity = ['rto','fuelSegment','fuelType'];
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
      emptyLists(f,side) && exactList(f.fuelFilters,isEv?MAP_EV_FUELS:[]), 'Dashboard/Compare filters differ');
    require(p?.freshness?.latestMonth===month && validDate(p.freshness.lastFetchedAt) && Array.isArray(p.rows) &&
      p.rows.length===(isEv?2:1), 'Dashboard/Compare evidence incomplete');
    require(exactList(p.rows.map(r=>r.fuel_type),isEv?MAP_EV_FUELS:['ALL']), 'Dashboard/Compare fuel rows missing or duplicated');
    require(p.rows.every(r=>r.year===+month.slice(0,4)&&r.month===+month.slice(5)&&r.state==='INDIA TOTAL'&&
      r.rto===MAP_ALL_RTO && r.fuel_filter===(isEv?MAP_EV_FUEL_CONTEXT:'ALL')&&
      ['vehicle_category_filter','norms_filter','vehicle_class_filter'].every(k=>r[k]==='ALL') &&
      validDate(r.scraped_at)&&validCount(r.vehicle_count)), 'Dashboard/Compare row scope or freshness invalid');
    require(validCount(p.summary?.total)&&p.summary.total===p.rows.reduce((sum,r)=>sum+r.vehicle_count,0) &&
      p.freshness.lastFetchedAt===toWindow(p.rows.map(r=>r.scraped_at)).from,'Dashboard/Compare row totals or timestamp disagree');
  }
  require(ev.summary.total<=all.summary.total,'Dashboard/Compare EV exceeds total');
  return {total:all.summary.total,ev:ev.summary.total,...toWindow([...all.rows,...ev.rows].map(r=>r.scraped_at))};
}
export function mapEvidence(month,p) {
  const f=p?.filters,c=p?.coverage,w=c?.observationWindow;
  require(f?.from===month&&f.to===month&&f.metric==='ev_share'&&empty(f,['state','vehicleSegment',...identity])&&emptyLists(f,['fuelFilters',...side]),'Map filters differ');
  require(c?.availableStates===36&&c.totalStates===36&&c.rowCount===108&&c.latestMonth===month&&w?.completeStates===36&&w.totalStates===36&&validDate(w.from)&&validDate(w.to)&&Date.parse(w.from)<=Date.parse(w.to),'Map coverage incomplete');
  require(Array.isArray(p.states)&&p.states.length===36&&exactList(p.states.map(r=>r.state),states)&&
    p.states.every(r=>typeof r.state==='string'&&r.state.trim()&&r.state!=='INDIA TOTAL'&&r.status==='complete'&&r.rowCount===3&&
    Array.isArray(r.missingMonths)&&!r.missingMonths.length&&validCount(r.total)&&validCount(r.evTotal)&&r.evTotal<=r.total&&
    validDate(r.evidenceFrom)&&validDate(r.evidenceThrough)&&Date.parse(r.evidenceFrom)<=Date.parse(r.evidenceThrough)&&Date.parse(r.evidenceFrom)>=Date.parse(w.from)&&Date.parse(r.evidenceThrough)<=Date.parse(w.to)), 'Map state evidence incomplete or duplicated');
  return {total:p.states.reduce((s,r)=>s+r.total,0),ev:p.states.reduce((s,r)=>s+r.evTotal,0),from:w.from,to:w.to};
}
export function insightEvidence(month,html) {
  const date = new Date(month+'-01T00:00:00Z');
  const badge = date.toLocaleString('en-GB',{month:'short',year:'numeric',timeZone:'UTC'});
  require(html.includes(badge+' · Verified edition'),'Insights edition differs');
  const hero = html.match(/<article class="hero">([\s\S]*?)<\/article>/)?.[1];
  require(hero?.includes('Monthly market brief · India'),'Insights national scope unavailable');
  const count = label => {
    const matches = [...hero.matchAll(new RegExp(label+'<br><b>([\\d,]+)</b>','g'))];
    require(matches.length===1,'Insights exact count unavailable: '+label);
    return num(matches[0][1]);
  };
  const stamp=html.match(/National data last verified:\s*(\d{1,2} [A-Za-z]{3} \d{4}, \d{1,2}:\d{2} [ap]m) IST/i)?.[1];
  require(stamp,'Insights verification date unavailable');
  const parsed=Date.parse(stamp.replace(',','')+' GMT+0530');
  require(Number.isFinite(parsed),'Invalid Insights verification date');
  const total=count('Reported registrations'),ev=count('Battery-electric registrations');
  require(ev<=total,'Insights EV exceeds total');
  return {total,ev,from:new Date(parsed).toISOString(),to:new Date(parsed+59999).toISOString()};
}
export function compare(month,sources,issues=[]) {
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
async function get(path,type='json') {
  require(path.startsWith('/')&&!path.startsWith('//'),'Unexpected endpoint');
  const response=await fetch(origin+path,{method:'GET',redirect:'error',signal:AbortSignal.timeout(30_000),headers:{'cache-control':'no-cache'}});
  require(response.ok,'Endpoint HTTP '+response.status+': '+path);
  return type==='json'?response.json():response.text();
}
export async function run(read=get) {
  const before=await read('/health');
  require(before.status==='ok'&&before.storage==='postgres'&&before.database?.status==='ok'&&before.buildCommit,'Production health or deployment gate failed');
  const manifest=await read('/insights-editions.json');
  const editions=publishedEditions(manifest);
  const results=[];
  for(const {month,path,snapshotId} of editions){
    const q=new URLSearchParams({state:'INDIA TOTAL',from:month,to:month});
    const all='/api/registrations?'+q;
    for(const fuel of MAP_EV_FUELS)q.append('fuelFilters',fuel);
    const sources={},issues=[];
    const readSnapshot=async (p,type)=>{
      const data=await read(p,type);
      if(snapshotId){
        require(/^[a-f0-9]{64}$/.test(snapshotId),"Invalid snapshot ID");
        if(type==="html")require(data.includes('<meta name="vahan-published-snapshot" content="'+snapshotId+'">'),"Insights snapshot ID differs");
        else require(data.publishedSnapshots?.some(s=>s.month===month&&s.id===snapshotId),"Published snapshot ID differs");
      }
      return data;
    };
    for(const [name,fn] of [
      ['dashboardCompare',async()=>registrationEvidence(month,await readSnapshot(all),await readSnapshot('/api/registrations?'+q))],
      ['map',async()=>mapEvidence(month,await readSnapshot('/api/map/summary?'+new URLSearchParams({from:month,to:month,metric:'ev_share'})))],
      ['insights',async()=>insightEvidence(month,await readSnapshot(path,'html'))]
    ])try{sources[name]=await fn();}catch(e){issues.push(name+': '+e.message);}
    results.push(compare(month,sources,issues));
  }
  let candidates=null;
  if(editions.some(e=>e.snapshotId)){
    const status=await read('/api/published-snapshot-status');
    require(Array.isArray(status.candidates)&&status.candidates.length===editions.length&&editions.every(e=>status.candidates.some(c=>c.month===e.month&&c.releaseId===e.snapshotId&&['candidate_changed','candidate_unchanged','candidate_incomplete','candidate_older_or_mixed'].includes(c.status))), 'Candidate status unavailable or release changed');
    candidates=status.candidates;
  }
  const after=await read('/health'),afterManifest=await read('/insights-editions.json');
  require(after.status==='ok'&&after.storage==='postgres'&&after.database?.status==='ok'&&after.buildCommit===before.buildCommit&&
    JSON.stringify(publishedEditions(afterManifest))===JSON.stringify(editions),'Deployment or published editions changed during check; retry later');
  return {checkedAt:new Date().toISOString(),buildCommit:before.buildCommit,results,...(candidates?{candidates}:{})};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  try{
    const result=await run();
    console.log(JSON.stringify(result,null,2));
    if(result.results.some(r=>r.status!=='match'))process.exitCode=1;
  }catch(e){console.error(JSON.stringify({status:'not_comparable',error:e.message}));process.exitCode=2;}
}
