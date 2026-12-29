import fs from "node:fs/promises";
import { collectNationalEvidence,reconcileNationalEvidence } from "../lib/national-consistency.mjs";
const [output,...periods]=process.argv.slice(2);
if(!output||!periods.length)throw Error("Usage: node scripts/rehearse-national-consistency.mjs OUTPUT.json YYYY-MM [YYYY-MM ...]");
const evidence=await collectNationalEvidence(periods);
const result=reconcileNationalEvidence(evidence);
await fs.writeFile(output,JSON.stringify({evidence,result},null,2),{flag:"wx"});
console.log(JSON.stringify(result,null,2));
if(!result.eligible)process.exitCode=2;
