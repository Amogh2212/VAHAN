// Optional published-story view. It reads only static editions after an
// explicit click; it never queries registrations or schedules a collection.
import {publishedEditions,insightEvidence,validEvidenceRecord} from './consistency-evidence.js';
const delhi=document.querySelector('#archiveDelhi'),national=document.querySelector('#archiveNational');
const delhiButton=document.querySelector('#storyDelhi'),nationalButton=document.querySelector('#storyNational');
const status=document.querySelector('#storyStatus');
const fmt=new Intl.NumberFormat('en-IN');
const monthFmt=new Intl.DateTimeFormat('en-IN',{month:'long',year:'numeric',timeZone:'UTC'});
const shortFmt=new Intl.DateTimeFormat('en-IN',{month:'short',year:'numeric',timeZone:'UTC'});
const timeFmt=new Intl.DateTimeFormat('en-IN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kolkata'});
const index=month=>Number(month.slice(0,4))*12+Number(month.slice(5));
const asMonth=m=>new Date(m+'-01T00:00:00Z');
const currentMonth=()=>new Intl.DateTimeFormat('sv-SE',{year:'numeric',month:'2-digit',timeZone:'Asia/Kolkata'}).format(new Date());
let generation=0,controller=null,loading=false;
function selected(which){
 delhi.hidden=which!=='delhi';national.hidden=which!=='national';
 delhiButton.setAttribute('aria-pressed',String(which==='delhi'));
 nationalButton.setAttribute('aria-pressed',String(which==='national'));
}
function announce(text){status.textContent=text;status.hidden=!text;}
async function read(path,kind,signal){
 const response=await fetch(path,{method:'GET',credentials:'same-origin',redirect:'error',cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(5000)])});
 if(!response.ok)throw Error('Published edition unavailable');
 return kind==='json'?response.json():response.text();
}
function render(records){
 const latest=records.at(-1),prior=records.at(-2);
 const change=prior&&index(latest.month)===index(prior.month)+1?latest.total-prior.total:null;
 const label=monthFmt.format(asMonth(latest.month));
 const title=change===null?'India’s latest published registration month':change===0?'India’s registrations remained level':change>0?'India’s registrations rose in '+label:'India’s registrations fell in '+label;
 const subtitle=(records.length>1?shortFmt.format(asMonth(records[0].month))+' – '+shortFmt.format(asMonth(latest.month)):label)+' · All vehicles · India';
 national.querySelector('#nationalStoryTitle').textContent=title;
 national.querySelector('#nationalStoryPeriod').textContent=subtitle;
 const line=national.querySelector('#nationalStoryLine');
 line.replaceChildren();
 if(change===null){
  line.append(document.createTextNode(label+' recorded '));
  const strong=document.createElement('strong');strong.textContent=fmt.format(latest.total)+' registrations';line.append(strong,document.createTextNode(' in the published edition.'));
 }else{
  line.append(document.createTextNode(label+' recorded '));
  const strong=document.createElement('strong');strong.textContent=change===0?'the same registration count':fmt.format(Math.abs(change))+(change>0?' more registrations':' fewer registrations');line.append(strong,document.createTextNode((change===0?' as ':' than ')+shortFmt.format(asMonth(prior.month))+'.'));
 }
 const graph=national.querySelector('#nationalStoryBars'),sources=national.querySelector('#nationalStorySources');
 graph.replaceChildren();sources.replaceChildren();
 graph.style.gridTemplateColumns='repeat('+records.length+',minmax(0,1fr))';
 const max=Math.max(1,...records.map(r=>r.total));
 for(const record of records){
  const column=document.createElement('div');column.className='barCol';column.setAttribute('role','listitem');
  const count=document.createElement('strong');count.textContent=fmt.format(record.total);
  const bar=document.createElement('span');bar.setAttribute('aria-hidden','true');bar.style.height=(record.total===0?2:Math.round(182*record.total/max))+'px';
  const month=document.createElement('small');month.textContent=shortFmt.format(asMonth(record.month));
  column.append(count,bar,month);graph.append(column);
  const item=document.createElement('li'),link=document.createElement('a');link.href=record.path;link.textContent=monthFmt.format(asMonth(record.month))+' edition';
  item.append(link,document.createTextNode(' · verified '+timeFmt.format(new Date(record.from))+' IST'));sources.append(item);
 }
 const explore=national.querySelector('#nationalStoryQuery');
 explore.dataset.overviewQuery='Vehicle registrations across India in '+label;explore.disabled=false;
}
async function openNational(){
 if(loading||nationalButton.getAttribute('aria-pressed')==='true')return;
 const request=++generation;loading=true;controller=new AbortController();
 const signal=controller.signal;
 announce('Reading the most recent published editions…');
 try{
  const manifest=await read('/insights-editions.json','json',signal);
  const editions=publishedEditions(manifest,4);
  if(editions.some(e=>e.month>=currentMonth()))throw Error('Edition is not closed');
  const records=await Promise.all(editions.map(async ({month,path})=>{
   const record=insightEvidence(month,await read(path,'html',signal));
   if(!validEvidenceRecord(record,month)||Date.parse(record.from)>Date.now()+60000)throw Error('Edition evidence invalid');
   return {...record,path,month};
  }));
  const after=publishedEditions(await read('/insights-editions.json','json',signal),4);
  if(JSON.stringify(editions)!==JSON.stringify(after))throw Error('Publications changed');
  if(request!==generation)return;
  render(records);selected('national');announce('Showing published national evidence, not a new source fetch.');
 }catch{
  if(request!==generation)return;
  selected('delhi');announce('Published national figures could not be verified. Showing the Delhi archive instead.');
 }finally{
  if(request===generation){loading=false;controller=null;}
 }
}
delhiButton.addEventListener('click',()=>{
 generation++;controller?.abort();controller=null;loading=false;selected('delhi');announce('');
});
nationalButton.addEventListener('click',openNational);
