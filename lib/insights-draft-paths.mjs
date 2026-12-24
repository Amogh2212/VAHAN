import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
const repository=fileURLToPath(new URL("../",import.meta.url));
export const INSIGHTS_TEMPLATE=fileURLToPath(new URL("../templates/insights-layout.html",import.meta.url));
const roots=["public","templates",".git"].map(n=>path.resolve(repository,n));
const inside=(root,target)=>{const rel=path.relative(root,target);return rel===""||(!rel.startsWith(".."+path.sep)&&rel!==".."&&!path.isAbsolute(rel));};
async function resolveExistingParent(target){
 try{return await fs.realpath(target)}catch(e){if(e.code!=="ENOENT")throw e;const item=await fs.lstat(target).catch(error=>{if(error.code==="ENOENT")return null;throw error});if(item?.isSymbolicLink())throw Error("Dangling draft output symlink is not allowed.");const parent=path.dirname(target);if(parent===target)throw e;return path.join(await resolveExistingParent(parent),path.basename(target))}
}
/** Drafts and evidence may never be emitted inside a served or reference directory. */
export async function privateDraftPath(output){
 const target=path.resolve(output),actual=await resolveExistingParent(target);
 for(const root of roots){const canonical=await resolveExistingParent(root);if(inside(root,target)||inside(canonical,actual))throw Error("Draft output must be outside public, templates, and .git directories.");}
 return target;
}
