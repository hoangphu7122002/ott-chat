-- chat.* — conversations, membership, messages, reactions.
--
-- The chat service owns membership, not identity (D-49): membership is an
-- authorisation input, and authorisation must never read eventually-consistent
-- data. A permission check here is a local join, with no replication lag.
--
-- FR-2, FR-3, FR-4, FR-5

-- ─── conversations ──────────────────────────────────────────────────────────
-- No ON DELETE CASCADE anywhere. Removing a member must not remove what they
-- said: a group's history belongs to the group, not to whoever is still in it.
-- Deletion is a soft-delete sweep the identity service performs in a defined
-- order, recorded in identity.account_deletions (NFR-10).
--
-- No foreign key in this schema names `identity` either (D-103). Cross-schema
-- keys are the one thing that genuinely ties two services together: they make
-- splitting a service a schema migration rather than a connection-string change.
--
-- So a user id in chat is a plain uuid, and the application is responsible for it
-- being real. There is no projection table mirroring identity's key space: that
-- would tax every path that first mentions a user with an upsert, forever, in
-- every service, to catch a class of bug the deletion design already handles —
-- nothing here is ever hard-deleted (NFR-10), so a referenced row does not
-- vanish.
--
-- ⚠️ Say this plainly in the report: integrity across the identity/chat boundary
-- is application logic and soft deletes, not a database constraint. That is the
-- trade-off, and it is the price of a schema that can be lifted out whole.
--
-- There are no foreign keys inside chat either (D-104). Every id column names
-- what it refers to in a comment, and that is the whole of it: relationships are
-- enforced by the code that writes them and kept resolvable by soft deletes,
-- because nothing here is ever hard-deleted (NFR-10).
--
-- ⚠️ The cost is real and belongs in the report: a message whose conversation_id
-- names no conversation is accepted, and shows up as a join returning nothing.
-- Integration tests at the service boundary are the only place that is caught.

create table if not exists chat.conversations (
  id           uuid        primary key,                      -- UUID v7, time-sortable
  kind         text        not null,                         -- 'direct' | 'group'; the list lives in domain/ (D-105)
  name         text,                                          -- groups only
  avatar_url   text,
  owner_id     uuid,                                          -- identity.profiles.id; no FK (D-103). FR-2.1, groups only
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz,                                   -- NFR-10

  -- The conversation-list screen reads these instead of aggregating over
  -- messages. Written in the SAME transaction as the message (D-41), which is
  -- why the read-model consumer was deleted: an async consumer would have made
  -- the unread badge briefly wrong for no benefit.
  last_message_seq     bigint,
  last_message_preview text,
  last_message_at      timestamptz,

  -- A direct conversation must be unique for a pair. Normalised as
  -- least(a,b) || ':' || greatest(a,b) so (An,Binh) and (Binh,An) collide.
  -- UNIQUE stays: it is not a rule the code repeats, it is the mechanism that
  -- makes "open a direct conversation" idempotent — a second attempt conflicts
  -- instead of creating a duplicate. D-105 removes rules, not mechanisms.
  direct_key   text unique
);

comment on column chat.conversations.last_message_seq is
  'Denormalised for the conversation list. Kept correct by trigger, in the same transaction as the INSERT (D-41).';

-- ─── membership ─────────────────────────────────────────────────────────────
create table if not exists chat.conversation_members (
  conversation_id uuid        not null,                     -- chat.conversations.id; no FK (D-104)
  user_id         uuid        not null,                     -- identity.profiles.id; no FK (D-104)
  role            text        not null default 'member',    -- 'owner' | 'member'; the list lives in domain/ (D-105)

  -- FR-4.3: a new member sees nothing sent before they joined.
  joined_at_seq   bigint      not null default 0,

  -- D-09: two columns instead of a receipts table. Rows scale with members, not
  -- with members × messages. Per user, not per device, so reading on the phone
  -- clears the badge on the desktop (FR-9.2).
  last_delivered_seq bigint   not null default 0,
  last_read_seq      bigint   not null default 0,

  joined_at       timestamptz not null default now(),
  deleted_at      timestamptz,                                -- left or removed (FR-2.4, FR-2.5)

  primary key (conversation_id, user_id)
);

