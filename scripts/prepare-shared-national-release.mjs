// Owner-approved candidate packaging, not a publisher. No source scrape or DB write.
import fs from "node:fs/promises";
import path from "node:path";
import {createHash} from "node:crypto";
import {privateDraftPath,INSIGHTS_TEMPLATE} from "../lib/insights-draft-paths.mjs";
import {verifiedCandidates,createPublishedBundle,validatePublishedBundle,planSharedRevision} from "../lib/published-national-snapshot.mjs";
import {verifyReviewedSharedEdition,readPriorRelease} from "../lib/insights-shared-snapshot.mjs";
import {reviewGate} from "../lib/insights-monthly-runner.mjs";
import {renderInsights} from "../lib/render-insights-edition.mjs";
const [source,manifestPath,reviewPath,output,approval,...extra]=process.argv.slice(2);
if(!source||!manifestPath||!reviewPath||!output||approval!=="--owner-approved-release-candidate"||extra.length>1)throw Error("Usage: node scripts/prepare-shared-national-release.mjs PRIVATE_RECEIPT.json MANIFEST.json REVIEWED_DRAFT_HASHES.json PRIVATE_OUTPUT_DIRECTORY --owner-approved-release-candidate [PREVIOUS_RELEASE_DIRECTORY]");
const read=async f=>JSON.parse(await fs.readFile(await privateDraftPath(f),"utf8"));
const verified=verifiedCandidates(await read(source)),manifest=await read(manifestPath),reviews=await read(reviewPath);
const previous=extra[0]?await readPriorRelease(extra[0]):null;
 const prior=previous?.bundle,priorManifest=previous?.manifest,priorHtml=previous?.html;
 const plan=planSharedRevision(prior,verified,manifest),entries=plan.entries;
const published=manifest.editions.filter(e=>e.status==="published"),html=new Map(),template=await fs.readFile(INSIGHTS_TEMPLATE,"utf8");
const hash=s=>createHash("sha256").update(s).digest("hex");
for(const p of published){
 if(!/^20\d\d-(0[1-9]|1[0-2])$/.test(p.month))throw Error("Invalid edition");
 if(prior&&!plan.draftMonths.includes(p.month)){
  const old=priorManifest.editions.find(e=>e.month===p.month&&e.status==="published");if(!old)throw Error("No prior reviewed report");
  html.set(p.path,priorHtml.get(old.path));
  p.snapshotId=prior.editions.find(e=>e.month===p.month).id;
  continue;
 }
 const review=reviews[p.month];
 if(!review||!review.file||!/^[a-f0-9]{64}$/.test(review.sha256))throw Error("Missing reviewed draft hash for "+p.month);
 const data=await fs.readFile(await privateDraftPath(review.file));
 if(hash(data)!==review.sha256)throw Error("Reviewed draft hash changed");
 const edition=JSON.parse(data);
 if(edition.month!==p.month||reviewGate(edition).status!=="ready-for-review")throw Error("Draft not ready: "+p.month);
 verifyReviewedSharedEdition(edition,entries);
 html.set(p.path,renderInsights(template,edition,{release:true}));
}
for(const p of published)if(plan.draftMonths.includes(p.month))delete p.snapshotId;
const bundle=createPublishedBundle(entries.filter(e=>published.some(p=>p.month===e.month)),manifest,p=>html.get(p));
for(const e of published)e.snapshotId=bundle.editions.find(x=>x.month===e.month).id;
validatePublishedBundle(bundle,manifest,p=>html.get(p));
const dir=await privateDraftPath(output);
await fs.mkdir(dir,{mode:0o700});
for(const [p,body] of html)await fs.writeFile(path.join(dir,path.basename(p)),body,{mode:0o600,flag:"wx"});
await fs.writeFile(path.join(dir,"insights-editions.json"),JSON.stringify(manifest)+"\n",{mode:0o600,flag:"wx"});
await fs.writeFile(path.join(dir,"published-national-snapshots.json"),JSON.stringify(bundle)+"\n",{mode:0o600,flag:"wx"});
console.log("Verified release candidate packaged privately. Review the complete bundle and install all files in one approved PR. No publication performed.");
