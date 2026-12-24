// Growth Drivers uses the same official category groups as Electric Adoption.
(() => {
 const section=document.querySelector("[data-growth-groups]");if(!section)return;
 const groups=["Two Wheeler","Three Wheeler","Four Wheeler","Goods Vehicle","Bus","Public Service Vehicle","Tractor","Construction Equipment Vehicle","Trailer","Ambulance/Hearses","Special Category Vehicles"];
 const dialog=document.querySelector("#growth-group-dialog"),title=document.querySelector("#growth-group-title"),desc=document.querySelector("#growth-group-description"),body=document.querySelector("#growth-group-dialog-content"),back=document.querySelector("#growth-group-back"),more=section.querySelector("#growth-group-more");
 let input={};try{input=JSON.parse(document.querySelector("#growth-group-data")?.textContent||"{}")}catch{}
 const valid=n=>Number.isSafeInteger(n)&&n>=0, data=Array.isArray(input.rows)?input.rows:[];
 const rows=groups.map(group=>{const found=data.filter(r=>r.group===group),r=found[0];return found.length===1&&r.complete===true&&valid(r.current)&&valid(r.previous)?{group,current:r.current,previous:r.previous,delta:r.current-r.previous,available:true}:{group,current:null,previous:null,delta:null,available:false}});
 const verified=rows.every(r=>r.available)&&valid(input.currentTotal)&&valid(input.previousTotal)&&(input.independentScopes===true||rows.reduce((s,r)=>s+r.current,0)===input.currentTotal&&rows.reduce((s,r)=>s+r.previous,0)===input.previousTotal);
 if(verified)rows.sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta)||a.group.localeCompare(b.group));
 const scale=verified?Math.max(1,...rows.map(r=>Math.abs(r.delta))):1;
 const fmt=n=>n==null?"N/A":new Intl.NumberFormat("en-IN").format(n),change=n=>n==null?"N/A":(n>0?"+":n<0?"−":"")+fmt(Math.abs(n));
 const make=(tag,cls,text)=>{let el=document.createElement(tag);if(cls)el.className=cls;if(text!==undefined)el.textContent=text;return el};
 const net=document.querySelector("#growth-group-net"),status=document.querySelector("#growth-group-status");
 net.textContent=verified?change(input.currentTotal-input.previousTotal):"Unavailable";
 status.textContent=verified?input.independentScopes?"Top 4 group changes · overlapping groups are not additive":"Top 4 by absolute contribution":"Ranking pending · official categories shown";
 let trigger=null,selectedGroup=null;
 function renderAxis(){const axis=make("div","growth-group-axis");const mid=make("div");mid.append(make("span","",verified?"−"+fmt(scale):"Loss"),make("span","","0"),make("span","",verified?"+"+fmt(scale):"Gain"));axis.append(make("span"),mid,make("span"));return axis}
 function row(r,fromList){const btn=make("button","growth-group-row");btn.type="button";btn.setAttribute("aria-haspopup","dialog");const track=make("div","growth-driver-track");track.setAttribute("aria-hidden","true");if(verified){const bar=make("i",r.delta>=0?"increase":"decline");const w=Math.abs(r.delta)/scale*50;bar.style.width=w+"%";bar.style.left=(r.delta>=0?50:50-w)+"%";track.append(bar)}const value=make("strong",verified?(r.delta>=0?"positive":"negative"):"pilot-na",verified?change(r.delta):"N/A");btn.append(make("span","",r.group),track,value);btn.addEventListener("click",()=>showDetail(r,btn,fromList));return btn}
 function renderList(){title.textContent="All 11 vehicle categories";desc.textContent=verified?input.independentScopes?"Official year-on-year group changes. Groups can overlap and cannot be summed as contributions.":"Year-on-year contribution to market change, ranked by absolute magnitude.":"Official VAHAN groups. Year-on-year growth and ranking await comparable evidence.";back.hidden=true;const list=make("div","growth-group-dialog-list");list.append(renderAxis());rows.forEach(r=>list.append(row(r,true)));body.replaceChildren(list)}
 function showDetail(r,button,fromList){if(!dialog.open){trigger=button;dialog.showModal()}selectedGroup=r.group;title.textContent=r.group+" · registration change";desc.textContent=verified?"Same month, year-on-year comparison.":"Comparable group data is not yet verified.";const grid=make("div","growth-group-detail");for(const [label,value] of [["Prior year",verified?fmt(r.previous):"N/A"],["Current year",verified?fmt(r.current):"N/A"],["Net change",verified?change(r.delta):"N/A"],["Growth rate",verified&&r.previous>0?(r.delta/r.previous*100).toFixed(2)+"%":"N/A"]]){const el=make("div");el.append(make("span","",label),make("strong","",value));grid.append(el)}body.replaceChildren(grid);back.hidden=!fromList;(fromList?back:document.querySelector("#growth-group-close")).focus()}
 const top=section.querySelector("#growth-group-top");top.append(renderAxis());rows.slice(0,4).forEach(r=>top.append(row(r,false)));
 more.addEventListener("click",()=>{trigger=more;renderList();dialog.showModal();document.querySelector("#growth-group-close").focus()});
 back.addEventListener("click",()=>{renderList();const el=[...body.querySelectorAll(".growth-group-row")].find(x=>x.firstElementChild.textContent===selectedGroup);(el||document.querySelector("#growth-group-close")).focus()});
 document.querySelector("#growth-group-close").addEventListener("click",()=>dialog.close());
 dialog.addEventListener("click",event=>{if(event.target!==dialog)return;const b=dialog.getBoundingClientRect();if(event.clientX<b.left||event.clientX>b.right||event.clientY<b.top||event.clientY>b.bottom)dialog.close()});
 dialog.addEventListener("close",()=>{trigger?.focus();trigger=null});
})();
