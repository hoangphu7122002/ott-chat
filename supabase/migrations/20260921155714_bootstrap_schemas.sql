-- Bootstrap: the schema each service owns, plus the two tables every service shares.
--
-- Tables live in a per-service schema and never in `public`. Supabase exposes
-- `public` through PostgREST to anyone holding the anon key; a schema that is not
-- in config.toml's `schemas` list is invisible to that API. This is D-37 enforced
-- by structure, and it is *simpler* than the row-level-security alternative:
-- forgetting to enable RLS on one new table leaks it, whereas a schema is closed
-- by default.
--
-- There are deliberately NO per-service database roles. "A service writes only its
-- own schema" is a convention here, enforced by review and by the architecture lint
-- rules — not by GRANT. The report must say so plainly (D-06).

create schema if not exists identity;
create schema if not exists chat;
create schema if not exists analytics;

comment on schema identity  is 'Owned by the identity service: profiles, contacts.';
comment on schema chat      is 'Owned by the chat service: conversations, membership, messages, reactions.';
comment on schema analytics is 'Owned by the analytics service: pre-aggregated snapshots. Holds NO foreign keys to other schemas — deleting a user must not erase last month''s figures (D-47).';

-- Migration history is the Supabase CLI's `supabase_migrations.schema_migrations`.
-- The owning service is encoded in the filename: <timestamp>_<service>_<what>.sql.

-- ─── idempotency ────────────────────────────────────────────────────────────
-- SQS delivers at least once and three consumers see the same event, so the key
-- is (event_id, handler) and never event_id alone (AGENTS.md rule 9, D-56).
create table if not exists public.processed_events (
  event_id     uuid        not null,
  handler      text        not null,
  processed_at timestamptz not null default now(),
  primary key (event_id, handler)
);

comment on table public.processed_events is
  'Consumer de-duplication. A handler inserts before acting; ON CONFLICT DO NOTHING means it has already run.';

-- It sits in `public`, so PostgREST can see it. Nothing sensitive is in it, but
-- close it anyway: no policy means no access for anon or authenticated, while the
-- service role bypasses RLS entirely.
alter table public.processed_events enable row level security;
