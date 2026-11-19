-- Row level security on every table in this database's app schemas.
--
-- The client never reads Postgres directly (D-37): every read and write goes
-- through the services, which connect as `postgres` (BYPASSRLS), so RLS with no
-- policies changes nothing for them. What it closes is the Supabase Data API:
-- the anon and authenticated roles (and the public anon key shipped in the web
-- bundle) get no rows from any table, instead of whatever a stray GRANT allows.
--
-- Not FORCE: the owner and service role keep full access. Idempotent and
-- forward-only. New tables must enable it themselves (change-database skill).
DO $$
DECLARE
  t record;
BEGIN
  FOR t IN
    SELECT n.nspname AS schema_name, c.relname AS table_name
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p')
      AND n.nspname IN ('public', 'identity', 'chat', 'analytics')
      AND NOT c.relrowsecurity
  LOOP
    EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', t.schema_name, t.table_name);
  END LOOP;
END
$$;
