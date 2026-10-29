-- Baseline for identity, generated, not hand-written: `pg_dump --schema-only
-- --no-owner --no-privileges` of the `identity` schema, plus the sign-up trigger it hangs on `auth.users` on the Supabase database after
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
-- Name: identity; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA identity;

--
-- Name: SCHEMA identity; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON SCHEMA identity IS 'Owned by the identity service: profiles, contacts.';

--
-- Name: handle_new_user(); Type: FUNCTION; Schema: identity; Owner: -
--

CREATE FUNCTION identity.handle_new_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  insert into identity.profiles (id, email, display_name)
  values (
    new.id,
    new.email,
    coalesce(nullif(new.raw_user_meta_data ->> 'display_name', ''), split_part(new.email, '@', 1))
  );
  return new;
end;
$$;

--
-- Name: FUNCTION handle_new_user(); Type: COMMENT; Schema: identity; Owner: -
--

COMMENT ON FUNCTION identity.handle_new_user() IS 'Runs inside the signup transaction. If it fails, the signup fails — there is no orphan account.';

--
-- Name: outbox_admin_changed(); Type: FUNCTION; Schema: identity; Owner: -
--

CREATE FUNCTION identity.outbox_admin_changed() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
declare
  id uuid := gen_random_uuid();
  at timestamptz := clock_timestamp();
begin
  if tg_op = 'UPDATE'
     and (new.email, new.deleted_at) is not distinct from (old.email, old.deleted_at) then
    return null;
  end if;

  insert into identity.outbox (event_id, type, payload, occurred_at)
  values (id, 'AdminChanged', jsonb_build_object(
    'type',       'AdminChanged',
    'eventId',    id,
    'occurredAt', at,
    'userId',     new.user_id,
    'email',      new.email,
    'isAdmin',    new.deleted_at is null
  ), at);
  return null;
end;
$$;

--
-- Name: outbox_block_changed(); Type: FUNCTION; Schema: identity; Owner: -
--

CREATE FUNCTION identity.outbox_block_changed() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
declare
  id uuid := gen_random_uuid();
  at timestamptz := clock_timestamp();
begin
  if tg_op = 'UPDATE' and new.deleted_at is not distinct from old.deleted_at then
    return null;
  end if;

  insert into identity.outbox (event_id, type, payload, occurred_at)
  values (id, 'BlockChanged', jsonb_build_object(
    'type',       'BlockChanged',
    'eventId',    id,
    'occurredAt', at,
    'blockerId',  new.blocker_id,
    'blockedId',  new.blocked_id,
    'deletedAt',  new.deleted_at
  ), at);
  return null;
end;
$$;

--
-- Name: outbox_profile_changed(); Type: FUNCTION; Schema: identity; Owner: -
--

CREATE FUNCTION identity.outbox_profile_changed() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
declare
  id uuid := gen_random_uuid();
  at timestamptz := clock_timestamp();
begin
  -- `updated_at` moves on every update; only a change someone else could see
  -- is worth an event.
  if tg_op = 'UPDATE'
     and (new.email, new.display_name, new.avatar_url, new.deleted_at)
         is not distinct from (old.email, old.display_name, old.avatar_url, old.deleted_at) then
    return null;
  end if;

  insert into identity.outbox (event_id, type, payload, occurred_at)
  values (id, 'ProfileChanged', jsonb_build_object(
    'type',        'ProfileChanged',
    'eventId',     id,
    'occurredAt',  at,
    'userId',      new.id,
    'email',       new.email,
    'displayName', new.display_name,
    'avatarUrl',   new.avatar_url,
    'createdAt',   new.created_at,
    'deletedAt',   new.deleted_at
  ), at);
  return null;
end;
$$;

--
-- Name: touch_updated_at(); Type: FUNCTION; Schema: identity; Owner: -
--

CREATE FUNCTION identity.touch_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  new.updated_at := now();
  return new;
end;
$$;

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: account_deletions; Type: TABLE; Schema: identity; Owner: -
--

CREATE TABLE identity.account_deletions (
    user_id uuid NOT NULL,
    requested_by uuid NOT NULL,
    reason text,
    status text DEFAULT 'pending'::text NOT NULL,
    steps_done text[] DEFAULT '{}'::text[] NOT NULL,
    blocked_reason text,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone
);

