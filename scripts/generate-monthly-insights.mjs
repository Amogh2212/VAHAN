import {collectSaved,buildEdition,writeNarrative} from "../lib/monthly-insights-pilot.mjs";
import {collectCategories,GROUPS} from "../lib/insights-category-collector.mjs";
import {applyOfficialGroups} from "../lib/insights-group-integration.mjs";
const [month,...flags]=process.argv.slice(2);
const withGroups=flags.includes("--official-groups");
const allFuels=flags.includes("--all-fuels");
if(!month || flags.some(f=>!["--official-groups","--all-fuels"].includes(f)) || (allFuels&&!withGroups)){
  console.error("Usage: node scripts/generate-monthly-insights.mjs YYYY-MM [--official-groups [--all-fuels]]");
  process.exitCode=2;
}else{
  try{
    const snapshot=await collectSaved(month);
    let edition=buildEdition(snapshot);
    if(withGroups)try{
      edition=applyOfficialGroups(edition,await collectCategories(month,{fuelGroups:allFuels?GROUPS:[]}));
    }catch(error){
      edition={...edition,groupCollection:{status:"unavailable",reason:error.message}};
    }
    const draft=await writeNarrative(edition);
    console.log(JSON.stringify(draft,null,2));
  }catch(error){
    console.error(error.message);process.exitCode=1;
  }
}
