-- Baseline for the chat service's own database (Neon project ott-chat-<env>).
--
-- GENERATED, not hand-written: `pg_dump --schema-only --no-owner --no-privileges`
-- of the `chat` schema on the Supabase database after `supabase db reset`
-- on 2026-10-29, i.e. the state of supabase/migrations up to
-- 20261003020000_identity_admin_audit.sql. Generated so the two cannot differ
-- by a transcription slip; `make neon-schema-diff` proves they still do not.
--
-- Until chat is cut over, every change to this schema is written twice: in
-- supabase/migrations (what runs today) and as a new file here. Forward-only in
-- both places (D-93).

-- Supabase keeps extensions in their own schema; chat.unaccent_immutable() names it.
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

--
-- Name: chat; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA chat;

--
-- Name: SCHEMA chat; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON SCHEMA chat IS 'Owned by the chat service: conversations, membership, messages, reactions.';

--
-- Name: bump_message_changed_seq(); Type: FUNCTION; Schema: chat; Owner: -
--

CREATE FUNCTION chat.bump_message_changed_seq() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  if new.retracted_at is distinct from old.retracted_at
     or new.body is distinct from old.body then
    new.changed_seq := nextval(pg_catalog.pg_get_serial_sequence('chat.messages', 'seq'));
  end if;
  return new;
end;
$$;

--
-- Name: bump_message_changed_seq_for_reaction(); Type: FUNCTION; Schema: chat; Owner: -
--

CREATE FUNCTION chat.bump_message_changed_seq_for_reaction() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  update chat.messages
     set changed_seq = nextval(pg_catalog.pg_get_serial_sequence('chat.messages', 'seq'))
   where id = coalesce(new.message_id, old.message_id);
  return null;
end;
$$;

--
-- Name: set_joined_at_seq(); Type: FUNCTION; Schema: chat; Owner: -
--

CREATE FUNCTION chat.set_joined_at_seq() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  if new.joined_at_seq = 0 then
    select coalesce(c.last_message_seq, 0) into new.joined_at_seq
      from chat.conversations c where c.id = new.conversation_id;
  end if;
  return new;
end;
$$;

--
-- Name: touch_conversation_summary(); Type: FUNCTION; Schema: chat; Owner: -
--

CREATE FUNCTION chat.touch_conversation_summary() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  update chat.conversations
     set last_message_seq     = new.seq,
         last_message_preview = left(coalesce(new.body, '[' || new.kind || ']'), 120),
         last_message_at      = new.created_at,
         updated_at           = now()
   where id = new.conversation_id;
  return new;
end;
$$;

--
-- Name: unaccent_immutable(text); Type: FUNCTION; Schema: chat; Owner: -
--

CREATE FUNCTION chat.unaccent_immutable(value text) RETURNS text
    LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
    SET search_path TO ''
    AS $$
  select extensions.unaccent('extensions.unaccent'::regdictionary, value)
$$;

--
-- Name: FUNCTION unaccent_immutable(value text); Type: COMMENT; Schema: chat; Owner: -
--

COMMENT ON FUNCTION chat.unaccent_immutable(value text) IS 'D-123. unaccent() pinned to one dictionary, so it may appear in an index expression.';

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: conversation_members; Type: TABLE; Schema: chat; Owner: -
--

CREATE TABLE chat.conversation_members (
    conversation_id uuid NOT NULL,
    user_id uuid NOT NULL,
    role text DEFAULT 'member'::text NOT NULL,
    joined_at_seq bigint DEFAULT 0 NOT NULL,
    last_delivered_seq bigint DEFAULT 0 NOT NULL,
    last_read_seq bigint DEFAULT 0 NOT NULL,
    joined_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone
);

--
-- Name: conversations; Type: TABLE; Schema: chat; Owner: -
--

CREATE TABLE chat.conversations (
    id uuid NOT NULL,
    kind text NOT NULL,
    name text,
    avatar_url text,
    owner_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    last_message_seq bigint,
    last_message_preview text,
    last_message_at timestamp with time zone,
    direct_key text
);

--
-- Name: COLUMN conversations.last_message_seq; Type: COMMENT; Schema: chat; Owner: -
--

COMMENT ON COLUMN chat.conversations.last_message_seq IS 'Denormalised for the conversation list. Kept correct by trigger, in the same transaction as the INSERT (D-41).';

--
-- Name: messages; Type: TABLE; Schema: chat; Owner: -
--

CREATE TABLE chat.messages (
    id uuid NOT NULL,
    conversation_id uuid NOT NULL,
    sender_id uuid NOT NULL,
    kind text NOT NULL,
    body text,
    media_key text,
    media_meta jsonb,
    seq bigint NOT NULL,
    client_msg_id uuid NOT NULL,
    reply_to_id uuid,
    retracted_at timestamp with time zone,
    retracted_by uuid,
    retracted_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    changed_seq bigint,
    system_event jsonb
);

--
-- Name: COLUMN messages.system_event; Type: COMMENT; Schema: chat; Owner: -
--

COMMENT ON COLUMN chat.messages.system_event IS 'D-121. SystemEventDto for kind = ''system''; NULL otherwise.';

--
-- Name: messages_seq_seq; Type: SEQUENCE; Schema: chat; Owner: -
--

