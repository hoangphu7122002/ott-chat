-- D-123 — the shared-media panel and search-in-conversation read
-- `chat.messages` directly. Two indexes carry them; no new table.
--
--   GET /conversations/:id/media?kind=&before=&limit=
--   GET /conversations/:id/messages/search?q=&before=&limit=
--
-- Both read one conversation backwards by `seq` under the caller's
-- `joinedAtSeq` floor (FR-3.2, FR-4.3), and neither returns a retracted
-- message (FR-5.6). The queries live in
-- services/chat/internal/adapters/outbound/store/conversation-browser.ts.

-- ─── gallery ────────────────────────────────────────────────────────────────
-- `kind` sits between the two columns the history index already has, so one
-- kind of one conversation is a contiguous range read backwards from `before`:
-- an index scan that stops after `limit` rows, however much text surrounds the
-- photos. Partial on `deleted_at is null` like every other messages index.
create index if not exists messages_conversation_kind_seq_idx
  on chat.messages (conversation_id, kind, seq desc) where deleted_at is null;

-- ─── search ─────────────────────────────────────────────────────────────────
-- `unaccent` is what makes "tran" find "Trần" — Vietnamese without its
-- diacritics is how most people type it into a search box.
--
-- `extensions` is where Supabase installs extensions (hosted and local). A
-- database built by scripts/db-branch.sh does not have the schema, hence the
-- `create schema if not exists`; on Supabase it is a no-op. `unaccent` is on
-- Supabase's supported-extensions list.
create schema if not exists extensions;
create extension if not exists unaccent with schema extensions;

-- `unaccent(text)` is only STABLE — its result depends on which dictionary
-- `search_path` resolves — so Postgres refuses it in an index expression. The
-- two-argument form with a schema-qualified dictionary does not depend on
-- `search_path`, so wrapping it and declaring the wrapper IMMUTABLE is honest.
-- `set search_path = ''` for the same reason as every function here; every
-- name inside is qualified.
--
-- ⚠️ If the unaccent rules file ever changed, the index would be stale until
-- REINDEX. That is the price of IMMUTABLE here, and the usual one.
create or replace function chat.unaccent_immutable(value text)
returns text
language sql
immutable
parallel safe
strict
set search_path = ''
as $$
  select extensions.unaccent('extensions.unaccent'::regdictionary, value)
$$;

comment on function chat.unaccent_immutable(text) is
  'D-123. unaccent() pinned to one dictionary, so it may appear in an index expression.';

-- The `simple` configuration lower-cases and splits on non-word characters
-- and does nothing else: no stemming, no stop words. English stemming would
-- mangle Vietnamese syllables, and a stop-word list would drop real words.
-- The query side must use exactly this expression, or the index is not used.
create index if not exists messages_body_search_idx
  on chat.messages using gin (to_tsvector('simple', chat.unaccent_immutable(coalesce(body, ''))))
  where deleted_at is null;
