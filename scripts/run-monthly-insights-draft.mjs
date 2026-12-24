import {runMonthlyDraft,lastClosedMonth} from "../lib/insights-monthly-runner.mjs";
const [dir,...args]=process.argv.slice(2);
let month=lastClosedMonth(),resume=false;
for(let i=0;i<args.length;i++){if(args[i]==="--month"&&args[i+1])month=args[++i];else if(args[i]==="--resume"&&!resume)resume=true;else throw Error("Usage: node scripts/run-monthly-insights-draft.mjs PRIVATE_DIRECTORY [--month YYYY-MM] [--resume]");}
try{const receipt=await runMonthlyDraft({dir,month,resume});console.log(JSON.stringify(receipt,null,2));if(receipt.status!=="ready-for-review")process.exitCode=3;}catch(e){console.error("No completed draft receipt: "+e.message);process.exitCode=1;}
