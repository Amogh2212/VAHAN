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
// Only codes whose prefix is consistent with the selected state can be
// staged. The registration backend still verifies the exact office catalog.
export const BUILDER_RTO_PREFIXES = Object.freeze({
 'Andaman and Nicobar Islands':['AN'],'Andhra Pradesh':['AP'],'Arunachal Pradesh':['AR'],'Assam':['AS'],
 'Bihar':['BR'],'Chandigarh':['CH'],'Chhattisgarh':['CG'],'Dadra and Nagar Haveli':['DN'],'Delhi':['DL'],
 'Goa':['GA'],'Gujarat':['GJ'],'Haryana':['HR'],'Himachal Pradesh':['HP'],'Jammu and Kashmir':['JK'],
 'Jharkhand':['JH'],'Karnataka':['KA'],'Kerala':['KL'],'Ladakh':['LA'],'Lakshadweep':['LD'],
 'Madhya Pradesh':['MP'],'Maharashtra':['MH'],'Manipur':['MN'],'Meghalaya':['ML'],'Mizoram':['MZ'],
 'Nagaland':['NL'],'Odisha':['OD','OR'],'Puducherry':['PY'],'Punjab':['PB'],'Rajasthan':['RJ'],'Sikkim':['SK'],
 'Tamil Nadu':['TN'],'Telangana':['TG','TS'],'Tripura':['TR'],'Uttar Pradesh':['UP'],'Uttarakhand':['UK','UA'],'West Bengal':['WB']
});
export function builderRtoChoices(state,labels) {
 if(!BUILDER_RTO_PREFIXES[state]||!Array.isArray(labels)||labels.length>2500)return [];
 const byCode=new Map();
 for(const label of [...new Set(labels)]){
  if(typeof label!=='string'||label.length>240)continue;
  const clean=label.trim().replace(/\(\s*\d{1,2}-[A-Z]{3}-\d{4}\s*\)\s*$/i,'').trim();
  const match=clean.match(/\b([A-Z]{2})[- ]?(\d{1,3})$/i);
  if(!match||!BUILDER_RTO_PREFIXES[state].includes(match[1].toUpperCase())||Number(match[2])<1)continue;
  const code=match[1].toUpperCase()+String(Number(match[2])).padStart(2,'0');
  if(!byCode.has(code))byCode.set(code,new Set());
  byCode.get(code).add(clean);
 }
 return [...byCode].flatMap(([code,names])=>names.size===1?[[code,[...names][0]]]:[]).sort((a,b)=>a[1].localeCompare(b[1]));
}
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
// Quick ranges always resolve into visible absolute month fields. Neither
// selecting a shortcut nor editing its resulting dates starts a query.
export function periodShortcut(key,current=indiaMonth()){
  const now=ordinal(current);
  if(now===null)return null;
  const year=Math.floor(now/12);
  if(key==='last-three')return defaultPeriod(current);
  if(key==='last-complete')return {from:monthValue(now-1),to:monthValue(now-1)};
  if(key==='current')return {from:current,to:current};
  if(key==='ytd')return {from:monthValue(year*12),to:current};
  if(key==='previous-year')return {from:monthValue((year-1)*12),to:monthValue(year*12-1)};
  return null;
}
export function composeQuestion({state,vehicle,fuel,from,to,rto=""}, current = indiaMonth()) {
  if (!BUILDER_STATES.includes(state) || !VEHICLES.some(([key])=>key===vehicle) || !FUELS.some(([key])=>key===fuel)) {
    return {error:'Choose one of the available options.'};
  }
  if(rto&&(typeof rto!=='string'||!BUILDER_RTO_PREFIXES[state]?.includes(rto.slice(0,2))||!/^[A-Z]{2}(?:0[1-9]|[1-9]\d{1,2})$/.test(rto)))return {error:'Choose an exact RTO code within the selected state.'};
  const start=ordinal(from), end=ordinal(to);
  if (start===null || end===null) return {error:'Choose both months.'};
  if (start>end) return {error:'The end month must be on or after the start month.'};
  if (end>ordinal(current)) return {error:'Choose a month that has already started.'};
  if (end-start>=12) return {error:'Use up to 12 months here, or type a longer question.'};
  const format=value=>monthNames[+value.slice(5)-1]+' '+value.slice(0,4);
  const subject=[fuel,vehicle].filter(Boolean).join(' ') || 'Vehicle';
  const place=rto?' in '+rto+' RTO in '+state:state?' in '+state:' across India';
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
  const rtoToggle=document.querySelector('#builderRtoToggle'),rtoPanel=document.querySelector('#builderRtoPanel');
  const rtoSelect=form.elements.rto,rtoSearch=document.querySelector('#builderRtoSearch'),rtoStatus=document.querySelector('#builderRtoStatus'),rtoRetry=document.querySelector('#builderRtoRetry');
  let rtoRequest=0,rtoController=null,rtoLoading=false,rtoBlocked=false,allRtoChoices=[],rtoFixture=false;
  const current=indiaMonth();
  fillSelect(form.elements.state,BUILDER_STATES.map(state=>[state,state||'All India']));
  fillSelect(form.elements.vehicle,VEHICLES);
  fillSelect(form.elements.fuel,FUELS);
  form.elements.state.value='Delhi';
  const period=defaultPeriod(current);
  for(const key of ['from','to']) {form.elements[key].max=current;form.elements[key].value=period[key];}
  function update() {
    const result=rtoLoading||rtoBlocked?{error:rtoLoading?'Wait for the RTO options, or use all RTOs.':'RTO options unavailable. Retry or use all RTOs.'}:composeQuestion(Object.fromEntries(new FormData(form)),current);
    preview.textContent=result.query||'No valid question yet';
    error.hidden=!result.error;error.textContent=result.error||'';
    button.disabled=Boolean(result.error);
    note.textContent=result.error?'Adjust the fields before continuing.':result.currentMonth?'Current month is provisional; figures may change.':result.months+' closed '+(result.months===1?'month':'months')+' · No fetch starts until Search.';
    return result;
  }
  function resetRto(){
    rtoRequest++;rtoController?.abort();rtoController=null;rtoLoading=false;rtoBlocked=false;
    allRtoChoices=[];rtoFixture=false;rtoSearch.value='';rtoSearch.disabled=true;
    rtoSelect.replaceChildren(new Option('All RTOs in state',''));rtoSelect.disabled=true;
    rtoPanel.hidden=true;rtoRetry.hidden=true;rtoStatus.textContent='';
    rtoToggle.setAttribute('aria-expanded','false');rtoToggle.textContent='Choose RTO (optional)';
    update();
  }
  function showRtoChoices(){
    const selected=rtoSelect.value;
    const needle=rtoSearch.value.trim().toLowerCase();
    const matching=allRtoChoices.filter(([code,label])=>code.toLowerCase().includes(needle)||label.toLowerCase().includes(needle));
    const retained=selected&&!matching.some(([code])=>code===selected)?allRtoChoices.find(([code])=>code===selected):null;
    rtoSelect.replaceChildren(new Option('All RTOs in state',''));
    if(retained)rtoSelect.add(new Option(retained[1]+' (selected)',retained[0]));
    fillSelect(rtoSelect,matching);
    rtoSelect.value=selected||'';
    rtoStatus.textContent=(rtoFixture?'Private review contains example office names only. ':'')+(matching.length?matching.length+' matching offices.':'No matching offices. Change the search.')+(retained?' Current selection retained.':'');
  }
  rtoSearch.addEventListener('input',showRtoChoices);
  async function loadRtoChoices(){
    rtoController?.abort();
    const request=++rtoRequest,state=form.elements.state.value;
    if(!state){resetRto();return;}
    rtoController=new AbortController();rtoLoading=true;rtoBlocked=false;allRtoChoices=[];rtoFixture=false;rtoSearch.value='';rtoSearch.disabled=true;
    rtoSelect.replaceChildren(new Option('All RTOs in state',''));rtoSelect.disabled=true;rtoRetry.hidden=true;
    rtoStatus.textContent='Reading saved office names…';update();
    try{
      const catalogState=state==='Jammu and Kashmir'?'Jammu & Kashmir':state;
      const response=await fetch('/api/metadata/rtos?'+new URLSearchParams({state:catalogState}),{credentials:'same-origin',redirect:'error',signal:AbortSignal.any([rtoController.signal,AbortSignal.timeout(5000)])});
      if(!response.ok)throw Error('RTO catalog unavailable');
      const data=await response.json();
      if(request!==rtoRequest||form.elements.state.value!==state||rtoPanel.hidden)return;
      const choices=builderRtoChoices(state,data.rtos);
      if(!choices.length)throw Error('No exact office codes in this list');
      allRtoChoices=choices;rtoFixture=data.catalogScope==='review-fixture';rtoSearch.disabled=false;rtoSelect.disabled=false;rtoLoading=false;rtoBlocked=false;showRtoChoices();
    }catch{
      if(request!==rtoRequest||rtoPanel.hidden)return;
      rtoLoading=false;rtoBlocked=true;rtoRetry.hidden=false;
      rtoStatus.textContent='Exact office options unavailable. Retry the list or use all RTOs.';
    }finally{if(request===rtoRequest){rtoController=null;update();}}
  }
  rtoToggle.addEventListener('click',()=>{
    if(!rtoPanel.hidden){resetRto();return;}
    if(!form.elements.state.value)return;
    rtoPanel.hidden=false;rtoToggle.setAttribute('aria-expanded','true');rtoToggle.textContent='Use all RTOs';void loadRtoChoices();
  });
  rtoRetry.addEventListener('click',()=>void loadRtoChoices());
  details.addEventListener('toggle',()=>{if(!details.open&&rtoLoading)resetRto();});
  const shortcut=form.elements.periodShortcut;
  function onEdit(event){
    if(event.target===form.elements.state&&event.type==='change'){
      rtoToggle.disabled=!form.elements.state.value;
      if(!form.elements.state.value)resetRto();
      else if(!rtoPanel.hidden)void loadRtoChoices();
    }
    if(event.target===shortcut){
      const range=periodShortcut(shortcut.value,current);
      if(range){form.elements.from.value=range.from;form.elements.to.value=range.to;}
    }else if(event.target===form.elements.from||event.target===form.elements.to){
      if(shortcut)shortcut.value='custom';
    }
    update();
  }
  form.addEventListener('input',onEdit);
  form.addEventListener('change',onEdit);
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
