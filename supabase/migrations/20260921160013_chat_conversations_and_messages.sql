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
-- No foreign key in this schema names `identity` either (D-102). Cross-schema
-- keys are the one thing that genuinely ties two services together: they make
-- splitting a service a schema migration rather than a connection-string change.
-- Instead, chat keeps its own projection of identity's key space — chat.user_refs
-- — and every reference inside chat points there. Integrity inside the service
-- stays enforced by the database; the boundary between services does not.

-- ─── chat's projection of identity ──────────────────────────────────────────
-- One row per user chat has been told about. Populated at the boundary, when a
-- user is first added to a conversation, after the identity service has confirmed
-- they exist — an anti-corruption layer, in one table.
--
-- ⚠️ What this guarantees is "a user chat knows about", NOT "a user identity still
-- has". It is weaker than a real foreign key and stronger than a bare uuid column.
-- That is the trade-off, and the report should say it in those words.
create table if not exists chat.user_refs (
  user_id    uuid        primary key,          -- mirrors identity.profiles.id, no FK
  created_at timestamptz not null default now()
);

comment on table chat.user_refs is
  'chat''s local key projection. No foreign key to identity: that is what keeps this schema portable (D-102).';

create table if not exists chat.conversations (
  id           uuid        primary key,                      -- UUID v7, time-sortable
  kind         text        not null check (kind in ('direct', 'group')),
  name         text,                                          -- groups only
  avatar_url   text,
  owner_id     uuid        references chat.user_refs (user_id) on delete restrict, -- FR-2.1, groups only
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
  direct_key   text unique,

  constraint conversations_group_has_name  check (kind <> 'group'  or name is not null),
  constraint conversations_direct_has_key  check (kind <> 'direct' or direct_key is not null),
  constraint conversations_group_has_owner check (kind <> 'group'  or owner_id is not null)
);

comment on column chat.conversations.last_message_seq is
  'Denormalised for the conversation list. Kept correct by trigger, in the same transaction as the INSERT (D-41).';

-- ─── membership ─────────────────────────────────────────────────────────────
create table if not exists chat.conversation_members (
  conversation_id uuid        not null references chat.conversations (id) on delete restrict,
  user_id         uuid        not null references chat.user_refs (user_id) on delete restrict,
  role            text        not null default 'member' check (role in ('owner', 'member')),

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
  conversation_id uuid        not null references chat.conversations (id) on delete restrict,
  sender_id       uuid        not null references chat.user_refs (user_id) on delete restrict,

  kind            text        not null check (kind in ('text', 'image', 'video', 'document')),
  body            text,                                       -- text content, including emoji (FR-5.1)
  media_key       text,                                       -- S3 object key (FR-5.2 … 5.4)
  media_meta      jsonb,                                      -- size, mime, duration, thumbnail key

  -- D-48: the sole authority on display order. Globally monotonic, so it is also
  -- the cursor for pagination (FR-3.2) and for delta sync (FR-9.3).
  seq             bigint      generated always as identity,

  -- D-08: the client generates this before sending. A retry after a dropped ack
  -- returns the existing row instead of creating a second message.
  client_msg_id   uuid        not null,

  reply_to_id     uuid        references chat.messages (id) on delete restrict,  -- FR-5.7

  -- FR-5.6 retract by the sender, FR-7.2 retract by moderation.
  retracted_at     timestamptz,
  retracted_by     uuid references chat.user_refs (user_id) on delete restrict,
  retracted_reason text,

  created_at      timestamptz not null default now(),
  deleted_at      timestamptz,                                -- NFR-10

  constraint messages_seq_unique   unique (seq),
  constraint messages_client_id_unique unique (conversation_id, client_msg_id),
  constraint messages_text_has_body  check (kind <> 'text' or body is not null),
  constraint messages_media_has_key  check (kind = 'text' or media_key is not null)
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
  message_id uuid        not null references chat.messages (id) on delete restrict,
  user_id    uuid        not null references chat.user_refs (user_id) on delete restrict,

  -- The CODE, never the character. A stored '❤️' is a rendering decision frozen
  -- into the data, and it cannot be counted by type (FR-6.5).
  reaction   text        not null check (reaction in ('like', 'heart', 'haha', 'wow', 'sad', 'angry')),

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
