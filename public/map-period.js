// Closed-month Map links are saved-data reads, never refresh requests.
(function(root){
 const validMonth=value=>typeof value==='string'&&/^20\d{2}-(?:0[1-9]|1[0-2])$/.test(value);
 function currentIndiaMonth(now=new Date()){
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit'}).formatToParts(now);
  return parts.find(p=>p.type==='year').value+'-'+parts.find(p=>p.type==='month').value;
 }
 function closedMonth(month,current=currentIndiaMonth()){return validMonth(month)&&validMonth(current)&&month<current;}
 function previousMonth(current=currentIndiaMonth()){
  if(!validMonth(current))return null;
  const [year,month]=current.split('-').map(Number);
  return month===1?String(year-1)+'-12':String(year)+'-'+String(month-1).padStart(2,'0');
 }
 function read(search,current=currentIndiaMonth()){
  const params=new URLSearchParams(search);
  const requested=params.getAll('from').includes('report-period');
  if(!requested)return {requested:false,month:null};
  const month=params.get('month');
  return {requested:true,month:params.size===2&&params.getAll('from').length===1&&params.getAll('month').length===1&&closedMonth(month,current)?month:null};
 }
 function build(month,current=currentIndiaMonth()){
  return closedMonth(month,current)?'/map.html?from=report-period&month='+month:null;
 }
 function latestPublishedMonth(manifest,current=currentIndiaMonth()){
  if(manifest?.version!==1||!closedMonth(manifest.latest,current)||!Array.isArray(manifest.editions))return null;
  const editions=manifest.editions.filter(e=>e?.month===manifest.latest);
  return editions.length===1&&editions[0].status==='published'&&editions[0].path==='/insights.html'?manifest.latest:null;
 }
 root.VahanMapPeriod=Object.freeze({currentIndiaMonth,closedMonth,previousMonth,read,build,latestPublishedMonth});
})(globalThis);
