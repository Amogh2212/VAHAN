// Exact resolved registration scopes: no registration values or query text.
// Reads fail closed. Links stage filters before any user-initiated query.
(() => {
 const states=new Set(['Andaman and Nicobar Islands','Andhra Pradesh','Arunachal Pradesh','Assam','Bihar','Chandigarh','Chhattisgarh','Dadra and Nagar Haveli','Delhi','Goa','Gujarat','Haryana','Himachal Pradesh','Jammu & Kashmir','Jharkhand','Karnataka','Kerala','Ladakh','Lakshadweep','Madhya Pradesh','Maharashtra','Manipur','Meghalaya','Mizoram','Nagaland','Odisha','Puducherry','Punjab','Rajasthan','Sikkim','Tamil Nadu','Telangana','Tripura','Uttar Pradesh','Uttarakhand','West Bengal']);
 const fields=['selectedVehicleGroups','selectedVehicleClasses','selectedVehicleCategories','selectedFuelTypes','selectedNorms','excludedFuelTypes','excludedVehicleClasses','excludedVehicleCategories','excludedNorms'];
 const singles=['state','rto','from','to','fuelSegment'];
 const allowed=new Set([...fields,...singles]);
 const month=/^20\d{2}-(0[1-9]|1[0-2])$/;
 const validText=(value,max=100)=>typeof value==='string'&&value.trim()===value&&value.length>0&&value.length<=max&&!/[\u0000-\u001f\u007f]/.test(value);
 function normalize(scope){
  if(!scope||typeof scope!=='object'||Array.isArray(scope)||Object.keys(scope).some(k=>!allowed.has(k)))return null;
  const state=scope.state??null,rto=scope.rto??null,fuelSegment=scope.fuelSegment??null;
  if((state!==null&&!states.has(state))||(rto!==null&&(!state||!validText(rto,160)))||
    (fuelSegment!==null&&!['EV','NON_EV'].includes(fuelSegment))||!month.test(scope.from??'')||!month.test(scope.to??'')||scope.from>scope.to)return null;
  const result={state,rto,from:scope.from,to:scope.to,fuelSegment};
  for(const key of fields){
   const values=scope[key]??[];
   if(!Array.isArray(values)||values.length>20||values.some(v=>!validText(v)))return null;
   result[key]=[...new Set(values)].sort();
  }
  if(result.selectedVehicleGroups.length&&(result.selectedVehicleClasses.length||result.selectedVehicleCategories.length))return null;
  if(result.fuelSegment&&result.selectedFuelTypes.length)return null;
  for(const key of fields.filter(k=>k.startsWith('excluded'))){
    if(result[key].some(v=>result[key.replace('excluded','selected')]?.some(x=>x.toUpperCase()===v.toUpperCase())))return null;
  }
  return result;
 }
 function read(search){
  if(typeof search!=='string'||search.length>4500)return null;
  const p=new URLSearchParams(search),keys=['from','mode','a','b'];
  if([...p.keys()].some(k=>!keys.includes(k))||keys.some(k=>p.getAll(k).length!==1)||p.get('from')!=='share')return null;
  const mode=p.get('mode');if(!['month','location'].includes(mode))return null;
  try{
    const left=normalize(JSON.parse(p.get('a'))),right=normalize(JSON.parse(p.get('b')));
    return left&&right?{left,right,mode}:null;
  }catch{return null;}
 }
 const compact=scope=>Object.fromEntries(Object.entries(scope).filter(([,value])=>value!==null&&(!Array.isArray(value)||value.length)));
 function build(left,right,mode){
  const a=normalize(left),b=normalize(right);if(!a||!b||!['month','location'].includes(mode))return null;
  const search=new URLSearchParams({from:'share',mode,a:JSON.stringify(compact(a)),b:JSON.stringify(compact(b))}).toString();
  return read(search)?'/compare.html?'+search:null;
 }
 function readDashboard(search){
  if(typeof search!=="string"||search.length>4500)return null;
  const p=new URLSearchParams(search),keys=["from","s"];
  if([...p.keys()].some(k=>!keys.includes(k))||keys.some(k=>p.getAll(k).length!==1)||p.get("from")!=="dashboard-share")return null;
  try{return normalize(JSON.parse(p.get("s")));}catch{return null;}
 }
 function buildDashboard(scope){
  const resolved=normalize(scope);if(!resolved)return null;
  const search=new URLSearchParams({from:"dashboard-share",s:JSON.stringify(compact(resolved))}).toString();
  return readDashboard(search)?"/?"+search:null;
 }
 // Only round-trip applied fields that the structured editor can preserve
 // exactly; never drop an unresolved place, hidden checkbox context or
 // conflicting qualifier just to make a link.
 function appliedScope(filters,editableScope){
  if(!filters||typeof editableScope!=="function"||filters.unresolvedLocation||filters.ambiguousRtos?.length||
    (!filters.rto&&filters.rtoSearch)||filters.cappedFutureDateRange||filters.dateError||
    filters.selectedVehicleGroups?.length||filters.excludedVehicleGroups?.length)return null;
  const list=value=>Array.isArray(value)&&value.every(v=>typeof v==="string")?[...new Set(value.map(v=>v.trim().toUpperCase()))].sort():null;
  const same=(a,b)=>{const x=list(a),y=list(b);return Boolean(x&&y&&JSON.stringify(x)===JSON.stringify(y));};
  for(const [a,b] of [["fuelFilters","selectedFuelTypes"],["vehicleCategories","selectedVehicleCategories"],["vehicleClasses","selectedVehicleClasses"],["norms","selectedNorms"]]){
    if(filters[a]?.length&&filters[b]?.length&&!same(filters[a],filters[b]))return null;
    if(a==="fuelFilters"&&filters[a]?.length&&!same(filters[a],filters[b]??[]))return null;
  }
  if(filters.fuelSegment&&filters.selectedFuelTypes?.length&&
      !(filters.fuelSegment==="EV"&&same(filters.selectedFuelTypes,["ELECTRIC(BOV)","PURE EV"])))return null;
  if(filters.fuelType&&!/^all$/i.test(filters.fuelType)&&filters.selectedFuelTypes?.length&&!same([filters.fuelType],filters.selectedFuelTypes))return null;
  try{
    const scope=editableScope({...filters,fuelType:/^all$/i.test(filters.fuelType??"")?null:filters.fuelType});
    if(/^(?:all vahan4 running office|all rtos?)$/i.test(scope.rto??""))scope.rto=null;
    if(/^india total$/i.test(scope.state??""))scope.state=null;
    if(scope.fuelSegment==="ICE")scope.fuelSegment="NON_EV";
    return normalize(scope);
  }catch{return null;}
 }
 window.VahanCompareShare=Object.freeze({read,build,readDashboard,buildDashboard,appliedScope});
})();
