-- Baseline for platform, generated, not hand-written: `pg_dump --schema-only
-- --no-owner --no-privileges` of `public.processed_events` (the consumers' idempotency ledger, D-56) and the `unaccent` extension on the Supabase database after
-- `supabase db reset` on 2026-10-29 — the state of the old central
-- supabase/migrations folder up to 20261029120000_identity_block_outbox.sql,
-- which this file and its siblings replace (git history keeps them).
--
-- On a database where this schema already exists, scripts/service-migrate.sh
-- records this file instead of running it.

create schema if not exists extensions;
create extension if not exists unaccent with schema extensions;

--
--

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: processed_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.processed_events (
    event_id uuid NOT NULL,
    handler text NOT NULL,
    processed_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: TABLE processed_events; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.processed_events IS 'Consumer de-duplication. A handler inserts before acting; ON CONFLICT DO NOTHING means it has already run.';

--
-- Name: processed_events processed_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.processed_events
    ADD CONSTRAINT processed_events_pkey PRIMARY KEY (event_id, handler);

--
-- Name: processed_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.processed_events ENABLE ROW LEVEL SECURITY;

--
--

