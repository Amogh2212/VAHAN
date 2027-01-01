// Deterministic, local help after an explicitly rejected Dashboard query.
// Only fixed internal routes can be suggested; user input is staged, never run.
(() => {
 const routes={
  comparison:{kind:"route",label:"Open Compare",href:"/compare.html?from=recovery"},
  ranking:{kind:"route",label:"Explore state rankings in Map",href:"/map.html"},
  unsupported_breakdown:{kind:"route",label:"Explore state data in Map",href:"/map.html"},
  unsupported_granularity:{kind:"route",label:"See available RTO report periods",href:"/rto-reports.html"},
  exact_day:{kind:"route",label:"See covered RTO daily reports",href:"/rto-reports.html"},
  unsupported_metric:{kind:"route",label:"Read monthly Insights",href:"/insights.html"},
  causal_question:{kind:"route",label:"Read published Insights",href:"/insights.html"}
 };
 const editableCodes=new Set(["date_conflict","location_conflict","conflicting_fuels","included_and_excluded","unsupported_broad_group_exclusion","multiple_side_exclusions","dashboard_query_clarification_required","unsupported_dashboard_query"]);
 const safeExample=value=>typeof value==="string"&&value.trim().length>0&&value.length<=1000&&!/[\u0000-\u001f\u007f]/.test(value)?value.trim():null;
 function actions(issue,original){
  if(!issue||!editableCodes.has(issue.code))return [];
  const out=[];
  if(issue.code==="unsupported_dashboard_query"&&typeof issue.intent==="string"&&Object.hasOwn(routes,issue.intent))out.push({...routes[issue.intent]});
  if(typeof original==="string"&&original.trim()&&original.length<=1000)out.push({kind:"stage",label:"Edit this question",query:original});
  const example=safeExample(issue.example);
  if(example&&out.length<3&&example!==original)out.push({kind:"stage",label:"Use a monthly example",query:example});
  return out;
 }
 window.VahanQueryRecovery=Object.freeze({actions});
})();
