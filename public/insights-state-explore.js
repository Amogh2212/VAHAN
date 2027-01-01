// Contextual links from a published state chart. No query or scrape is started.
import {BUILDER_STATES,composeQuestion,indiaMonth} from './question-builder.js';
import './compare-share.js';
const pattern=/^20\d{2}-(0[1-9]|1[0-2])$/;
const stateForBuilder=state=>state==='Jammu & Kashmir'?'Jammu and Kashmir':state;
const labelForMonth=month=>new Intl.DateTimeFormat('en-GB',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(month+'-01T00:00:00Z'));
export function previousMonth(month){
 if(typeof month!=='string'||!pattern.test(month))return null;
 const date=new Date(month+'-01T00:00:00Z');date.setUTCMonth(date.getUTCMonth()-1);
 const result=date.toISOString().slice(0,7);return pattern.test(result)?result:null;
}
export function stateActions(month,state,view,now=indiaMonth()){
 const builderState=stateForBuilder(state);
 if(!pattern.test(month??'')||!builderState||!BUILDER_STATES.includes(builderState)||!['bar','ev','movers'].includes(view))return [];
 const links=[];
 for(const [fuel,label] of [['','Ask about all registrations'],['EV','Ask about electric registrations']]){
  const result=composeQuestion({state:builderState,vehicle:'',fuel,from:month,to:month},now);
  if(!result.query)return [];
  links.push({label,href:'/?'+new URLSearchParams({draft:result.query})});
 }
 if(view==='movers'){
  const prior=previousMonth(month);
  if(prior){
   const href=window.VahanCompareShare?.build({state,from:prior,to:prior},{state,from:month,to:month},'month');
   if(href)links.push({label:'Compare '+labelForMonth(prior)+' and '+labelForMonth(month),href});
  }
 }
 return links;
}
const node=(tag,text,cls)=>{const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(cls)el.className=cls;return el;};
export function setupStateExplore(month){
 const region=document.querySelector('#regional');
 if(!region||region.dataset.stateExplore==='ready'||!pattern.test(month??''))return;
 const dialog=node('dialog',undefined,'insights-state-dialog');
 dialog.setAttribute('aria-labelledby','state-explore-title');
 const heading=node('header',undefined,'state-explore-head'),headCopy=node('div');
 const caption=node('p','Published '+labelForMonth(month)+' · state snapshot','state-explore-kicker');
 const title=node('h2','Explore a state');title.id='state-explore-title';headCopy.append(caption,title);
 const close=node('button','×','state-explore-close');close.type='button';close.setAttribute('aria-label','Close state detail');heading.append(headCopy,close);
 const metric=node('div',undefined,'state-explore-metric');
 const value=node('strong'),metricLabel=node('span'),detail=node('p');metric.append(metricLabel,value,detail);
 const actions=node('div',undefined,'insights-explore-links state-explore-links');
 const note=node('p','These links stage editable queries. A fresh VAHAN response can differ from the published snapshot. No collection starts until you press Search or Compare.','state-explore-note');
 dialog.append(heading,metric,actions,note);
 let opener=null;
 const show=(state,view,amount,context,links,button)=>{
  opener=button;title.textContent=state;value.textContent=amount;
  metricLabel.textContent=({bar:'Published registrations',ev:'Published battery-EV share',movers:'Published month-on-month change'})[view];
  detail.hidden=!context;detail.textContent=context||'';
  actions.replaceChildren(...links.map(item=>{const a=node('a',item.label+' →');a.href=item.href;return a;}));
  if(!dialog.open)dialog.showModal();
 };
 let count=0;
 for(const row of region.querySelectorAll('.state-rank-row')){
  const view=row.closest('[data-category-panel]')?.dataset.categoryPanel;
  const label=row.querySelector('.state-rank-name > span'),metricValue=row.querySelector(':scope > strong');
  if(!label||!metricValue||!view)continue;
  // Read only the state-name text node; the existing small element remains the exact evidence note.
  const state=[...label.childNodes].filter(n=>n.nodeType===Node.TEXT_NODE).map(n=>n.textContent).join('').trim();
  const links=stateActions(month,state,view);
  if(!links.length)continue;
  const context=label.querySelector('small')?.textContent??'';
  const button=node('button',undefined,'state-explore-trigger');button.type='button';button.setAttribute('aria-haspopup','dialog');button.setAttribute('aria-label','Explore '+state+' · '+labelForMonth(month));
  const nameText=node('span',state,'state-explore-name');nameText.append(node('i','↗','state-explore-arrow'));button.append(nameText);
  if(context)button.append(node('small',context));
  label.replaceWith(button);
  button.addEventListener('click',()=>show(state,view,metricValue.textContent,context,links,button));count++;
 }
 if(!count)return;
 region.dataset.stateExplore='ready';document.body.append(dialog);
 close.addEventListener('click',()=>dialog.close());
 dialog.addEventListener('click',event=>{if(event.target!==dialog)return;const r=dialog.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)dialog.close();});
 dialog.addEventListener('close',()=>{if(opener?.isConnected)opener.focus();opener=null;});
}
