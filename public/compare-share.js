// Exact resolved A/B scopes, no registration values or query text in a link.
// Reads fail closed. A shared link always stages the two scopes.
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
 function build(left,right,mode){
  const a=normalize(left),b=normalize(right);if(!a||!b||!['month','location'].includes(mode))return null;
  const compact=scope=>Object.fromEntries(Object.entries(scope).filter(([,value])=>value!==null&&(!Array.isArray(value)||value.length)));
  const search=new URLSearchParams({from:'share',mode,a:JSON.stringify(compact(a)),b:JSON.stringify(compact(b))}).toString();
  return read(search)?'/compare.html?'+search:null;
 }
 window.VahanCompareShare=Object.freeze({read,build});
})();
