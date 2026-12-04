import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { fetchPuneOemMonthlyPilot } from "../lib/rto-oem-monthly-pilot.mjs";

try {
  const { values } = parseArgs({ options: { date: { type: "string" }, candidate: { type: "string", multiple: true }, "daily-evidence": { type: "string" }, help: { type: "boolean" } } });
  if (values.help) {
    console.log('Usage: node scripts/pilot-rto-oem-monthly.mjs [--date YYYY-MM-DD] [--candidate "Exact Maker" ...] [--daily-evidence FILE]');
    console.log("Read-only Pune MH12 EV 2W pilot. Prints evidence JSON; does not write a database or activate a shortlist.");
  } else {
    let nextRequestAt = 0;
    const beforeRequest = () => {
      const now = Date.now();
      const slot = Math.max(now, nextRequestAt);
      nextRequestAt = slot + 1200;
      return delay(slot - now);
    };
    const savedDaily = values["daily-evidence"] ? JSON.parse(await readFile(values["daily-evidence"], "utf8")) : null;
    const result = await fetchPuneOemMonthlyPilot({ date: values.date, beforeRequest, candidateNames: values.candidate, savedDaily });
    console.log(JSON.stringify(result, null, 2));
    if (result.shortlist.method !== "two_month_points") process.exitCode = 2;
  }
} catch (error) {
  console.error(`Pilot unavailable; keep the existing 2025 shortlist. ${error.message}`);
  process.exitCode = 1;
}
