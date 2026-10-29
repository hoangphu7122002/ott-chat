-- analytics' own copy of who users are and what conversations are called
-- (D-129), replacing its reads of identity.profiles, identity.admins and
-- chat.conversations. Kept current by ProfileChanged, AdminChanged and
-- ConversationChanged (D-130); seeded once at cut-over by
-- scripts/cutover-analytics.sh.
--
-- From this file on, analytics' schema lives here only. The `analytics` schema
-- left in Supabase is frozen as it was at cut-over and nothing writes it.
--
-- Only the columns a statistic shows or filters on. A copy is a liability in
-- proportion to its width.

create table analytics.users (
  id           uuid        primary key,       -- identity.profiles.id
  email        text,                          -- null until ProfileChanged arrives (AdminChanged may come first)
  display_name text,
  created_at   timestamptz,                   -- registration time: FR-6.6 counts by it
  deleted_at   timestamptz,
  is_admin     boolean     not null default false,
  -- Two event streams write this row, each newest-wins on its own clock: a
  -- ProfileChanged must not be refused because an AdminChanged was later.
  profile_at   timestamptz,                   -- occurredAt of the ProfileChanged applied
  admin_at     timestamptz                    -- occurredAt of the AdminChanged applied
);

comment on table analytics.users is
  'D-129. Copy of identity.profiles/admins, fed by ProfileChanged and AdminChanged.';

create index users_created_at on analytics.users (created_at) where deleted_at is null;

create table analytics.conversations (
  id         uuid        primary key,         -- chat.conversations.id
  kind       text        not null,            -- 'direct' | 'group'
  name       text,
  created_at timestamptz not null,
  deleted_at timestamptz,
  source_at  timestamptz not null             -- occurredAt of the ConversationChanged applied
);

comment on table analytics.conversations is
  'D-129. Copy of chat.conversations, fed by ConversationChanged.';
