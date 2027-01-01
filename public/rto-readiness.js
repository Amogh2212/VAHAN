// Pure interpretation of the saved fixed-cohort readiness response.
// Never infer zero from absent fields, or today's coverage from yesterday's comparison.
(() => {
 function summarize(readiness) {
  if (!readiness || !readiness.run) return {hasCoverage:false,status:'unknown',note:'No latest collection snapshot available.'};
  const expected=readiness.expectedRtos, complete=readiness.completeRtos;
  const rawDate=readiness.run.snapshotDate;
  const parsedDate=typeof rawDate==='string'&&/^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(rawDate)?new Date(rawDate+'T00:00:00Z'):null;
  const validDate=parsedDate&&Number.isFinite(parsedDate.getTime())&&parsedDate.toISOString().slice(0,10)===rawDate;
  const date=validDate?new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(rawDate+'T00:00:00Z')):null;
  const prefix=date?'Snapshot '+date+' · ':'Latest snapshot · ';
  if(!Number.isInteger(expected)||expected<=0||!Number.isInteger(complete)||complete<0||complete>expected)
    return {hasCoverage:false,status:'unknown',note:prefix+'Coverage unavailable; no complete report verified.'};
  const result={hasCoverage:true,expected,complete,missing:expected-complete};
  if(complete<expected) {
    return {...result,status:'partial',note:prefix+(expected-complete)+' RTO'+(expected-complete===1?' is':'s are')+' awaiting complete source evidence. Daily report held.'};
  }
  if(readiness.collectionEligible===true&&readiness.dailyRegistrationEligible===true) {
    return {...result,status:'ready',note:prefix+'All six source scopes verified. Daily report eligible.'};
  }
  if(readiness.collectionEligible===true&&readiness.dailyRegistrationEligible===false) {
    return {...result,status:'partial',note:prefix+'Collection complete; Daily comparison not verified.'};
  }
  return {...result,status:'unknown',note:prefix+'All RTOs counted; Daily report readiness not verified.'};
 }
 // Source scopes are fixed by the registration collector. A missing cell
 // is not a vehicle count of zero; only explicit verified values can appear.
 const fuels=["EV","ICE"],categories=["2W","3W","4W"];
 const key=(state,rto)=>state+"\u0000"+rto;
 const text=value=>typeof value==="string"&&value.trim()===value&&value.length>0&&value.length<=160&&!/[\u0000-\u001f\u007f]/.test(value);
 const count=value=>Number.isSafeInteger(value)&&value>=0?value:null;
 function officeMap(entries){
  const result=new Map(),duplicates=new Set();let invalid=false;
  if(!Array.isArray(entries))return {result,duplicates,invalid:entries!=null};
  for(const item of entries){
   if(!item||!text(item.state)||!text(item.rto)){invalid=true;continue;}
   const k=key(item.state,item.rto);
   if(result.has(k)||duplicates.has(k)){result.delete(k);duplicates.add(k);invalid=true;continue;}
   result.set(k,item);
  }
  return {result,duplicates,invalid};
 }
 function scopeMatrix(entry,partial){
  const scopes=entry?.scopes??partial?.scopes;
  const expected=entry?.verifiedScopes??null;
  const cells=categories.flatMap(category=>fuels.map(fuel=>({category,fuel,total:null,status:"unavailable"})));
  if(!Array.isArray(scopes))return {cells,known:false,conflict:false};
  const found=new Map();let conflict=false;
  for(const row of scopes){
   if(!row||!fuels.includes(row.fuelGroup)||!categories.includes(row.vehicleCategory)||count(row.total)===null){conflict=true;continue;}
   const k=row.vehicleCategory+"|"+row.fuelGroup;
   if(found.has(k)){conflict=true;continue;}
   found.set(k,row.total);
  }
  if(expected!==null&&(count(expected)===null||expected>6||expected!==found.size))conflict=true;
  if(conflict)return {cells,known:false,conflict:true};
  for(const cell of cells){const k=cell.category+"|"+cell.fuel;if(found.has(k)){cell.total=found.get(k);cell.status="verified";}}
  return {cells,known:true,conflict:false};
 }
 function coverageDetails(readiness){
  const summary=summarize(readiness);
  if(!summary.hasCoverage)return {...summary,named:[],unlisted:null,detailsConflict:false};
  const missing=officeMap(readiness.missingRtos),current=officeMap(readiness.currentCycleEvidence),partial=officeMap(readiness.partialEvidence);
  const detailsConflict=missing.invalid||missing.result.size>summary.missing;
  const named=detailsConflict?[]:[...missing.result.values()].map(item=>{
   const k=key(item.state,item.rto),entry=current.result.get(k),partialItem=partial.result.get(k);
   const matrix=current.duplicates.has(k)||partial.duplicates.has(k)?{...scopeMatrix(null,null),conflict:true}:scopeMatrix(entry,partialItem);
   return {state:item.state,rto:item.rto,validReports:count(item.validReports),missingReports:count(item.missingReports),
     validOemRows:count(item.validOemRows),expectedOemRows:count(item.expectedOemRows),missingOemRows:count(item.missingOemRows),
     dailyReason:text(entry?.daily?.reason)?entry.daily.reason:null, ...matrix};
  });
  return {...summary,named,unlisted:summary.missing-named.length,detailsConflict,
    collection:typeof readiness.collectionEligible==="boolean"?readiness.collectionEligible:null,
    daily:typeof readiness.dailyRegistrationEligible==="boolean"?readiness.dailyRegistrationEligible:null};
 }
 let reviewState=null;
 function setupReview(readiness){
  const opener=document.querySelector("#rtoCoverageReviewBtn"),dialog=document.querySelector("#rtoCoverageReview");
  if(!opener||!dialog)return;
  reviewState=coverageDetails(readiness);
  opener.hidden=!reviewState.hasCoverage;
  if(!reviewState.hasCoverage&&dialog.open)dialog.close();
  const summary=dialog.querySelector("#rtoCoverageReviewSummary"),list=dialog.querySelector("#rtoCoverageReviewList"),search=dialog.querySelector("#rtoCoverageReviewSearch"),note=dialog.querySelector("#rtoCoverageReviewNote");
  const make=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
  const fmt=new Intl.NumberFormat("en-IN");
  const status=x=>x===true?"Passed":x===false?"Held":"Not verified";
  function render(){
   const value=reviewState;
   summary.replaceChildren();
   if(!value?.hasCoverage){note.textContent="No saved readiness details available.";list.replaceChildren();return;}
   for(const [label,amount] of [["Complete RTOs",fmt.format(value.complete)+" / "+fmt.format(value.expected)],["Collection gate",status(value.collection)],["Daily report gate",status(value.daily)]]){
    const tile=make("div",undefined,"coverage-review-stat");tile.append(make("span",label),make("strong",amount));summary.append(tile);
   }
   note.textContent=value.note+(value.detailsConflict?" Named office evidence is inconsistent and withheld.":value.unlisted>0?" "+fmt.format(value.unlisted)+" incomplete office"+(value.unlisted===1?"":"s")+" lack"+(value.unlisted===1?"s":"")+" named evidence in this response.":"");
   search.hidden=value.named.length===0;
   const term=search.value.trim().toLowerCase(),offices=value.named.filter(item=>(item.state+" "+item.rto).toLowerCase().includes(term));
   list.replaceChildren();
   if(!offices.length){list.append(make("p",value.named.length?"No matching office.":value.missing?"No individual blocker details are available here.":"No incomplete office is reported by the collection gate.","coverage-review-empty"));return;}
   for(const item of offices){
    const block=make("details",undefined,"coverage-review-office"),head=make("summary"),identity=make("span");
    identity.append(make("strong",item.rto),make("small",item.state));
    const scopes=item.validReports===null?"Source count unavailable":item.validReports>6?"Source count inconsistent":item.validReports+"/6 source reports";
    head.append(identity,make("span",scopes,"coverage-review-badge"));block.append(head);
    const body=make("div",undefined,"coverage-review-office-detail");
    const oem=item.validOemRows!==null&&item.expectedOemRows!==null?fmt.format(item.validOemRows)+" / "+fmt.format(item.expectedOemRows)+" expected OEM rows":"OEM row coverage unavailable";
    body.append(make("p",oem));
    if(item.conflict)body.append(make("p","Scope-level evidence is inconsistent and withheld."));
    else if(!item.known)body.append(make("p","Scope-level observations were not supplied."));
    else {
     const grid=make("div",undefined,"coverage-review-scope-grid");
     for(const cell of item.cells){const tile=make("div",undefined,"coverage-review-scope");tile.append(make("span",cell.category+" · "+(cell.fuel==="ICE"?"Non-EV":"EV")),make("strong",cell.status==="verified"?fmt.format(cell.total):"—"),make("small",cell.status==="verified"?"Verified scope total":"Evidence unavailable"));grid.append(tile);}
     body.append(grid);
    }
    if(item.dailyReason)body.append(make("p","Daily comparison: "+item.dailyReason));
    block.append(body);list.append(block);
   }
  }
  if(opener.dataset.bound!=="true"){
   opener.dataset.bound="true";
   opener.addEventListener("click",()=>{search.value="";render();dialog.showModal();});
   search.addEventListener("input",render);
   dialog.querySelector("#closeRtoCoverageReview").addEventListener("click",()=>dialog.close());
   dialog.addEventListener("click",event=>{if(event.target!==dialog)return;const r=dialog.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)dialog.close();});
   dialog.addEventListener("close",()=>{if(!opener.hidden)opener.focus();});
  }
  if(dialog.open)render();
 }
 window.VahanRtoReadiness=Object.freeze({summarize,coverageDetails,setupReview});
})();
