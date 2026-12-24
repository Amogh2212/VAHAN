# Monthly Insights: official-data draft
Run once after a calendar month closes. This is an isolated draft generator, not a publisher, DB writer, or scheduled job.

```sh
node scripts/generate-monthly-insights.mjs YYYY-MM --official-direct --all-fuels --collect-makers --evidence-out /private/new-evidence-dir --render /private/insights-draft.html > /private/edition.json
```

The output files belong outside the repository and are never committed by the generator. The rendered HTML uses the approved layout assets in `public/`; serve a copy with those assets for review. Use a fresh evidence directory for each run. The collector uses paced read-only monthly-table requests and caches yearly series. It compares the all-group union with national totals; individual categories can overlap, so growth bars are scoped changes, not additive contributions. The pie is enabled only when the top-four union proves mutual exclusivity. Fuel labels are mapped to exhaustive non-overlapping buckets, with exact-count reconciliation; a sparse row can become zero only when the entire partition leaves zero residual. State rankings remain a separately sourced saved snapshot. Historical seasonal scenarios use three matching prior years, not forecasts. Manufacturer candidates use the official exact names, independently checked monthly counts and a validated union; the six displayed names are *selected*, not the national top six unless the unmeasured remainder is strictly smaller than sixth place in both years. Detail pies use verified main category scopes plus the unassigned remainder. Unverified sections are withheld.

Rebuild from previously captured private evidence without another portal collection:
```sh
node scripts/generate-monthly-insights.mjs YYYY-MM --direct-evidence /private/official.json --direct-maker-evidence /private/makers.json --render /private/draft.html > /private/edition.json
```

The saved state summary remains a read-only request in replay mode. With `GROQ_API_KEY` supplied through the process environment (never committed), Groq orders verified fact IDs for each eligible section. The validated fact text comes only from the generator. Invalid, incomplete, or failed responses use deterministic ordering. There is no publication or production schedule. Review a complete closed-month edition and its evidence before enabling publishing.

**Release boundary:** the approved layout template is private to the repository (outside public/); no static prototype or outdated draft is served. Draft commands reject public paths. The manually approved November 2026 release is prepared separately from the generator. See [release workflow](insights-draft-rendering.md). Regular generation can never update the public page. New editions require explicit review and installation; automatic publishing remains disabled.
