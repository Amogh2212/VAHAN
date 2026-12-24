import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {collectSaved,buildEdition,writeNarrative} from "../lib/monthly-insights-pilot.mjs";
import {collectCategories,GROUPS} from "../lib/insights-category-collector.mjs";
import {applyOfficialGroups} from "../lib/insights-group-integration.mjs";
import {attachManufacturerEvidence,verifyHistoricalPairs} from "../lib/insights-supplemental-collector.mjs";
import {collectDirectOfficial,collectDirectMakers,buildDirectEdition} from "../lib/insights-official-direct.mjs";
import {renderInsights} from "../lib/render-insights-edition.mjs";
const [month,...args]=process.argv.slice(2);
const flags=new Set(),files={};
let valid=Boolean(month);
for(let i=0;i<args.length;i++){
 const a=args[i];if(flags.has(a)){valid=false;break;}flags.add(a);
 if(["--render","--maker-evidence","--historical-evidence","--direct-evidence","--direct-maker-evidence","--evidence-out"].includes(a)){const value=args[++i];if(!value||value.startsWith("--")){valid=false;break;}files[a]=value;}
 else if(!["--official-groups","--all-fuels","--official-direct","--collect-makers"].includes(a)){valid=false;break;}
}
const withGroups=flags.has("--official-groups"),allFuels=flags.has("--all-fuels"),direct=flags.has("--official-direct")||Boolean(files["--direct-evidence"]),collectMakers=flags.has("--collect-makers");
if(!valid||(allFuels&&!withGroups&&!direct)||(collectMakers&&!direct)||(direct&&withGroups)||(files["--direct-maker-evidence"]&&!direct)||(direct&&(files["--historical-evidence"]||files["--maker-evidence"]))||(collectMakers&&files["--direct-maker-evidence"])||(files["--evidence-out"]&&!direct)){
 console.error("Usage: node scripts/generate-monthly-insights.mjs YYYY-MM [--official-groups [--all-fuels]] [--official-direct [--all-fuels] [--collect-makers] | --direct-evidence FILE [--direct-maker-evidence FILE]] [--evidence-out DIR] [--maker-evidence FILE] [--historical-evidence FILE] [--render FILE]");
 process.exitCode=2;
}else try{
 const snapshot=await collectSaved(month);
 let edition=buildEdition(snapshot);
 if(direct){
  const official=files["--direct-evidence"]?JSON.parse(await fs.readFile(files["--direct-evidence"],"utf8")):await collectDirectOfficial(month,{allFuels});
  let makers=null;if(files["--direct-maker-evidence"])makers=JSON.parse(await fs.readFile(files["--direct-maker-evidence"],"utf8"));else if(collectMakers)try{makers=await collectDirectMakers(month)}catch(error){console.error("Maker evidence withheld: "+error.message);}
  edition=buildDirectEdition(edition,official,makers);
  if(files["--evidence-out"]){
   const dir=path.resolve(files["--evidence-out"]);await fs.mkdir(dir,{recursive:true,mode:0o700});
   await fs.writeFile(path.join(dir,"official-"+month+".json"),JSON.stringify(official,null,2),{mode:0o600,flag:"wx"});
   if(makers)await fs.writeFile(path.join(dir,"makers-"+month+".json"),JSON.stringify(makers,null,2),{mode:0o600,flag:"wx"});
  }
 }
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
