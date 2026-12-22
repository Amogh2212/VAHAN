import {collectSaved,buildEdition,writeNarrative} from "../lib/monthly-insights-pilot.mjs";
const month=process.argv[2];
if(!month || process.argv.length!==3){
  console.error("Usage: node scripts/generate-monthly-insights.mjs YYYY-MM");
  process.exitCode=2;
}else{
  try{
    const snapshot=await collectSaved(month);
    const draft=await writeNarrative(buildEdition(snapshot));
    console.log(JSON.stringify(draft,null,2));
  }catch(error){
    console.error(error.message);process.exitCode=1;
  }
}
