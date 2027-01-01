// A shareable text summary of a reconciled answer. No automatic sharing.
// Reuse the existing Compare export's exact period/count checks.
(() => {
 const line=(v,max=600)=>typeof v==="string"?v.replace(/[\u0000-\u001f\u007f]+/g," ").trim().slice(0,max):"";
 const fields=[
  ["fuelSegment","Fuel segment"],["fuelType","Fuel type"],["fuelFilters","Fuel label filters"],["selectedFuelTypes","Selected fuel labels"],
  ["selectedVehicleGroups","Vehicle group"],["vehicleCategories","Vehicle categories"],["selectedVehicleCategories","Selected category labels"],
  ["vehicleClasses","Vehicle classes"],["selectedVehicleClasses","Selected class labels"],["norms","Norms"],["selectedNorms","Selected norm labels"],
  ["excludedFuelTypes","Excluded fuel labels"],["excludedVehicleGroups","Excluded vehicle groups"],["excludedVehicleCategories","Excluded categories"],
  ["excludedVehicleClasses","Excluded classes"],["excludedNorms","Excluded norms"]
 ];
 const fmt=new Intl.NumberFormat("en-IN");
 function formatValue(value){
  if(value==null)return "";
  if(Array.isArray(value)){
   if(value.length>100||value.some(v=>typeof v!=="string"||!line(v,200)))return null;
   return value.map(v=>line(v,200)).join(", ");
  }
  if(typeof value!=="string")return null;
  return line(value,200)||null;
 }
 function build(data,query) {
  if(!data||!["complete","live"].includes(data.dataStatus)||data.liveRefresh?.status==="failed"||
     data.filters?.dateError||data.filters?.cappedFutureDateRange||data.filters?.unresolvedLocation||
     data.warnings?.some?.(w=>typeof w==="string"&&(/not cover the full requested period|missing one or more requested months|requested months (?:are )?missing/i).test(w)))return null;
  const checked=window.VahanCompareExport?.verifiedSide(data,query);
  if(!checked)return null;
  const observed=window.VahanUI?.formatObservation(checked.lastFetchedAt);
  const source=line(checked.source);
  if(!observed||!source)return null;
  const f=checked.filters,place=formatValue(f.state),rto=formatValue(f.rto);
  if(place===null||rto===null)return null;
  const lines=["VAHAN registration answer (registrations, not vehicle sales)",
    ...(line(query)?["Question: "+line(query,1000)]:[]),
    "State: "+(place||"All loaded states"),
    "RTO scope: "+(rto||"All loaded RTOs"),
    "Period: "+f.from+(f.from===f.to?"":" to "+f.to)];
  const qualifiers=[];
  for(const [key,label] of fields){
   const value=formatValue(f[key]);if(value===null)return null;
   if(value)qualifiers.push(label+": "+value);
  }
  lines.push(...(qualifiers.length?qualifiers:["Vehicle / fuel filters: All (no additional filter recorded)"]));
  lines.push("Total: "+fmt.format(checked.total)+" registrations",
    "Coverage: "+checked.months.length+" of "+checked.months.length+" requested month"+(checked.months.length===1?"":"s")+" present; displayed monthly counts reconcile to the total.",
    "Source: "+source,
    "Oldest fetched observation: "+observed,
    "Answer status: "+(checked.status==="live"?"Fresh scrape":"Complete saved answer"));
  if(checked.provisional)lines.push("Provisional: this answer includes the current month, which may change before month-end.");
  if(checked.coverage)lines.push("Closed-month evidence: "+checked.coverage.counts.verified+" verified; "+checked.coverage.counts.reported+" reported without closed-month proof.");
  if(["pending","failed","partial"].includes(data.persistenceStatus))lines.push("Storage status: "+({pending:"Saving",failed:"Not saved",partial:"Saved locally only"})[data.persistenceStatus]);
  if(Array.isArray(data.warnings)){
   const notes=[...new Set(data.warnings.map(w=>line(w,400)).filter(Boolean))].slice(0,6);
   if(notes.length)lines.push("Notes: "+notes.join(" | "));
  }
  lines.push("Later VAHAN revisions can change these figures.");
  const summary=lines.join("\n");
  return summary.length<=10000?summary:null;
 }
 window.VahanAnswerSummary=Object.freeze({build});
})();
