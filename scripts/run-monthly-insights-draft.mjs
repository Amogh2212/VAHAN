import fs from "node:fs/promises";
import {verifiedCandidates,planSharedRevision} from "../lib/published-national-snapshot.mjs";
import {privateDraftPath} from "../lib/insights-draft-paths.mjs";
import {readPriorRelease} from "../lib/insights-shared-snapshot.mjs";
import {runMonthlyDraft,lastClosedMonth} from "../lib/insights-monthly-runner.mjs";
const [dir,...args]=process.argv.slice(2);
let month=lastClosedMonth(),resume=false,evidencePath=null,previousDir=null,manifestPath=null;
for(let i=0;i<args.length;i++){if(args[i]==="--month"&&args[i+1])month=args[++i];else if(args[i]==="--shared-evidence"&&args[i+1])evidencePath=args[++i];else if(args[i]==="--previous-release"&&args[i+1])previousDir=args[++i];else if(args[i]==="--release-manifest"&&args[i+1])manifestPath=args[++i];else if(args[i]==="--resume"&&!resume)resume=true;else throw Error("Usage: node scripts/run-monthly-insights-draft.mjs PRIVATE_DIRECTORY [--month YYYY-MM] [--resume] [--shared-evidence PRIVATE_RECEIPT.json] [--previous-release DIR --release-manifest MANIFEST.json]");}
try{let sharedCandidate=evidencePath?verifiedCandidates(JSON.parse(await fs.readFile(await privateDraftPath(evidencePath),"utf8"))):null;
 if(previousDir||manifestPath){
  if(!previousDir||!manifestPath||!sharedCandidate)throw Error("Previous release and new manifest require shared evidence.");
  const {bundle}=await readPriorRelease(previousDir);
  const manifest=JSON.parse(await fs.readFile(await privateDraftPath(manifestPath),"utf8"));
  sharedCandidate=planSharedRevision(bundle,sharedCandidate,manifest).entries;
 }
 const receipt=await runMonthlyDraft({dir,month,resume,sharedCandidate});console.log(JSON.stringify(receipt,null,2));if(receipt.status!=="ready-for-review")process.exitCode=3;}catch(e){console.error("No completed draft receipt: "+e.message);process.exitCode=1;}
