import {GROUPS,catalogFromHtml,makeClient,parseMonthCount,requestParams} from "./insights-category-collector.mjs";
import {editionMonths} from "./monthly-insights-pilot.mjs";
const SOURCE="https://analytics.parivahan.gov.in/analytics/publicdashboard/vahan?lang=en";
const SCOPE="India direct national, active compliant and active non-compliant";
const valid=n=>Number.isSafeInteger(n)&&n>=0;
const sum=xs=>xs.reduce((a,b)=>a+b,0);
const require=(ok,msg)=>{if(!ok)throw Error(msg)};
const offset=(p,n)=>new Date(Date.UTC(Number(p.slice(0,4)),Number(p.slice(5))-1+n,1)).toISOString().slice(0,7);
const labels=["Battery electric","Petrol/ethanol","Diesel","CNG/LPG/LNG and dual fuels","Hybrid","Other fuels"];
export const MAKER_CANDIDATES=["HERO MOTOCORP LTD","HONDA MOTORCYCLE AND SCOOTER INDIA (P) LTD","TVS MOTOR COMPANY LTD","BAJAJ AUTO LTD","SUZUKI MOTORCYCLE INDIA PVT LTD","MARUTI SUZUKI INDIA LTD","MAHINDRA & MAHINDRA LIMITED","TATA MOTORS LTD","TATA MOTORS PASSENGER VEHICLES LTD","HYUNDAI MOTOR INDIA LTD"];
export const DETAIL_CATEGORIES=["Two Wheeler","Three Wheeler","Four Wheeler","Goods Vehicle","Remaining registrations"];
export const fuelBuckets=fuels=>{
 const out=Object.fromEntries(labels.map(l=>[l,[]]));
 require(fuels.filter(f=>f.batteryElectric).map(f=>f.label.toUpperCase()).sort().join("|")==="ELECTRIC(BOV)|PURE EV","Unexpected battery-electric definition");
 for(const f of fuels){
  const l=f.batteryElectric?"Battery electric":/HYBRID|SH EV/.test(f.label)?"Hybrid":/CNG|LPG|LNG|BIO-GAS/.test(f.label)?"CNG/LPG/LNG and dual fuels":/^DIESEL$|BIO-DIESEL|^DUAL DIESEL/.test(f.label)?"Diesel":/^PETROL|^ETHANOL|^FLEX-FUEL\(ETHANOL\)/.test(f.label)?"Petrol/ethanol":"Other fuels";
  out[l].push(f.value);
 }
 return out;
};
function readMonthly(data,p,{sparse=false}={}){
 try{return parseMonthCount(data,p)}
 catch(e){if(sparse&&e.message==="Missing requested monthly row: "+p)return null;throw e}
}
function cacheReader(client){
 const cache=new Map();
 return async(p,g=[],f=[],makers=[],sparse=false)=>{
  const key=JSON.stringify([p.slice(0,4),[...g].sort(),[...f].sort(),[...makers].sort()]);
  if(!cache.has(key))cache.set(key,await client.table({...requestParams(p,g,f),...(makers.length?{vehicleMakers:makers}:{})}));
  return readMonthly(cache.get(key),p,{sparse});
 };
}
export async function collectDirectOfficial(month,{client=makeClient({delayMs:1800,arrayFormat:"brackets"}),allFuels=false,now=new Date()}={}){
 const periods=editionMonths(month,now),catalog=catalogFromHtml(await client.page()),buckets=fuelBuckets(catalog.fuels);
 const read=cacheReader(client),evCodes=buckets["Battery electric"],groupCodes=Object.fromEntries(catalog.groups.map(x=>[x.group,x.value]));
 const total=await read(month),ev=await read(month,[],evCodes),previousMonth=await read(periods.previous),previousMonthEV=await read(periods.previous,[],evCodes),previousYear=await read(periods.priorYear);
 require(total>0&&ev<=total&&previousMonthEV<=previousMonth,"Invalid national totals");
 const groups=[];
 for(const group of GROUPS){
  const g=[groupCodes[group]],n=await read(month,g),electric=await read(month,g,evCodes,[],true),prior=await read(periods.priorYear,g),oct=await read(periods.previous,g);
  require(n<=total&&prior<=previousYear&&oct<=previousMonth&&(electric===null||electric<=n),"Invalid group subtotal: "+group);
  groups.push({group,total:n,ev:electric,previous:prior,previousMonth:oct,fuels:[],fuelCoverageComplete:false});
 }
 const union=await read(month,Object.values(groupCodes)),priorUnion=await read(periods.priorYear,Object.values(groupCodes));
 require(union===total&&priorUnion===previousYear,"Official group union does not match national total");
 require(groups.filter(r=>r.total===total).length<2,"Group filter canary repeated national total");
 const ranked=[...groups].sort((a,b)=>b.total-a.total||a.group.localeCompare(b.group)),top=ranked.slice(0,4);
 const topFourUnion=await read(month,top.map(r=>groupCodes[r.group]));
 require(topFourUnion<=total&&topFourUnion<=sum(top.map(r=>r.total)),"Invalid top-four union");
 const overlap={currentSum:sum(groups.map(r=>r.total)),priorSum:sum(groups.map(r=>r.previous)),currentUnion:union,priorUnion};
 const history=[];
 for(let y=1;y<=3;y++){
  const from=offset(month,-12*y),to=offset(from,1);
  try{const a=await read(from),b=await read(to);require(a>0,"Zero historical baseline");history.push({from,to,totalFrom:a,totalTo:b,complete:true});}
  catch(e){history.push({from,to,complete:false,issue:e.message});}
 }
 for(const row of (allFuels?groups:top)){
  const mix=[];
  for(const [label,codes] of Object.entries(buckets)){
   const count=!codes.length?0:await read(month,[groupCodes[row.group]],codes,[],true);
   mix.push({label,count,batteryElectric:label==="Battery electric"});
  }
  // Nonnegative disjoint fuel buckets cover the entire catalog. A zero residual proves missing buckets are zero collectively.
  if(sum(mix.map(f=>f.count??0))===row.total)for(const f of mix)if(f.count===null){f.count=0;f.zeroByReconciliation=true;}
  const evCount=mix.find(f=>f.batteryElectric)?.count;
  if(mix.every(f=>valid(f.count))&&sum(mix.map(f=>f.count))===row.total&&(row.ev===evCount||row.ev===null&&evCount===0)){
   if(row.ev===null){row.ev=0;row.evZeroByReconciliation=true;}
   row.fuels=mix;row.fuelCoverageComplete=true;
  }
 }
 return {source:SOURCE,scope:SCOPE,period:month,periods,collectedAt:new Date().toISOString(),current:{total,ev,previousMonth,previousMonthEV,previousYear},groups,overlap,topFourUnion,history,fuelBuckets:buckets,fuelCatalog:catalog.fuels,evFuelLabels:catalog.fuels.filter(f=>f.batteryElectric).map(f=>f.label)};
}
export async function collectDirectMakers(month,{client=makeClient({delayMs:1800,arrayFormat:"brackets"}),names=MAKER_CANDIDATES,resolveName,fetchYear,now=new Date()}={}){
 const periods=editionMonths(month,now);
 require(Array.isArray(names)&&names.length>=6&&names.length<=50&&new Set(names).size===names.length&&names.every(n=>typeof n==="string"&&n.trim()===n&&n.length>0),"Expected 6–50 unique exact maker names");
 if(!resolveName||!fetchYear){const api=await import("./public-dashboard-client.mjs");resolveName??=api.searchPublicMakerCatalog;fetchYear??=api.fetchPublicMakerYear;}
 const catalog=catalogFromHtml(await client.page()),codes=Object.fromEntries(catalog.groups.map(g=>[g.group,g.value])),read=cacheReader(client);
 let queue=Promise.resolve();const beforeRequest=()=>{queue=queue.then(()=>new Promise(r=>setTimeout(r,1800)));return queue;};
 for(const name of names)require((await resolveName(name,{beforeRequest})).includes(name),"Unresolved exact maker name: "+name);
 const editions=[];
 for(const p of [month,periods.priorYear]){
  const total=await read(p),year=Number(p.slice(0,4)),rows=[];
  for(const name of names){
   const maker=await fetchYear({state:"INDIA TOTAL",rto:"",year,vehicleCategories:[],vehicleClasses:[],norms:[],fuels:[],maker:name},{beforeRequest});
   const n=maker.months?.get(Number(p.slice(5)));
   require(valid(n)&&n<=total&&n===await read(p,[],[],[name]),"Maker evidence mismatch: "+name);
   rows.push({name,total:n,complete:true});
  }
  const union=await read(p,[],[],names);
  require(union===sum(rows.map(r=>r.total))&&union<=total,"Named maker union does not reconcile");
  const top=[...rows].sort((a,b)=>b.total-a.total||a.name.localeCompare(b.name)).slice(0,6);
  for(const row of top){
   const found=new Map(),main=DETAIL_CATEGORIES.slice(0,4);
   const order=row.name.includes("MARUTI")?["Four Wheeler","Goods Vehicle","Two Wheeler","Three Wheeler"]:main;
   for(const group of order){
    if(sum([...found.values()])===row.total)break;
    const n=await read(p,[codes[group]],[],[row.name],true);
    if(n!==null)found.set(group,n);
   }
   const counted=sum([...found.values()]),positive=[...found].filter(([,n])=>n>0);
   if(counted<=row.total&&positive.length){
    const u=positive.length===1?positive[0][1]:await read(p,positive.map(([g])=>codes[g]),[],[row.name]);
    if(u===counted){
     row.counts=[...main.map(g=>found.get(g)??0),row.total-counted];
     row.detailScope="Verified selected main-category scopes plus unassigned remainder; unqueried groups are not asserted to be zero.";
    }
   }
  }
  editions.push({period:p,year,total,rows,union,residual:total-union});
 }
 return {source:SOURCE,scope:SCOPE,period:month,collectedAt:new Date().toISOString(),detailCategories:DETAIL_CATEGORIES,editions};
}

