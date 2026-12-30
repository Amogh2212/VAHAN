# Database permission separation: isolated pilot

This is a non-production pilot. Nothing in the existing startup commands, scheduled
jobs, database connections, or production tables is changed automatically.

## Why

The normal web startup currently applies the full schema. That forces the same
credential that handles public requests to have schema-owner privileges. Collectors
also share credentials. We want runtime credentials to have only the database
permissions needed for existing operations, with schema changes carried out separately.

## Proposed groups

| Capability group | Allowed | Not allowed |
| --- | --- | --- |
| Schema owner / migrator | Existing schema migrations | Never provided to the web application or collector runtime |
| Web runtime | Read shared statistics; Google account/session and pin operations; existing authorized queues; refresh saves; export cache | Schema changes, create roles, truncate, write raw daily observations |
| Map collector | Read and write registration and maker aggregates | Account and session access; Daily jobs; schema changes |
| Daily collector | Daily queue, snapshot, and report tables; minimal pin identifiers for existing monitored reports | Email, sessions, Telegram codes; national aggregate writes; schema changes |
| Analytics reader | Published statistics and aggregate counts | Account, session, pin, run-error metadata; writes or migrations |

The SQL creates NOLOGIN capability groups in a disposable database. Actual LOGIN
roles must have distinct generated credentials and must inherit only the approved
group, not a schema-owner or elevated Neon role. The web remains allowed to write
aggregate refresh results until the scraper is separately isolated.
The OEM database is treated independently. The separate review-only OEM SQL
provides reader and collector capability groups in a disposable OEM database,
without changing existing OEM workflows.

## Run

`npm run check:security-roles:pilot`

The test generates a disposable loopback PostgreSQL cluster with synthetic accounts.
It verifies both expected operations and permission denials, including actual
registration and authenticated account HTTP routes using a limited login.
Never supply a real production URL to this pilot.

`npm run start:runtime` is an opt-in startup command that skips schema changes.
Existing `npm start` behavior remains unchanged. Only switch Render to the new
command after a controlled migration stage and tested rollback are available.

## Rollout requirements (not yet approved)

1. Inspect the actual Neon databases, schemas, ownership and role membership,
   including OEM and the production schedule. Do not assume the source schema
   describes all live objects or grants.
2. Test all remaining daily collection/report generation, OEM, admin factor and
   any enabled optional features with role-specific credentials in an isolated
   schema-only/production-like test database. Test backup/restore and ensure
   no confidential data is copied to an uncontrolled test setting.
3. Separate pre-deploy migration credentials from runtime. Configure restricted
   secrets for the corresponding Render and GitHub jobs, confirm readiness and
   health checks. The migration role must not be present in the web process.
4. Switch one workload at a time, keep a tested rollback, and verify all
   authorized operations and forbidden actions. Revoke former broad grants
   only when all callers have moved successfully and the owner has approved.

Do not execute the pilot grants on production, rotate credentials, or change
workflow/database connections just because the fixture test passes.

## Extended two-database rehearsal

The main schema and OEM tracking schema are independently initialized in disposable
PostgreSQL databases. The primary web and Daily/report roles require a second,
read-only OEM connection for report views; the OEM writer role is not passed to
the web application. Do not fall back to old OEM tables in the main database when
the split database is configured. Legacy objects outside the maintained schema
remain ungranted by default and are not dropped or migrated.

Additional capability groups (all NOLOGIN):
- Main annual OEM collector: frozen cohort read; annual run and evidence writes.
- Main closed-month collector: validated closed-month evidence writes only.
  Rebuild monthly reports separately using the Daily/report role.
- OEM reader: the seven tables needed to read current/historical maker selections,
  observations, and refresh status; no writes or replacement-history access.
- OEM collector: baseline, scope, maker, run and chart version writes; scoped
  observations, refresh-attempt and append-only history writes; only the
  retention path may delete old observations under existing triggers.

The expanded isolated runner exercises real Daily persistence and report
generation against a synthetic 100-RTO cohort; annual and OEM evidence
integration, source/document creation, two separate database connections,
and restricted HTTP report reads. The optional chart rotation case does not
turn that feature on. Denial of schema changes, account reads by collectors,
legacy writes, and baseline/history modification by readers is tested.

## Safe cutover checklist (not executed by this PR)

1. Confirm each service/workflow's actual database endpoint, role membership,
   tables and sequences. Create verified backups or schema-only rehearsal
   branches, with a retention/restore rehearsal. No account data should be copied
   outside the owner's approved environment.
2. Keep production's current credentials while creating new runtime logins,
   each restricted to one capability group. Use separate direct migration
   credentials; do not grant cloud administrative membership to runtime roles.
3. Before changing Daily's credentials, give the Daily/report job an explicit
   OEM read-only connection. Its existing scheduled workflow currently sets a
   primary database URL and runs schema application using that same URL.
   Split schema application into the migration step and ensure the restricted
   URL is used only for runtime. OEM collectors similarly need a restricted
   primary cohort-read connection plus OEM writer connection. Never add
   production login passwords to source or workflow logs.
4. Switch one consumer at a time (readers first, then collectors, then web),
   verify read/insert/update requirements with a disposable schema and
   monitored production smoke checks before declaring success. Verify current
   Daily, Map, Compare, Dashboard and Insights behavior and OEM API responses.
   Do not trigger real collection as part of this isolated rehearsal.
5. Roll back by reverting each consumer to the retained prior connection and
   original start command if any tested path fails. Do not revoke old credentials
   or delete old tables until all jobs have completed at least one verified
   cycle. Restore from a verified backup only if needed, not as a first remedy.
   Keep schema and source revision in the rollout record. The live credential
   changes, workflow switches and any final revocation require separate approval.
