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
assert.equal(createHash("sha256").update(page).digest("hex"),"4a388f9c681570a09e96e5e3fc2b883034d017925c09a9c033262f5fe664b427");
assert.match(page,/Nov 2026 · Verified edition/);
assert.match(page,/42,05,593/);assert.match(page,/3,48,129/);
assert.match(page,/42,04,616/);assert.match(page,/selected candidate list, not a definitive nationwide ranking/);
assert.doesNotMatch(page,/FADA|41\.72L|Synthetic maker|SIMULATED DATA|Draft only|VAHAN data draft|not been published yet/);
assert.match(await fs.readFile(path.join(publicRoot,"system.js"),"utf8"),/SHOW_INSIGHTS_NAV = true/);

assert.doesNotMatch(template,/FADA|41\.72L|42,05,593|<article class="hero"/);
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
