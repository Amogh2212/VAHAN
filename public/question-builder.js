// A constrained, local-only authoring aid. It stages text; the existing Search
// path remains the only place that submits a Dashboard registration query.
export const BUILDER_STATES = [
  '', 'Andaman and Nicobar Islands', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam',
  'Bihar', 'Chandigarh', 'Chhattisgarh', 'Dadra and Nagar Haveli', 'Delhi', 'Goa',
  'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jammu and Kashmir', 'Jharkhand',
  'Karnataka', 'Kerala', 'Ladakh', 'Lakshadweep', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya',
  'Mizoram', 'Nagaland', 'Odisha', 'Puducherry', 'Punjab', 'Rajasthan', 'Sikkim',
  'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
];
export const VEHICLES = [['', 'All vehicle types'], ['two-wheeler', 'Two-wheelers'],
  ['three-wheeler', 'Three-wheelers'], ['four-wheeler', 'Light four-wheelers']];
export const FUELS = [['', 'All fuels'], ['EV', 'Battery electric'], ['non-EV','Non-EV'],
  ['petrol','Petrol'], ['diesel','Diesel'], ['CNG','CNG']];
const monthNames = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const monthPattern = /^(\d{4})-(0[1-9]|1[0-2])$/;
export function indiaMonth(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit' }).formatToParts(date);
  return parts.find(p => p.type === 'year').value + '-' + parts.find(p => p.type === 'month').value;
}
function ordinal(value) {
  const match = monthPattern.exec(value);
  return match ? +match[1] * 12 + +match[2] - 1 : null;
}
function monthValue(index) {
  return String(Math.floor(index / 12)).padStart(4,'0')+'-'+String(index % 12 + 1).padStart(2,'0');
}
export function defaultPeriod(current = indiaMonth()) {
  const last = ordinal(current) - 1;
  return {from:monthValue(last - 2),to:monthValue(last)};
}
export function composeQuestion({state,vehicle,fuel,from,to}, current = indiaMonth()) {
  if (!BUILDER_STATES.includes(state) || !VEHICLES.some(([key])=>key===vehicle) || !FUELS.some(([key])=>key===fuel)) {
    return {error:'Choose one of the available options.'};
  }
  const start=ordinal(from), end=ordinal(to);
  if (start===null || end===null) return {error:'Choose both months.'};
  if (start>end) return {error:'The end month must be on or after the start month.'};
  if (end>ordinal(current)) return {error:'Choose a month that has already started.'};
  if (end-start>=12) return {error:'Use up to 12 months here, or type a longer question.'};
  const format=value=>monthNames[+value.slice(5)-1]+' '+value.slice(0,4);
  const subject=[fuel,vehicle].filter(Boolean).join(' ') || 'Vehicle';
  const place=state?' in '+state:' across India';
  const period=from===to?' in '+format(from):' from '+(from.slice(0,4)===to.slice(0,4)?monthNames[+from.slice(5)-1]:format(from))+' to '+format(to);
  return {query:subject+' registrations'+place+period, currentMonth:to===current, months:end-start+1};
}
function fillSelect(el, options) { for(const [value,label] of options) el.add(new Option(label,value)); }
function setupBuilder() {
  const details=document.querySelector('#questionBuilder');
  if(!details) return;
  const form=document.querySelector('#questionBuilderForm');
  const input=document.querySelector('#overviewQueryInput');
  const preview=document.querySelector('#builderPreview');
  const error=document.querySelector('#builderError');
  const button=document.querySelector('#stageBuilderQuery');
  const note=document.querySelector('#builderPeriodNote');
  const current=indiaMonth();
  fillSelect(form.elements.state,BUILDER_STATES.map(state=>[state,state||'All India']));
  fillSelect(form.elements.vehicle,VEHICLES);
  fillSelect(form.elements.fuel,FUELS);
  form.elements.state.value='Delhi';
  const period=defaultPeriod(current);
  for(const key of ['from','to']) {form.elements[key].max=current;form.elements[key].value=period[key];}
  function update() {
    const result=composeQuestion(Object.fromEntries(new FormData(form)),current);
    preview.textContent=result.query||'No valid question yet';
    error.hidden=!result.error;error.textContent=result.error||'';
    button.disabled=Boolean(result.error);
    note.textContent=result.error?'Adjust the fields before continuing.':result.currentMonth?'Current month is provisional; figures may change.':result.months+' closed '+(result.months===1?'month':'months')+' · No fetch starts until Search.';
    return result;
  }
  form.addEventListener('input',update);
  form.addEventListener('change',update);
  form.addEventListener('submit',event=>{
    event.preventDefault();
    const result=update();
    if(!result.query) return;
    input.value=result.query;
    input.dispatchEvent(new Event('input',{bubbles:true}));
    details.open=false;
    input.focus();
  });
  update();
}
if(typeof document!=='undefined') setupBuilder();
