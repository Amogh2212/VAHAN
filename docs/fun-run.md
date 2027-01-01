# VAHAN experimental fun run
This branch is a prototype, not a production deployment. No live collection is needed for the local preview or these tests.

## Experiment 1: guided questions
The Overview's collapsed **Build a question** helper creates one editable question for the existing Search box. It covers the national scope and all 36 state/UT names, common vehicle and fuel filters, plus single-month or multi-month ranges. It defaults to the three latest closed months in India time. It never submits a query on its own. Existing advanced filters and natural-language query behavior remain available.

## Experiment 2: explicit country scope
The parser recognizes explicit national location phrases (e.g., “across India”) rather than invoking AI for otherwise clear questions. Reject mixed state/RTO and national selections. Do not silently infer a national scope from an unrecognized city or maker. Explicit national Map queries clear stale geographic filters; implicit queries retain an existing Map scope. Ladakh and Lakshadweep have exact aliases.

## Experiment 3: explore a published edition
Two small links in the monthly brief open an editable Dashboard question for the exact edition month (all vehicles or battery EV). Both are scoped to India. No request is triggered on navigation; intentionally pressing Search is required. A publication is an earlier verification window, so new results may differ.

## Experiment 4: understandable RTO readiness
A compact coverage meter explains how many of the fixed 100 RTOs have complete source evidence for the latest snapshot. It distinguishes incomplete collection, complete collection with no verified Daily comparison, unknown counts and ready data. Prior-month/previous-day comparison rows are never used as current coverage. Existing report details, dates and rank controls remain unchanged.

## Checks
- `npm run check:fun-run:parser` validates all generated scopes, fuel/vehicle combinations and single-, same-year and cross-year date ranges. A mocked repair provider exercises a conflicting location.
- `npm run check:fun-run:browser` runs isolated fixture-based browser checks (requires the normal Playwright Chromium installation; optionally set `VAHAN_TEST_CHROMIUM` to an installed executable). It verifies no fetch when staging, one explicit Search, validation, keyboard focus and mobile widths.
- Existing query composition, fuzzy, routing and Map evidence checks should continue passing.
- Review screenshots and fixtures only; do not make claims about live data from a fixture.
