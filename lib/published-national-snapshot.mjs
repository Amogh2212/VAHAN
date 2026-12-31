// Only an owner-reviewed release may pin numbers. Raw registrations remain
// a candidate store: independently running scrapers cannot edit this file.
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {MAP_ALL_RTO,MAP_EV_FUELS,MAP_EV_FUEL_CONTEXT} from "./map-evidence.mjs";
import {canonicalAggregateState} from "./state-aggregate-aliases.mjs";
import {reconcileNationalEvidence, SOURCE} from "./national-consistency.mjs";
import {optionsFromHtml} from "./insights-category-collector.mjs";
export const NATIONAL="INDIA TOTAL";
export const SNAPSHOT_STATES=["Andaman and Nicobar Islands","Andhra Pradesh","Arunachal Pradesh","Assam","Bihar","Chandigarh","Chhattisgarh","Dadra and Nagar Haveli","Delhi","Goa","Gujarat","Haryana","Himachal Pradesh","Jammu & Kashmir","Jharkhand","Karnataka","Kerala","Ladakh","Lakshadweep","Madhya Pradesh","Maharashtra","Manipur","Meghalaya","Mizoram","Nagaland","Odisha","Puducherry","Punjab","Rajasthan","Sikkim","Tamil Nadu","Telangana","Tripura","Uttar Pradesh","Uttarakhand","West Bengal"];
const require=(ok,msg)=>{if(!ok)throw Error(msg)};
const month=r=>r.year+"-"+String(r.month).padStart(2,"0");
const validMonth=m=>/^20\d\d-(0[1-9]|1[0-2])$/.test(m);
const count=n=>Number.isSafeInteger(n)&&n>=0;
const sha=s=>createHash("sha256").update(s).digest("hex");
const exact=(a,b)=>Array.isArray(a)&&a.length===b.length&&new Set(a).size===b.length&&b.every(x=>a.includes(x));
const date=x=>typeof x==="string"&&Number.isFinite(Date.parse(x));
const sameCounts=(a,b)=>a.total===b.total&&a.ev===b.ev;
const groups=["vehicleCategories","selectedVehicleCategories","vehicleClasses","selectedVehicleClasses","selectedVehicleGroups","norms","selectedNorms","excludedVehicleGroups","excludedVehicleClasses","excludedVehicleCategories","excludedNorms","excludedFuelTypes"];
const emptyList=(f,k)=>f[k]==null||Array.isArray(f[k])&&!f[k].length;
const exactEv=a=>exact(a,MAP_EV_FUELS);
export function snapshotScope(f,{map=false}={}){
 if(!validMonth(f.from)||!validMonth(f.to)||f.from>f.to||f.ambiguousRtos||f.unresolvedLocation||f.rtoSearch||f.rto&&f.rto!==MAP_ALL_RTO||
  f.vehicleSegment||f.fuelType||!groups.every(k=>emptyList(f,k)))return null;
 const state=f.state?canonicalAggregateState(f.state):map?null:NATIONAL;
 if(state!==null&&state!==NATIONAL&&!SNAPSHOT_STATES.includes(state))return null;
 if(map&&state===NATIONAL)return null;
 const arrays=[f.fuelFilters,f.selectedFuelTypes].filter(a=>a!=null&&(!Array.isArray(a)||a.length));
 if(arrays.some(a=>!exactEv(a))||f.fuelSegment&&(f.fuelSegment!=="EV"||!arrays.length))return null;
 if(map&&f.metric==="ev_share"&&(arrays.length||f.fuelSegment))return null;
 return {state,kind:map&&f.metric==="ev_share"?"both":arrays.length||f.fuelSegment==="EV"?"ev":"all"};
}
export function snapshotTotals(rows){
 return {total:rows.filter(r=>r.fuel_type==="ALL").reduce((s,r)=>s+r.vehicle_count,0),ev:rows.filter(r=>MAP_EV_FUELS.includes(r.fuel_type)).reduce((s,r)=>s+r.vehicle_count,0)};
}
export function verifiedCandidate(evidence){
 const proof=reconcileNationalEvidence(evidence,{requireStateComponents:true});
 require(proof.eligible,proof.issues.join("; ")||"Incomplete national evidence");
 const labels=new Map(optionsFromHtml(evidence.catalogHtml,"stateCode").map(x=>[x.value,canonicalAggregateState(x.label)]));
 require(exact([...labels.values()],SNAPSHOT_STATES),"Official state catalog differs from 36 expected states");
 return proof.results.map(result=>{
  const [year,m]=result.period.split("-").map(Number);
  const rows=proof.candidateRows.filter(r=>month(r)===result.period);
  const zeroProofs=[];
  for(const state of result.stateRows){
   const base={year,month:m,state:labels.get(state.code),rto:MAP_ALL_RTO,vehicle_category_filter:"ALL",norms_filter:"ALL",vehicle_class_filter:"ALL",source_url:SOURCE};
   rows.push({...base,fuel_type:"ALL",fuel_segment:"NON_EV",fuel_filter:"ALL",vehicle_count:state.total,scraped_at:new Date(state.totalObserved).toISOString()});
   for(const f of MAP_EV_FUELS){
    const component=state.components[f];
    rows.push({...base,fuel_type:f,fuel_segment:"EV",fuel_filter:MAP_EV_FUEL_CONTEXT,vehicle_count:component.value,scraped_at:new Date(component.observed).toISOString(),...(component.zeroProof?{evidenceKind:"verified_zero_residual"}:{})});
    if(component.zeroProof)zeroProofs.push({state:base.state,...component.zeroProof});
   }
  }
  const entry={month:result.period,verifiedFrom:result.verifiedFrom,verifiedAt:result.verifiedAt,rows,...(zeroProofs.length?{zeroProofs}:{})};
  validateEntry(entry);return entry;
 });
}
export function validateEntry(e){
 require(validMonth(e?.month)&&date(e.verifiedFrom)&&date(e.verifiedAt)&&Date.parse(e.verifiedFrom)<=Date.parse(e.verifiedAt)&&Date.parse(e.verifiedAt)-Date.parse(e.verifiedFrom)<=15*60_000,"Invalid snapshot period/window");
 require(Array.isArray(e.rows)&&e.rows.length===111,"Snapshot requires 111 exact rows");
 const byState=new Map();
 for(const r of e.rows){
  require(Number.isInteger(r.year)&&Number.isInteger(r.month)&&month(r)===e.month&&[NATIONAL,...SNAPSHOT_STATES].includes(r.state)&&r.rto===MAP_ALL_RTO&&count(r.vehicle_count)&&date(r.scraped_at)&&Date.parse(r.scraped_at)>=Date.parse(e.verifiedFrom)&&Date.parse(r.scraped_at)<=Date.parse(e.verifiedAt)&&r.source_url===SOURCE&&["vehicle_category_filter","norms_filter","vehicle_class_filter"].every(k=>r[k]==="ALL"),"Invalid snapshot row scope, count or timestamp");
  require(r.fuel_type==="ALL"?r.fuel_filter==="ALL"&&r.fuel_segment==="NON_EV":MAP_EV_FUELS.includes(r.fuel_type)&&r.fuel_filter===MAP_EV_FUEL_CONTEXT&&r.fuel_segment==="EV","Invalid fuel context");
  const a=byState.get(r.state)??[];a.push(r);byState.set(r.state,a);
 }
 require(exact([...byState.keys()],[NATIONAL,...SNAPSHOT_STATES]),"Missing or unknown state");
 for(const rows of byState.values()){require(exact(rows.map(r=>r.fuel_type),["ALL",...MAP_EV_FUELS]),"Missing or duplicate fuel row");const t=snapshotTotals(rows);require(t.ev<=t.total,"EV exceeds total");}
 for(const f of ["ALL",...MAP_EV_FUELS])require(e.rows.filter(r=>r.state!==NATIONAL&&r.fuel_type===f).reduce((s,r)=>s+r.vehicle_count,0)===byState.get(NATIONAL).find(r=>r.fuel_type===f).vehicle_count,"National/state component mismatch");
 const recovered=e.rows.filter(r=>r.evidenceKind==="verified_zero_residual"),proofs=e.zeroProofs??[];
 require(Array.isArray(proofs)&&proofs.length===recovered.length&&new Set(proofs.map(p=>p.state+"|"+p.missingFuel)).size===proofs.length,"Missing or duplicate verified zero proof");
 for(const r of recovered){
  const p=proofs.find(x=>x.state===r.state&&x.missingFuel===r.fuel_type),other=MAP_EV_FUELS.find(f=>f!==r.fuel_type);
  require(r.state!==NATIONAL&&MAP_EV_FUELS.includes(r.fuel_type)&&r.vehicle_count===0&&p?.method==="direct_union_minus_explicit_other"&&p.otherFuel===other&&count(p.unionCount)&&p.unionCount===p.otherCount&&byState.get(r.state).find(x=>x.fuel_type===other).vehicle_count===p.otherCount&&byState.get(r.state).find(x=>x.fuel_type===other).evidenceKind!=="verified_zero_residual"&&
   ["missingRequestHash","missingResponseHash","unionRequestHash","unionResponseHash","otherRequestHash","otherResponseHash"].every(k=>/^[a-f0-9]{64}$/.test(p[k]??"")),"Invalid verified zero proof");
 }
 return e;
}
export function reportCounts(html,period){
 const name=new Date(period+"-01T00:00:00Z").toLocaleString("en-GB",{month:"short",year:"numeric",timeZone:"UTC"});
 require(html.includes(name+" · Verified edition"),"Wrong report edition");
 const hero=html.match(/<article class="hero">([\s\S]*?)<\/article>/)?.[1];
 require(hero?.includes("Monthly market brief · India"),"Report scope unavailable");
 const read=label=>{const m=[...hero.matchAll(new RegExp(label+"<br><b>([\\d,]+)</b>","g"))];require(m.length===1,"Report count unavailable");const n=Number(m[0][1].replaceAll(",",""));require(count(n),"Invalid report count");return n;};
 return {total:read("Reported registrations"),ev:read("Battery-electric registrations")};
}
export function createPublishedBundle(entries,manifest,readHtml){
 require(manifest?.version===1&&Array.isArray(manifest.editions)&&validMonth(manifest.latest),"Invalid edition manifest");
 const published=manifest.editions.filter(e=>e.status==="published");
 require(published.every(e=>validMonth(e.month)&&e.month<=manifest.latest&&e.path===(e.month===manifest.latest?"/insights.html":"/insights-"+e.month+".html"))&&published.some(e=>e.month===manifest.latest),"Invalid edition path or latest");
 require(published.length&&exact(entries.map(e=>e.month),published.map(e=>e.month)),"Every published edition must have a reconciled snapshot");
 return {version:1,editions:published.map(p=>{
  const entry=validateEntry(entries.find(e=>e.month===p.month));
  const html=readHtml(p.path);
  require(sameCounts(reportCounts(html,p.month),snapshotTotals(entry.rows.filter(r=>r.state===NATIONAL))),"Report and verified snapshot differ: "+p.month);
  const id=sha(JSON.stringify(entry));
  require(html.includes('<meta name="vahan-published-snapshot" content="'+id+'">'),"Report snapshot identifier differs: "+p.month);
  if(p.snapshotId!=null)require(p.snapshotId===id,"Manifest snapshot identifier differs: "+p.month);
  return {...entry,id,reportSha256:sha(html)};
 })};
}
export function validatePublishedBundle(bundle,manifest,readHtml){
 require(bundle?.version===1&&Array.isArray(bundle.editions),"Invalid published snapshot bundle");
 const candidate=createPublishedBundle(bundle.editions.map(({id,reportSha256,...entry})=>entry),manifest,readHtml);
 require(JSON.stringify(candidate)===JSON.stringify(bundle),"Published snapshot/report fingerprint mismatch");
 return new Map(candidate.editions.map(e=>[e.month,e]));
}
const publicDir=new URL("../public/",import.meta.url);
export function loadPublishedSnapshots(){
 let bundle;
 const manifest=JSON.parse(readFileSync(new URL("insights-editions.json",publicDir),"utf8"));
 try{bundle=JSON.parse(readFileSync(new URL("published-national-snapshots.json",publicDir),"utf8"));}catch(e){if(e.code==="ENOENT"&&!manifest.editions.some(e=>e.snapshotId))return new Map();throw e;}
 require(manifest.editions.filter(e=>e.status==="published").every(e=>/^[a-f0-9]{64}$/.test(e.snapshotId??"")),"Published manifest lacks snapshot IDs");
 return validatePublishedBundle(bundle,manifest,p=>{
  require(/^\/insights(?:-20\d\d-(?:0[1-9]|1[0-2]))?\.html$/.test(p),"Invalid report path");
  return readFileSync(new URL(p.slice(1),publicDir),"utf8");
 });
}
export function publishedMonths(snapshots,filters,options){
 return snapshotScope(filters,options)?[...snapshots.keys()].filter(m=>m>=filters.from&&m<=filters.to):[];
}
export function withoutPublishedMonths(groups,months){
 const pinned=new Set(months);
 return groups.map(g=>({...g,months:g.months.filter(m=>!pinned.has(g.year+"-"+String(m).padStart(2,"0")))})).filter(g=>g.months.length);
}
export function projectPublishedRows(snapshots,rows,filters,options={}){
 const scope=snapshotScope(filters,options),months=publishedMonths(snapshots,filters,options);
 if(!scope||!months.length)return rows;
 const selected=r=>options.map?(r.state!==NATIONAL&&(!scope.state||r.state===scope.state)):r.state===scope.state;
 const fuel=r=>scope.kind==="both"||scope.kind==="all"&&r.fuel_type==="ALL"||scope.kind==="ev"&&MAP_EV_FUELS.includes(r.fuel_type);
 // Callers only request exact scopes; replace every conflicting raw row in
 // these months, not just matching fuel labels (prevents double counting).
 return [...rows.filter(r=>!months.includes(month(r))||(options.preserveRtos&&r.rto!==MAP_ALL_RTO)),...months.flatMap(m=>snapshots.get(m).rows.filter(r=>selected(r)&&fuel(r)).map(r=>({...r})))];
}
export function publishedMetadata(snapshots,filters,options){
 return publishedMonths(snapshots,filters,options).map(m=>({month:m,id:snapshots.get(m).id,verifiedAt:snapshots.get(m).verifiedAt}));
}

