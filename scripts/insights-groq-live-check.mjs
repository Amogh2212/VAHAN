import assert from "node:assert/strict";
import {writeNarrative,selectNarrative} from "../lib/monthly-insights-pilot.mjs";
if(!process.env.GROQ_API_KEY?.trim())throw Error("GROQ_API_KEY is not configured.");
// Fictional registration counts: exercise the production narrative function without private report data.
const facts=[
 {section:"brief",id:"total",text:"The fictional fixture recorded 100 vehicle registrations."},
 {section:"brief",id:"change",text:"The fictional prior-month fixture recorded 80 registrations."},
 {section:"electric",id:"ev",text:"The fictional fixture recorded 20 battery-electric registrations."},
 {section:"electric",id:"share",text:"The fictional electric share was 20%."},
 {section:"manufacturers",id:"maker-count",text:"The fictional selected maker recorded 30 registrations."},
 {section:"manufacturers",id:"maker-share",text:"Its fictional national market share was 30%."}
];
const observed=[];
const draft=await writeNarrative({facts,manufacturers:{available:true}},{fetchImpl:async(url,options)=>{
 assert.equal(url,"https://api.groq.com/openai/v1/chat/completions");
 const request=JSON.parse(options.body);
 const ids=JSON.parse(request.messages[1].content).map(f=>f.id);
 try{const result=await fetch(url,options);observed.push({model:request.model,ids,httpStatus:result.status});return result;}
 catch(error){observed.push({model:request.model,ids,errorName:error.name});throw error;}
}});
const report=["brief","electric","manufacturers"].map(section=>{
 const f=facts.filter(x=>x.section===section),v=draft.narrative[section];
 const exact=v?.source==="groq-selected"&&v.ids?.length===f.length&&selectNarrative(f,v.ids)===v.text;
 return {section,source:v?.source??"unavailable",exactVerifiedFacts:exact};
});
console.log(JSON.stringify({requests:observed,sections:report}));
assert.equal(observed.length,3,"Expected exactly three bounded API requests");
assert(report.every(x=>x.exactVerifiedFacts),"Live Groq response did not pass the verified-fact contract");
console.log("Live Groq: 3/3 narrative sections returned exact verified facts.");