--
-- Name: TABLE account_deletions; Type: COMMENT; Schema: identity; Owner: -
--

COMMENT ON TABLE identity.account_deletions IS 'One row per account deletion request. The identity service works the queue; the database enforces nothing about the order, because the order is business logic (FR-1, FR-2.5).';

--
-- Name: admin_audit; Type: TABLE; Schema: identity; Owner: -
--

CREATE TABLE identity.admin_audit (
    id uuid NOT NULL,
    actor_id uuid NOT NULL,
    action text NOT NULL,
    target_id uuid NOT NULL,
    reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: admins; Type: TABLE; Schema: identity; Owner: -
--

CREATE TABLE identity.admins (
    user_id uuid NOT NULL,
    email text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone
);

--
-- Name: blocks; Type: TABLE; Schema: identity; Owner: -
--

CREATE TABLE identity.blocks (
    blocker_id uuid NOT NULL,
    blocked_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone
);

--
-- Name: contacts; Type: TABLE; Schema: identity; Owner: -
--

CREATE TABLE identity.contacts (
    owner_id uuid NOT NULL,
    contact_id uuid NOT NULL,
    alias text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone
);

--
-- Name: friend_requests; Type: TABLE; Schema: identity; Owner: -
--

CREATE TABLE identity.friend_requests (
    id uuid NOT NULL,
    from_user_id uuid NOT NULL,
    to_user_id uuid NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    responded_at timestamp with time zone,
    deleted_at timestamp with time zone
);

--
-- Name: outbox; Type: TABLE; Schema: identity; Owner: -
--

CREATE TABLE identity.outbox (
    event_id uuid NOT NULL,
    type text NOT NULL,
    payload jsonb NOT NULL,
    occurred_at timestamp with time zone NOT NULL,
    published_at timestamp with time zone
);

--
-- Name: TABLE outbox; Type: COMMENT; Schema: identity; Owner: -
--

COMMENT ON TABLE identity.outbox IS 'D-130. Events waiting to be published; written by triggers, drained by the outbox relay.';

--
-- Name: profiles; Type: TABLE; Schema: identity; Owner: -
--

CREATE TABLE identity.profiles (
    id uuid NOT NULL,
    email text NOT NULL,
    display_name text NOT NULL,
    avatar_url text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone
);

--
-- Name: TABLE profiles; Type: COMMENT; Schema: identity; Owner: -
--

COMMENT ON TABLE identity.profiles IS 'One row per auth.users row, created by the on_auth_user_created trigger.';

--
-- Name: account_deletions account_deletions_pkey; Type: CONSTRAINT; Schema: identity; Owner: -
--

ALTER TABLE ONLY identity.account_deletions
    ADD CONSTRAINT account_deletions_pkey PRIMARY KEY (user_id);

--
-- Name: admin_audit admin_audit_pkey; Type: CONSTRAINT; Schema: identity; Owner: -
--

ALTER TABLE ONLY identity.admin_audit
    ADD CONSTRAINT admin_audit_pkey PRIMARY KEY (id);

--
-- Name: admins admins_pkey; Type: CONSTRAINT; Schema: identity; Owner: -
--

ALTER TABLE ONLY identity.admins
    ADD CONSTRAINT admins_pkey PRIMARY KEY (user_id);

--
-- Name: blocks blocks_pkey; Type: CONSTRAINT; Schema: identity; Owner: -
--

ALTER TABLE ONLY identity.blocks
    ADD CONSTRAINT blocks_pkey PRIMARY KEY (blocker_id, blocked_id);

--
-- Name: contacts contacts_pkey; Type: CONSTRAINT; Schema: identity; Owner: -
--

ALTER TABLE ONLY identity.contacts
    ADD CONSTRAINT contacts_pkey PRIMARY KEY (owner_id, contact_id);

--
-- Name: friend_requests friend_requests_pkey; Type: CONSTRAINT; Schema: identity; Owner: -
--

ALTER TABLE ONLY identity.friend_requests
    ADD CONSTRAINT friend_requests_pkey PRIMARY KEY (id);

--
-- Name: outbox outbox_pkey; Type: CONSTRAINT; Schema: identity; Owner: -
--

ALTER TABLE ONLY identity.outbox
    ADD CONSTRAINT outbox_pkey PRIMARY KEY (event_id);

--
-- Name: profiles profiles_pkey; Type: CONSTRAINT; Schema: identity; Owner: -
--

ALTER TABLE ONLY identity.profiles
    ADD CONSTRAINT profiles_pkey PRIMARY KEY (id);

--
-- Name: account_deletions_pending_idx; Type: INDEX; Schema: identity; Owner: -
--

CREATE INDEX account_deletions_pending_idx ON identity.account_deletions USING btree (requested_at) WHERE (status = ANY (ARRAY['pending'::text, 'in_progress'::text]));

--
-- Name: admin_audit_target_idx; Type: INDEX; Schema: identity; Owner: -
--

CREATE INDEX admin_audit_target_idx ON identity.admin_audit USING btree (target_id, created_at DESC);

--
-- Name: blocks_blocked_idx; Type: INDEX; Schema: identity; Owner: -
--

CREATE INDEX blocks_blocked_idx ON identity.blocks USING btree (blocked_id) WHERE (deleted_at IS NULL);

--
-- Name: contacts_owner_idx; Type: INDEX; Schema: identity; Owner: -
--

CREATE INDEX contacts_owner_idx ON identity.contacts USING btree (owner_id) WHERE (deleted_at IS NULL);

--
-- Name: friend_requests_from_idx; Type: INDEX; Schema: identity; Owner: -
--

CREATE INDEX friend_requests_from_idx ON identity.friend_requests USING btree (from_user_id) WHERE (deleted_at IS NULL);

--
-- Name: friend_requests_live_pair_idx; Type: INDEX; Schema: identity; Owner: -
--

CREATE UNIQUE INDEX friend_requests_live_pair_idx ON identity.friend_requests USING btree (LEAST(from_user_id, to_user_id), GREATEST(from_user_id, to_user_id)) WHERE ((deleted_at IS NULL) AND (status = ANY (ARRAY['pending'::text, 'accepted'::text])));

--
-- Name: friend_requests_to_idx; Type: INDEX; Schema: identity; Owner: -
--

CREATE INDEX friend_requests_to_idx ON identity.friend_requests USING btree (to_user_id) WHERE (deleted_at IS NULL);

--
-- Name: outbox_unpublished; Type: INDEX; Schema: identity; Owner: -
--

CREATE INDEX outbox_unpublished ON identity.outbox USING btree (occurred_at) WHERE (published_at IS NULL);

--
-- Name: profiles_display_name_idx; Type: INDEX; Schema: identity; Owner: -
--

CREATE INDEX profiles_display_name_idx ON identity.profiles USING btree (lower(display_name)) WHERE (deleted_at IS NULL);

--
-- Name: profiles_email_idx; Type: INDEX; Schema: identity; Owner: -
--

CREATE INDEX profiles_email_idx ON identity.profiles USING btree (lower(email)) WHERE (deleted_at IS NULL);

--
-- Name: admins admins_outbox; Type: TRIGGER; Schema: identity; Owner: -
--

CREATE TRIGGER admins_outbox AFTER INSERT OR UPDATE ON identity.admins FOR EACH ROW EXECUTE FUNCTION identity.outbox_admin_changed();

--
-- Name: blocks blocks_outbox; Type: TRIGGER; Schema: identity; Owner: -
--

CREATE TRIGGER blocks_outbox AFTER INSERT OR UPDATE ON identity.blocks FOR EACH ROW EXECUTE FUNCTION identity.outbox_block_changed();

--
-- Name: profiles profiles_outbox; Type: TRIGGER; Schema: identity; Owner: -
--

CREATE TRIGGER profiles_outbox AFTER INSERT OR UPDATE ON identity.profiles FOR EACH ROW EXECUTE FUNCTION identity.outbox_profile_changed();

--
-- Name: profiles profiles_touch_updated_at; Type: TRIGGER; Schema: identity; Owner: -
--

CREATE TRIGGER profiles_touch_updated_at BEFORE UPDATE ON identity.profiles FOR EACH ROW EXECUTE FUNCTION identity.touch_updated_at();

--
--


-- Sign-up creates the profile in the same transaction (D-36). The trigger lives
-- on Supabase Auth's table, so pg_dump of `identity` leaves it out. Guarded so
-- the baseline also applies where there is no auth schema.
do $$
begin
  if to_regclass('auth.users') is not null then
    create trigger on_auth_user_created after insert on auth.users
      for each row execute function identity.handle_new_user();
  end if;
end $$;
