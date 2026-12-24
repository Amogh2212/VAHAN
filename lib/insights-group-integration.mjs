import {GROUPS} from "./insights-category-collector.mjs";
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const total=(rows,key)=>rows.reduce((a,r)=>a+r[key],0);
const fmt=n=>new Intl.NumberFormat("en-IN").format(n);
export function applyOfficialGroups(edition,collected){
 const unavailable=reason=>({...edition,groupCollection:{status:"unavailable",reason}});
 const e=collected?.evidence,er=collected?.electric?.rows,gr=collected?.growth?.rows;
 if(!e||e.period!==edition.month||e.previousPeriod!==edition.periods.priorYear||
    e.scope!=="India direct national, active compliant and active non-compliant"||
    e.source!=="https://analytics.parivahan.gov.in/analytics/publicdashboard/vahan?lang=en"||
    !Number.isFinite(Date.parse(e.collectedAt))||!Array.isArray(e.evFuelLabels)||!e.evFuelLabels.length||
    !integer(e.currentTotal)||!integer(e.currentEv)||e.currentEv>e.currentTotal)
   return unavailable("Missing or mismatched official collection scope");
 if([...new Set(e.evFuelLabels.map(x=>String(x).toUpperCase().replace(/\s+/g,"")))].sort().join("|")!=="ELECTRIC(BOV)|PUREEV")return unavailable("Battery-electric fuel definition differs from saved edition");
 if(e.currentTotal!==edition.brief.total||e.currentEv!==edition.brief.ev)
   return unavailable("Official national counts do not match the saved edition; retain separate snapshots");
 const validRows=(rows,keys)=>Array.isArray(rows)&&rows.length===GROUPS.length&&
  GROUPS.every(g=>rows.filter(r=>r.group===g).length===1)&&
  rows.every(r=>r.complete===true&&keys.every(k=>integer(r[k])));
 if(!validRows(er,["total","ev"])||total(er,"total")!==e.currentTotal||total(er,"ev")!==e.currentEv||er.some(r=>r.ev>r.total))return unavailable("Group figures failed edition reconciliation");
 const growthVerified=integer(e.previousTotal)&&(!edition.brief.yoy||edition.brief.yoy.previous===e.previousTotal)&&validRows(gr,["current","previous"])&&total(gr,"current")===e.currentTotal&&total(gr,"previous")===e.previousTotal&&er.every(r=>gr.find(g=>g.group===r.group).current===r.total);
 const rows=er.map(r=>{
   let fuels=r.fuels??[],complete=r.fuelCoverageComplete===true;
   if(complete&&(!Array.isArray(fuels)||!fuels.length||new Set(fuels.map(f=>f.label)).size!==fuels.length||
       fuels.some(f=>!integer(f.count)||typeof f.label!=="string"||typeof f.batteryElectric!=="boolean"||f.batteryElectric!==e.evFuelLabels.includes(f.label))||
       total(fuels,"count")!==r.total||total(fuels.filter(f=>f.batteryElectric),"count")!==r.ev))complete=false;
   return {...r,fuels:complete?fuels:[],fuelCoverageComplete:complete};
 });
 const categories=rows.map(r=>({...r,share:e.currentTotal?100*r.total/e.currentTotal:null,evShare:r.total?100*r.ev/r.total:null})).sort((a,b)=>b.total-a.total||a.group.localeCompare(b.group));
 const drivers=(growthVerified?gr:[]).map(r=>({...r,delta:r.current-r.previous,pct:r.previous?100*(r.current-r.previous)/r.previous:null})).sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta)||a.group.localeCompare(b.group));
 const facts=edition.facts.filter(f=>!(["categories","drivers"].includes(f.section)||f.section==="electric"&&/^(2w|3w|4w)-ev$/.test(f.id)));
 const top=categories[0],driver=drivers[0];
 facts.push({section:"categories",id:"official-group-leader",text:top.group+" led the eleven verified official vehicle-category groups with "+fmt(top.total)+" registrations."});
 if(top.evShare!==null)facts.push({section:"electric",id:"official-group-ev",text:top.group+" recorded "+fmt(top.ev)+" battery-electric registrations ("+top.evShare.toFixed(2)+"% of that group)."});
 if(driver)facts.push({section:"drivers",id:"official-group-driver",text:driver.group+" had the largest absolute year-on-year category change: "+(driver.delta>0?"+":driver.delta<0?"−":"")+fmt(Math.abs(driver.delta))+" registrations."});
 return {...edition,facts,groupCollection:{status:"verified",evidence:e,growthVerified,allFuelDetailsComplete:rows.every(r=>r.fuelCoverageComplete)},
  officialCategories:categories,electricGroups:{...e,rows},growthGroups:growthVerified?{...e,rows:gr}:null,growthDrivers:drivers,
  blockers:[...edition.blockers.filter(b=>!b.startsWith("Full eleven-group classification")&&!b.startsWith("Vehicle segment coverage")),...(!growthVerified?["Comparable prior-year group totals not verified"]:[]),...(!rows.every(r=>r.fuelCoverageComplete)?["Full eleven-group fuel mix not yet verified"]:[]),"Reconciled manufacturer breakdown not yet verified"]};
}
