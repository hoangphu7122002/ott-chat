-- Baseline for notification, generated, not hand-written: `pg_dump --schema-only
-- --no-owner --no-privileges` of the `notification` schema on the Supabase database after
-- `supabase db reset` on 2026-10-29 — the state of the old central
-- supabase/migrations folder up to 20261029120000_identity_block_outbox.sql,
-- which this file and its siblings replace (git history keeps them).
--
-- On a database where this schema already exists, scripts/service-migrate.sh
-- records this file instead of running it.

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
-- Name: notification; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA notification;

--
-- Name: SCHEMA notification; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON SCHEMA notification IS 'Owned by the notification service: in-app notification records (release #5, T2, FR-8.1/8.2).';

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: notifications; Type: TABLE; Schema: notification; Owner: -
--

CREATE TABLE notification.notifications (
    id uuid NOT NULL,
    recipient_id uuid NOT NULL,
    type text NOT NULL,
    conversation_id uuid NOT NULL,
    message_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    preview text,
    reaction text,
    coalesce_count integer DEFAULT 1 NOT NULL,
    read_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone
);

--
-- Name: TABLE notifications; Type: COMMENT; Schema: notification; Owner: -
--

COMMENT ON TABLE notification.notifications IS 'One row per in-app notification. A "reaction" row may be updated in place while new reactions keep coalescing into it (FR-8.2); a "message" row is written once.';

--
-- Name: notifications notifications_pkey; Type: CONSTRAINT; Schema: notification; Owner: -
--

ALTER TABLE ONLY notification.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);

--
-- Name: notifications_reaction_open_unique; Type: INDEX; Schema: notification; Owner: -
--

CREATE UNIQUE INDEX notifications_reaction_open_unique ON notification.notifications USING btree (recipient_id, message_id) WHERE ((deleted_at IS NULL) AND (type = 'reaction'::text));

--
-- Name: notifications_recipient_idx; Type: INDEX; Schema: notification; Owner: -
--

CREATE INDEX notifications_recipient_idx ON notification.notifications USING btree (recipient_id, created_at DESC) WHERE (deleted_at IS NULL);

--
--

