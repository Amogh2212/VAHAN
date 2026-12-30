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
The existing OEM database URL may represent a separate database; it must be
inventoried independently. The pilot does not grant access to OEM tracking tables
or change existing OEM workflows.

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
