-- RTOIQ least-privilege runtime role (NOT a migration; never auto-applied).
-- Apply manually, per environment, AFTER all migrations, as the schema owner/admin:
--   psql "$ADMIN_DATABASE_URL" -v ON_ERROR_STOP=1 -v app_password="$RTOIQ_APP_PASSWORD" -f supabase/roles/runtime_role.sql
-- Then point the app's DATABASE_URL at rtoiq_app. Never run against production without review.
-- The role is not the table owner, so ENABLE ROW LEVEL SECURITY policies apply to it; NOBYPASSRLS makes that explicit.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rtoiq_app') THEN
    CREATE ROLE rtoiq_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
  END IF;
END $$;
ALTER ROLE rtoiq_app LOGIN NOBYPASSRLS PASSWORD :'app_password';
GRANT USAGE ON SCHEMA public TO rtoiq_app;
-- DML only: no TRUNCATE, REFERENCES, TRIGGER, no DDL, no ownership.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO rtoiq_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO rtoiq_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO rtoiq_app;
-- Tables created by future migrations (run as the migrating role) get the same DML-only grants.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO rtoiq_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO rtoiq_app;
-- Pin the search path so object resolution cannot be hijacked.
ALTER ROLE rtoiq_app SET search_path = public, pg_catalog;
