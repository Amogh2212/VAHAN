// Exact saved-state values only. No fetching or conflating missing data with
// confirmed zero. The separate mode metric is provided by the existing map.
(() => {
 const safeCount=n=>Number.isSafeInteger(n)&&n>=0;
 function buildRows(names,states,{metricValue,selectedState,sort='metric',query=''}={}) {
  const byName=new Map();
  const duplicates=new Set();
  for(const item of states??[]){
    if(!item||typeof item.state!=='string')continue;
    if(byName.has(item.state))duplicates.add(item.state);
    byName.set(item.state,item);
  }
  const rows=names.map(state=>{
    const item=byName.get(state);
    const valid=item?.status==='complete'&&item.rowCount!==0&&
      safeCount(item.total)&&safeCount(item.evTotal)&&item.evTotal<=item.total&&
      !duplicates.has(state);
    const share=valid&&item.total>0?item.evTotal/item.total:null;
    const measure=valid?metricValue?.({...item,evShare:share}):null;
    return {state,total:valid?item.total:null,ev:valid?item.evTotal:null,share,
      metric:Number.isFinite(measure)?measure:null,
      status:!valid?(item&&item.rowCount>0?'Incomplete':'No data'):item.total===0?'Verified zero':'Complete',
      complete:valid,selected:state===selectedState};
  });
  const q=String(query).trim().toLocaleLowerCase('en-IN');
  const filtered=rows.filter(row=>row.state.toLocaleLowerCase('en-IN').includes(q));
  const nameOrder=(a,b)=>a.state.localeCompare(b.state,'en-IN');
  filtered.sort((a,b)=>{
    if(sort==='name')return nameOrder(a,b);
    const key=['metric','total','ev'].includes(sort)?sort:'metric';
    const av=a[key],bv=b[key];
    if(av===null&&bv===null)return nameOrder(a,b);
    if(av===null)return 1;if(bv===null)return -1;
    return bv-av||nameOrder(a,b);
  });
  return {rows:filtered,completeCount:rows.filter(x=>x.complete).length,totalCount:names.length,shownCount:filtered.length};
 }
 window.VahanMapStateTable=Object.freeze({buildRows});
})();
