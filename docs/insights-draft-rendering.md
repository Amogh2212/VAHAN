# Monthly Insights: draft workflow (branch only)

The approved structure is retained outside the served directory at `templates/insights-layout.html`. The old static prototype and generated draft are no longer public. The renderer reuses its structural styles and reconstructs **every data-bearing section** from the verified edition, never its static sample data. The output is a **draft**, not a publication.

- `npm run insights:generate -- YYYY-MM` reads saved state summaries only.
- `npm run insights:generate -- YYYY-MM --official-groups` opts into the direct public monthly group collector when the source is reachable. Add `--all-fuels` only when full detail is needed; it is much more expensive.
- `npm run insights:collect-supplemental -- YYYY-MM --history` reads historical pairs from the same direct source. The generator accepts `--historical-evidence FILE` to cross-check saved coverage and totals; it withholds conflicting scenarios.
- `npm run insights:collect-supplemental -- YYYY-MM --makers "Exact maker label" ...` reads explicit, catalog-verified candidates using the monthly maker endpoint. A national Top 6 is only shown if the unassigned total is smaller than the sixth maker, mathematically bounding every unmeasured maker. The stock Top5 endpoint cannot establish a monthly ranking. Candidate labels must not be aliases of the same official maker. Category breakdowns remain unavailable unless individual group counts reconcile. Use `--maker-evidence FILE` with the generator. National/prior saved total mismatch withholds the section.
- Add `--render PATH` to generate HTML alongside the draft JSON. Keep both files private, in an isolated preview directory with the same relative approved CSS/JS assets (system.css, system.js, insights-live.css, insights-live.js, insights-electric-groups.js, insights-growth-groups.js, assets). Do not overwrite the approved reference or commit private draft output. A separately approved rendered release is the only exception, as described below.
- `npm run insights:render -- INPUT.json OUTPUT.html` renders an existing private edition without any network requests. Add `--simulation` for synthetic preview only.
- Tests: `npm run check:monthly-insights`, `npm run check:insights-category-collector`, `npm run check:insights-render`, and `npm run check:insights-supplemental`. These use in-memory fixtures, not the live DB. `node scripts/insights-render-check.mjs --write-fixtures` writes clearly labeled synthetic HTMLs to a fresh private temporary directory for interactive inspection.

Current-month group EV figures are independent of prior-year evidence. Optional individual fuel detail failures do not remove verified group charts. Missing monthly rows are not zero. Fuel definitions must match exactly before joining direct and saved snapshots. No automated schedules or publishing are enabled. Each edition requires verified evidence and browser acceptance.

## November 2026 release candidate

The owner approved preparing this particular November article for the public website on December 24, 2026. The served static page and navigation are prepared on the release branch; deployment still requires a merge. The article retains the verified figures, separate saved state snapshot, selected-maker caveat, official group overlap, and historical scenario warning. Raw evidence and credentials are not part of the release.

To reproduce the exact artifact from the separately retained reviewed edition:

```sh
node scripts/prepare-november-insights-release.mjs /private/reviewed-edition.json /private/november-release.html --owner-approved-november-2026
```

The command verifies the approved input hash and writes only to a new private output. The manually reviewed HTML is installed as `public/insights.html` in the release commit. Both regular draft commands still reject paths inside public, templates, or .git, including linked paths. The release safety check pins the exact public article hash, while the browser test checks the real static served page, navigation, chart interactions, source dates and mobile. No public data collection is triggered. Future editions must be reviewed separately.

Rollback: revert only the November release commit, which restores the unpublished landing and disables its navigation, then verify the deployment. Do not revert unrelated Insights generator changes or change production data.