// The monitor must still see data revisions hidden by the publication barrier.
// Raw state coverage is a trigger for a new official reconciliation, not proof
// that the raw candidate is publishable.
export function observedCandidateStatus(entry,rawRows){
 const pinned=entry.rows.filter(r=>r.state!==NATIONAL);
 const selected=rawRows.filter(r=>month(r)===entry.month&&r.rto===MAP_ALL_RTO&&SNAPSHOT_STATES.includes(r.state)&&
  ["vehicle_category_filter","norms_filter","vehicle_class_filter"].every(k=>r[k]==="ALL")&&
  (r.fuel_type==="ALL"&&r.fuel_filter==="ALL"||MAP_EV_FUELS.includes(r.fuel_type)&&r.fuel_filter===MAP_EV_FUEL_CONTEXT));
 const key=r=>r.state+"|"+r.fuel_type;
 const raw=new Map(selected.map(r=>[key(r),r]));
 const complete=selected.length===108&&raw.size===108&&pinned.every(r=>count(raw.get(key(r))?.vehicle_count)&&date(raw.get(key(r))?.scraped_at));
 if(!complete)return {month:entry.month,releaseId:entry.id,status:"candidate_incomplete"};
 for(const state of SNAPSHOT_STATES){
  const rows=selected.filter(r=>r.state===state),totals=snapshotTotals(rows),times=rows.map(r=>Date.parse(r.scraped_at));
  if(totals.ev>totals.total||Math.max(...times)-Math.min(...times)>30*60_000)return {month:entry.month,releaseId:entry.id,status:"candidate_incomplete"};
 }
 const current=snapshotTotals(selected),published=snapshotTotals(pinned);
 const older=pinned.some(r=>raw.get(key(r)).vehicle_count!==r.vehicle_count&&Date.parse(raw.get(key(r)).scraped_at)<Date.parse(r.scraped_at));
 if(older)return {month:entry.month,releaseId:entry.id,status:"candidate_older_or_mixed"};
 const changedStates=new Set(pinned.filter(r=>raw.get(key(r)).vehicle_count!==r.vehicle_count).map(r=>r.state));
 return {month:entry.month,releaseId:entry.id,status:changedStates.size?"candidate_changed":"candidate_unchanged",current,published,changedStates:changedStates.size};
}

