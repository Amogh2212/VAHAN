// Build report facts from the same reconciled state-month rows as the public
// projections. Drafts are private; refresh candidates never replace a release.
import {createHash} from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {privateDraftPath} from "./insights-draft-paths.mjs";
import {NATIONAL,snapshotTotals,validateEntry,validatePublishedBundle} from "./published-national-snapshot.mjs";
import {buildEdition} from "./monthly-insights-pilot.mjs";
const sha=s=>createHash("sha256").update(s).digest("hex");
const require=(ok,msg)=>{if(!ok)throw Error(msg)};
export function candidateSnapshot(entry){
 validateEntry(entry);
 const states=[...new Set(entry.rows.map(r=>r.state))].filter(s=>s!==NATIONAL);
 const rows=states.map(state=>{const counts=snapshotTotals(entry.rows.filter(r=>r.state===state));return {state,total:counts.total,evTotal:counts.ev};});
 const counts=snapshotTotals(entry.rows.filter(r=>r.state===NATIONAL));
 return {month:entry.month,scope:"all",complete:true,available:36,expected:36,missing:[],total:counts.total,evTotal:counts.ev,rows,readAt:entry.verifiedAt,sharedSnapshotId:sha(JSON.stringify(entry)),zeroResidualCount:entry.zeroProofs?.length??0};
}
export function useSharedCandidate(saved,entries){
 const snapshots={...saved.snapshots};
 for(const month of [saved.periods.current,saved.periods.previous]){
  const entry=entries.find(e=>e.month===month);
  require(entry,"Missing reconciled candidate for report comparison "+month);
  snapshots[month+"/all"]=candidateSnapshot(entry);
 }
 return {...saved,snapshots};
}
export function verifySharedOfficial(saved,official){
 const a=saved.snapshots[saved.periods.current+"/all"],b=saved.snapshots[saved.periods.previous+"/all"];
 require(a?.sharedSnapshotId&&b?.sharedSnapshotId,"Report must use the reconciled current and previous snapshots");
 require(official?.current?.total===a.total&&official.current.ev===a.evTotal&&official.current.previousMonth===b.total&&official.current.previousMonthEV===b.evTotal,"Official report data changed since shared collection; hold the entire release");
}
export function verifyReviewedSharedEdition(edition,entries){
 const draft=useSharedCandidate({periods:edition.periods,snapshots:{}},entries);
 const [a,b]=[edition.periods.current,edition.periods.previous].map(m=>draft.snapshots[m+"/all"]);
 require(edition.brief?.total===a.total&&edition.brief.ev===a.evTotal&&edition.brief.mom?.previous===b.total,"Reviewed report national figures or comparison differ");
 for(const c of [a,b]){
  const row=edition.coverage?.find(v=>v.month===c.month&&v.scope==="all");
  require(row?.sharedSnapshotId===c.sharedSnapshotId&&row.total===c.total&&row.evTotal===c.evTotal,"Reviewed edition is not bound to this snapshot");
 }
 const expected=buildEdition(draft).regional;
 require(JSON.stringify(edition.regional)===JSON.stringify(expected),"Reviewed report regional rankings differ from shared snapshot");
}

export async function readPriorRelease(directory){
 const root=path.resolve(directory);
 const read=async name=>JSON.parse(await fs.readFile(await privateDraftPath(path.join(root,name)),"utf8"));
 const bundle=await read("published-national-snapshots.json"),manifest=await read("insights-editions.json"),html=new Map();
 for(const p of manifest.editions.filter(e=>e.status==="published")){
  require(/^20\d\d-(0[1-9]|1[0-2])$/.test(p.month)&&p.path===(p.month===manifest.latest?"/insights.html":"/insights-"+p.month+".html"),"Invalid prior edition path");
  html.set(p.path,await fs.readFile(await privateDraftPath(path.join(root,path.basename(p.path))),"utf8"));
 }
 validatePublishedBundle(bundle,manifest,p=>html.get(p));
 return {bundle,manifest,html};
}
