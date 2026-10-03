-- Release #14 (D-126): every admin action is recorded. Lock and unlock today;
-- deletion later. Append-only, written by identity in the same transaction as
-- the action itself.
create table if not exists identity.admin_audit (
  id         uuid        primary key,
  actor_id   uuid        not null,                 -- identity.admins.user_id; no FK (D-104)
  action     text        not null,                 -- 'lock' | 'unlock' (listed in domain/, D-105)
  target_id  uuid        not null,                 -- auth.users.id; no FK (D-104)
  reason     text,
  created_at timestamptz not null default now()
);
create index if not exists admin_audit_target_idx on identity.admin_audit (target_id, created_at desc);
