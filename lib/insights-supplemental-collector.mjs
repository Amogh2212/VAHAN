import {GROUPS,makeClient,catalogFromHtml,parseMonthCount,requestParams} from "./insights-category-collector.mjs";
const int=n=>Number.isSafeInteger(n)&&n>=0;
const ensure=(ok,msg)=>{if(!ok)throw Error(msg);};
const offset=(period,n)=>new Date(Date.UTC(Number(period.slice(0,4)),Number(period.slice(5))-1+n,1)).toISOString().slice(0,7);
const closed=(period,now)=>{const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit"}).formatToParts(now);return /^20\d\d-(0[1-9]|1[0-2])$/.test(period)&&period<parts.find(p=>p.type==="year").value+"-"+parts.find(p=>p.type==="month").value;};
const read=async(client,period,extra={})=>parseMonthCount(await client.table({...requestParams(period),...extra}),period);
export async function collectHistoricalPairs(period,{client=makeClient(),now=new Date()}={}){
 ensure(closed(period,now),"Choose a closed month");
 await client.page();
 const current=await read(client,period),pairs=[];
 for(let y=1;y<=3;y++){
  const from=offset(period,-12*y),to=offset(from,1);
  try{const a=await read(client,from),b=await read(client,to);ensure(a>0,"Historical baseline is zero");pairs.push({from,to,totalFrom:a,totalTo:b,complete:true});}
  catch(error){pairs.push({from,to,complete:false,issue:error.message});}
 }
 return {period,current,source:"direct national VAHAN monthly table",pairs};
}
// A direct national snapshot is not silently joined to a saved regional one.
export function verifyHistoricalPairs(edition,result){
 if(result?.source!=="direct national VAHAN monthly table"||result?.period!==edition.month||result.current!==edition.brief?.total||result.pairs?.length!==3)return null;
 const candidates=result.pairs.map((pair,i)=>{
  if(!pair.complete||pair.from!==offset(edition.month,-12*(i+1))||pair.to!==offset(pair.from,1)||!int(pair.totalFrom)||pair.totalFrom===0||!int(pair.totalTo))return null;
  const a=edition.coverage?.find(c=>c.month===pair.from&&c.scope==="all"),b=edition.coverage?.find(c=>c.month===pair.to&&c.scope==="all");
  if(!a?.complete||!b?.complete||a.total!==pair.totalFrom||b.total!==pair.totalTo)return null;
  return {year:pair.from.slice(0,4),from:pair.totalFrom,to:pair.totalTo,scenario:Math.round(result.current*pair.totalTo/pair.totalFrom)};
 });
 return candidates.every(Boolean)?candidates.sort((a,b)=>a.scenario-b.scenario):null;
}
// Exact-name candidates only. Never treat the public Top5 *stock* chart as monthly data.
export async function collectManufacturerCandidates(period,{names,client=makeClient(),resolveName,fetchYear,now=new Date(),detailNames=[],delayMs=1200}={}){
 ensure(closed(period,now),"Choose a closed month");
 ensure(Array.isArray(names)&&names.length>=1&&names.length<=50&&new Set(names.map(x=>String(x).trim().toUpperCase())).size===names.length,"Supply 1–50 unique exact official maker labels");
 ensure(detailNames.every(n=>names.includes(n)),"Detail maker was not in the candidate list");
 if(!resolveName||!fetchYear){const upstream=await import("./public-dashboard-client.mjs");resolveName??=upstream.searchPublicMakerCatalog;fetchYear??=upstream.fetchPublicMakerYear;}
 const pause=()=>new Promise(r=>setTimeout(r,Math.max(0,delayMs)));
 const groupCatalog=catalogFromHtml(await client.page()).groups, editions=[];
 for(const name of names){ensure(typeof name==="string"&&name.trim()===name&&name.length>0,"Invalid maker name");await pause();const found=await resolveName(name);ensure(found.includes(name),"Exact official maker label not confirmed: "+name);}
 for(const month of [period,offset(period,-12)]){
  const total=await read(client,month),year=Number(month.slice(0,4)),rows=[];
  for(const name of names){
   try{
    await pause();const data=await fetchYear({state:"INDIA TOTAL",rto:"",year,vehicleCategories:[],vehicleClasses:[],norms:[],fuels:[],maker:name});
    const count=data.months?.get(Number(month.slice(5)));ensure(int(count)&&count<=total,"Missing or invalid monthly maker count");
    const cross=await read(client,month,{vehicleMakers:[name]});ensure(cross===count,"Maker count differs across source requests");
    let counts=null;
    if(detailNames.includes(name))try{const parts=[];for(const g of groupCatalog)parts.push(await read(client,month,{vehicleMakers:[name],vehicleCategoryGroup:[g.value]}));ensure(parts.reduce((a,b)=>a+b,0)===count,"Category detail not reconciled");counts=parts;}catch{/* keep verified maker total */}
    rows.push({name,total:count,counts,complete:true});
   }catch(error){rows.push({name,complete:false,issue:error.message});}
  }
  const verified=rows.filter(r=>r.complete).sort((a,b)=>b.total-a.total||a.name.localeCompare(b.name)),covered=verified.reduce((s,r)=>s+r.total,0);
  ensure(covered<=total,"Candidate totals exceed national total");
  const residual=total-covered,top=verified.slice(0,6);
  // For unique official maker identities any unmeasured maker is bounded by
  // the entire unassigned total. A tie does not establish the sixth rank.
  const rankingVerified=top.length===6&&residual<top[5].total;
  editions.push({period:month,year,total,rows,rankingVerified,top:rankingVerified?top:[],others:rankingVerified?{name:"Others",total:total-top.reduce((s,r)=>s+r.total,0),counts:null}:null});
 }
 return {source:"official exact maker monthly rows with independent totals",categories:GROUPS,editions};
}
export function attachManufacturerEvidence(edition,collected){
 const yearly=collected?.editions;
 if(collected?.source!=="official exact maker monthly rows with independent totals"||!Array.isArray(yearly)||yearly.length!==2||JSON.stringify(collected.categories)!==JSON.stringify(GROUPS))return edition;
 const current=yearly.find(x=>x.period===edition.month),previous=yearly.find(x=>x.period===edition.periods.priorYear);
 const valid=x=>{
 if(!x?.rankingVerified||!int(x.total)||!Array.isArray(x.rows)||x.top?.length!==6||!int(x.others?.total))return false;
 const rows=x.rows.filter(r=>r.complete);
 if(!rows.every(r=>int(r.total)&&typeof r.name==="string")||new Set(rows.map(r=>r.name.toUpperCase())).size!==rows.length)return false;
 const ranked=[...rows].sort((a,b)=>b.total-a.total||a.name.localeCompare(b.name)),residual=x.total-rows.reduce((s,r)=>s+r.total,0);
 return residual>=0&&ranked.length>=6&&residual<ranked[5].total&&x.top.every((r,i)=>r.name===ranked[i].name&&r.total===ranked[i].total&&r.complete)&&x.top.reduce((s,r)=>s+r.total,0)+x.others.total===x.total;
 };
 if(!valid(current)||!valid(previous)||current.total!==edition.brief.total||!edition.brief.yoy||previous.total!==edition.brief.yoy.previous)return edition;
 return {...edition,manufacturers:{available:true,editions:[previous,current].map(({year,total,top,others,period})=>({year,total,top,others,period})),categories:GROUPS,source:collected.source},blockers:edition.blockers.filter(x=>!x.toLowerCase().includes("manufacturer"))};
}
