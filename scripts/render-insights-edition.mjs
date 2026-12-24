import fs from "node:fs/promises";
import {privateDraftPath,INSIGHTS_TEMPLATE} from "../lib/insights-draft-paths.mjs";
import {renderInsights} from "../lib/render-insights-edition.mjs";
const [input,out,...flags]=process.argv.slice(2);
if(!input||!out||flags.some(x=>x!=="--simulation")){console.error("Usage: node scripts/render-insights-edition.mjs INPUT.json OUTPUT.html [--simulation]");process.exitCode=2;}else{
 const target=await privateDraftPath(out);
 const template=await fs.readFile(INSIGHTS_TEMPLATE,"utf8");
 const edition=JSON.parse(await fs.readFile(input,"utf8"));

 await fs.writeFile(target,renderInsights(template,edition,{simulation:flags.includes("--simulation")}),{mode:0o600});
 console.log("Draft rendered locally. Keep output private; no publication.");
}
