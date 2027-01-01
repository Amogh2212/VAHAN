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

## Experiment 5: export comparison evidence
Download a CSV containing exact A/B filter scopes, the verified monthly totals, source and fetched time, and the period-total difference. Export is available only for complete/live results with reconciled monthly totals, no gaps or duplicate months, and no pending refresh. Editing or a failed query hides it. Formula-like text is escaped for spreadsheets; numeric negative changes remain numeric, and a zero baseline leaves percentage blank.

## Experiment 6: accessible state explorer
A compact View all 36 states & UTs dialog shows the current metric, complete registration counts, EV counts and coverage. Search or sort without triggering collection; unavailable values are dashes, confirmed zero is distinct. Select a row to jump to its saved detail. A responsive table keeps the state label visible while scrolling on small screens. The map itself has a single keyboard tab stop: arrows, Home and End navigate the state labels, Enter/Space selects or resets, and focus shows the same value preview as hover.

## Experiment 7: Map to exact Dashboard filter drafts
Open Dashboard filters from a selected state or RTO. An all-fuel Map scope carries explicit dates, state/RTO and compatible exact category/class/norm labels, instead of constructing an unsupported EV-share text query or duplicating dates. Dashboard opens a prefilled scope editor; only Apply submits. Invalid or fuel-specific/incompatible scopes are held, never silently broadened. Reopening a saved scope preserves its state label even if the catalog does not list it. The private Map fixture can reproduce captured state registration totals on Apply.

## Experiment 8: share an exact comparison setup
Copy a short structured setup link from a completed comparison. The link contains only filter scopes, not registration values, source rows or query text. Opening it stages both sides and requires Compare; swapping also stages without querying. Invalid/duplicate parameters are blocked. A clipboard fallback selects a read-only URL. Local preview links only work while its own server runs.

## Private review server
Run `npm run preview:fun-run` from the branch or `node scripts/run-fun-run-preview.mjs` in a standalone review bundle. It binds localhost only, labels all pages, blocks external script/data connections with CSP, and does not contact VAHAN/Neon/Render/Groq. Four exact October/November country queries reproduce Dec 29 published aggregates, not new fetches; Noida and Maharashtra comparison examples use existing explicitly labelled fixtures. Other queries are rejected rather than returning unrelated figures. An optional minimal Map derivative, generated from an explicitly verified archive hash, reproduces October/November state aggregates from the December 31 capture (a different observation window to the December 29 published report). No raw receipt or RTO details are bundled; unsupported scope/refresh requests are held. January RTO readiness uses the recorded 2/100 coverage example without inventing individual data.

## Checks
- `npm run check:fun-run:parser` validates all generated scopes, fuel/vehicle combinations and single-, same-year and cross-year date ranges. A mocked repair provider exercises a conflicting location.
- `npm run check:fun-run:browser` runs isolated fixture-based browser checks (requires the normal Playwright Chromium installation; optionally set `VAHAN_TEST_CHROMIUM` to an installed executable). It verifies no fetch when staging, one explicit Search, validation, keyboard focus and mobile widths.
- Existing query composition, fuzzy, routing and Map evidence checks should continue passing.
- Review screenshots and fixtures only; do not make claims about live data from a fixture.

## Experiment 9: print a monthly article
Print / Save PDF uses the browser's built-in print dialog. A print stylesheet removes interactive navigation, disables chart animation, expands evidence and sources, and displays current-edition bars (rather than an arbitrary focused or historical chart). The article retains its published scope, values and source notes. Existing on-screen selections are restored after printing. The October and November editions are exercised by browser tests.

## Experiment 10: stronger Dashboard export evidence
Dashboard CSV and printable reports now include the oldest observed fetch timestamp and refresh status; CSV also records the number of months in the answer. Missing summary fields remain blank rather than becoming zero. Formula-like CSV text is neutralized, while actual numeric values, including zero and negative numbers, stay numeric. Existing result scope, rows, and totals are preserved. Browser tests download the CSV, open the printable report, exercise text escaping and missing versus zero, and confirm the Noida result regression remains fixed.

## Experiment 11: explain cross-page data consistency
A link in Insights Sources and methodology opens a compact Data Confidence page. Explicitly checking saved data calls the same strict validation core as the existing scheduled checker: exact national and battery-EV scope, complete 36-state Map evidence, exact published figures and an unchanged deployment/edition manifest. It differentiates matches, differing observation windows, overlapping-window mismatches and missing evidence. No request is sent on page entry, and the check uses GET only; it never triggers a scrape, writes a record or publishes a report. The private review instead compares the verified captured Dec 31 Map aggregates with the Dec 28/29 published snapshots, withholding an independent Dashboard/Compare claim. The scheduled monitor's cadence and comparison logic are unchanged.

## Experiment 12: responsive interaction regression
The mobile audit found a real overflow when expanding the long exact fuel-label mapping in Sources and methodology: both reports grew to roughly 690 pixels on 320–390 pixel displays. The source grid now wraps without losing text. The audit checks ten pages at 320/360/390/760/1280 and interactive chart, source, archive, compare, filter and Map dialog states at 320–760. No blanket overflow hiding is used. The optional captured Map data makes the Map interaction checks use the private real snapshot.

