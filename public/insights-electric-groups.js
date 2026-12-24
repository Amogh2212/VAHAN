// Official VAHAN category groups. Counts require a complete, reconciled group dataset.
(() => {
 const section=document.querySelector("[data-ev-groups]");if(!section)return;
 const GROUPS=["Two Wheeler","Three Wheeler","Four Wheeler","Goods Vehicle","Bus","Public Service Vehicle","Tractor","Construction Equipment Vehicle","Trailer","Ambulance/Hearses","Special Category Vehicles"];
 const top=section.querySelector("#ev-group-top"),status=section.querySelector("#ev-group-status"),dialog=document.querySelector("#ev-group-dialog"),content=document.querySelector("#ev-group-dialog-content"),title=document.querySelector("#ev-group-title"),description=document.querySelector("#ev-group-description"),back=document.querySelector("#ev-group-back"),more=section.querySelector("#ev-group-more");
 const source=document.querySelector("#ev-group-data");
 let input=[];try{input=JSON.parse(source?.textContent||"[]")}catch{}
 if(!Array.isArray(input))input=[];
 const valid=n=>Number.isSafeInteger(n)&&n>=0;
 const rows=GROUPS.map(group=>{const matches=input.filter(r=>r.group===group),r=matches[0];return matches.length===1&&r.complete===true&&valid(r.total)&&(r.ev===null||valid(r.ev)&&r.ev<=r.total)?{...r,group,available:true,share:r.total>0&&valid(r.ev)?r.ev/r.total*100:null}:{group,available:false,total:null,ev:null,share:null}});
 const ranked=rows.every(r=>r.available);
 if(ranked)rows.sort((a,b)=>b.total-a.total||a.group.localeCompare(b.group));
 status.textContent=ranked?"Top 4 by total registrations":"Ranking pending · official categories shown";
 const format=n=>n==null?"Pending":new Intl.NumberFormat("en-IN").format(n);
 const pct=r=>r.share==null?"N/A":r.share.toFixed(2)+"%";
 const make=(tag,cls,text)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(text!==undefined)el.textContent=text;return el};
 let mode="bars",trigger=null,insideTrigger=null;
 function renderRow(r,open,pie=false){
  const button=make("button",pie?"ev-group-tile":"ev-group-row");button.type="button";button.setAttribute("aria-haspopup","dialog");
  const label=make("div","ev-group-name");label.append(make("strong","",r.group),make("small","",r.available?format(r.total)+" registrations":"Data pending"));
  if(pie){const ring=make("div","ev-group-ring");ring.style.setProperty("--share",(r.share??0)+"%");ring.append(make("span","",pct(r)));button.append(ring,label)}
  else {const track=make("span","track");const fill=make("i");fill.style.setProperty("--w",(r.share??0)+"%");track.append(fill);button.append(label,track,make("strong",r.available?"":"ev-group-na",pct(r)))}
  button.addEventListener("click",()=>open(r,button));return button;
 }
 function renderTop(){top.replaceChildren();top.classList.toggle("is-pie",mode==="pie");for(const row of rows.slice(0,4))top.append(renderRow(row,(r,el)=>openDetail(r,el,false),mode==="pie"))}
 function renderList(){title.textContent="All 11 vehicle categories";description.textContent=ranked?"Ranked by total registrations. Select a group to explore its fuel mix.":"Official VAHAN groups. Ranking and percentages await complete saved evidence.";back.hidden=true;const list=make("div","ev-group-table");for(const r of rows)list.append(renderRow(r,(row,el)=>openDetail(row,el,true)));content.replaceChildren(list)}
 function openDetail(r,el,fromList){
  if(!dialog.open){trigger=el;dialog.showModal()}else insideTrigger=el;
  title.textContent=r.group+" · fuel distribution";description.textContent=r.available?format(r.total)+" registrations · EV share "+pct(r):"Verified group registrations are not available yet.";
  const box=make("div","ev-group-detail");const fuels=r.fuels;const verified=r.available&&r.fuelCoverageComplete===true&&Array.isArray(fuels)&&fuels.length>0&&fuels.every(f=>typeof f.label==="string"&&f.label.trim()&&valid(f.count))&&new Set(fuels.map(f=>f.label)).size===fuels.length&&fuels.reduce((sum,f)=>sum+f.count,0)===r.total&&fuels.filter(f=>f.batteryElectric===true).reduce((sum,f)=>sum+f.count,0)===r.ev;
  if(verified){const list=make("div","ev-group-fuels");for(const f of fuels){const line=make("div","chart-row");const track=make("span","track"),fill=make("i");fill.style.setProperty("--w",(r.total?f.count/r.total*100:0)+"%");track.append(fill);line.append(make("span","",f.label),track,make("strong","",format(f.count)));list.append(line)}box.append(list)}
  else box.append(make("p","","Detailed fuel distribution will appear when the official fuel counts reconcile with the category total. Missing values are not treated as zero."));
  content.replaceChildren(box);back.hidden=!fromList;if(fromList)back.focus();else document.querySelector("#ev-group-close").focus();
 }
 more.addEventListener("click",()=>{trigger=more;renderList();dialog.showModal();document.querySelector("#ev-group-close").focus()});
 back.addEventListener("click",()=>{renderList();const previous=insideTrigger?.querySelector(".ev-group-name strong")?.textContent;const button=[...content.querySelectorAll(".ev-group-row")].find(b=>b.querySelector(".ev-group-name strong")?.textContent===previous);(button||document.querySelector("#ev-group-close")).focus()});
 document.querySelector("#ev-group-close").addEventListener("click",()=>dialog.close());
 dialog.addEventListener("click",event=>{if(event.target!==dialog)return;const b=dialog.getBoundingClientRect();if(event.clientX<b.left||event.clientX>b.right||event.clientY<b.top||event.clientY>b.bottom)dialog.close()});
 dialog.addEventListener("close",()=>{trigger?.focus();trigger=null;insideTrigger=null});
 section.querySelectorAll("[data-ev-mode]").forEach(button=>button.addEventListener("click",()=>{mode=button.dataset.evMode;section.querySelectorAll("[data-ev-mode]").forEach(b=>b.setAttribute("aria-pressed",String(b===button)));renderTop()}));renderTop();
})();