ALTER TABLE chat.messages ALTER COLUMN seq ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME chat.messages_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

--
-- Name: reactions; Type: TABLE; Schema: chat; Owner: -
--

CREATE TABLE chat.reactions (
    message_id uuid NOT NULL,
    user_id uuid NOT NULL,
    reaction text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: conversation_members conversation_members_pkey; Type: CONSTRAINT; Schema: chat; Owner: -
--

ALTER TABLE ONLY chat.conversation_members
    ADD CONSTRAINT conversation_members_pkey PRIMARY KEY (conversation_id, user_id);

--
-- Name: conversations conversations_direct_key_key; Type: CONSTRAINT; Schema: chat; Owner: -
--

ALTER TABLE ONLY chat.conversations
    ADD CONSTRAINT conversations_direct_key_key UNIQUE (direct_key);

--
-- Name: conversations conversations_pkey; Type: CONSTRAINT; Schema: chat; Owner: -
--

ALTER TABLE ONLY chat.conversations
    ADD CONSTRAINT conversations_pkey PRIMARY KEY (id);

--
-- Name: messages messages_client_id_unique; Type: CONSTRAINT; Schema: chat; Owner: -
--

ALTER TABLE ONLY chat.messages
    ADD CONSTRAINT messages_client_id_unique UNIQUE (conversation_id, client_msg_id);

--
-- Name: CONSTRAINT messages_client_id_unique ON messages; Type: COMMENT; Schema: chat; Owner: -
--

COMMENT ON CONSTRAINT messages_client_id_unique ON chat.messages IS 'D-08. This is what makes a retry safe: the second INSERT conflicts and the server returns the first seq.';

--
-- Name: messages messages_pkey; Type: CONSTRAINT; Schema: chat; Owner: -
--

ALTER TABLE ONLY chat.messages
    ADD CONSTRAINT messages_pkey PRIMARY KEY (id);

--
-- Name: messages messages_seq_unique; Type: CONSTRAINT; Schema: chat; Owner: -
--

ALTER TABLE ONLY chat.messages
    ADD CONSTRAINT messages_seq_unique UNIQUE (seq);

--
-- Name: reactions reactions_pkey; Type: CONSTRAINT; Schema: chat; Owner: -
--

ALTER TABLE ONLY chat.reactions
    ADD CONSTRAINT reactions_pkey PRIMARY KEY (message_id, user_id);

--
-- Name: conversation_members_user_idx; Type: INDEX; Schema: chat; Owner: -
--

CREATE INDEX conversation_members_user_idx ON chat.conversation_members USING btree (user_id) WHERE (deleted_at IS NULL);

--
-- Name: messages_body_search_idx; Type: INDEX; Schema: chat; Owner: -
--

CREATE INDEX messages_body_search_idx ON chat.messages USING gin (to_tsvector('simple'::regconfig, chat.unaccent_immutable(COALESCE(body, ''::text)))) WHERE (deleted_at IS NULL);

--
-- Name: messages_conversation_kind_seq_idx; Type: INDEX; Schema: chat; Owner: -
--

CREATE INDEX messages_conversation_kind_seq_idx ON chat.messages USING btree (conversation_id, kind, seq DESC) WHERE (deleted_at IS NULL);

--
-- Name: messages_conversation_seq_idx; Type: INDEX; Schema: chat; Owner: -
--

CREATE INDEX messages_conversation_seq_idx ON chat.messages USING btree (conversation_id, seq DESC) WHERE (deleted_at IS NULL);

--
-- Name: messages_seq_idx; Type: INDEX; Schema: chat; Owner: -
--

CREATE INDEX messages_seq_idx ON chat.messages USING btree (seq) WHERE (deleted_at IS NULL);

--
-- Name: messages_sync_key_idx; Type: INDEX; Schema: chat; Owner: -
--

CREATE INDEX messages_sync_key_idx ON chat.messages USING btree (GREATEST(seq, COALESCE(changed_seq, (0)::bigint)));

--
-- Name: conversation_members members_set_joined_at_seq; Type: TRIGGER; Schema: chat; Owner: -
--

CREATE TRIGGER members_set_joined_at_seq BEFORE INSERT ON chat.conversation_members FOR EACH ROW EXECUTE FUNCTION chat.set_joined_at_seq();

--
-- Name: messages messages_bump_changed_seq; Type: TRIGGER; Schema: chat; Owner: -
--

CREATE TRIGGER messages_bump_changed_seq BEFORE UPDATE ON chat.messages FOR EACH ROW EXECUTE FUNCTION chat.bump_message_changed_seq();

--
-- Name: messages messages_touch_summary; Type: TRIGGER; Schema: chat; Owner: -
--

CREATE TRIGGER messages_touch_summary AFTER INSERT ON chat.messages FOR EACH ROW EXECUTE FUNCTION chat.touch_conversation_summary();

--
-- Name: reactions reactions_bump_message_changed_seq; Type: TRIGGER; Schema: chat; Owner: -
--

CREATE TRIGGER reactions_bump_message_changed_seq AFTER INSERT OR DELETE OR UPDATE ON chat.reactions FOR EACH ROW EXECUTE FUNCTION chat.bump_message_changed_seq_for_reaction();

--
--

