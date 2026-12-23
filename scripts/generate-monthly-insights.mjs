import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {collectSaved,buildEdition,writeNarrative} from "../lib/monthly-insights-pilot.mjs";
import {collectCategories,GROUPS} from "../lib/insights-category-collector.mjs";
import {applyOfficialGroups} from "../lib/insights-group-integration.mjs";
import {attachManufacturerEvidence,verifyHistoricalPairs} from "../lib/insights-supplemental-collector.mjs";
import {renderInsights} from "../lib/render-insights-edition.mjs";
const [month,...args]=process.argv.slice(2);
const flags=new Set(),files={};
let valid=Boolean(month);
for(let i=0;i<args.length;i++){
 const a=args[i];if(flags.has(a)){valid=false;break;}flags.add(a);
 if(["--render","--maker-evidence","--historical-evidence"].includes(a)){const value=args[++i];if(!value||value.startsWith("--")){valid=false;break;}files[a]=value;}
 else if(!["--official-groups","--all-fuels"].includes(a)){valid=false;break;}
}
const withGroups=flags.has("--official-groups"),allFuels=flags.has("--all-fuels");
if(!valid||(allFuels&&!withGroups)){
 console.error("Usage: node scripts/generate-monthly-insights.mjs YYYY-MM [--official-groups [--all-fuels]] [--maker-evidence FILE] [--historical-evidence FILE] [--render FILE]");
 process.exitCode=2;
}else try{
 const snapshot=await collectSaved(month);
 let edition=buildEdition(snapshot);
 if(withGroups)try{edition=applyOfficialGroups(edition,await collectCategories(month,{fuelGroups:allFuels?GROUPS:[]}));}
 catch(error){edition={...edition,groupCollection:{status:"unavailable",reason:error.message}};}
 if(files["--maker-evidence"])edition=attachManufacturerEvidence(edition,JSON.parse(await fs.readFile(files["--maker-evidence"],"utf8")));
 if(files["--historical-evidence"]){
  const pairs=verifyHistoricalPairs(edition,JSON.parse(await fs.readFile(files["--historical-evidence"],"utf8")));
  if(!pairs)edition={...edition,outlook:null,facts:edition.facts.filter(f=>f.section!=="outlook"),blockers:[...edition.blockers,"Official historical evidence did not match the saved edition"]};
 }
 const draft=await writeNarrative(edition);
 if(files["--render"]){
  const reference=fileURLToPath(new URL("../public/insights.html",import.meta.url)),output=path.resolve(files["--render"]);
  if(output===path.resolve(reference))throw Error("Do not overwrite approved static reference");
  await fs.writeFile(output,renderInsights(await fs.readFile(reference,"utf8"),draft),{mode:0o600});
 }
 console.log(JSON.stringify(draft,null,2));
}catch(error){console.error(error.message);process.exitCode=1;}
