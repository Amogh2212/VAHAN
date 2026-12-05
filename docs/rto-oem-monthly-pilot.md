# Pune EV two-wheeler monthly OEM pilot

This is an isolated, read-only pilot for Pune MH12 in Maharashtra. It does not write to the OEM database, change the active 2025 baseline, affect the dashboard, or alter the collection schedule.

```sh
node scripts/pilot-rto-oem-monthly.mjs --date 2026-12-04
node scripts/rto-oem-monthly-pilot-unit-check.mjs
```

The December 4 example uses October and November, the last two completed IST calendar months. The pilot reads the [VAHAN Public Dashboard](https://analytics.parivahan.gov.in/analytics/publicdashboard/vahan?lang=en), not the CAPTCHA-gated tabular report. It uses the same active-only, Pure EV / Electric (BOV), transport and non-transport two-wheeler filters as the existing collector. The 2025 and current calendar-year OEM charts **identify candidates only**. Their counts do not enter either monthly ranking.

The public monthly table can return separate calendar-month counts with the maker filter. The pilot reads the matching EV 2W headline, individual makers, and the combined candidate subset. It rejects a month if those counts cannot reconcile. It accepts a five-name ranking only if the **entire unaccounted remainder** is strictly less than fifth place, so an unmeasured maker cannot tie or replace it. It also rejects an observed tie at fifth place and rechecks the headline before accepting the ranking. A short ranking is eligible only if it accounts for the entire explicit total. Null is unknown, never zero.

To test a few more names without enumerating the full catalog, repeat `--candidate "Exact Maker Name"` up to twelve times. Additional names are discovery hints only; only matching VAHAN counts count. If a supplemental name cannot be mapped unambiguously, its registrations remain unmeasured. [FADA's October 2026 market report](https://www.fada.in/images/press-release/16aed49cca8e14FADA_Press_Release_Oct_26.pdf#page=9) is one source of candidate names, not Pune-level evidence.

Both months must pass independently. A #1–#5 rank earns 5–1 points respectively, with the newer month's rank breaking points ties. Absence from a **verified** top five earns no points, not zero registrations. The output is a ranked tracking shortlist, **not** a ranking of registrations on the selected day. The optional `--daily-evidence FILE` takes a saved Daily OEM API JSON response and adds daily changes for compatible, already tracked makers. New makers stay unavailable until a pair of saved observations exists.

The command prints the shortlist or 2025 fallback, gaps and cutoffs, and request/response fingerprints as JSON. An exit code of **2** means the rankings could not be certified and the fallback should remain. **1** denotes a failed source or other execution error; it also leaves the existing system untouched.

## Initial measured control, 4 Dec 2026

The read-only source returned explicit Pune EV 2W totals of **4,314** for October and **4,184** for November. With the annual candidates and eight candidate hints, matching maker counts reconciled to the filtered subset, but the unaccounted totals were **227** and **191**, versus observed fifth-place cutoffs of **216** and **144**. Neither was a certificate at that stage, so no switch away from 2025 was made. BGauss (not on the 2025 shortlist) was measured at **355** and **321** respectively. Those are maker counts, not a claim about the final verified rank.

The final bounded check verified October (198 unaccounted versus 216 in fifth place), with BGauss fourth. November remained unverified (178 unaccounted versus a cutoff of 144), so the pilot still returned the 2025 fallback.

## One-month rotation for the 100 fixed offices

The rolling two-month CLI above is a diagnostic, not the automated selection rule. Monthly rotation uses only the **previous completed IST month**. The existing daily collector still fetches cumulative observations and reports consecutive-day changes; it does not rank each day's registrations.

- The monthly collector works through the 100 fixed offices and six EV/ICE × 2W/3W/4W scopes using the shared scrape lock and the existing 1.2s request pacing. It checkpoints work in the OEM database so timeouts can resume. Source-year chart names and already tracked makers are candidates only.
- EV two-wheelers get a second discovery pass only when the first cannot prove coverage. It checks a bounded list of exact catalog names, reuses first-pass counts, and requires that the expanded subset reconciles before the same strict fifth-place rule can pass. This can fix candidate gaps, not missing RTO totals. Other segments keep the original path.
- Verified monthly rankings get new maker identities. For an unverified scope, the version copies the last verified list with its original source month, or uses the 2025 fallback. Without either, the scope stays unavailable. A 600-scope pass can be mixed; it need not verify all 600 previous-month rankings.
- Once all 600 scopes have a decision, the staged shortlist takes effect the **next IST day in the same month**. No historical Daily report is rewritten. If no scope has a verified previous-month ranking, the current shortlist remains in use. Daily collection uses the version effective on that report date; a new maker has no daily delta until two compatible observations are saved.
- The production workflow is opt-in via repository variable `VAHAN_OEM_MONTHLY_ROTATION=true` after review and merge. It checks at 05:40 IST on days 1–14, with an 85-minute budget per attempt. Later runs in that window resume or no-op. A delayed or unfinished refresh leaves the existing list live. No variable was enabled as part of this branch.
- To test against an isolated database, apply the additive OEM schema and run `node scripts/collect-rto-oem-tracking.mjs --mode monthly --limit 1 --time-budget-minutes 15`. That stages only one office and cannot publish the full version. Run `npm run check:oem-monthly-rotation:integration` with a local scratch `DATABASE_URL` to check staging, fallback, and daily rollover without fetching VAHAN. Verify a few live scopes before enabling the full refresh. No automated tabular-report CAPTCHA use is required.

### Latest completed month first: national candidate check

The EV two-wheeler pilot reads the latest completed IST month's India-wide VAHAN counts once before processing pending EV/2W scopes. It only prioritizes the five national candidates when the national total and maker results reconcile and the existing strict fifth-place check passes. It does not use the current incomplete month, copy the national counts into an RTO report, or use the two-month points diagnostic. If the national check is missing, uncertified, or reaches its request-start budget, the local checks keep using the existing shortlist, annual chart, and expanded names. Other vehicle/fuel segments are unchanged. The rotation audit reports the source month, verification status, and prioritized IDs.

## Twice-monthly local chart mode

The separate chart-rotation branch uses the official local **Top 5 Makers** chart
with **As On Date** selected: the same state, RTO, fuel and vehicle category
filters for each of the Fixed 100 scopes. Schedule slots are the **1st and
15th at 05:40 IST**. The chart only chooses maker identities; its counts
aren't daily registrations and it isn't a calendar-month ranking. This mode
does not query the national list or run the previous-month proof.

A selected list remains in place until the next successful rotation. An
unusable chart keeps the prior verified list for that scope and its true
selection date. Pending work is checkpointed. Once all scopes have a
decision, the new cohort version can be used for that day's Daily fetch. If
Daily already started, activation is deferred to the next day within the
same slot. An old version is never backdated, and a missed slot can't be
reconstructed from today's chart.

Daily reads the same five makers until a version changes. A new maker's first
cumulative reading is a baseline. The next compatible reading on the
following IST day produces a daily change. Unchanged makers compare with
their saved previous-day reading across versions; unavailable comparisons
remain blank. Changes can include late source updates or corrections.
The Daily panel displays the actual selection date and says “shortlist”.
Only the branch is changed; the automatic workflow requires
`VAHAN_OEM_CHART_ROTATION=true` after explicit rollout approval.

To check the 1st/15th switch and generated Daily reports against an isolated
local PostgreSQL database, use `npm run check:oem-monthly-rotation:integration`.
With `OEM_CHART_PREVIEW_OUTPUT` set, the test also exports the three sample
Daily results around a mid-month swap.
