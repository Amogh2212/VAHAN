// VAHAN does not expose a negative category/class/norm selector directly.
// A derived subtraction is safe only for matching saved observations. A
// missing/contradictory excluded count is not zero.
export const SIDE_FILTER_EXCLUSIONS = Object.freeze([
  { column: "vehicle_category_filter", selectedKey: "vehicleCategories", excludedKey: "excludedVehicleCategories" },
  { column: "norms_filter", selectedKey: "norms", excludedKey: "excludedNorms" },
  { column: "vehicle_class_filter", selectedKey: "vehicleClasses", excludedKey: "excludedVehicleClasses" },
]);
const normalized = value => String(value ?? '').trim().toUpperCase();
export function effectiveSideFilterExclusions(filters = {}) {
  // The excluded scope must be the intersection with any explicit inclusion.
  // Otherwise a mixed overlapping/disjoint exclusion subtracts registrations
  // which were not present in the base result.
  return SIDE_FILTER_EXCLUSIONS.flatMap(definition=>{
    const {selectedKey,excludedKey}=definition;
    const excluded=filters[excludedKey];
    if(!Array.isArray(excluded)||!excluded.length)return [];
    const selected=new Set((filters[selectedKey]??[]).map(normalized));
    const values=selected.size?excluded.filter(label=>selected.has(normalized(label))):excluded;
    return values.length?[{...definition,values:[...new Set(values)]}]:[];
  });
}
const localDay = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'});
const count = value => Number.isSafeInteger(value)&&value>=0;
const groupKey = row=>JSON.stringify([row.state,row.rto,row.year,row.month]);
const fuelKey = row=>JSON.stringify([normalized(row.fuel_type),normalized(row.fuel_segment)]);
const monthKey = row=>String(row.year)+'-'+String(row.month).padStart(2,'0');
function groupRows(rows){
 const result=new Map();
 for(const row of rows??[]){
  const key=groupKey(row);if(!result.has(key))result.set(key,[]);
  result.get(key).push(row);
 }
 return result;
}
function indexed(rows){
 const result=new Map();
 for(const row of rows){
  const key=fuelKey(row);
  if(result.has(key)||!normalized(row.fuel_type)||row.explicit_zero===true||row.derived_from_exclusion===true||!count(row.vehicle_count)||!row.source_url||!Number.isFinite(Date.parse(row.scraped_at))||Date.parse(row.scraped_at)>Date.now()+60_000)return null;
  result.set(key,row);
 }
 return result;
}
export function deriveExcludedScopeRows(baseRows, excludedRows,{requiredFuelTypes=[],conflictingMonths=new Set()}={}) {
 const base=groupRows(baseRows),excluded=groupRows(excludedRows),required=new Set(requiredFuelTypes.map(normalized));
 const result=[];
 for(const [key,all] of base){
  if(conflictingMonths.has(monthKey(all[0])))continue;
  const part=excluded.get(key);
  if(!part)continue;
  const left=indexed(all),right=indexed(part);
  if(!left||!right||left.size!==right.size||[...left.keys()].some(k=>!right.has(k)))continue;
  const fuels=new Set(all.map(row=>normalized(row.fuel_type)));
  // A complete subset subtraction needs either direct aggregate observations
  // on both sides or every explicitly selected fuel component. Two arbitrary
  // lists of fuels are not proof of complete all-fuel totals.
  if(required.size){
    if(fuels.size!==required.size||[...required].some(label=>!fuels.has(label)))continue;
  }else if(fuels.size!==1||!fuels.has('ALL'))continue;
  const days=new Set([...all,...part].map(row=>localDay.format(new Date(row.scraped_at))));
  if(days.size!==1)continue;
  const derived=[];
  let valid=true;
  for(const [k,whole] of left){
   const subset=right.get(k);
   if(subset.vehicle_count>whole.vehicle_count||
      (whole.source_url&&subset.source_url&&whole.source_url!==subset.source_url)){
     valid=false;break;
   }
   derived.push({...whole,vehicle_count:whole.vehicle_count-subset.vehicle_count,
     scraped_at:new Date(Math.min(Date.parse(whole.scraped_at),Date.parse(subset.scraped_at))).toISOString(),
     derived_from_exclusion:true,explicit_zero:false});
  }
  if(valid)result.push(...derived);
 }
 return result;
}

// A newer saved row may replace an older observation. Equal-time conflicting
// counts cannot be resolved by array order; hold that month.
export function exclusionConflictMonths(rows = []) {
 const latest=new Map();
 for(const row of rows){
  const key=JSON.stringify([groupKey(row),fuelKey(row),row.fuel_filter??'ALL',row.vehicle_category_filter??'ALL',
    row.norms_filter??'ALL',row.vehicle_class_filter??'ALL']);
  const timestamp=Date.parse(row.scraped_at);
  if(!Number.isFinite(timestamp))continue;
  const previous=latest.get(key);
  if(!previous||timestamp>previous.timestamp)latest.set(key,{timestamp,count:row.vehicle_count,conflict:false,month:monthKey(row)});
  else if(timestamp===previous.timestamp&&row.vehicle_count!==previous.count)previous.conflict=true;
 }
 return new Set([...latest.values()].filter(item=>item.conflict).map(item=>item.month));
}

// An aggregate fuel row is not a non-EV row, even when legacy storage labels
// its fuel_segment NON_EV. Negative fuel queries need the full aggregate and
// every explicitly excluded fuel from the same observation day.
export function effectiveFuelExclusions(filters = {}) {
 const selected=filters.fuelFilters?.length?filters.fuelFilters:filters.selectedFuelTypes??[];
 if(selected.length||filters.fuelType)return [];
 const labels=[...(filters.excludedFuelTypes??[]),...(filters.fuelSegment==='NON_EV'?['ELECTRIC(BOV)','PURE EV']:[])];
 return [...new Set(labels.map(normalized).filter(Boolean))].sort();
}

export function fuelExclusionScope(filters = {}) {
 const labels=effectiveFuelExclusions(filters);
 return labels.length?{...filters,fuelFilters:[],selectedFuelTypes:labels,fuelType:null,fuelSegment:null,excludedFuelTypes:[]}:null;
}

export function deriveFuelExcludedRows(baseRows,excludedRows,requiredFuels,{conflictingMonths=new Set()}={}) {
 const base=groupRows(baseRows),excluded=groupRows(excludedRows),required=new Set(requiredFuels.map(normalized)),result=[];
 if(!required.size)return result;
 for(const [key,whole] of base){
  if(conflictingMonths.has(monthKey(whole[0]))||whole.length!==1||normalized(whole[0].fuel_type)!=='ALL'||!indexed(whole))continue;
  const part=excluded.get(key);
  if(!part||part.length!==required.size||!indexed(part))continue;
  const labels=new Set(part.map(row=>normalized(row.fuel_type)));
  if(labels.size!==required.size||[...required].some(label=>!labels.has(label)))continue;
  const all=[...whole,...part],days=new Set(all.map(row=>localDay.format(new Date(row.scraped_at))));
  if(days.size!==1||new Set(all.map(row=>String(row.source_url??''))).size>1)continue;
  const sum=part.reduce((total,row)=>total+row.vehicle_count,0),countLeft=whole[0].vehicle_count-sum;
  if(!count(sum)||!count(countLeft))continue;
  result.push({...whole[0],vehicle_count:countLeft,
    scraped_at:new Date(Math.min(...all.map(row=>Date.parse(row.scraped_at)))).toISOString(),
    derived_from_exclusion:true,explicit_zero:false});
 }
 return result;
}
