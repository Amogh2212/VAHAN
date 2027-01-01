// Export only already-read, validated national evidence. No networking.
import { validEvidenceDate, validEvidenceRecord, compare } from './consistency-evidence.js';
const names={dashboardCompare:'Dashboard / Compare',map:'Map',insights:'Insights'};
const monthPattern=/^20\d{2}-(?:0[1-9]|1[0-2])$/;
const statuses=new Set(['match','mismatch_overlapping_windows','mismatch_different_windows','not_comparable','captured']);
const columns=['Record','Mode','Reviewed at UTC','Deployment','Edition month','Overall status','View A / source','View B','Registrations','Battery EVs','Observed from UTC','Observed to UTC','Registration difference (B minus A)','EV difference (B minus A)','Windows overlap','Notes'];
const clean=value=>String(value??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,' ').slice(0,1800);
function csvCell(value){
 if(value==null)return '';
 if(typeof value==='number')return Number.isSafeInteger(value)?String(value):'';
 let s=clean(value);
 if(/^[\s\u0000-\u001f]*[=+\-@]/.test(s))s="'"+s;
 return '"'+s.replaceAll('"','""')+'"';
}
export function sourceLinks(month,editionPath){
 if(!monthPattern.test(month))return null;
 const report=editionPath==='/insights.html'||editionPath==='/insights-'+month+'.html'?editionPath:null;
 return {report,map:'/map.html?from=report-period&month='+month,all:{state:null,from:month,to:month},ev:{state:null,from:month,to:month,selectedFuelTypes:['ELECTRIC(BOV)','PURE EV']}};
}
export function buildConsistencyCsv(check,{captured=false}={}){
 if(!validEvidenceDate(check?.checkedAt)||!Array.isArray(check.results)||!check.results.length||check.results.length>12)return null;
 if(!captured&&(typeof check.buildCommit!=='string'||!check.buildCommit.trim()))return null;
 if(new Set(check.results.map(r=>r.month)).size!==check.results.length)return null;
 const rows=[columns],mode=captured?'Captured offline comparison only':'Read-only saved national evidence';
 for(const result of check.results){
  const month=result?.month,originalStatus=result?.status;
  if(!monthPattern.test(month)||!statuses.has(originalStatus)||!result.sources||typeof result.sources!=='object'||Array.isArray(result.sources))return null;
  const known=Object.keys(result.sources);
  if(known.some(k=>!Object.hasOwn(names,k))||known.some(k=>!validEvidenceRecord(result.sources[k],month)))return null;
  if(captured&&(!['captured','not_comparable'].includes(originalStatus)||Object.hasOwn(result.sources,'dashboardCompare')))return null;
  if(!captured&&originalStatus==='captured')return null;
  const issues=Array.isArray(result.issues)?result.issues:[];
  const checked=captured?null:compare(month,result.sources,issues);
  if(checked&&checked.status!==originalStatus)return null;
  if(captured&&originalStatus==='captured'&&(!result.sources.map||!result.sources.insights||issues.length))return null;
  const prefix=[mode,check.checkedAt,captured?'Offline captured snapshot':check.buildCommit,month,originalStatus];
  for(const key of Object.keys(names)){
   const value=result.sources[key];
   const note=value?'Exact all-vehicle India scope; EV means ELECTRIC(BOV) + PURE EV.':
     captured&&key==='dashboardCompare'?'Published edition reproduction only; no independent Dashboard/Compare observation.':'Not verified. Blank counts are unavailable, not zero.';
   rows.push(['source',...prefix,names[key],'',value?.total??'',value?.ev??'',value?.from??'',value?.to??'','','','',note]);
  }
  if(originalStatus!=='not_comparable'){
   let pairs=checked?.differences??[];
   if(captured){
    const a=result.sources.insights,b=result.sources.map;
    pairs=a.total===b.total&&a.ev===b.ev?[]:[{left:'insights',right:'map',totalDelta:b.total-a.total,evDelta:b.ev-a.ev,overlappingWindows:Math.max(Date.parse(a.from),Date.parse(b.from))<=Math.min(Date.parse(a.to),Date.parse(b.to))}];
   }
   for(const pair of pairs)rows.push(['difference',...prefix,names[pair.left],names[pair.right],'','','','',pair.totalDelta,pair.evDelta,pair.overlappingWindows?'yes':'no','Difference between observations, not a growth rate.']);
  }
  for(const issue of issues.slice(0,20))rows.push(['issue',...prefix,'','','','','','','','','',clean(issue)]);
 }
 return '\uFEFF'+rows.map(row=>Array.from({length:columns.length},(_,i)=>csvCell(row[i])).join(',')).join('\r\n')+'\r\n';
}
