// Data export helper. Only reconciled, complete observations go into a
// comparable CSV; unresolved periods, gaps, stale/refreshing answers do not.
(() => {
 const monthPattern=/^\d{4}-(0[1-9]|1[0-2])$/;
 const monthIndex=m=>+m.slice(0,4)*12+ +m.slice(5)-1;
 function periodMonths(from,to) {
  if(!monthPattern.test(from??'')||!monthPattern.test(to??'')||from>to)return null;
  const start=monthIndex(from),end=monthIndex(to);
  if(end-start>240)return null;
  return Array.from({length:end-start+1},(_,i)=>{const n=start+i;return Math.floor(n/12)+'-'+String(n%12+1).padStart(2,'0');});
 }
 const safeCount=n=>Number.isSafeInteger(n)&&n>=0;
 function verifiedSide(data, query) {
  const filters=data?.filters;
  if(!data||!filters||!['complete','live'].includes(data.dataStatus)||(data.liveRefresh && data.liveRefresh.status!=='complete')||
     filters.unresolvedLocation||filters.ambiguousRtos?.length||(!filters.rto&&filters.rtoSearch)||
     !safeCount(data.summary?.total)||!Array.isArray(data.trend))return null;
  if(window.VahanAnswerCoverage?.hasConflict(data))return null;
  const coverage=window.VahanAnswerCoverage?.model(data);
  const months=periodMonths(filters.from,filters.to);
  if(!months||months.length!==data.trend.length)return null;
  const byMonth=new Map();
  for(const row of data.trend){
   if(!monthPattern.test(row.month??'')||!safeCount(row.count)||byMonth.has(row.month))return null;
   byMonth.set(row.month,row.count);
  }
  if(months.some(m=>!byMonth.has(m))||data.trend.reduce((sum,row)=>sum+row.count,0)!==data.summary.total)return null;
  const source=data.freshness?.source;
  if(typeof source!=='string'||!source.trim())return null;
  // Preserve filter semantics without leaking implementation hints, secrets,
  // verbose evidence, or provider metadata.
  const filterKeys=['state','rto','from','to','fuelSegment','fuelType','fuelFilters','selectedFuelTypes','vehicleCategories','vehicleClasses','selectedVehicleGroups','selectedVehicleCategories','selectedVehicleClasses','norms','selectedNorms','excludedFuelTypes','excludedVehicleGroups','excludedVehicleCategories','excludedVehicleClasses','excludedNorms'];
  const exactFilters=Object.fromEntries(filterKeys.filter(k=>filters[k]!==undefined&&filters[k]!==null).map(k=>[k,filters[k]]));
  return {query:String(query??''),filters:exactFilters,months:months.map(month=>({month,count:byMonth.get(month)})),total:data.summary.total,source,lastFetchedAt:data.freshness?.lastFetchedAt??'',status:data.dataStatus,provisional:!!coverage?.counts.provisional,coverage};
 }
 function csvCell(value) {
  if(value===null||value===undefined)return '';
  if(typeof value==='number')return Number.isFinite(value)?String(value):'';
  let content=String(value);
  // Treat potentially spreadsheet-executable strings as literal text.
  if(/^[\s\u0000-\u001f]*[=+\-@]/.test(content))content="'"+content;
  return '"'+content.replace(/"/g,'""')+'"';
 }
 function build(left,right,leftQuery,rightQuery) {
  const a=verifiedSide(left,leftQuery),b=verifiedSide(right,rightQuery);
  if(!a||!b)return null;
  const rows=[['Record type','Side','Question','State','RTO','From','To','Month','Registrations','Source','Last fetched','Status','Exact filters','Baseline total (A)','Comparison total (B)','Difference (B − A)','Change %']];
  for(const [side,item] of [['A',a],['B',b]]){
   const prefix=[side,item.query,item.filters.state??'All India',item.filters.rto??'All RTOs',item.filters.from,item.filters.to];
   const suffix=[item.source,item.lastFetchedAt,item.status+(item.provisional?" (includes provisional current month)":""),JSON.stringify(item.filters)];
   rows.push(['period total',...prefix,'',item.total,...suffix]);
   for(const month of item.months){const evidence=item.coverage?.months.find(m=>m.month===month.month);const monthSuffix=[item.source,item.lastFetchedAt,evidence?.status==='provisional'?'provisional current month':item.status,JSON.stringify(item.filters)];rows.push(['monthly total',...prefix,month.month,month.count,...monthSuffix]);}
  }
  const diff=b.total-a.total;
  const provisional=a.provisional||b.provisional;
  rows.push(['comparison', '', '', '', '', '', '', '', '', '', '', '', '', a.total,b.total,diff,a.total===0||provisional?null:Number((diff/a.total*100).toFixed(4))]);
  return '\uFEFF'+rows.map(row=>Array.from({length:17},(_,i)=>csvCell(row[i])).join(',')).join('\r\n')+'\r\n';
 }
 window.VahanCompareExport=Object.freeze({build,verifiedSide});
})();
