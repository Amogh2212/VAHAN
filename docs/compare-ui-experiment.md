# Compare workspace experiment

This branch changes the Compare page, not data retrieval or scheduled collection.

- Start with two scopes and one difference. The A and B totals are kept next to the difference and labelled with their resolved periods. Shared filter qualifiers appear once; side-specific qualifiers stay beside their own totals. Different-length periods and incomplete coverage each get a short note.
- The result has one **Source & coverage** disclosure. A shared provider name, matching fetch timestamp, and identical warnings appear once; each scope still shows its own status, fetch time in IST and warnings. If a request fails, the other side remains visible. A missing answer is not zero.
- The shared chart uses the requested calendar window, preserves missing-month gaps and keeps bar/line values on a common scale. Same calendar months align across years; adjacent December and January remain chronological, and a month outside a query’s range is labelled separately from missing data. Narrow screens get tighter axes. Solid versus striped bars and solid versus dashed lines distinguish A and B without relying on colour; the legend matches the chosen chart. When both monthly series reconcile to their totals, a marker calls out the largest monthly difference. Tab into the months, move with arrow keys, and select with Enter or Space. The exact monthly values are available on demand. Hover, keyboard focus or a tap updates a formatted month readout instead of a browser tooltip. Monthly values stay open when switching chart types or resizing.
- **Compare this result** carries the existing dashboard result into A. **Use same months last year** stages B with the same filters and dates shifted back one year, without fetching until Compare is pressed. A manual text edit does not quietly relabel an older result.

The optional vehicle breakdown below the chart shows which segments contributed to the difference. It reads saved rows only on demand and requires closed periods, matching monthly totals, and complete category evidence; Other is the remainder. The expandable fuel panel compares fuel shares side by side instead of plotting registration trends a second time. Fuel shares are only shown when the split adds up to its complete query total; the share change is shown only when both splits are verified.

## Scoped analysis

- **Match the dates** stages the intersection without changing the displayed answer. For single-year comparisons across years, it intersects calendar months while keeping each year's date; otherwise it uses the exact overlapping dates. It preserves resolved filters and waits for **Compare**.
- **What changed EV share?** shows A/B battery-EV and non-EV counts, shares and percentage-point movement when verified all-fuel counts reconcile. It does not issue a new request.
- **Zoom into one month**: click a month or pin it with Enter or Space, then choose **Load monthly breakdown**. The saved-only lookup narrows each side to that month; unpaired months or unreconciled evidence do not produce a segment table.

## Example review

1. Run “Vehicle registrations in Noida from January to November 2025” on the dashboard.
2. Choose **Compare this result**, then **Use same months last year**, then **Compare**.
3. Check A and B have the same scope and months but different years; review the difference, switch chart type, and expand Source & coverage.

Fixture counts used for the screenshots and automated tests are examples, not a current live VAHAN verification.

## Local browser checks

With the repository's dependencies and a Playwright Chromium installation:

```sh
node scripts/comparison-browser-check.mjs
node scripts/dashboard-comparisons-check.mjs
```

Set `VAHAN_TEST_CHROMIUM` to a specific Chromium executable when needed.
