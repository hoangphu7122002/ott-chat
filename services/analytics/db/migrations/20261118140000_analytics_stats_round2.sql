-- Statistics round 2 (D-150): richer per-user figures from what MessageSent already carries.
--
-- Nothing here adds a write per event beyond what each figure needs: the new
-- per-user columns fold into the SAME daily_user_activity upsert, the one
-- membership-change table is written only when a conversation's member list
-- actually changes, and "received" is derived at read time (no per-recipient
-- fan-out). Forward-only (D-93). analytics' schema lives here only (D-129).
--
-- No foreign keys, no CHECK constraints (D-104, D-105). No deleted_at on these tables,
-- as on every analytics.daily_* rollup: they are aggregates or intervals (a membership
-- ends by setting to_day, which is its soft delete), and an erased user's rows are
-- handled by account-erasure (D-147), not by a flag. The hour columns are
-- UTC hour-of-day counts of messages sent; the client shifts them to local time.

alter table analytics.daily_user_activity
  add column reply_count   bigint not null default 0,
  add column forward_count bigint not null default 0,
  add column mention_count bigint not null default 0,
  add column media_bytes   bigint not null default 0,
  add column h00 integer not null default 0,
  add column h01 integer not null default 0,
  add column h02 integer not null default 0,
  add column h03 integer not null default 0,
  add column h04 integer not null default 0,
  add column h05 integer not null default 0,
  add column h06 integer not null default 0,
  add column h07 integer not null default 0,
  add column h08 integer not null default 0,
  add column h09 integer not null default 0,
  add column h10 integer not null default 0,
  add column h11 integer not null default 0,
  add column h12 integer not null default 0,
  add column h13 integer not null default 0,
  add column h14 integer not null default 0,
  add column h15 integer not null default 0,
  add column h16 integer not null default 0,
  add column h17 integer not null default 0,
  add column h18 integer not null default 0,
  add column h19 integer not null default 0,
  add column h20 integer not null default 0,
  add column h21 integer not null default 0,
  add column h22 integer not null default 0,
  add column h23 integer not null default 0;

-- A user's messages per conversation per day: "my top conversations", and the
-- "sent" half of received = (conversation total) - (what I sent there).
-- Keyed user-first: every read is one user's range. Erasure DELETES a user's
-- rows (D-147): the conversation totals already live in daily_conversation_activity.
create table analytics.daily_user_conversation_activity (
  user_id         uuid        not null,        -- identity.profiles.id; no FK (D-104)
  day             date        not null,
  conversation_id uuid        not null,        -- chat.conversations.id; no FK (D-104)
  messages_sent   bigint      not null default 0,
  updated_at      timestamptz not null default now(),
  primary key (user_id, day, conversation_id)
);

-- Who is in a conversation, by interval of UTC days [from_day, to_day]
-- (to_day null = still a member), maintained from MessageSent.memberIds.
-- Lets "messages received" be computed at read time instead of written once
-- per recipient per message. Day-granular: joining or leaving mid-day counts
-- that whole day.
create table analytics.conversation_members (
  conversation_id uuid not null,               -- chat.conversations.id; no FK (D-104)
  user_id         uuid not null,               -- identity.profiles.id; no FK (D-104)
  from_day        date not null,
  to_day          date,
  primary key (conversation_id, user_id, from_day)
);

create index conversation_members_user on analytics.conversation_members (user_id);

-- The member list last applied for a conversation, as a digest: one primary-key
-- read per message says "unchanged, do nothing". snapshot_at makes it
-- newest-wins when the queue delivers out of order.
create table analytics.conversation_member_state (
  conversation_id uuid        primary key,     -- chat.conversations.id; no FK (D-104)
  members_digest  text        not null,
  snapshot_at     timestamptz not null,
  updated_at      timestamptz not null default now()
);

-- System-wide, per day: members who joined / left groups (from system messages).
create table analytics.daily_membership_churn (
  day            date        primary key,
  members_joined bigint      not null default 0,
  members_left   bigint      not null default 0,
  updated_at     timestamptz not null default now()
);

-- The received-messages read walks one conversation's days.
create index daily_conversation_activity_by_conversation
  on analytics.daily_conversation_activity (conversation_id, day);