## Experiment 13: explore state rankings in Insights
Each published state rank now opens a small context card with its exact published metric and, where present, the comparison/count note. Links stage state-specific all-vehicle or battery-electric questions; Biggest Movers also stages a previous-month versus report-month comparison using exact scopes. No collection starts until Search or Compare. The private review has only Oct/Nov captured state aggregates, so it can answer exact state-total and combined battery-EV examples without inventing individual fuel rows or results for unavailable months. The publication and newly opened query remain explicitly separate observations.

## Experiment 14: reusable local questions
A collapsed Saved questions shelf lets a visitor explicitly save up to 12 editable drafts from the Overview search box. It never records searches, results, account details or data automatically. Storage is local to the current browser origin; dates stay as written. Use reopens the exact text for review before Search, Remove deletes that saved draft, and a duplicate is not stored twice. Corrupt or inaccessible browser storage is handled honestly instead of overwriting it or falsely indicating success. Tests cover explicit save, reload, cross-tab changes, literal hostile markup, no automatic fetches, one deliberate Search, mobile reflow and unavailable storage.

## Private review guide
The standalone bundle now launches a local-only walkthrough with six direct, scope-safe paths into the actual preview. The Guide link is available in the offline banner, never in the production navigation. It distinguishes published national figures, Dec 31 captured state aggregates, and labelled Noida examples; individual RTO/fuel evidence and unsupported scopes remain unavailable. Its links stage questions and comparisons (no fetch until explicit Search/Compare), and the guide itself has a no-script content security policy. The actual application remains available from Open full preview.

## Experiment 15: keyboard and accessibility fixes
A local automated axe-core 4.10.3 audit across 32 desktop/mobile states surfaced low-contrast labels in the calendar archive, a nested complementary landmark in Overview, and an unlabelled private preview notice. Those were corrected, and the keyboard skip link now focuses the visible Overview query before a search (after a result it opens the next-query chat). The strict audit still reports intentional top-level keyboard skip links under the best-practice region rule; they are retained, not hidden. Automated checks are not a full WCAG certification. Run `VAHAN_AXE_PATH=/path/to/axe.min.js npm run check:fun-run:accessibility` with the optional captured Map fixture to repeat the 32-state scan.

## Experiment 16: observation dates at a glance
Dashboard and Compare now surface the oldest fetched observation next to the answer instead of requiring a source-detail expansion. All times use India Standard Time regardless of browser timezone. Map uses the same strict formatter for observation windows; invalid, missing, ambiguous or reversed timestamps are not presented as fresh. Exports preserve the original ISO timestamp in CSV and show explicit IST in the Dashboard printable report. No counts, collection rules or timestamps in storage are altered.

To exercise the actual standalone archive after extraction, use the optional workspace-only test `npm run check:fun-run:package -- /path/to/extracted-preview`. It starts the package with a clean environment, verifies the revision, opens the local guide and checks exact stored national and captured state results without production connectivity.

The longer existing Compare browser suite is also included in the branch's additional browser check. Its filter-sheet test now targets the actual filter dialog instead of assuming that it is the only dialog in the document; the existing 27 comparison workflows pass with the new share dialog and timestamp labels.

## Experiment 17: inspect incomplete RTO evidence
The latest fixed-cohort coverage meter opens a read-only readiness panel showing collection and Daily report gates, named incomplete offices (when the response actually provides them), source report count, expected OEM-row coverage and the six EV/non-EV vehicle scopes. A verified source scope can legitimately show zero; a missing or contradictory scope is shown as unavailable. If the response has fewer named blockers than its missing coverage count, the remaining names are explicitly unavailable and never invented. The private January 1 snapshot contains 2/100 and no named blocker evidence; synthetic unit/browser fixtures exercise named offices, explicit zero, OEM-only shortfalls and duplicate/invalid rows.

## Experiment 18: copy a reconciled registration answer
The Dashboard Export menu includes Copy answer summary for complete, reconciled exact periods with a known source observation time. It gives readable plain text with the applied state/RTO and filter scope, total, months covered, source, oldest observation in IST, and relevant warnings. Pending, stale, partial, missing, mismatched, unresolved or timestamp-less data cannot be copied as a complete summary. The user explicitly copies; if clipboard access is unavailable, a selected read-only text area lets them copy manually. Raw CSV/PDF availability is unchanged; an aggregate-only captured state answer can provide a text summary while raw-row exports remain held. No automatic sharing or new requests occur.

## Experiment 19: exact date intent and closed-period shortcuts
The branch's local query parser now rejects exact day requests (including ISO/numeric/day-name forms), relative day/week requests, discarded/disjoint month lists, conflicting relative/absolute periods, and silently clamped zero or oversized relative month counts. Map rejects daily dates too. It retains explicit contiguous month/year ranges, fiscal years, quarters and existing bare last-N-month behavior, and now handles completed/full calendar months, previous full year, first/last N months of a named calendar year, year-first/month-of-year phrasing and clear same-year shorthand deterministically. Date shortcuts in Build a question resolve to visible absolute fields, allow manual editing and label current-month/YTD as provisional. Tests cover 33 accepted date scopes, 14 daily rejects, 22 conflicting/invalid cases, Map parity, month rollover and API cases with forbidden AI. Existing 200 locked routing policies, query composition/fuzzy/acceptance and 2,664 guided combinations pass. These parser changes are backend branch experiments; the portable review still serves only explicitly supported fixtures/captures, not the full live backend.
