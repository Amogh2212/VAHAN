# Closed-month RTO report pilot

The fixed 100-RTO Monthly registration tab can show the official full-month total separately from verified Daily rows. It uses the same active-registration EV and ICE filters for 2W, 3W and 4W as Daily. It doesn't include other vehicle categories. A missing scope is not zero. The full-month figure comes from a fetch after the month closes in India, not from retrospectively assigning a snapshot to the last day. VAHAN does not provide an upstream refresh timestamp.

The fixed 100 list defaults to EV-share sorting on Daily, Weekly and Monthly registration reports. Switch to EV count or total if needed. Daily uses the verified single-day counts, never the month-to-date figures. Weekly requires all seven verified days. Incomplete figures and net negative fuel corrections stay unranked; a verified zero total has no meaningful EV percentage. The sort is not applied to archived stock reports. The export labels the source and collection time independently of daily coverage. The Monthly detail also shows what each vehicle category contributed to the EV change when both months have directly verified figures and matching filters.

Run a read-only source check (no database required):

```sh
node scripts/fetch-rto-closed-month.mjs --month 2026-11 --state Maharashtra --rto "PUNE - MH12( 25-JAN-2017 )"
```

For a local/test database with the branch schema and a saved fixed-cohort run for that month, configure `DATABASE_URL` and repeat with `--save`. The script only persists a complete six-scope result and rebuilds that fixed monthly batch and refreshes the next closed month if needed. It does not modify the Daily ledger or start a bulk collection. An existing monthly total from a full verified Daily rollup remains available when no direct monthly evidence is stored. If both exist but disagree, the official count is shown and the saved Daily figures remain unchanged with a warning.

Checks: `npm run check:rto-reports`; `node scripts/rto-reports-browser-check.mjs`; and `node scripts/rto-reports-integration-check.mjs` against a local Postgres database with branch schema.
