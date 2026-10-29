-- Baseline for the analytics service's own database (Neon project ott-analytics-<env>).
--
-- GENERATED, not hand-written: `pg_dump --schema-only --no-owner --no-privileges`
-- of the `analytics` schema and `public.processed_events` on the Supabase database after `supabase db reset`
-- on 2026-10-29, i.e. the state of supabase/migrations up to
-- 20261003020000_identity_admin_audit.sql. Generated so the two cannot differ
-- by a transcription slip; `make neon-schema-diff` proves they still do not.
--
-- Until analytics is cut over, every change to this schema is written twice: in
-- supabase/migrations (what runs today) and as a new file here. Forward-only in
-- both places (D-93).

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

--
-- Name: analytics; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA analytics;

--
-- Name: SCHEMA analytics; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON SCHEMA analytics IS 'Owned by the analytics service: pre-aggregated snapshots. Holds NO foreign keys to other schemas — deleting a user must not erase last month''s figures (D-47).';

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: daily_active_users; Type: TABLE; Schema: analytics; Owner: -
--

CREATE TABLE analytics.daily_active_users (
    day date NOT NULL,
    active_users bigint DEFAULT 0 NOT NULL,
    new_users bigint DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: daily_conversation_activity; Type: TABLE; Schema: analytics; Owner: -
--

CREATE TABLE analytics.daily_conversation_activity (
    day date NOT NULL,
    conversation_id uuid NOT NULL,
    messages_sent bigint DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: daily_reactions; Type: TABLE; Schema: analytics; Owner: -
--

CREATE TABLE analytics.daily_reactions (
    day date NOT NULL,
    reaction text NOT NULL,
    count bigint DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: daily_user_activity; Type: TABLE; Schema: analytics; Owner: -
--

CREATE TABLE analytics.daily_user_activity (
    day date NOT NULL,
    user_id uuid NOT NULL,
    messages_sent bigint DEFAULT 0 NOT NULL,
    text_count bigint DEFAULT 0 NOT NULL,
    image_count bigint DEFAULT 0 NOT NULL,
    video_count bigint DEFAULT 0 NOT NULL,
    document_count bigint DEFAULT 0 NOT NULL,
    reactions_given bigint DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: TABLE daily_user_activity; Type: COMMENT; Schema: analytics; Owner: -
--

COMMENT ON TABLE analytics.daily_user_activity IS 'Incremented by the analytics consumer, recomputed nightly by the rollup. The primary key is what makes an increment idempotent-safe when paired with processed_events.';

--
-- Name: daily_active_users daily_active_users_pkey; Type: CONSTRAINT; Schema: analytics; Owner: -
--

ALTER TABLE ONLY analytics.daily_active_users
    ADD CONSTRAINT daily_active_users_pkey PRIMARY KEY (day);

--
-- Name: daily_conversation_activity daily_conversation_activity_pkey; Type: CONSTRAINT; Schema: analytics; Owner: -
--

ALTER TABLE ONLY analytics.daily_conversation_activity
    ADD CONSTRAINT daily_conversation_activity_pkey PRIMARY KEY (day, conversation_id);

--
-- Name: daily_reactions daily_reactions_pkey; Type: CONSTRAINT; Schema: analytics; Owner: -
--

ALTER TABLE ONLY analytics.daily_reactions
    ADD CONSTRAINT daily_reactions_pkey PRIMARY KEY (day, reaction);

--
-- Name: daily_user_activity daily_user_activity_pkey; Type: CONSTRAINT; Schema: analytics; Owner: -
--

ALTER TABLE ONLY analytics.daily_user_activity
    ADD CONSTRAINT daily_user_activity_pkey PRIMARY KEY (day, user_id);

--
-- Name: daily_conversation_activity_rank_idx; Type: INDEX; Schema: analytics; Owner: -
--

CREATE INDEX daily_conversation_activity_rank_idx ON analytics.daily_conversation_activity USING btree (day, messages_sent DESC);

--
--


-- The SQS idempotency ledger (D-56). Every consumer keeps one, in its own database.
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

