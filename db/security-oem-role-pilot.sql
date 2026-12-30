-- REVIEW ONLY. Apply in a disposable OEM database, not production.
BEGIN;
DO $$ BEGIN
IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vahan_oem_collector') THEN
  CREATE ROLE vahan_oem_collector NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
END IF;
IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vahan_oem_reader') THEN
  CREATE ROLE vahan_oem_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
END IF;
END $$;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO vahan_oem_collector,vahan_oem_reader;
GRANT SELECT ON rto_oem_tracking_baselines,rto_oem_tracking_scopes,rto_oem_tracking_makers,rto_oem_tracking_daily_runs,rto_oem_tracking_observations,rto_oem_tracking_refresh_attempts,rto_oem_tracking_chart_versions TO vahan_oem_reader;
GRANT vahan_oem_reader TO vahan_oem_collector;
GRANT INSERT,UPDATE ON rto_oem_tracking_baselines,rto_oem_tracking_scopes,rto_oem_tracking_makers,rto_oem_tracking_daily_runs,rto_oem_tracking_observations,rto_oem_tracking_chart_versions TO vahan_oem_collector;
GRANT DELETE ON rto_oem_tracking_observations TO vahan_oem_collector;
GRANT INSERT ON rto_oem_tracking_refresh_attempts TO vahan_oem_collector;
GRANT SELECT,INSERT ON rto_oem_tracking_observation_history TO vahan_oem_collector;
GRANT USAGE,SELECT ON SEQUENCE rto_oem_tracking_baselines_id_seq,rto_oem_tracking_daily_runs_id_seq,rto_oem_tracking_observation_history_id_seq,rto_oem_tracking_refresh_attempts_id_seq TO vahan_oem_collector;
COMMIT;
