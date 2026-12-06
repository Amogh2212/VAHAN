# Registration overview UI experiment

This branch changes the dashboard presentation, not query parsing, retrieval, evidence rules, exports, collection jobs, or other report pages.

- Before a query, show three editable examples and a direct way to open Ask Vahan instead of empty charts.
- After a query, put the actual scope and headline figures above the chart. For an exact single-month request, avoid repeating the total as the monthly average, peak, one-point trend and one-row monthly table. Keep fuel and detailed evidence. A longer request with only one month of evidence is still shown as sparse, not relabelled. Show the answer state once, alongside a single expandable Source & coverage section. Exact filters remain accessible, and distinct data caveats stay next to the answer instead of disappearing as toasts.
- Put the trend and fuel breakdown beside each other, stacking them on phones. Fuel has an explicit period selector, while chart points and monthly rows still select the same month. Show five fuel labels initially without changing the denominator; expand for the full split.
- Draw separate line segments when monthly data has gaps. Keep explicit zero values as points and never use missing values as zeros. An unavailable fuel breakdown does not change the registration total. If the whole answer is unavailable, show one status instead of three empty charts.
- Separate monthly totals from raw evidence rows so either can be opened independently.

Run the isolated browser checks from the repository root:

```sh
npx playwright install chromium
node scripts/dashboard-overview-browser-check.mjs
node scripts/dashboard-comparisons-check.mjs
node scripts/registration-answer-browser-check.mjs
npm run check:query-phase1:browser
npm run check:dashboard-race
```

These checks use fixtures, not production. Set `VAHAN_TEST_CHROMIUM` if using a local Chromium executable and `VAHAN_DASHBOARD_CAPTURE_DIR` to save optional screenshot evidence.

## Optional comparison lines

The overview requests saved comparisons without starting any extra VAHAN fetches. The year-over-year comparison uses the same months and filters one year earlier. State share is available for a specific RTO only, against the matching statewide aggregate. EV share change uses both battery-electric fuel labels as a share of all registrations and reports the difference in percentage points.

Benchmarks use completed months only, with matching saved evidence captured after each month's close in India time. Open or incomplete periods, missing fuel labels, incompatible data, and zero denominators leave the relevant comparison out. Optional lookups time out without blocking the normal answer.

For a local UI-only demonstration, use the fixture query “Vehicle registrations in Noida in 2024”. The preview shows illustrative data, not live VAHAN figures.

The **Prior year** toggle overlays a dotted line on the same registration chart using the matched saved months. The horizontal axis aligns months a year apart, and both lines use the same vertical scale. It stays off by default and does not fetch new data.

**Compare this result** opens the existing Compare page with the exact dashboard filters and a supported result on the left. The right starts blank; no comparison query runs just by opening the page. In the local preview, try “Vehicle registrations in Noida in 2023” on the right.

With **Prior year** on, the chart marks one month: the biggest absolute registration difference from the same month last year. The callout says whether registrations rose or fell. Unmatched months and no-change ties do not produce a highlight; if two nonzero differences tie, the earlier month is shown. It uses the existing overlay data without a new request.

### Compare makers (branch experiment)

After a complete A/B comparison, search the official VAHAN maker catalog. The list is not the Top 5 and selecting a maker reuses each side's resolved filters and dates. The lookup sends only that maker, plus a separate market-total check for the share. Counts come from reconciled VAHAN Public Dashboard active-record data. Shares are withheld when the market denominator does not match the corresponding comparison result. Missing data is not zero and either side can be retried without removing a good result. This experiment supports up to 24 closed months per side and does not query exclusion filters or write to a database. Verified observations use a bounded 15-minute in-process cache.

Checks: `node scripts/compare-makers-check.mjs` and `node scripts/compare-makers-browser-check.mjs`. The fixture preview labels its figures as sample data.
