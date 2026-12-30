-- REVIEW-ONLY permission model. Do not apply to production until the live schema,
-- current role memberships and all scheduled workloads have been inventoried.
-- Run as the schema owner in a disposable database; create login credentials separately.
-- NOLOGIN roles are capability groups, never credentials.
begin;
do $$
begin
  if not exists (select 1 from pg_roles where rolname='vahan_web_runtime') then
    create role vahan_web_runtime nologin nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname='vahan_map_collector') then
    create role vahan_map_collector nologin nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname='vahan_daily_collector') then
    create role vahan_daily_collector nologin nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname='vahan_analytics_reader') then
    create role vahan_analytics_reader nologin nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname='vahan_annual_collector') then
    create role vahan_annual_collector nologin nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname='vahan_closed_month_collector') then
    create role vahan_closed_month_collector nologin nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
  end if;
end $$;
-- New, isolated database only. A live revoke must be reviewed against other users.
revoke create on schema public from public;
grant usage on schema public to vahan_web_runtime, vahan_map_collector, vahan_daily_collector, vahan_analytics_reader;

-- Analytics role: aggregate facts and published report statistics only.
-- Operational run metadata, raw evidence, pins and accounts are not granted.
grant select on registrations, maker_registrations, rto_monthly_snapshot_aggregates,
  rto_daily_report_totals, rto_daily_oem_totals, rto_report_batches, rto_reports,
  rto_geo_profiles, rto_external_signals, rto_pattern_findings,
  rto_oem_annual_observations, rto_closed_month_registrations to vahan_analytics_reader;

-- Map collection writes only the public aggregate datasets, not daily/account data.
grant select, insert, update, delete on registrations, maker_registrations to vahan_map_collector;
grant usage, select on sequence registrations_id_seq, maker_registrations_id_seq to vahan_map_collector;

-- The fixed-100 runner also produces reports today. It may read pin IDs for
-- queue prioritization/monitored reports, never email, session or Telegram tokens.
grant select on registrations, maker_registrations, rto_closed_month_registrations,
  rto_oem_annual_observations, rto_oem_annual_collection_runs,
  rto_factor_validations, rto_report_explanations, rto_report_explanation_reviews
  to vahan_daily_collector;
grant select (config_id,user_id) on rto_daily_pins to vahan_daily_collector;
grant select, insert, update on rto_daily_snapshot_configs, rto_daily_collection_runs,
  rto_daily_jobs, rto_daily_run_cohort_members, rto_monthly_snapshot_aggregates
  to vahan_daily_collector;
grant select, insert, update, delete on rto_daily_fixed_cohort,
  rto_daily_scrape_reports, rto_registration_observations, rto_daily_snapshots,
  rto_daily_report_totals, rto_daily_oem_totals, rto_report_batches, rto_reports,
  rto_monitored_reports, rto_report_exports to vahan_daily_collector;
grant usage, select on sequence rto_daily_snapshot_configs_id_seq,
  rto_daily_collection_runs_id_seq, rto_daily_jobs_id_seq,
  rto_daily_scrape_reports_id_seq, rto_registration_observations_id_seq,
  rto_daily_snapshots_id_seq, rto_monthly_snapshot_aggregates_id_seq,
  rto_daily_report_totals_id_seq,
  rto_daily_oem_totals_id_seq, rto_report_batches_id_seq, rto_reports_id_seq,
  rto_monitored_reports_id_seq, rto_report_exports_id_seq to vahan_daily_collector;

-- Web keeps existing public refresh writes until the separate scraper worker is
-- deployed. It can operate authentication, pins, queues and cached export rows.
grant vahan_analytics_reader to vahan_web_runtime;
grant select on rto_daily_snapshot_configs, rto_daily_fixed_cohort,
  rto_daily_collection_runs, rto_daily_jobs, rto_daily_scrape_reports,
  rto_registration_observations, rto_daily_snapshots, rto_daily_run_cohort_members,
  rto_oem_annual_collection_runs to vahan_web_runtime;
grant select, insert, update, delete on users, sessions, telegram_link_codes,
  request_rate_limits, query_refresh_audits, query_agent_shadow_events,
  rto_daily_pins, registrations, maker_registrations, rto_report_exports to vahan_web_runtime;
grant select, insert, update on rto_daily_snapshot_configs, rto_daily_collection_runs,
  rto_daily_jobs to vahan_web_runtime;
grant select on rto_monitored_reports, rto_factor_sources, rto_factor_documents,
  rto_factor_events, rto_factor_event_documents, rto_factor_event_targets,
  rto_factor_validations, rto_factor_validation_controls, rto_factor_validation_documents,
  rto_report_explanations, rto_report_explanation_documents, rto_report_explanation_reviews
  to vahan_web_runtime;
-- Admin factor writes are insert-only, enforcing existing append-only triggers.
grant insert on rto_factor_sources, rto_factor_documents, rto_factor_events,
  rto_factor_event_documents, rto_factor_event_targets, rto_factor_validations,
  rto_factor_validation_controls, rto_factor_validation_documents, rto_report_explanations,
  rto_report_explanation_documents, rto_report_explanation_reviews to vahan_web_runtime;
grant usage, select on sequence users_id_seq, query_refresh_audits_id_seq,
  query_agent_shadow_events_id_seq, rto_daily_pins_id_seq,
  registrations_id_seq, maker_registrations_id_seq, rto_report_exports_id_seq,
  rto_daily_snapshot_configs_id_seq, rto_daily_collection_runs_id_seq, rto_daily_jobs_id_seq,
  rto_factor_sources_id_seq, rto_factor_documents_id_seq, rto_factor_events_id_seq,
  rto_factor_event_targets_id_seq, rto_factor_validations_id_seq,
  rto_report_explanations_id_seq, rto_report_explanation_reviews_id_seq to vahan_web_runtime;
-- Separate annual collection must read the frozen cohort and write its own evidence only.
grant usage on schema public to vahan_annual_collector,vahan_closed_month_collector;
grant select on rto_daily_run_cohort_members to vahan_annual_collector;
grant select,insert,update on rto_oem_annual_collection_runs,rto_oem_annual_observations to vahan_annual_collector;
grant usage,select on sequence rto_oem_annual_collection_runs_id_seq to vahan_annual_collector;
-- Closed-month source collection is separate from the report-generation role.
grant select,insert,update on rto_closed_month_registrations to vahan_closed_month_collector;
commit;
