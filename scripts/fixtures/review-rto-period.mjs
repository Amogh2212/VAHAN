// Private preview only. These figures and the office are invented, not
// observations from VAHAN. The real captured readiness fixture stays separate.
const batchId=97001,reportId=97011;
const period={start:"2024-01-01",end:"2024-01-31",label:"January 2024 (simulation)"};
const rto={state:"Illustrative state",name:"Fictional RTO · simulation",cohortRank:null,previousRank:null};
const note="SYNTHETIC EXAMPLE: invented figures and office; not a VAHAN collection or an actual registration report.";
const points=new Map([[3,[12,30]],[4,[14,35]],[5,[9,28]],[10,[8,19]],[11,[-2,1]],[18,[0,0]],[22,[17,38]],[23,[15,36]]]);
const trend=Array.from({length:31},(_,index)=>{
 const date=`2024-01-${String(index+1).padStart(2,"0")}`,values=points.get(index+1);
 if(!values)return {date,ev:null,ice:null,total:null,status:"unavailable",reason:"No observation in this synthetic example"};
 const [ev,ice]=values;return {date,ev,ice,total:ev+ice,status:ev<0||ice<0?"correction":"available"};
});
const verified=trend.filter(row=>row.total!==null);
const subtotal=Object.fromEntries(["ev","ice","total"].map(key=>[key,verified.reduce((sum,row)=>sum+row[key],0)]));
const coverage={verifiedDays:verified.length,expectedDays:31,missingDates:trend.filter(row=>row.total===null).map(row=>row.date)};
const source={validationContract:"verified-daily-registration-rollup-v1",coverage,registrationFlowAvailable:false,fullMonthSource:null};
const report={id:reportId,batchId,state:rto.state,rto:rto.name,selectionRank:1,status:"ready_with_warnings",periodEv:null,periodIce:null,
 evShare:null,source,summary:note,cadence:"monthly",periodStart:period.start,periodEnd:period.end,
 payload:{kind:"rto-period-registration-report",cadence:"monthly",period,coverage,rto,metrics:{period:{ev:null,ice:null,total:null},subtotal},
  trend,quality:{warnings:[note,"Missing days are unavailable, not zero. The full month total is withheld."]},source,summary:note,status:"ready_with_warnings"}};
const batch={id:batchId,cadence:"monthly",periodStart:period.start,periodEnd:period.end,sourceSnapshotDate:period.end,
 cohortSize:1,coverageCount:0,reportCount:1,warningCount:1,reviewCount:0,revision:1,status:"ready_with_warnings",isRegistrationPeriod:true};
const response=(status,data)=>({status,data});
export function isRtoCalendarDemoPage(url){
 return url?.pathname==="/rto-reports.html"&&url.searchParams.getAll("review").length===1&&url.searchParams.get("review")==="period-calendar"&&url.searchParams.getAll("cadence").length===1&&url.searchParams.get("cadence")==="monthly"&&url.searchParams.size===2;
}
export function rtoCalendarDemoResponse(url,method){
 if(!url.pathname.startsWith("/api/rto-reports/"))return null;
 if(method!=="GET")return response(403,{error:"Simulation is read-only."});
 if(url.pathname==="/api/rto-reports/readiness")return response(200,{run:null,collectionEligible:false,dailyRegistrationEligible:false});
 if(url.pathname==="/api/rto-reports/batches")return response(200,{batches:[batch]});
 if(url.pathname===`/api/rto-reports/batches/${batchId}/reports`){
  const {payload,...summary}=report,term=(url.searchParams.get("q")??"").trim().toLowerCase(),status=url.searchParams.get("status");
  return response(200,{batch,reports:(!term||(summary.rto+" "+summary.state).toLowerCase().includes(term))&&(!status||status===report.status)?[summary]:[]});
 }
 if(url.pathname===`/api/rto-reports/${reportId}`)return response(200,{report});
 return response(403,{error:"Other RTO data and downloads are unavailable in this fictional demonstration."});
}
