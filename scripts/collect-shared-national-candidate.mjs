// Explicit private collection. No production writes or deploy.
import fs from "node:fs/promises";
import {collectNationalEvidence} from "../lib/national-consistency.mjs";
import {verifiedCandidate} from "../lib/published-national-snapshot.mjs";
import {privateDraftPath} from "../lib/insights-draft-paths.mjs";
const [file,...periods]=process.argv.slice(2);
if(!file||!periods.length)throw Error("Usage: node scripts/collect-shared-national-candidate.mjs PRIVATE_RECEIPT.json YYYY-MM ...");
const target=await privateDraftPath(file);
try{await fs.access(target);throw Error("Receipt already exists; choose a new path");}catch(e){if(e.code!=="ENOENT")throw e;}
const raw=await collectNationalEvidence(periods,{includeStateComponents:true});
const entries=verifiedCandidate(raw);
await fs.writeFile(target,JSON.stringify(raw)+"\n",{mode:0o600,flag:"wx"});
console.log(JSON.stringify(entries.map(e=>({month:e.month,rows:e.rows.length,verifiedAt:e.verifiedAt}))));
