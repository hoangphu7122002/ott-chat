-- F2, FR-2.12, D-176: a group's invite link. Forward-only, additive; no foreign
-- key, no CHECK (D-104, D-105) - the terms (days, max uses) are validated in
-- domain/group-invite.ts.
--
-- The token is a secret that adds whoever holds it to the group, so only its
-- SHA-256 is stored: a copy of this table cannot be used to join anything.
create table chat.group_invites (
  id              uuid        primary key,
  conversation_id uuid        not null,                   -- chat.conversations.id (a group); no FK (D-104)
  token_hash      text        not null,                   -- sha-256 of the token, hex; the token itself is never stored
  created_by      uuid        not null,                   -- identity.profiles.id, the owner who made it; no FK (D-104)
  created_at      timestamptz not null default now(),
  expires_at      timestamptz,                            -- null = never expires
  max_uses        integer,                                -- null = unlimited
  use_count       integer     not null default 0,         -- joins that consumed it; bumped atomically
  revoked_at      timestamptz,                            -- set by revoke, or by regenerating
  deleted_at      timestamptz
);

comment on table chat.group_invites is
  'D-176. One live invite per group (the partial unique index). use_count is incremented in one conditional UPDATE guarded by revoked_at, expires_at and max_uses.';

-- A token names one invite at most; this is the join lookup.
create unique index group_invites_token_hash_key on chat.group_invites (token_hash);

-- "One live link per group": regenerating revokes the old row in the same transaction,
-- and two owners racing to make one cannot both win.
create unique index group_invites_one_live_per_group
  on chat.group_invites (conversation_id)
  where revoked_at is null and deleted_at is null;

alter table chat.group_invites enable row level security;

-- Who removed this member, when the owner did. An invite link must not bring back
-- someone the owner removed; someone who left on their own may come back. Cleared
-- when the owner adds them again.
alter table chat.conversation_members add column removed_by uuid;   -- identity.profiles.id of the owner; no FK (D-104)

comment on column chat.conversation_members.removed_by is
  'D-176. The owner who removed this member (set with deleted_at by remove-member); null when they left themselves or are in. An invite link refuses a row with this set. Cleared by add.';

-- Rows removed before this column existed: the newest `member_removed` line naming them,
-- unless they left themselves after it.
update chat.conversation_members cm
   set removed_by = r.actor_id
  from (
    select distinct on (m.conversation_id, m.system_event ->> 'userId')
           m.conversation_id,
           (m.system_event ->> 'userId')::uuid  as user_id,
           (m.system_event ->> 'actorId')::uuid as actor_id,
           m.seq
      from chat.messages m
     where m.kind = 'system'
       and m.system_event ->> 'type' = 'member_removed'
     order by m.conversation_id, m.system_event ->> 'userId', m.seq desc
  ) r
 where cm.conversation_id = r.conversation_id
   and cm.user_id = r.user_id
   and cm.deleted_at is not null
   and not exists (
         select 1
           from chat.messages l
          where l.conversation_id = cm.conversation_id
            and l.kind = 'system'
            and l.system_event ->> 'type' = 'member_left'
            and l.system_event ->> 'actorId' = cm.user_id::text
            and l.seq > r.seq);
