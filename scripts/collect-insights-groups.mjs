import {collectCategories,GROUPS} from "../lib/insights-category-collector.mjs";
// Explicit opt-in for expensive detailed fuel queries, one group at a time.
// By default, fetch totals and battery EV evidence for the eleven official groups.
const [period,...args]=process.argv.slice(2);
const fuelGroups=args[0]==="--all-fuels"?GROUPS:args[0]==="--fuel-group"?args.slice(1):[];
if(!period || (args.length&&!fuelGroups.length) || (args[0]==="--all-fuels"&&args.length!==1)){
 console.error('Usage: node scripts/collect-insights-groups.mjs YYYY-MM [--fuel-group "Two Wheeler" | --all-fuels]');
 process.exitCode=2;
}else{
 try{console.log(JSON.stringify(await collectCategories(period,{fuelGroups}),null,2));}
 catch(error){console.error("Group collection withheld: "+error.message);process.exitCode=1;}
}
