# National consistency pilot (closed calendar months)
This branch is a dry-run only. No scheduled job, production database connection, report revision or automatic publishing is enabled.

The official monthly table is queried with all offices, registration metric, active compliant and active non-compliant archive filters. Battery EV is exactly ELECTRIC(BOV) + PURE EV. National totals, EV union and component counts bracket all 36 state observations. Missing target rows, invalid counts, unexpected catalog, changed national counts, mismatched scope, capture window above 15 minutes, or non-matching national/state sums hold the entire batch. Explicit zero is handled by the strict parser; missing is never zero.

Run the read-only collection from the project root:
```
node scripts/rehearse-national-consistency.mjs /tmp/verified-evidence.json 2026-10 2026-11
npm run check:national-consistency
```
The evidence file includes the original catalog and each exact request/response receipt. Treat it as local verification evidence, not a release artifact. Exit 2 means the batch was held. The six national candidate cache rows use the existing ALL and exact EV union contexts; only a complete eligible batch produces rows. No writer is invoked by the collection script.

For the Dec 28 baseline audit only, the optional local-DB acceptance check uses a disposable embedded PostgreSQL instance, captured national and Delhi rows, and the verified evidence. It tests real scoped replacement and answer selection without accessing Neon:
```
node scripts/national-consistency-local-db-check.mjs /tmp/verified-evidence.json /path/to/audit/evidence
```
Dashboard/Compare carry the oldest included observation (or existing stricter rolling-query coverage time). Map shows the saved EV evidence window and indicates partial coverage, not a national total. Insights retains the published report timestamp and continues to require an approved revision; this pilot does not overwrite published numbers.

Before production rollout: coordinate a new bounded collection, guard against replacing newer concurrent cache rows, ensure any state-cache changes use exact EV components rather than fabricated splits, and keep the report revision approval workflow independent. Never copy a stale state sum into the national cache.

## Freshness protection follow-up

The registration writer now holds a shared PostgreSQL transaction-level advisory
lock for **both** upserts and replacements. It checks exact month/state/RTO/filter
contexts against the latest saved observation before touching any records. A
stale or conflicting equal-time observation holds the entire incoming batch;
an identical retry is a no-op. Unknown capture timestamps and duplicate fuel
rows are rejected, not silently stamped as fresh. A newer valid observation
continues to replace the matching context. Ordinary public dashboard request
timestamps use request start, avoiding a slow older request masquerading as a
new observation just because its response arrives later.

The server writes Neon before updating its fallback CSV. A rejected save
leaves CSV untouched, and reloads the authoritative saved answer when a live
query encounters a freshness conflict. Map/Telegram saving uses the same
registration writer. No maker or Daily collector table is changed.

Run the self-contained disposable PostgreSQL acceptance test:
`npm run check:registration-freshness:db`. It creates a new loopback database,
uses synthetic rows (no live credential, government requests or production
writes), and exercises both completion orders, concurrent locks with an
initially absent EV context, atomic rejection, equal-time conflicting
observations, idempotency, unrelated Delhi data, Dashboard/Compare readers,
live query fallback and the CSV preservation case. The existing local DB
reconciliation check can additionally run with a verified receipt file.

**Rollout boundary:** PostgreSQL advisory locking is shared by this upgraded
application's registration writers, not by an old version still running or by
raw SQL writers outside it. Do not run a national refresh until the upgraded
code is deployed and any pre-upgrade writer has finished. Verify actual saved
Dashboard/Compare and Map responses rather than assuming a database query
proves the page state. A large historical import holds the transaction lock
until it finishes; schedule bulk imports separately from frequent queries.
The production data refresh and approved Insights revision remain separate
release decisions. This branch does not include any production data mutation.

## Controlled rollout (approval required)

The new manual workflow is deliberately limited to October and November 2026,
and cannot run a production write from a branch. A normal dry-run command is
`node scripts/refresh-national-consistency.mjs --dry-run`. It obtains a fresh
complete official receipt and checks every one of the 72 state-month pairs
against the saved public Map endpoint; no database credentials are used by
that dry run. A prior receipt is not a production write permit.

After the owner explicitly approves the release, merge only after CI passes.
Wait for the deployed /health build commit to match main and verify old
registration writers have drained (including any active Map collection).
Dispatch the main-only "Guarded national consistency refresh" manually with
the exact confirmation phrase in its input. The workflow collects fresh
evidence, checks /health before and after, verifies Map's exact filters and
every state, then checks the corresponding 216 state rows again inside the
shared registration writer lock. Expired receipts or mismatched/newer contexts
hold the entire six-row batch. After commit, it verifies public saved
Dashboard/Compare registration responses and Map again, including timestamp.
No state row, daily cohort, manufacturer data, or Insights edition is changed.
A post-commit verification failure is reported separately; never automatically
roll back over possibly newer source data.

Run `npm run check:national-refresh-rollout` for the disposable database gate.
The published Insights pair still needs separately approved publication, and
should be revalidated against the same reconciled figures before release.
