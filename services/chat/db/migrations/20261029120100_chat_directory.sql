-- chat's own copy of who users are and who has blocked whom (D-129), replacing
-- its reads of identity.profiles, identity.admins and identity.blocks. Kept
-- current by ProfileChanged, AdminChanged and BlockChanged (D-130); seeded once
-- at cut-over by scripts/cutover-chat.sh.
--
-- From this file on, chat's schema lives here only. The `chat` schema left in
-- Supabase is frozen as it was at cut-over and nothing writes it.
--
-- Deliberately narrow, as identity.profiles was declared to chat before
-- (external-tables.ts): no `deleted_at` on a user — a person who deleted their
-- profile keeps their name on the messages they already sent.

create table chat.users (
  id           uuid        primary key,       -- identity.profiles.id
  display_name text,                          -- null until ProfileChanged arrives (AdminChanged may come first)
  avatar_url   text,                          -- D-122
  is_admin     boolean     not null default false,
  -- Two event streams write this row, each newest-wins on its own clock.
  profile_at   timestamptz,
  admin_at     timestamptz
);

comment on table chat.users is
  'D-129. Copy of identity.profiles/admins, fed by ProfileChanged and AdminChanged.';

create table chat.blocks (
  blocker_id uuid        not null,            -- identity.profiles.id
  blocked_id uuid        not null,            -- identity.profiles.id
  deleted_at timestamptz,                     -- set once the block is lifted
  source_at  timestamptz not null,            -- occurredAt of the BlockChanged applied
  primary key (blocker_id, blocked_id)
);

comment on table chat.blocks is
  'D-129. Copy of identity.blocks, fed by BlockChanged. Read to refuse a direct conversation (D-120).';

