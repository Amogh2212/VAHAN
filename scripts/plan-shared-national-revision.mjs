// Read-only private revision planning; no data collection or publication.
import fs from "node:fs/promises";
import {readPriorRelease} from "../lib/insights-shared-snapshot.mjs";
import {privateDraftPath} from "../lib/insights-draft-paths.mjs";
import {verifiedCandidates,planSharedRevision} from "../lib/published-national-snapshot.mjs";
const [receipt,manifestFile,previousDir,...rest]=process.argv.slice(2);
if(!receipt||!manifestFile||rest.length)throw Error("Usage: node scripts/plan-shared-national-revision.mjs PRIVATE_RECEIPTS.json NEW_MANIFEST.json [PREVIOUS_RELEASE_DIR]");
const read=async f=>JSON.parse(await fs.readFile(await privateDraftPath(f),"utf8"));
const manifest=await read(manifestFile);
const previous=previousDir?(await readPriorRelease(previousDir)).bundle:null;
const plan=planSharedRevision(previous,verifiedCandidates(await read(receipt)),manifest);
console.log(JSON.stringify({changedMonths:plan.changedMonths,draftMonths:plan.draftMonths,publishable:false}));
