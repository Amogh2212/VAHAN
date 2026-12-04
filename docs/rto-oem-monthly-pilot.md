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
