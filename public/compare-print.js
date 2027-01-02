// Build a printable saved comparison from the existing exact export guard.
// DOM text, not external markup: no request, automatic print, or disclosure
// of hidden provider metadata/credentials.
(()=>{
 const fmt=new Intl.NumberFormat('en-IN');
 const signed=n=>(n>0?'+':'')+fmt.format(n);
 const names={state:'State',rto:'RTO',from:'From',to:'To',fuelSegment:'Fuel family',fuelType:'Fuel',fuelFilters:'Fuel labels',selectedFuelTypes:'Selected fuels',vehicleCategories:'Vehicle categories',vehicleClasses:'Vehicle classes',selectedVehicleGroups:'Vehicle groups',selectedVehicleCategories:'Selected categories',selectedVehicleClasses:'Selected classes',norms:'Emission norms',selectedNorms:'Selected norms',excludedFuelTypes:'Excluded fuels',excludedVehicleGroups:'Excluded vehicle groups',excludedVehicleCategories:'Excluded categories',excludedVehicleClasses:'Excluded classes',excludedNorms:'Excluded norms'};
 const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
 function sidePanel(item,key){
  const panel=el('section',undefined,'print-side');
  panel.append(el('h2',key==='A'?'A · Baseline':'B · Comparison'),el('p',item.query,'print-question'),el('strong',fmt.format(item.total),'print-total'));
  const scope=el('dl',undefined,'print-filters');
  const input={state:item.filters.state??'All India',rto:item.filters.rto??'All RTOs',...item.filters};
  const seen=new Set();
  for(const [field,label] of Object.entries(names)){
   const v=input[field],value=Array.isArray(v)?v.join(', '):String(v??'');
   if(!value.trim())continue;
   // Exact duplicate labels emitted by legacy and structured filters add no
   // information, but distinct include/exclude dimensions are retained.
   const dimension=field.replace(/^selected/,'').toLowerCase().replace(/^fueltype(s)?$|^fuelfilters$/,'fuel');
   const token=dimension+'|'+value;
   if(seen.has(token))continue;seen.add(token);
   scope.append(el('dt',label),el('dd',value));
  }
  panel.append(scope,el('p','Source: '+item.source,'print-source'));
  const observed=window.VahanUI?.formatObservation(item.lastFetchedAt);
  panel.append(el('p','Oldest observation: '+(observed??'unavailable'),'print-source'),
    el('p',item.provisional?'Coverage: includes provisional current month; counts may change.':'Coverage: '+item.months.length+' requested monthly counts reconcile to the reported total.','print-source'));
  if(item.coverage){
   panel.append(el('p',item.coverage.counts.verified+' verified closed · '+item.coverage.counts.reported+' reported · '+item.coverage.counts.provisional+' provisional','print-source'));
  }
  const table=el('table',undefined,'print-months'),caption=el('caption',key+' · monthly registrations'),head=el('thead'),header=el('tr');
  for(const title of ['Month','Registrations','Evidence']){const th=el('th',title);th.scope='col';header.append(th);}
  head.append(header);table.append(caption,head);const body=el('tbody');
  for(const row of item.months){
   const tr=el('tr'),th=el('th',row.month);th.scope='row';
   const evidence=item.coverage?.months.find(m=>m.month===row.month)?.status;
   tr.append(th,el('td',fmt.format(row.count)),el('td',evidence==='verified'?'Verified closed':evidence==='provisional'?'Provisional':'Reported'));
   body.append(tr);
  }
  table.append(body);panel.append(table);return panel;
 }
 function render(left,right,leftQuery,rightQuery){
  const a=window.VahanCompareExport?.verifiedSide(left,leftQuery),b=window.VahanCompareExport?.verifiedSide(right,rightQuery);
  if(!a||!b)return null;
  const target=el('article',undefined,'comparison-print');target.id='comparisonPrint';
  const heading=el('header',undefined,'print-header');
  heading.append(el('p','VAHAN ANALYST · SAVED REGISTRATION EVIDENCE','print-eyebrow'),el('h1','Registration comparison'),
    el('p','Independent analysis of reported VAHAN registrations, not an official sales report.'));
  target.append(heading);
  const delta=el('section',undefined,'print-delta'),provisional=a.provisional||b.provisional,diff=b.total-a.total;
  delta.append(el('h2',provisional?'Difference in available counts':'Difference (B − A)'),el('strong',signed(diff)+' registrations','print-total'));
  const pct=provisional||a.total===0?'Percentage unavailable':signed(Number((100*diff/a.total).toFixed(2)))+'% vs A';
  delta.append(el('p',pct));
  if(provisional)delta.append(el('p','At least one period includes the current month; figures remain provisional.'));
  if(a.months.length!==b.months.length)delta.append(el('p','The periods contain different numbers of months. A total difference is not a like-for-like monthly growth measure.'));
  target.append(delta);
  const sides=el('div',undefined,'print-sides');sides.append(sidePanel(a,'A'),sidePanel(b,'B'));target.append(sides);
  target.append(el('p','Printed from the current saved comparison. Observation windows can differ and historical totals may be revised. No new collection was requested.','print-disclaimer'));
  return target;
 }
 function print(left,right,leftQuery,rightQuery){
  const report=render(left,right,leftQuery,rightQuery);if(!report)return false;
  document.querySelector('#comparisonPrint')?.remove();
  document.body.append(report);document.body.classList.add('printing-compare');
  const clean=()=>{document.body.classList.remove('printing-compare');report.remove();};
  window.addEventListener('afterprint',clean,{once:true});
  try{window.print();}catch{window.removeEventListener('afterprint',clean);clean();return false;}
  return true;
 }
 window.VahanComparePrint=Object.freeze({render,print});
})();
