# Monthly Insights: private draft pilot
The public November edition remains unchanged. The October verified release joins November in a static archive index; the calendar-style archive opens when at least two editions are available. The production index contains only published editions. A private preview may add a clearly labelled draft; it never alters public files or triggers a scrape when switching.

## Run one closed-month draft
```sh
npm run insights:monthly-draft -- /private/new-run-directory --month YYYY-MM
```
Without a month override, the previous calendar month in Asia/Kolkata is selected. The runner rejects the open month before making a request. It reads saved state summaries and official public national, category, fuel, seasonal and selected-maker evidence sequentially. Transient 429/502/503/504 or transport errors get one delayed retry per official request; invalid evidence is never retried as though it were a network error. Each successful stage is checkpointed to private JSON, with no database or scraper queue writes. If interrupted before receipt, resume with the same month and directory plus `--resume`. Completed receipts are immutable and replay checks their hashes.

The draft is held when national comparisons, eleven group/fuel reconciliations, state coverage, historical scenarios or selected maker details are missing. Verified fact text cannot be rewritten by Groq: only the order of fact IDs can change; failed responses fall back to deterministic wording. A held draft may still be inspected, but never installed publicly. A selected-maker caveat is not a missing-data failure. For a held receipt, start a new attempt; do not overwrite the old evidence.

```sh
npm run insights:archive-preview -- /private/new-run-directory /private/new-preview-directory
```
Serve only the private preview directory on loopback. It stages the published editions unchanged alongside an unpublished month (already published months are rejected). The index and month switch are local static reads. No files in the repository's served directory are overwritten.

## CI and release boundary
The branch-only pilot workflow runs the full repository regression suite, synthetic archive browser tests and the configured live Groq contract smoke test. A later explicit workflow dispatch may run a one-off real draft, with the previous closed month default. It prints only review status and hashes; it does not retain private draft evidence as a public repository artifact. The private runner is the review artifact source. There is no schedule, production deployment, automatic publishing or database write.

Future scheduling should be enabled only after owner approval of a private draft-delivery channel. Publication is a distinct owner-approved step: verify the receipt, render a reviewed release, update the static edition index and retain old edition URLs. Never simply rename a draft as published.
