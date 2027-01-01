// Offline demonstration only. Never imported by the production application.
// Examples are synthetic and do NOT represent real VAHAN registrations.
import {randomUUID} from 'node:crypto';
import {comparisonFixture} from './dashboard-comparison-data.mjs';

export const reliabilityQuestions=Object.freeze({
 busy:'Demo: busy source — Noida registrations in 2024',
 unavailable:'Demo: unavailable source — Noida registrations in 2024',
 delayed:'Demo: delayed update — Noida registrations in 2024',
 expired:'Demo: expired refresh — Noida registrations in 2024',
});
const notice='Simulation only. These are invented example counts, not actual VAHAN data or a new collection.';
const scopeSource='Simulation · Noida example (not VAHAN data)';
const example=()=>{
 const data=structuredClone(comparisonFixture);
 data.freshness.source=scopeSource;data.warnings=[notice];
 return data;
};
function refreshed(data,id){
 const next=structuredClone(data);
 for(const row of next.rows)row.scraped_at='2025-01-11T00:00:00Z';
 next.rows.at(-1).vehicle_count+=1000;
 next.trend.at(-1).count+=1000;
 next.fuelBreakdown[0].count+=1000;
 next.summary={total:121000,monthlyAverage:121000/12,peakMonth:'2024-12',peakMonthCount:11000};
 next.freshness={...next.freshness,source:'Simulation · updated example (no live VAHAN fetch)',lastFetchedAt:'2025-01-11T00:00:00Z'};
 next.liveRefresh={jobId:id,status:'complete',requiredMonths:['2024-12']};
 next.dataStatus='complete';next.warnings=[notice,'Simulated update completed; no external source or database was contacted.'];
 return next;
}
export function createReliabilityReview({now=()=>Date.now(),durationMs=7500}={}){
 const jobs=new Map(),maxJobs=8,ttl=120000;
 function prune(){
  const time=now();
  for(const [id,job] of jobs)if(time-job.started>ttl)jobs.delete(id);
  while(jobs.size>=maxJobs)jobs.delete(jobs.keys().next().value);
 }
 function request(query){
  const kind=Object.keys(reliabilityQuestions).find(key=>reliabilityQuestions[key]===query);
  if(!kind)return null;
  const data=example();
  if(kind==='busy'||kind==='unavailable'){
   data.dataStatus=kind==='busy'?'stale':'missing';
   data.liveRefresh={status:'deferred',reason:'queue_capacity',jobId:null,requiredMonths:['2024-12']};
   data.warnings.push('Simulated refresh queue is full. No new fetch started.');
   if(kind==='unavailable'){
    data.rows=[];data.trend=[];data.fuelBreakdown=[];
    data.summary={total:0,monthlyAverage:0,peakMonth:null,peakMonthCount:null};
    data.freshness={source:scopeSource,latestMonth:null,lastFetchedAt:null};
   }
   return data;
  }
  const id=randomUUID();
  data.liveRefresh={status:'pending',jobId:id,requiredMonths:['2024-12'],rolling:true};
  data.dataStatus='refreshing';
  if(kind==='delayed'){prune();jobs.set(id,{started:now(),final:refreshed(data,id)});}
  // The expired example intentionally does not register a job.
  return data;
 }
 function poll(id){
  const job=jobs.get(id);
  if(!job||now()-job.started>ttl){jobs.delete(id);return {status:404,data:{error:'Simulated refresh job not found.'}};}
  if(now()-job.started<durationMs)return {status:200,data:{liveRefresh:{jobId:id,status:'pending',requiredMonths:['2024-12']}}};
  return {status:200,data:structuredClone(job.final)};
 }
 return {request,poll};
}
