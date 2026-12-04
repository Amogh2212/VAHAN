import { parseArgs } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { closePool, query } from "../lib/db.mjs";
import { closedRegistrationMonth, fetchClosedRtoMonth } from "../lib/rto-monthly-registrations.mjs";
import { reconcileRtoRegistrationPeriods } from "../lib/rto-reports.mjs";

try {
  const { values } = parseArgs({ options: {
    month: { type: "string" }, state: { type: "string" }, rto: { type: "string" },
    save: { type: "boolean" }, help: { type: "boolean" },
  } });
  if (values.help) {
    console.log('Usage: node scripts/fetch-rto-closed-month.mjs --month YYYY-MM --state "State" --rto "Exact RTO label" [--save]');
    console.log("Read-only by default. --save requires DATABASE_URL and the branch schema; use a test database for the pilot.");
  } else {
    const result = await fetchClosedRtoMonth({ ...values, beforeRequest: () => delay(1200) });
    if (!result.totals) process.exitCode = 1;
    if (values.save && result.totals) {
      const { state, rto, month, scopes, totals } = result;
      const firstDay = month + "-01";
      const end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10);
      const observedAt = scopes.map((scope) => scope.observedAt).sort().at(-1);
      await query(`insert into rto_closed_month_registrations (target_month, state, rto, ev, ice, evidence, observed_at)
        values ($1::date, $2, $3, $4, $5, $6::jsonb, $7::timestamptz)
        on conflict (target_month, state, rto) do update
        set ev = excluded.ev, ice = excluded.ice, evidence = excluded.evidence, observed_at = excluded.observed_at
        where rto_closed_month_registrations.observed_at < excluded.observed_at`,
      [firstDay, state, rto, totals.ev, totals.ice, JSON.stringify(scopes), observedAt]);
      result.reports = await reconcileRtoRegistrationPeriods({ monthlyOnly: end });
      const followingEnd = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) + 1, 0)).toISOString().slice(0, 10);
      if (closedRegistrationMonth(followingEnd.slice(0, 7))) {
        result.reports.push(...await reconcileRtoRegistrationPeriods({ monthlyOnly: followingEnd }));
      }
    }
    console.log(JSON.stringify(result, null, 2));
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await closePool();
}
