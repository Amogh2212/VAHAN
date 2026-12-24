// Isolated, read-only collector for monthly Insights. No production DB, queue, or publisher.
export const GROUPS = ["Two Wheeler","Three Wheeler","Four Wheeler","Goods Vehicle","Bus","Public Service Vehicle","Tractor","Construction Equipment Vehicle","Trailer","Ambulance/Hearses","Special Category Vehicles"];
const SOURCE = "https://analytics.parivahan.gov.in";
const PAGE = "/analytics/publicdashboard/vahan?lang=en";
const TABLE = "/analytics/publicdashboard/vahandashboard/durationWiseRegistrationTable";
const norm = s => String(s).toLowerCase().replace(/[^a-z0-9]/g,"");
const battery = new Set(["pureev","electricbov","electric"]);
const months = ["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"];
const integer = n => Number.isSafeInteger(n) && n >= 0;
const sum = ns => ns.reduce((a,b)=>a+b,0);
function assert(ok,msg){if(!ok)throw new Error(msg);}
function decode(s){return s.replace(/&amp;/gi,"&").replace(/&apos;|&#39;/gi,"'").replace(/&quot;/gi,'"').replace(/&nbsp;/gi," ").replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n)));}
function attr(s,name){return decode(s.match(new RegExp("(?:^|\\s)"+name+"\\s*=\\s*(['\"])(.*?)\\1","i"))?.[2]??"");}
export function optionsFromHtml(html,id){
 const matches=[...html.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/gi)].filter(m=>attr(m[1],"id")===id);
 assert(matches.length===1,"Missing or duplicate official select: "+id);
 return [...matches[0][2].matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi)]
  .map(m=>({label:decode(m[2].replace(/<[^>]+>/g,"").trim()),value:attr(m[1],"value")}))
  .filter(o=>o.value && o.value!=="0" && !/^(all|select|select all|all fuels|all categories)$/i.test(o.label));
}
export function catalogFromHtml(html){
 const options=optionsFromHtml(html,"vehicleCategoryGroup");
 const groups=GROUPS.map(group=>{
  const match=options.filter(o=>norm(o.label)===norm(group));
  assert(match.length===1,"Official category not uniquely resolved: "+group);
  return {...match[0],group};
 });
 assert(groups.length===options.length && new Set(groups.map(g=>g.value)).size===GROUPS.length,"Unexpected group catalog; review official labels");
 const fuels=optionsFromHtml(html,"vehicleFuel").map(o=>({...o,batteryElectric:battery.has(norm(o.label))}));
 assert(fuels.length>1 && new Set(fuels.map(f=>f.value)).size===fuels.length && new Set(fuels.map(f=>norm(f.label))).size===fuels.length,"Invalid official fuel catalog");
 assert(fuels.some(f=>f.batteryElectric),"No recognized battery-electric fuel in official catalog");
 return {groups,fuels};
}
export function parseMonthCount(data,period,{filtered=false}={}){
 assert(Array.isArray(data),"Invalid table response");
 const year=Number(period.slice(0,4)), month=Number(period.slice(5));
 const seen=new Map();
 for(const row of data){
  const p=String(row?.yearAsString??"").trim().match(/^(\d{4})[-\s]+([a-z]+)$/i);
  const m=p?months.indexOf(p[2].slice(0,3).toLowerCase())+1:0;
  const raw=row?.registeredVehicleCount;
  const n=typeof raw==="number"?raw:typeof raw==="string"&&/^\d[\d,]*$/.test(raw.trim())?Number(raw.replace(/,/g,"")):NaN;
  assert(p&&Number(p[1])===year&&m>0&&integer(n)&&!seen.has(m),"Malformed, duplicate, or wrong-year monthly row");
  seen.set(m,n);
 }
 if(seen.has(month))return seen.get(month);
 // A sparse or empty response is not an explicit zero until live semantics are attested.
 throw new Error("Missing requested monthly row: "+period);
}
export function requestParams(period,groups=[],fuels=[]){
 return {rtoCode:"0",fromYear:period.slice(0,4),toYear:period.slice(0,4),timePeriod:"0",calendarType:"3",
 vehicleCategoryGroup:groups,vehicleFuels:fuels,fitnessCheck:"0",archiveTypeAC:"ACTIVE_COMPLIANT",archiveTypeANC:"ACTIVE_NON_COMPLIANT"};
}
export function queryString(params,{arrayFormat="plain"}={}){
 const q=new URLSearchParams();
 for(const [k,v] of Object.entries(params))for(const item of Array.isArray(v)?v:[v])if(item!=="")q.append(arrayFormat==="brackets"&&Array.isArray(v)?k+"[]":k,item);
 return q.toString();
}
export function makeClient({fetchImpl=fetch,delayMs=1200,arrayFormat="plain"}={}){
 const cookies=new Map();let last=0;
 async function read(path,accept){
  const delay=Math.max(0,delayMs-(Date.now()-last));if(delay)await new Promise(r=>setTimeout(r,delay));
  last=Date.now();
  const r=await fetchImpl(new URL(path,SOURCE),{method:"GET",headers:{accept,"user-agent":"vahan-ey-public-dashboard-fetch/1.0",...(cookies.size?{cookie:[...cookies].map(([k,v])=>k+"="+v).join("; ")}:{})},redirect:"error",signal:AbortSignal.timeout(45000)});
  assert(r.ok,"Official VAHAN returned HTTP "+r.status);
  for(const c of r.headers.getSetCookie?.()??[]){const pair=c.split(";",1)[0],i=pair.indexOf("=");if(i>0)cookies.set(pair.slice(0,i),pair.slice(i+1));}
  return r;
 }
 return {page:async()=> (await read(PAGE,"text/html")).text(),table:async params=>(await read(TABLE+"?"+queryString(params,{arrayFormat}),"application/json")).json()};
}
export async function collectCategories(period,{client=makeClient(),fuelGroups=[],now=new Date()}={}){
 const m=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit"}).formatToParts(now);
 const today=m.find(p=>p.type==="year").value+"-"+m.find(p=>p.type==="month").value;
 assert(/^20\d{2}-(0[1-9]|1[0-2])$/.test(period)&&period<today,"Choose a closed calendar month");
 assert(fuelGroups.every(g=>GROUPS.includes(g)),"Unknown requested fuel-detail group");
 const previous=(Number(period.slice(0,4))-1)+period.slice(4);
 const {groups,fuels}=catalogFromHtml(await client.page());
 const evCodes=fuels.filter(f=>f.batteryElectric).map(f=>f.value);
 const count=async(p,g=[],f=[])=>parseMonthCount(await client.table(requestParams(p,g,f)),p,{filtered:g.length>0||f.length>0});
 const currentTotal=await count(period),currentEv=await count(period,[],evCodes);
 assert(currentEv<=currentTotal,"National EV subtotal exceeds total");
 const order=[groups.find(g=>g.group==="Two Wheeler"),groups.find(g=>g.group==="Goods Vehicle"),...groups.filter(g=>!["Two Wheeler","Goods Vehicle"].includes(g.group))];
 const rows=[];
 for(const g of order){
  const current=await count(period,[g.value]);
  assert(current<=currentTotal,"Category count exceeds national total");
  if(rows.length===1&&current===currentTotal&&rows[0].current===currentTotal&&currentTotal>0)throw new Error("Category filter canary repeated the national total");
  const ev=await count(period,[g.value],evCodes);
  assert(ev<=current,"Category subtotal exceeds parent");
  rows.push({group:g.group,current,ev,complete:true});
 }
 assert(sum(rows.map(r=>r.current))===currentTotal,"Current groups do not reconcile");
 assert(sum(rows.map(r=>r.ev))===currentEv,"Battery EV groups do not reconcile");
 let previousTotal=null,priorIssue=null;
 try{
  previousTotal=await count(previous);
  for(const r of rows){const g=groups.find(g=>g.group===r.group);r.previous=await count(previous,[g.value]);assert(r.previous<=previousTotal,"Prior group exceeds total");}
  assert(sum(rows.map(r=>r.previous))===previousTotal,"Prior-year groups do not reconcile");
 }catch(error){previousTotal=null;priorIssue=error.message;for(const r of rows)delete r.previous;}
 for(const r of rows.filter(r=>fuelGroups.includes(r.group))){
  try{
   const g=groups.find(g=>g.group===r.group),distribution=[];
   for(const f of fuels)distribution.push({label:f.label,count:await count(period,[g.value],[f.value]),batteryElectric:f.batteryElectric});
   assert(sum(distribution.map(f=>f.count))===r.current&&sum(distribution.filter(f=>f.batteryElectric).map(f=>f.count))===r.ev,"Fuel breakdown does not reconcile: "+r.group);
   r.fuels=distribution;r.fuelCoverageComplete=true;
  }catch(error){r.fuelIssue=error.message;r.fuelCoverageComplete=false;}
 }
 const collectedAt=new Date().toISOString();
 const evidence={source:SOURCE+PAGE,scope:"India direct national, active compliant and active non-compliant",period,previousPeriod:previous,collectedAt,currentTotal,previousTotal,currentEv,evFuelLabels:fuels.filter(f=>f.batteryElectric).map(f=>f.label)};
 return {evidence,electric:{...evidence,rows:rows.map(({group,current,ev,complete,fuels,fuelCoverageComplete,fuelIssue})=>({group,total:current,ev,complete,fuels:fuels??[],fuelCoverageComplete:fuelCoverageComplete===true,fuelIssue}))},growth:previousTotal===null?{...evidence,rows:[],issue:priorIssue}:{...evidence,rows:rows.map(({group,current,previous,complete})=>({group,current,previous,complete}))}};
}
