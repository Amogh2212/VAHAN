// Private scheduled-worker entrypoint. A reconciled receipt is mandatory;
// this job stages just affected editions, never changes the live release.
import fs from "node:fs/promises";
import path from "node:path";
import {privateDraftPath} from "../lib/insights-draft-paths.mjs";
import {verifiedCandidates,planSharedRevision} from "../lib/published-national-snapshot.mjs";
import {readPriorRelease} from "../lib/insights-shared-snapshot.mjs";
import {runMonthlyDraft} from "../lib/insights-monthly-runner.mjs";
const [source,manifestFile,dir,previousDir,...extra]=process.argv.slice(2);
if(!source||!manifestFile||!dir||extra.length)throw Error("Usage: node scripts/run-shared-national-revision.mjs PRIVATE_RECEIPTS.json NEW_MANIFEST.json PRIVATE_DRAFT_DIR [PREVIOUS_RELEASE_DIR]");
const read=async f=>JSON.parse(await fs.readFile(await privateDraftPath(f),"utf8"));
const previous=previousDir?(await readPriorRelease(previousDir)).bundle:null;
const plan=planSharedRevision(previous,verifiedCandidates(await read(source)),await read(manifestFile));
const output=await privateDraftPath(dir);
await fs.mkdir(output,{mode:0o700});
const drafts={};
for(const month of plan.draftMonths){
 const target=path.join(output,month);
 const receipt=await runMonthlyDraft({month,dir:target,sharedCandidate:plan.entries});
 drafts[month]={file:path.join(target,"edition.json"),sha256:receipt.editionSha256,status:receipt.status};
}
const ready=Object.values(drafts).every(d=>d.status==="ready-for-review");
await fs.writeFile(path.join(output,"revision.json"),JSON.stringify({changedMonths:plan.changedMonths,draftMonths:plan.draftMonths,drafts,status:!plan.draftMonths.length?"unchanged":ready?"ready-for-review":"held-for-review",publishable:false})+"\n",{mode:0o600,flag:"wx"});
console.log(JSON.stringify({changedMonths:plan.changedMonths,draftMonths:plan.draftMonths,readyForReview:ready,publishable:false}));
if(!ready)process.exitCode=3;
