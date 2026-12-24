# Monthly Insights generation pilot

The approved Insights interface remains unchanged for review. This separate command builds a draft from the same saved VAHAN evidence as Map. It uses only GET /api/map/summary (no refresh POST, scraper job, schema change or database write). The deployed endpoint may read either Neon or its existing CSV fallback; the draft records the source URL, read time and coverage, not an unverified database claim.

```sh
node scripts/monthly-insights-pilot-check.mjs
node --env-file=.env scripts/generate-monthly-insights.mjs 2026-11 > monthly-insights-november-draft.json
```

The environment file is optional if Groq is not needed: `node scripts/generate-monthly-insights.mjs 2026-11`. Run on a trusted workspace only. No secrets are written into the draft. The script emits JSON to stdout; do not serve or publish it automatically.

## Flow

1. Read the latest requested closed month, previous month, same month last year, and three historical seasonal pairs. Query the existing all-vehicle/2W/3W/light-4W saved scopes.
2. Verify the exact period, filter scope, 36 distinct state/UT identities, valid nonnegative counts, EV <= total and existing evidence completeness.
3. Only aggregate complete scopes. Compare matching periods; missing is never zero. Use saved state totals, not the FADA preview. Light four-wheelers are not necessarily passenger vehicles. Rankings are deterministic, with minimum bases for share and mover rankings.
4. Build exact facts and chart-ready records. The pilot asks Groq to order these facts for editorial flow (only existing IDs allowed), then renders verified sentence text from code. The rules fallback is identical in factual meaning. It is intentionally not unconstrained prose.
5. Produce a draft, coverage blockers and a missing-scope collection plan; automatically publishing it is disabled. A full fuel mix, six mutually exclusive category groups and a reconciled nationwide maker/category partition still require separately verified evidence. The historical scenarios are suppressed unless all three pairs are complete. Nothing here modifies ordinary Dashboard query behavior or the daily RTO collector.

## November pilot evidence

A read-only deployed Map audit returned 36/36 for November 2026 (4,204,616 registrations, 348,004 battery-EVs) and October 2026 (3,215,571 registrations, 359,145 battery-EVs), but 0/36 complete all-vehicle states for November 2025. The subsequent real generator run returned November 2W 35/36, 3W 0/36 and light 4W 1/36; October 2W 1/36, 3W 0/36 and light 4W 2/36. The November 2025 all-vehicle and historical pairs had 0/36 complete coverage. It calculated +30.76% month-on-month and 8.28% battery-EV share, then withheld incomplete sections. See [the captured draft](insights-pilot-november-2026.json). Native Node tests passed. The local test had no Groq key; its actual narrative used the deterministic fallback, while the Groq guard was exercised with mocked responses. No collection was triggered. This is not a full nationwide ready-to-publish edition. The next step is to fill and reconcile the specific required source contexts via the existing authorized scraper, then rerun and connect the generated section payloads to the approved Insights design. Only after coverage gates and integration checks pass should a recurring publication schedule be enabled.
