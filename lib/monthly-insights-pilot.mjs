import {writeBlogNarrative} from './insights-blog-writer.mjs';
// Monthly Insights pilot: saved state summaries only; no scrape, database or publication writes.
const scopes = {
  all: [],
  "2w": ["TWO WHEELER(NT)", "TWO WHEELER(T)"],
  "3w": ["THREE WHEELER(NT)", "THREE WHEELER(T)"],
  "4w": ["LIGHT MOTOR VEHICLE", "LIGHT PASSENGER VEHICLE"],
};
const labels = {all:"All vehicles","2w":"Two-wheelers","3w":"Three-wheelers","4w":"Light four-wheelers"};
const states = ["Andaman and Nicobar Islands","Andhra Pradesh","Arunachal Pradesh","Assam","Bihar","Chandigarh","Chhattisgarh","Dadra and Nagar Haveli","Delhi","Goa","Gujarat","Haryana","Himachal Pradesh","Jammu & Kashmir","Jharkhand","Karnataka","Kerala","Ladakh","Lakshadweep","Madhya Pradesh","Maharashtra","Manipur","Meghalaya","Mizoram","Nagaland","Odisha","Puducherry","Punjab","Rajasthan","Sikkim","Tamil Nadu","Telangana","Tripura","Uttar Pradesh","Uttarakhand","West Bengal"];
const monthPattern = /^20\d{2}-(0[1-9]|1[0-2])$/;
const fmt = n => new Intl.NumberFormat("en-IN").format(n);
const pct = n => Number((n * 100).toFixed(2));
const validCount = n => Number.isSafeInteger(n) && n >= 0;
const monthOffset = (month, offset) => {
  const [y,m] = month.split("-").map(Number);
  return new Date(Date.UTC(y,m-1+offset,1)).toISOString().slice(0,7);
};
export function editionMonths(month, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit"}).formatToParts(now);
  const current = parts.find(p=>p.type==="year").value+"-"+parts.find(p=>p.type==="month").value;
  if (!monthPattern.test(month) || month >= current) throw new Error("Choose a closed calendar month.");
  return {current:month,previous:monthOffset(month,-1),priorYear:monthOffset(month,-12)};
}
export function validateSnapshot(payload, month, scope) {
  const f=payload?.filters;
  const expected=scopes[scope];
  const coverage={month,scope,complete:false,available:0,expected:states.length,missing:[...states]};
  if (!expected || !f || f.from!==month || f.to!==month || f.metric!=="ev_share" || f.state || f.rto || f.rtoSearch ||
      f.fuelType || f.fuelSegment || f.fuelFilters?.length || f.selectedFuelTypes?.length || f.norms?.length || f.vehicleClasses?.length ||
      JSON.stringify([...(f.vehicleCategories??[])].sort())!==JSON.stringify([...expected].sort()) ||
      !Array.isArray(payload.states)) return {...coverage,issue:"scope_mismatch"};
  const counts = new Map();
  for(const row of payload.states){
    if(!states.includes(row.state) || counts.has(row.state))return {...coverage,issue:"duplicate_or_unknown_state"};
    counts.set(row.state,row);
  }
  const rows=states.map(state=>counts.get(state)).filter(r=>r?.status==="complete" && validCount(r.total) && validCount(r.evTotal) && r.evTotal<=r.total && !r.missingMonths?.length);
  const missing=states.filter(state=>!rows.some(r=>r.state===state));
  const complete=missing.length===0 && payload.coverage?.totalStates===states.length && payload.coverage?.availableStates===states.length;
  return {...coverage, complete, available:rows.length, missing,
    total:complete?rows.reduce((a,r)=>a+r.total,0):null,
    evTotal:complete?rows.reduce((a,r)=>a+r.evTotal,0):null,
    rows:complete?rows.map(({state,total,evTotal})=>({state,total,evTotal})):[]};
}
export async function collectSaved(month,{base="https://vahan-to71.onrender.com",fetchImpl=fetch,now=new Date(),includeHistory=true}={}){
  const periods=editionMonths(month,now);
  const entries=[];
  for(const period of Object.values(periods))for(const scope of Object.keys(scopes))entries.push([period,scope]);
  if(includeHistory)for(let years=1;years<=3;years++)for(const offset of [-12*years,1-12*years])entries.push([monthOffset(month,offset),"all"]);
  const snapshots={};
  for(const [period,scope] of entries){
    const key=period+"/"+scope;
    if(key in snapshots)continue;
    const url=new URL("/api/map/summary",base);
    url.searchParams.set("from",period);url.searchParams.set("to",period);
    if(scope!=="all")url.searchParams.set("vehicleSegment",scope);
    try{
      const response=await fetchImpl(url,{method:"GET",signal:AbortSignal.timeout(25000),redirect:"error"});
      if(!response.ok)throw new Error("HTTP "+response.status);
      snapshots[key]={...validateSnapshot(await response.json(),period,scope),source:url.href,readAt:new Date().toISOString()};
    }catch(error){snapshots[key]={month:period,scope,complete:false,available:0,expected:states.length,missing:[...states],issue:"read_failed",source:url.href,readAt:new Date().toISOString()};}
  }
  return {periods,snapshots};
}
const share = (x,total)=>total>0?pct(x/total):null;
const delta=(a,b)=>a-b;
const change=(a,b)=>b>0?pct((a-b)/b):null;
const compare=(a,b)=>a?.complete&&b?.complete?{current:a.total,previous:b.total,delta:delta(a.total,b.total),pct:change(a.total,b.total)}:null;
const leaders=(rows,fn,descending=true)=>rows.map(row=>({...row,value:fn(row)})).filter(row=>row.value!==null).sort((a,b)=>(descending?b.value-a.value:a.value-b.value)||a.state.localeCompare(b.state)).slice(0,5);
export function buildEdition({periods,snapshots}){
  const get=(period,scope="all")=>snapshots[period+"/"+scope];
  const cur=get(periods.current),prev=get(periods.previous),prior=get(periods.priorYear);
  const facts=[];
  const add=(section,id,text)=>facts.push({section,id,text});
  const available=Boolean(cur?.complete), mom=compare(cur,prev),yoy=compare(cur,prior);
  if(available)add("brief","total",`Saved VAHAN state aggregates recorded ${fmt(cur.total)} registrations in ${periods.current} across all 36 states and union territories.`);
  if(mom)add("brief","mom",`Compared with ${periods.previous}, total registrations ${mom.delta===0?"changed":mom.delta>0?"increased":"decreased"} by ${fmt(Math.abs(mom.delta))}${mom.pct===null?"":" ("+Math.abs(mom.pct)+"%)"}.`);
  if(yoy)add("brief","yoy",`Compared with ${periods.priorYear}, registrations ${yoy.delta===0?"changed":yoy.delta>0?"increased":"decreased"} by ${fmt(Math.abs(yoy.delta))}${yoy.pct===null?"":" ("+Math.abs(yoy.pct)+"%)"}.`);
  const categories=Object.keys(scopes).filter(k=>k!=="all").map(scope=>{
    const c=get(periods.current,scope),p=get(periods.previous,scope),y=get(periods.priorYear,scope);
    const reconciled=available&&c?.complete&&c.rows.every(r=>{const a=cur.rows.find(x=>x.state===r.state);return r.total<=a.total&&r.evTotal<=a.evTotal});
    if(!reconciled)return {scope,label:labels[scope],available:false,coverage:c?.available??0};
    return {scope,label:labels[scope],available:true,total:c.total,ev:c.evTotal,evShare:share(c.evTotal,c.total),mom:compare(c,p),yoy:compare(c,y),marketShare:share(c.total,cur.total)};
  });
  const allCategories=categories.every(c=>c.available)&&categories.reduce((sum,c)=>sum+c.total,0)<=cur?.total &&
    cur.rows.every(r=>categories.reduce((sum,c)=>sum+get(periods.current,c.scope).rows.find(x=>x.state===r.state).total,0)<=r.total);
  for(const c of categories.filter(c=>c.available)){
    add("categories",c.scope,`${c.label} accounted for ${fmt(c.total)} registrations in the saved ${periods.current} snapshot.`);
    if(c.evShare!==null)add("electric",c.scope+"-ev",`${c.label} recorded ${fmt(c.ev)} battery-electric registrations, equal to ${c.evShare}% of this segment.`);
    if(c.yoy)add("drivers",c.scope+"-yoy",`${c.label} contributed a year-on-year change of ${c.yoy.delta>=0?"+":"−"}${fmt(Math.abs(c.yoy.delta))} registrations.`);
  }
  if(available&&cur.total>0)add("electric","all-ev",`Battery-electric registrations were ${fmt(cur.evTotal)}, or ${share(cur.evTotal,cur.total)}% of all saved registrations.`);
  const electricMom=mom?{
    currentEV:cur.evTotal,previousEV:prev.evTotal,
    change:cur.evTotal-prev.evTotal,pct:change(cur.evTotal,prev.evTotal),
    currentShare:share(cur.evTotal,cur.total),previousShare:share(prev.evTotal,prev.total),
    shareChangePoints:cur.total>0&&prev.total>0?pct(cur.evTotal/cur.total-prev.evTotal/prev.total):null,
    otherChange:(cur.total-cur.evTotal)-(prev.total-prev.evTotal),
  }:null;
  if(electricMom){
    const e=electricMom;
    const moved=e.change>0?"rose":e.change<0?"fell":"stayed unchanged";
    const countText=e.change===0?moved:moved+" by "+fmt(Math.abs(e.change))+(e.pct===null?"":" ("+Math.abs(e.pct)+"%)");
    add("electric","mom-ev",`Compared with ${periods.previous}, battery-electric registrations ${countText}.`);
    if(e.shareChangePoints!==null)add("electric","mom-ev-share",`Battery-electric share moved from ${e.previousShare}% to ${e.currentShare}% (${e.shareChangePoints>0?"+":""}${e.shareChangePoints} percentage points).`);
    if(e.otherChange!==0)add("electric","mom-other",`Other registrations (all vehicles minus battery-electric) ${e.otherChange>0?"rose":"fell"} by ${fmt(Math.abs(e.otherChange))}.`);
  }
  const regional=available?{
    leaders:leaders(cur.rows,r=>r.total),
    evLeaders:leaders(cur.rows,r=>r.total>=1000?share(r.evTotal,r.total):null),
    growth:mom?leaders(cur.rows.map(r=>({...r,before:prev.rows.find(p=>p.state===r.state).total})),r=>r.total>=1000&&r.before>=1000&&r.total>r.before?change(r.total,r.before):null):[],
    decline:mom?leaders(cur.rows.map(r=>({...r,before:prev.rows.find(p=>p.state===r.state).total})),r=>r.total>=1000&&r.before>=1000&&r.total<r.before?change(r.total,r.before):null,false):[]
  }:null;
  if(regional?.leaders.length){const r=regional.leaders[0];add("state","leader",`${r.state} led the saved state totals with ${fmt(r.total)} registrations.`);}
  if(regional?.evLeaders.length){const r=regional.evLeaders[0];add("state","ev-leader",`${r.state} had the highest battery-electric share among states with at least 1,000 registrations, at ${r.value}%.`);}
  const historical=[];
  if(available)for(let years=1;years<=3;years++){const a=get(monthOffset(periods.current,-12*years)),b=get(monthOffset(periods.current,1-12*years));if(a?.complete&&b?.complete&&a.total>0)historical.push({year:a.month.slice(0,4),from:a.total,to:b.total,scenario:Math.round(cur.total*b.total/a.total)});}
  const outlook=historical.length===3?{scenarios:historical.sort((a,b)=>a.scenario-b.scenario),middle:historical[1].scenario}:null;
  if(outlook)add("outlook","seasonality",`Applying the middle of three historical seasonal ratios gives a next-month scenario of ${fmt(outlook.middle)} registrations; this is not a validated forecast.`);
  add("watch","next", electricMom?.shareChangePoints<0&&mom?.delta>0 ? "In the next closed month, check whether overall registration growth continues while battery-electric share falls, using the same coverage." : "Compare the next closed month with the same coverage, and check which changes in registration volume and electric share persist.");
  // Existing Map data does not attest the full eleven-group or manufacturer partition.
  const blockers=[...(!available?["Current all-vehicle state coverage incomplete"]:[]),...(!mom?["Previous month incomplete"]:[]),...(!yoy?["Prior-year month incomplete"]:[]),...(!allCategories?["Vehicle segment coverage incomplete or inconsistent"]:[]),"Full eleven-group classification, full fuel mix and reconciled manufacturer breakdown not yet verified",...(!outlook?["Three complete historical seasonal pairs unavailable"]:[])];
  return {month:periods.current,periods,status:"draft-only",publishable:false,scope:"Saved VAHAN state aggregates, not FADA",coverage:Object.values(snapshots).map(({rows,...rest})=>rest),
    brief:{total:available?cur.total:null,ev:available?cur.evTotal:null,mom,yoy},electricMom,categories,regional,outlook,
    manufacturers:{available:false,reason:"No reconciled nationwide maker/category evidence in the saved Map source."},facts,blockers,collectionPlan:Object.values(snapshots).filter(s=>!s.complete).map(s=>({month:s.month,scope:s.scope,missingStates:s.missing,issue:s.issue??"incomplete_saved_evidence"}))};
}
export function selectNarrative(facts,selection){
  if(!Array.isArray(selection)||selection.length>facts.length||new Set(selection).size!==selection.length)return null;
  const map=new Map(facts.map(f=>[f.id,f]));
  if(selection.some(id=>typeof id!=="string"||!map.has(id)))return null;
  return selection.map(id=>map.get(id).text).join(" ");
}
export async function writeNarrative(edition,{env=process.env,fetchImpl=fetch}={}){
  if(env.INSIGHTS_NARRATIVE_STYLE==="blog")return writeBlogNarrative(edition,{env,fetchImpl});
  const sections={};
  for(const section of ["brief","categories","electric","state","drivers","manufacturers","outlook","watch"]){
    const facts=edition.facts.filter(f=>f.section===section);
    if(!facts.length){sections[section]={text:"Verified comparable data is unavailable for this section.",source:"coverage"};continue;}
    let ids=facts.map(f=>f.id),source="rules";
    if(env.GROQ_API_KEY&&facts.length>1)try{
      const response=await fetchImpl("https://api.groq.com/openai/v1/chat/completions",{method:"POST",signal:AbortSignal.timeout(10000),
        headers:{authorization:"Bearer "+env.GROQ_API_KEY,"content-type":"application/json"},
        body:JSON.stringify({model:env.GROQ_REPORT_MODEL||"openai/gpt-oss-20b",temperature:0,max_tokens:300,response_format:{type:"json_object"},messages:[{role:"system",content:"Order the supplied verified fact IDs for clear editorial flow. Return JSON {ids:[...]} containing every ID exactly once. Do not provide text, numbers, new facts or causal claims."},{role:"user",content:JSON.stringify(facts)}]})});
      if(response.ok){const body=await response.json();const candidate=JSON.parse(body.choices?.[0]?.message?.content??"{}").ids;
        if(candidate?.length===facts.length&&selectNarrative(facts,candidate)!==null){ids=candidate;source="groq-selected";}}
    }catch{/* fallback stays deterministic and fact-locked */}
    sections[section]={text:selectNarrative(facts,ids),source,ids};
  }
  if(!edition.manufacturers?.available)sections.manufacturers={text:edition.manufacturers?.reason??"Verified manufacturer data unavailable.",source:"coverage"};
  return {...edition,narrative:sections};
}