const fmt=n=>new Intl.NumberFormat("en-IN").format(n);
const pct=(a,b)=>b>0?Number((100*a/b).toFixed(2)):null;
const cmp=(a,b)=>({current:a,previous:b,delta:a-b,pct:pct(a-b,b)});
const monthName=p=>new Intl.DateTimeFormat("en-GB",{month:"long",year:"numeric",timeZone:"UTC"}).format(new Date(p+"-01T00:00:00Z"));
const exactNames=(rows,names,key)=>Array.isArray(rows)&&rows.length===names.length&&names.every(n=>rows.filter(r=>r?.[key]===n).length===1);
function checkedMakers(evidence,periods,n,blockers){
 const unavailable=()=>({available:false,reason:"Manufacturer candidates have not been independently reconciled."});
 if(!evidence)return unavailable();
 if(evidence.source!==SOURCE||evidence.scope!==SCOPE||evidence.period!==periods.current||!Number.isFinite(Date.parse(evidence.collectedAt))||JSON.stringify(evidence.detailCategories)!==JSON.stringify(DETAIL_CATEGORIES)||!Array.isArray(evidence.editions)||evidence.editions.length!==2)return unavailable();
 const dates=[periods.priorYear,periods.current],out=[];
 for(const period of dates){
  const e=evidence.editions.find(x=>x.period===period),total=period===periods.current?n.total:n.previousYear;
  if(!e||e.total!==total||!Array.isArray(e.rows)||e.rows.length<6||e.rows.length>50||new Set(e.rows.map(r=>r.name)).size!==e.rows.length||e.rows.some(r=>typeof r.name!=="string"||!r.name.trim()||!valid(r.total)||!r.complete)||e.union!==sum(e.rows.map(r=>r.total))||e.union>total)return unavailable();
  const rows=e.rows.map(r=>{const counts=Array.isArray(r.counts)&&r.counts.length===DETAIL_CATEGORIES.length&&r.counts.every(valid)&&sum(r.counts)===r.total?r.counts:null;return {...r,counts,detailScope:counts?"Verified selected main-category scopes plus unassigned remainder; unqueried groups are not asserted to be zero.":null}});
  const top=[...rows].sort((a,b)=>b.total-a.total||a.name.localeCompare(b.name)).slice(0,6);
  out.push({period,year:Number(period.slice(0,4)),total,top,allCandidates:rows,rankProven:total-e.union<top[5].total,others:{name:"All remaining registrations",total:total-sum(top.map(r=>r.total)),counts:null}});
 }
 const selectedOnly=!out.every(e=>e.rankProven);
 if(selectedOnly)blockers.push("Nationwide top-six rank unproven; selected exact makers shown instead.");
 if(out.some(e=>e.top.some(r=>!r.counts)))blockers.push("Some manufacturer group breakdowns are not verified.");
 return {available:true,selectedOnly,source:evidence.source,categories:DETAIL_CATEGORIES,editions:out};
}
/** Build a direct national draft. Saved state evidence remains an independently dated view. */
export function buildDirectEdition(saved,e,makers){
 const periods=saved.periods,month=periods.current,n=e?.current;
 require(e?.source===SOURCE&&e.scope===SCOPE&&e.period===month&&JSON.stringify(e.periods)===JSON.stringify(periods)&&Number.isFinite(Date.parse(e.collectedAt))&&Array.isArray(e.evFuelLabels)&&[...e.evFuelLabels].sort().join("|")==="ELECTRIC(BOV)|PURE EV","Mismatched official snapshot scope or fuel definition");
 require(n&&[n.total,n.ev,n.previousMonth,n.previousMonthEV,n.previousYear].every(valid)&&n.total>0&&n.ev<=n.total&&n.previousMonthEV<=n.previousMonth,"Invalid national evidence");
 require(exactNames(e.groups,GROUPS,"group")&&e.groups.every(r=>valid(r.total)&&r.total<=n.total&&valid(r.previous)&&r.previous<=n.previousYear&&valid(r.previousMonth)&&r.previousMonth<=n.previousMonth&&(r.ev===null||valid(r.ev)&&r.ev<=r.total)),"Invalid group evidence");
 require(e.overlap?.currentUnion===n.total&&e.overlap?.priorUnion===n.previousYear&&e.overlap.currentSum===sum(e.groups.map(r=>r.total))&&e.overlap.priorSum===sum(e.groups.map(r=>r.previous))&&e.overlap.currentSum>=n.total&&e.overlap.priorSum>=n.previousYear,"Group union and individual counts do not reconcile");
 const ranked=[...e.groups].sort((a,b)=>b.total-a.total||a.group.localeCompare(b.group)),topSum=sum(ranked.slice(0,4).map(r=>r.total));
 require(valid(e.topFourUnion)&&e.topFourUnion<=n.total&&e.topFourUnion<=topSum,"Invalid top-four union");
 const overlap=e.overlap.currentSum!==n.total||e.overlap.priorSum!==n.previousYear;
 const pieSafe=e.topFourUnion===topSum, facts=[],blockers=[],add=(section,id,text)=>facts.push({section,id,text});
 const brief={total:n.total,ev:n.ev,mom:cmp(n.total,n.previousMonth),yoy:cmp(n.total,n.previousYear)};
 const compareText=(c)=>c.pct===null?fmt(Math.abs(c.delta))+" registrations":Math.abs(c.pct)+"%";
 const movement=c=>c.delta>0?"rose":c.delta<0?"fell":"were unchanged";
 add("brief","total",`Official VAHAN national monthly table recorded ${fmt(n.total)} registrations in ${monthName(month)}.`);
 add("brief","mom",`Registrations ${movement(brief.mom)}${brief.mom.delta?" by "+compareText(brief.mom):""} compared with ${monthName(periods.previous)}.`);
 add("brief","yoy",`Registrations ${movement(brief.yoy)}${brief.yoy.delta?" by "+compareText(brief.yoy):""} compared with ${monthName(periods.priorYear)}.`);
 add("electric","all-ev",`Battery-electric registrations were ${fmt(n.ev)} (${pct(n.ev,n.total)}% of the national total).`);
 const evDiff=n.ev-n.previousMonthEV;
 add("electric","ev-mom",`Battery-electric registrations ${evDiff>0?"rose":evDiff<0?"fell":"were unchanged"}${evDiff?" by "+fmt(Math.abs(evDiff)):""} from the previous month.`);
 const allowedBuckets=Object.keys(e.fuelBuckets??{}),allFuelCodes=Object.values(e.fuelBuckets??{}).flat();
 const verifiedBuckets=Array.isArray(e.fuelCatalog)?fuelBuckets(e.fuelCatalog):null;
 const bucketValid=verifiedBuckets&&labels.every(l=>JSON.stringify([...(verifiedBuckets[l]??[])].sort())===JSON.stringify([...(e.fuelBuckets?.[l]??[])].sort()))&&allowedBuckets.length===labels.length&&labels.every(l=>Array.isArray(e.fuelBuckets[l]))&&new Set(allFuelCodes).size===allFuelCodes.length&&e.fuelBuckets["Battery electric"]?.length===2;
 const groups=e.groups.map(r=>{
  const fuels=r.fuels,complete=bucketValid&&r.fuelCoverageComplete===true&&exactNames(fuels,labels,"label")&&fuels.every(f=>valid(f.count)&&f.batteryElectric===(f.label==="Battery electric"))&&sum(fuels.map(f=>f.count))===r.total&&fuels.find(f=>f.batteryElectric).count===r.ev;
  return {...r,complete:true,fuels:complete?fuels:[],fuelCoverageComplete:complete};
 });
 const leader=ranked[0],two=ranked.find(r=>r.group==="Two Wheeler"),three=ranked.find(r=>r.group==="Three Wheeler");
 add("categories","group-leader",`${leader.group} led with ${fmt(leader.total)} registrations (${pct(leader.total,n.total)}% of the national total).`);
 if(overlap)add("categories","overlap","The official group filters overlap. Individual group totals must not be added together.");
 if(pieSafe)add("categories","pie-scope","The pie uses the four largest groups proven mutually exclusive, plus the national remainder.");
 else blockers.push("Top-four category union overlaps; category pie disabled.");
 if(two.total>two.previous&&brief.yoy.delta>0)add("brief","two-wheeler-driver",`Two-wheelers added ${fmt(two.total-two.previous)} registrations year on year, equal to ${pct(two.total-two.previous,brief.yoy.delta)}% of the national net increase.`);
 if(valid(three.ev)&&three.total>0)add("electric","three-ev",`Three-wheelers recorded ${fmt(three.ev)} battery-electric registrations (${pct(three.ev,three.total)}%).`);
 const drivers=groups.map(r=>({group:r.group,current:r.total,previous:r.previous,complete:true}));
 const driver=[...drivers].sort((a,b)=>Math.abs(b.current-b.previous)-Math.abs(a.current-a.previous)||a.group.localeCompare(b.group))[0],delta=driver.current-driver.previous;
 add("drivers","driver",`${driver.group} had the largest absolute year-on-year group change: ${delta<0?"−":delta>0?"+":""}${fmt(Math.abs(delta))} registrations.`);
 if(overlap)add("drivers","overlap-driver","Official group changes are not additive. The national net change uses the official national totals.");
 if(groups.some(r=>!r.fuelCoverageComplete))blockers.push("Detailed fuel mixes are shown only for groups whose entire fuel partition reconciles.");
 if(groups.some(r=>r.ev===null))blockers.push("Some group EV monthly rows are unavailable; no assumed counts.");
 const hist=e.history;
 const scenarios=Array.isArray(hist)&&hist.length===3&&hist.every((h,i)=>h.complete&&h.from===offset(month,-12*(i+1))&&h.to===offset(h.from,1)&&valid(h.totalFrom)&&h.totalFrom>0&&valid(h.totalTo))?hist.map(h=>({year:h.from.slice(0,4),from:h.totalFrom,to:h.totalTo,scenario:Math.round(n.total*h.totalTo/h.totalFrom)})).sort((a,b)=>a.scenario-b.scenario):null;
 if(scenarios)add("outlook","seasonality",`The middle of three official historical seasonal ratios gives a ${monthName(offset(month,1))} benchmark of ${fmt(scenarios[1].scenario)} registrations. This is a seasonal scenario, not a validated forecast.`);
 else blockers.push("Three comparable historical seasonal pairs unavailable.");
 const regional=saved.regional??null;
 const shared=Boolean(saved.coverage?.find(c=>c.month===month&&c.scope==="all"&&c.sharedSnapshotId));
 const residuals=saved.coverage?.filter(c=>c.scope==="all"&&[month,periods.previous].includes(c.month)).reduce((sum,c)=>sum+(c.zeroResidualCount??0),0)??0;
 if(regional&&valid(saved.brief.total)){
  add("state","state-scope",shared?`State rankings use the same reconciled snapshot of ${fmt(saved.brief.total)} registrations as the national total.`:`State rankings use a separate saved state snapshot (${fmt(saved.brief.total)} registrations), not the fresh direct national total (${fmt(n.total)}).`);
  if(regional.leaders?.length)add("state","state-leader",`${regional.leaders[0].state} led that saved snapshot with ${fmt(regional.leaders[0].total)} registrations.`);
 }else blockers.push("Complete saved state ranking snapshot unavailable.");
 const manufacturers=checkedMakers(makers,periods,n,blockers);
 if(!manufacturers.available)blockers.push("Manufacturer ranking and category mix await verified candidates.");
 else {const winner=manufacturers.editions.find(x=>x.period===month).top[0];add("manufacturers","maker-leader",`${winner.name} led the ${manufacturers.selectedOnly?"verified selected-maker set":"verified national ranking"} with ${fmt(winner.total)} registrations.`);add("manufacturers","maker-share",`Its share of the direct national total was ${pct(winner.total,n.total)}%.`);}
 add("watch","next","Compare the next closed month using matching coverage and examine whether vehicle volume and electric share changes persist.");
 const evidence={source:SOURCE,scope:SCOPE,period:month,previousPeriod:periods.priorYear,collectedAt:e.collectedAt,currentTotal:n.total,currentEv:n.ev,previousTotal:n.previousYear,evFuelLabels:e.evFuelLabels};
 return {month,periods,publishable:false,status:"draft-only",scope:`Direct official national monthly table, ${e.collectedAt}. ${shared?"National totals and state rankings use the same verified snapshot.":"State rankings are a separate saved state snapshot."} ${residuals?residuals+" absent EV component rows across the current and previous month were verified as zero residuals by direct EV union and the explicit other component, with national component reconciliation. ":""}Official vehicle groups may overlap; fuel buckets partition the reported catalog and zero residuals are derived only when exhaustive counts reconcile. Fuel labels by bucket: ${JSON.stringify(e.fuelBuckets)}`,coverage:saved.coverage??[],brief,directNational:{[month]:n.total,[periods.previous]:n.previousMonth,[periods.priorYear]:n.previousYear},twoWheelOctober:two.previousMonth,topFourUnion:e.topFourUnion,groupCollection:{status:"verified_independent_scopes",evidence,growthVerified:true,overlap},electricGroups:{...evidence,rows:groups},growthGroups:{...evidence,independentScopes:overlap,rows:drivers},regional,outlook:scenarios?{scenarios,middle:scenarios[1].scenario}:null,manufacturers,facts,blockers};
}
