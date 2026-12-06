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
node scripts/registration-answer-browser-check.mjs
npm run check:query-phase1:browser
npm run check:dashboard-race
```

These checks use fixtures, not production. Set `VAHAN_TEST_CHROMIUM` if using a local Chromium executable and `VAHAN_DASHBOARD_CAPTURE_DIR` to save optional screenshot evidence.
