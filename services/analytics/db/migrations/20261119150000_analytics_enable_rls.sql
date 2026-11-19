-- Row level security on every table in this service's schema (defence in depth,
-- same as identity's 20261119140000_identity_enable_rls.sql).
--
-- No policies: the service connects as the owner, which bypasses RLS (not FORCE),
-- so nothing changes for it. Neon has no Data API or anon role today, so this
-- guards against one added later (the Neon Data API, or a read-only role).
-- Idempotent and forward-only. New tables enable it themselves.
DO $$
DECLARE
  t record;
BEGIN
  FOR t IN
    SELECT n.nspname AS schema_name, c.relname AS table_name
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p')
      AND n.nspname IN ('public', 'analytics')
      AND NOT c.relrowsecurity
  LOOP
    EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', t.schema_name, t.table_name);
  END LOOP;
END
$$;
