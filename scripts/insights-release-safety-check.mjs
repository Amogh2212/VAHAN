import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {privateDraftPath,INSIGHTS_TEMPLATE} from "../lib/insights-draft-paths.mjs";
const publicRoot=path.resolve("public"),template=await fs.readFile(INSIGHTS_TEMPLATE,"utf8");
const page=await fs.readFile(path.join(publicRoot,"insights.html"),"utf8");
// Approved public article is immutable until a new reviewed release.
assert.equal(createHash("sha256").update(page).digest("hex"),"0ae1ad944b82b5fdc691f4fde083b36dce3f796f75551529d154926f08547fc3");
const october=await fs.readFile(path.join(publicRoot,"insights-2026-10.html"),"utf8");
assert.equal(createHash("sha256").update(october).digest("hex"),"efcf3ec2213162c57d4914e3474672fb90ffc69a8858795add7f1ea82c540461");
assert.match(october,/Oct 2026 · Verified edition/);assert.match(october,/32,16,119/);assert.match(october,/3,59,227/);assert.match(october,/13\.93% above the actual October 2026 registration total/);
assert.doesNotMatch(october,/FADA|SIMULATED DATA|Draft only|VAHAN data draft|not been published yet/);
const manifest=JSON.parse(await fs.readFile(path.join(publicRoot,"insights-editions.json"),"utf8"));
assert.deepEqual(manifest,{version:1,latest:"2026-11",editions:[{month:"2026-10",path:"/insights-2026-10.html",status:"published"},{month:"2026-11",path:"/insights.html",status:"published"}]});
assert.match(page,/Nov 2026 · Verified edition/);
assert.match(page,/National data last verified:/);assert.match(october,/National data last verified:/);assert.match(page,/Groq selected validated wording for 8 sections/);assert.match(october,/Groq selected validated wording for 8 sections/);
assert.match(page,/42,06,971/);assert.match(page,/3,48,333/);assert.match(page,/80\.78% of the current market but accounted for 94\.01%/);assert.match(page,/37\.14% below the actual November 2026 registration total/);
assert.match(page,/separate saved snapshot of 42,06,971/);assert.match(page,/selected candidate list, not a definitive nationwide ranking/);
assert.doesNotMatch(page,/FADA|41\.72L|Synthetic maker|SIMULATED DATA|Draft only|VAHAN data draft|not been published yet/);
assert.match(await fs.readFile(path.join(publicRoot,"system.js"),"utf8"),/SHOW_INSIGHTS_NAV = true/);

assert.doesNotMatch(template,/FADA|41\.72L|42,06,820|42,06,971|42,05,593|<article class="hero"/);
for(const f of ["insights-generated.html","insights.js"])await assert.rejects(fs.access(path.join(publicRoot,f)),/ENOENT/);
for(const dest of [path.join(publicRoot,"unsafe.html"),INSIGHTS_TEMPLATE,path.resolve(".git","unsafe.json")])
 await assert.rejects(privateDraftPath(dest),/outside public/);
const temp=await fs.mkdtemp(path.join(os.tmpdir(),"insights-release-check-"));
try{
 const safe=path.join(temp,"draft.html");assert.equal(await privateDraftPath(safe),safe);
 if(process.platform!=="win32"){const link=path.join(temp,"public-link");await fs.symlink(publicRoot,link,"dir");await assert.rejects(privateDraftPath(path.join(link,"unsafe.html")),/outside public/);const dangling=path.join(temp,"dangling");await fs.symlink(path.join(publicRoot,"not-created.html"),dangling);await assert.rejects(privateDraftPath(dangling),/symlink/);}
 const call=spawnSync(process.execPath,["scripts/generate-monthly-insights.mjs","2026-11","--render",path.join(publicRoot,"unsafe.html")],{encoding:"utf8"});
 assert.equal(call.status,1);assert.match(call.stderr,/outside public/);
 const evidenceCall=spawnSync(process.execPath,["scripts/generate-monthly-insights.mjs","2026-11","--official-direct","--evidence-out",publicRoot],{encoding:"utf8"});
 assert.equal(evidenceCall.status,1);assert.match(evidenceCall.stderr,/outside public/);
 const renderCall=spawnSync(process.execPath,["scripts/render-insights-edition.mjs","unavailable-fixture.json",path.join(publicRoot,"unsafe.html")],{encoding:"utf8"});
 assert.notEqual(renderCall.status,0);assert.match(renderCall.stderr,/outside public/);
 await assert.rejects(fs.access(path.join(publicRoot,"unsafe.html")),/ENOENT/);
}finally{await fs.rm(temp,{recursive:true,force:true});}
console.log("Release safety: exact approved public article, no public prototype or old draft, private-only draft outputs, and no collection for rejected paths.");

