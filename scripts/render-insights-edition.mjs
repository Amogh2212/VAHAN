import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {renderInsights} from "../lib/render-insights-edition.mjs";
const [input,out,...flags]=process.argv.slice(2);
if(!input||!out||flags.some(x=>x!=="--simulation")){console.error("Usage: node scripts/render-insights-edition.mjs INPUT.json OUTPUT.html [--simulation]");process.exitCode=2;}else{
 const template=await fs.readFile(new URL("../public/insights.html",import.meta.url),"utf8");
 const edition=JSON.parse(await fs.readFile(input,"utf8"));
 if(path.resolve(out)===path.resolve(fileURLToPath(new URL("../public/insights.html",import.meta.url))))throw Error("Do not overwrite the approved static reference");
 await fs.writeFile(out,renderInsights(template,edition,{simulation:flags.includes("--simulation")}),{mode:0o600});
 console.log("Draft rendered locally. Keep output private; no publication.");
}
