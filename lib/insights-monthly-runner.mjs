import {useSharedCandidate,verifySharedOfficial} from "./insights-shared-snapshot.mjs";
import {validateBlogNarrative} from './insights-blog-writer.mjs';
import fs from "node:fs/promises";
import path from "node:path";
import {createHash} from "node:crypto";
import {editionMonths,collectSaved,buildEdition,writeNarrative} from "./monthly-insights-pilot.mjs";
import {makeClient,GROUPS} from "./insights-category-collector.mjs";
import {collectDirectOfficial,collectDirectMakers,buildDirectEdition} from "./insights-official-direct.mjs";
import {privateDraftPath,INSIGHTS_TEMPLATE} from "./insights-draft-paths.mjs";
import {renderInsights} from "./render-insights-edition.mjs";
const sha=x=>createHash("sha256").update(x).digest("hex");
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export const lastClosedMonth=(now=new Date())=>{
 const parts=Object.fromEntries(new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit"}).formatToParts(now).map(p=>[p.type,p.value]));
 return new Date(Date.UTC(Number(parts.year),Number(parts.month)-2,1)).toISOString().slice(0,7);
};
const transient=e=>/HTTP (?:429|50[234])\b|fetch failed|timed? ?out|timeout|ECONNRESET|ETIMEDOUT|could not be reached/i.test(String(e?.message??e));
export async function retryTransient(fn,{attempts=2,delayMs=10000,wait=sleep}={}){
 for(let i=0;;i++)try{return await fn()}catch(e){if(i+1>=attempts||!transient(e))throw e;await wait(delayMs*(i+1));}
}
function pacedClient(){const c=makeClient({delayMs:1800,arrayFormat:"brackets"});return {page:()=>retryTransient(()=>c.page()),table:params=>retryTransient(()=>c.table(params))};}
const actualOfficial=month=>collectDirectOfficial(month,{client:pacedClient(),allFuels:true});
async function actualMakers(month){const api=await import("./public-dashboard-client.mjs");return collectDirectMakers(month,{client:pacedClient(),resolveName:(...args)=>retryTransient(()=>api.searchPublicMakerCatalog(...args)),fetchYear:(...args)=>retryTransient(()=>api.fetchPublicMakerYear(...args))});}
const validCount=n=>Number.isSafeInteger(n)&&n>=0;
function factLocked(e){
 return (e.facts??[]).every(f=>typeof f.text==="string")&&Object.entries(e.narrative??{}).every(([section,n])=>{
  const fs=e.facts.filter(f=>f.section===section);
  if(!fs.length)return n.source==="coverage";
  if(n.source==="groq-blog")return validateBlogNarrative(e.facts,section,n);
  if(!Array.isArray(n.ids)||n.ids.length!==fs.length||new Set(n.ids).size!==fs.length)return false;
  const map=new Map(fs.map(f=>[f.id,f.text]));
  return n.ids.every(id=>map.has(id))&&n.text===n.ids.map(id=>map.get(id)).join(" ");
 });
}
export function reviewGate(e){
 const reasons=[];
 const groups=e.electricGroups?.rows,drivers=e.growthGroups?.rows,periods=e.periods??{};
 if(e.publishable!==false||e.status!=="draft-only"||!validCount(e.brief?.total)||!validCount(e.brief?.ev)||e.brief.ev>e.brief.total||!e.brief.mom||!e.brief.yoy)reasons.push("National evidence incomplete.");
 if(!Array.isArray(groups)||groups.length!==GROUPS.length||!GROUPS.every(name=>groups.some(r=>r.group===name&&r.complete&&r.fuelCoverageComplete&&validCount(r.ev)&&r.ev<=r.total&&Array.isArray(r.fuels)&&r.fuels.every(f=>validCount(f.count))&&r.fuels.reduce((n,f)=>n+f.count,0)===r.total)))reasons.push("Eleven category fuel partitions not all reconciled.");
 if(!Array.isArray(drivers)||drivers.length!==GROUPS.length||!drivers.every(r=>r.complete&&validCount(r.current)&&validCount(r.previous)))reasons.push("Year-over-year group changes incomplete.");
 if(!e.regional?.leaders?.length||!periods.current||!periods.previous||![periods.current,periods.previous].every(month=>e.coverage?.some(c=>c.month===month&&c.scope==="all"&&c.complete&&c.available===36)))reasons.push("Comparable saved state coverage incomplete.");
 if(!e.outlook||e.outlook.scenarios?.length!==3)reasons.push("Historical comparisons incomplete.");
 if(!e.manufacturers?.available||e.manufacturers.editions?.length!==2||!e.manufacturers.editions.every(x=>x.top?.length===6&&x.top.every(r=>Array.isArray(r.counts)&&r.counts.every(validCount)&&r.counts.reduce((n,v)=>n+v,0)===r.total)))reasons.push("Selected maker evidence or category details incomplete.");
 if(!Array.isArray(e.facts)||!factLocked(e)||!["brief","categories","electric","state","drivers","manufacturers","outlook","watch"].every(s=>e.narrative?.[s]))reasons.push("Narrative does not reproduce verified facts.");
 const warnings=[...(e.blockers??[])];
 const modelSections=Object.values(e.narrative??{}).filter(n=>["groq-selected","groq-blog"].includes(n.source)).length;
 return {status:reasons.length?"held-for-review":"ready-for-review",publishable:false,reasons,warnings,modelSections};
}
const json=x=>JSON.stringify(x,null,2)+"\n";
async function writeNew(file,data){await fs.writeFile(await privateDraftPath(file),data,{mode:0o600,flag:"wx"});}
async function readStage(file){try{return JSON.parse(await fs.readFile(await privateDraftPath(file),"utf8"));}catch(e){if(e.code==="ENOENT")return null;throw e;}}
/** Monthly draft only. Stage checkpoints avoid repeating a completed collection; never touches public or DB. */
export async function runMonthlyDraft({month=lastClosedMonth(),dir,resume=false,now=new Date(),collectSnapshots=collectSaved,sharedCandidate=null,collectOfficial=actualOfficial,collectMakers=actualMakers,narrate=writeNarrative,templatePath=INSIGHTS_TEMPLATE,log=console.error}={}){
 editionMonths(month,now);
 if(!dir)throw Error("Private output directory required.");
 const root=await privateDraftPath(dir),file=n=>path.join(root,n);
 if(resume){const st=await fs.stat(root);if(!st.isDirectory())throw Error("Resume target not a directory.");}else await fs.mkdir(root,{mode:0o700});
 const candidateHash=sharedCandidate?sha(json(sharedCandidate)):null;
 const runConfig=await readStage(file("run.json"));
 if(runConfig&&(runConfig.sharedCandidateHash??null)!==candidateHash)throw Error("Resume requires the identical shared candidate.");
 const receipt=await readStage(file("receipt.json"));
 if(receipt){if(!resume||receipt.month!==month)throw Error("Existing run receipt does not match month.");const draft=await fs.readFile(file("edition.json")),html=await fs.readFile(file("draft.html"));if(sha(draft)!==receipt.editionSha256||sha(html)!==receipt.htmlSha256)throw Error("Existing draft hash does not match receipt.");return receipt;}
 const config=await readStage(file("run.json"));
 if(config&&config.month!==month)throw Error("Checkpoint is for a different month.");
 if(!config)await writeNew(file("run.json"),json({month,startedAt:now.toISOString(),publishable:false,...(candidateHash?{sharedCandidateHash:candidateHash}:{})}));
 let snapshots=await readStage(file("states.json"));
 if(!snapshots){log("Reading saved state coverage");snapshots=await collectSnapshots(month,{now});if(sharedCandidate)snapshots=useSharedCandidate(snapshots,sharedCandidate);await writeNew(file("states.json"),json(snapshots));}
 let official=await readStage(file("official.json"));
 if(!official){log("Collecting official national, groups, fuel and historical counts");official=await collectOfficial(month);await writeNew(file("official.json"),json(official));}
 // Validate core evidence before starting the maker requests.
 if(sharedCandidate){
  if(json(snapshots)!==json(useSharedCandidate(snapshots,sharedCandidate)))throw Error("Saved state checkpoint differs from reconciled candidate.");
  verifySharedOfficial(snapshots,official);
 }
 const base=buildEdition(snapshots);buildDirectEdition(base,official,null);
 let makers=await readStage(file("makers.json"));
 if(!makers){log("Collecting exact maker candidates");try{makers=await collectMakers(month);await writeNew(file("makers.json"),json(makers));}catch(e){log("Maker evidence unavailable; draft will be held.");}}
 const built=buildDirectEdition(base,official,makers);
 const previousEdition=await readStage(file("edition.json"));
 // Preserve a completed narrative after interruption; validate its non-narrative fields against evidence.
 if(previousEdition){const {narrative,...data}=previousEdition;if(json(data)!==json(built)||!factLocked(previousEdition))throw Error("Interrupted draft does not match collection evidence.");}
 const edition=previousEdition??await narrate(built);
 const gate=reviewGate(edition),html=renderInsights(await fs.readFile(templatePath,"utf8"),edition),editionContent=json(edition);
 // A failed or interrupted render cannot advertise a review-ready receipt.
 if(!previousEdition)await writeNew(file("edition.json"),editionContent);
 try{const existing=await fs.readFile(await privateDraftPath(file("draft.html")),"utf8");if(existing!==html)throw Error("Interrupted HTML does not match reviewed draft.");}catch(e){if(e.code!=="ENOENT")throw e;await writeNew(file("draft.html"),html);}
 const result={month,...gate,editionSha256:sha(editionContent),htmlSha256:sha(html),finishedAt:new Date().toISOString()};
 await writeNew(file("receipt.json"),json(result));return result;
}