export function verifiedCandidates(input){
 const receipts=Array.isArray(input?.receipts)?input.receipts:[input];
 require(receipts.length>0,"No shared evidence receipts");
 const entries=receipts.flatMap(verifiedCandidate);
 require(new Set(entries.map(e=>e.month)).size===entries.length,"Duplicate month across shared evidence receipts");
 return entries;
}
const previousMonth=period=>{const [y,m]=period.split("-").map(Number);return new Date(Date.UTC(y,m-2,1)).toISOString().slice(0,7);};
const values=entry=>JSON.stringify(entry.rows.map(r=>[r.state,r.fuel_type,r.vehicle_count]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))));
/** Reuse already published observations for numerically unchanged periods.
 * A changed predecessor also invalidates the next month's published story. */
export function planSharedRevision(oldBundle,verified,manifest){
 const old=new Map((oldBundle?.editions??[]).map(({id,reportSha256,...entry})=>[entry.month,validateEntry(entry)]));
 const candidates=new Map(old);
 const changed=new Set();
 for(const entry of verified){
  validateEntry(entry);
  const previous=old.get(entry.month);
  if(!previous||values(previous)!==values(entry)){
   if(previous)require(Date.parse(entry.verifiedFrom)>=Date.parse(previous.verifiedAt),"Candidate older than published observation");
   candidates.set(entry.month,entry);changed.add(entry.month);
  }
 }
 const published=manifest.editions.filter(e=>e.status==="published");
 require([...old.keys()].every(m=>published.some(p=>p.month===m)),"Published archive cannot be silently removed");
 const drafts=published.filter(p=>!old.has(p.month)||changed.has(p.month)||changed.has(previousMonth(p.month))).map(p=>p.month);
 for(const p of published)require(candidates.has(p.month),"Release lacks state snapshot for "+p.month);
 return {entries:[...candidates.values()],changedMonths:[...changed].sort(),draftMonths:drafts.sort()};
}