-- The authorisation query: "is this user still in this conversation?" (FR-2.4)
create index if not exists conversation_members_user_idx
  on chat.conversation_members (user_id) where deleted_at is null;

-- ─── messages ───────────────────────────────────────────────────────────────
create table if not exists chat.messages (
  id              uuid        primary key,                    -- UUID v7
  conversation_id uuid        not null,                     -- chat.conversations.id; no FK (D-104)
  sender_id       uuid        not null,                     -- identity.profiles.id; no FK (D-104)

  kind            text        not null,                     -- 'text' | 'image' | 'video' | 'document'; grows in domain/ (D-105)
  body            text,                                       -- text content, including emoji (FR-5.1)
  media_key       text,                                       -- S3 object key (FR-5.2 … 5.4)
  media_meta      jsonb,                                      -- size, mime, duration, thumbnail key

  -- D-48: the sole authority on display order. Globally monotonic, so it is also
  -- the cursor for pagination (FR-3.2) and for delta sync (FR-9.3).
  seq             bigint      generated always as identity,

  -- D-08: the client generates this before sending. A retry after a dropped ack
  -- returns the existing row instead of creating a second message.
  client_msg_id   uuid        not null,

  reply_to_id     uuid,                                     -- chat.messages.id; no FK (D-104). FR-5.7

  -- FR-5.6 retract by the sender, FR-7.2 retract by moderation.
  retracted_at     timestamptz,
  retracted_by     uuid,                                    -- identity.profiles.id; no FK (D-103)
  retracted_reason text,

  created_at      timestamptz not null default now(),
  deleted_at      timestamptz,                                -- NFR-10

  -- Both UNIQUE, and both mechanisms the code depends on rather than rules it
  -- repeats: seq is the order clients sort by, and (conversation_id,
  -- client_msg_id) is what makes a resend safe. They stay (D-105).
  constraint messages_seq_unique       unique (seq),
  constraint messages_client_id_unique unique (conversation_id, client_msg_id)
);

comment on constraint messages_client_id_unique on chat.messages is
  'D-08. This is what makes a retry safe: the second INSERT conflicts and the server returns the first seq.';

-- History pages read backwards from a cursor. Never OFFSET (FR-3.2, NFR-2).
create index if not exists messages_conversation_seq_idx
  on chat.messages (conversation_id, seq desc) where deleted_at is null;

-- FR-9.3: GET /v1/sync?since=<seq> — cheap because seq is globally monotonic.
create index if not exists messages_seq_idx on chat.messages (seq) where deleted_at is null;

-- ─── reactions ──────────────────────────────────────────────────────────────
-- FR-5.5. One per user per message: tapping again replaces, so the primary key
-- carries the rule rather than the application.
create table if not exists chat.reactions (
  message_id uuid        not null,                          -- chat.messages.id; no FK (D-104)
  user_id    uuid        not null,                          -- identity.profiles.id; no FK (D-103)

  -- The CODE, never the character. A stored '❤️' is a rendering decision frozen
  -- into the data, and it cannot be counted by type (FR-6.5).
  --
  -- No list here: this is the vocabulary most likely to grow, and a new reaction
  -- should be a domain change, not a migration (D-105).
  reaction   text        not null,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  primary key (message_id, user_id)
);

-- ─── the summary stays correct, atomically ──────────────────────────────────
-- A trigger rather than application code: this is a data-integrity invariant, and
-- the one thing a DBMS is better at than a use case is never forgetting.
create or replace function chat.touch_conversation_summary()
returns trigger
language plpgsql
set search_path = ''
as $$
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

drop trigger if exists messages_touch_summary on chat.messages;
create trigger messages_touch_summary
  after insert on chat.messages
  for each row execute function chat.touch_conversation_summary();

-- ─── a new member starts from now ───────────────────────────────────────────
-- FR-4.3, set here so it cannot be forgotten at a call site.
create or replace function chat.set_joined_at_seq()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.joined_at_seq = 0 then
    select coalesce(c.last_message_seq, 0) into new.joined_at_seq
      from chat.conversations c where c.id = new.conversation_id;
  end if;
  return new;
end;
$$;

drop trigger if exists members_set_joined_at_seq on chat.conversation_members;
create trigger members_set_joined_at_seq
  before insert on chat.conversation_members
  for each row execute function chat.set_joined_at_seq();
