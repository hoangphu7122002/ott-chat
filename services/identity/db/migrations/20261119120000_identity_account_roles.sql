-- D-161, FR-1.13 — roles. Who manages the system stops being one list
-- (identity.admins, D-125) and becomes additive roles: a person holds zero or
-- more of them. "user" is the baseline everyone has and is never stored. The
-- role names, their rank and what each permits live in
-- services/identity/internal/domain/role.ts, not here (D-105).
--
-- Forward-only and additive: identity.admins stays, as legacy, and is no
-- longer written or read by the service. No foreign key (D-104), no CHECK (D-105).

-- ─── the table ──────────────────────────────────────────────────────────────
-- One row per grant. A revocation sets revoked_at; granting again later adds a
-- new row, so the table is also the history of who held what, and when.
create table identity.account_roles (
  id          uuid        not null default gen_random_uuid(),
  user_id     uuid        not null,               -- identity.profiles.id; no FK (D-104)
  role        text        not null,               -- a name from domain/role.ts; no CHECK (D-105)
  granted_by  uuid,                               -- identity.profiles.id of the granter; null = an operator (migration, script, seed)
  granted_at  timestamptz not null default now(),
  revoked_at  timestamptz,                        -- the grant ended (the business soft delete)
  deleted_at  timestamptz,                        -- NFR-10, like every table
  constraint account_roles_pkey primary key (id)
);

comment on table identity.account_roles is
  'D-161. Management roles. Live = revoked_at and deleted_at both null. A user with no live row is a plain user.';

-- Mechanism, not rule: at most one live grant per (user, role), which is what
-- makes a repeated grant a no-op (ON CONFLICT) instead of a duplicate. It also
-- serves "what roles does this user hold" — the read every admin request makes.
create unique index account_roles_live_key
  on identity.account_roles (user_id, role)
  where revoked_at is null and deleted_at is null;

-- "Who holds role X" — the roster and the superadmin count.
create index account_roles_role_idx
  on identity.account_roles (role, user_id)
  where revoked_at is null and deleted_at is null;

-- Which role a grant or revoke audit row is about; null for every other action.
alter table identity.admin_audit add column role text;

-- ─── the existing admins become role 'admin' ────────────────────────────────
-- granted_by is the latest audited `grant` of the current grant (D-154), null
-- for one written by hand.
insert into identity.account_roles (user_id, role, granted_by, granted_at)
select a.user_id,
       'admin',
       (select g.actor_id from identity.admin_audit g
         where g.target_id = a.user_id and g.action = 'grant' and g.created_at >= a.created_at
         order by g.created_at desc, g.id desc limit 1),
       a.created_at
from identity.admins a
where a.deleted_at is null
on conflict do nothing;

comment on table identity.admins is
  'LEGACY (D-161): superseded by identity.account_roles. Not written or read by the service; kept, not dropped (forward-only).';

-- ─── AdminChanged from the new table ────────────────────────────────────────
-- The event keeps its contract (D-125, D-130): isAdmin now means "holds any
-- live management role", recomputed for the user on every change of liveness.
-- chat.users.is_admin and analytics.users.is_admin keep working unchanged.
create function identity.outbox_account_role_changed() returns trigger
  language plpgsql
  security definer
  set search_path to ''
  as $$
declare
  id      uuid := gen_random_uuid();
  at      timestamptz := clock_timestamp();
  subject uuid := coalesce(new.user_id, old.user_id);
begin
  if tg_op = 'UPDATE'
     and (new.user_id, new.role, new.revoked_at, new.deleted_at)
         is not distinct from (old.user_id, old.role, old.revoked_at, old.deleted_at) then
    return null;
  end if;

  insert into identity.outbox (event_id, type, payload, occurred_at)
  values (id, 'AdminChanged', jsonb_build_object(
    'type',       'AdminChanged',
    'eventId',    id,
    'occurredAt', at,
    'userId',     subject,
    'email',      coalesce(
                    (select u.email from auth.users u where u.id = subject),
                    (select p.email from identity.profiles p where p.id = subject),
                    ''),
    'isAdmin',    exists (select 1 from identity.account_roles r
                          where r.user_id = subject and r.revoked_at is null and r.deleted_at is null)
  ), at);
  return null;
end;
$$;

create trigger account_roles_outbox
  after insert or update or delete on identity.account_roles
  for each row execute function identity.outbox_account_role_changed();

-- ─── superadmin protection, in the database (D-161) ─────────────────────────
-- The service refuses first, with a clear error. These triggers are the
-- backstop for every other path: a bug, a hand-written UPDATE, a seed.
--
-- 1. Nobody revokes, soft-deletes, locks or deletes a superadmin, and nobody
--    makes one, unless the transaction says it is an operator:
--        set local ott.superadmin_override = 'on';
-- 2. Even then, the change may not leave zero ACTIVE superadmins (a live role
--    on a profile that is not soft-deleted, a sign-in that exists and is not
--    locked). Every such change first takes one advisory lock, so two
--    transactions cannot each count the other and both remove "the other one".
--    Correct under READ COMMITTED (the default): the count is a new statement,
--    so it sees what the transaction that held the lock committed.
--
-- SQLSTATE OT001 is what the service maps to 409 SUPERADMIN_PROTECTED.

create function identity.superadmin_override() returns boolean
  language sql stable
  set search_path to ''
  as $$ select coalesce(current_setting('ott.superadmin_override', true), '') = 'on' $$;

create function identity.guard_superadmin_removal(target uuid, attempted text) returns void
  language plpgsql
  security definer
  set search_path to ''
  as $$
begin
  if not exists (select 1 from identity.account_roles r
                 where r.user_id = target and r.role = 'superadmin'
                   and r.revoked_at is null and r.deleted_at is null) then
    return;
  end if;

  if not identity.superadmin_override() then
    raise exception 'superadmin_protected: cannot % a superadmin', attempted
      using errcode = 'OT001';
  end if;

  -- One constant key (D-161) for every removal of a superadmin.
  perform pg_advisory_xact_lock(7122002161);

  -- Removing a superadmin who is not active (already locked, profile gone)
  -- does not lower the count of active ones.
  if not exists (
    select 1
    from identity.profiles p
    join auth.users u on u.id = p.id
    where p.id = target and p.deleted_at is null
      and (u.banned_until is null or u.banned_until <= now())
  ) then
    return;
  end if;

  if not exists (
    select 1
    from identity.account_roles r
    join identity.profiles p on p.id = r.user_id and p.deleted_at is null
    join auth.users u on u.id = r.user_id
    where r.role = 'superadmin' and r.revoked_at is null and r.deleted_at is null
      and r.user_id <> target
      and (u.banned_until is null or u.banned_until <= now())
  ) then
    raise exception 'superadmin_protected: cannot % the last active superadmin', attempted
      using errcode = 'OT001';
  end if;
end;
$$;

create function identity.guard_account_roles() returns trigger
  language plpgsql
  security definer
  set search_path to ''
  as $$
declare
  was_live boolean := tg_op <> 'INSERT' and old.revoked_at is null and old.deleted_at is null;
  is_live  boolean := tg_op <> 'DELETE' and new.revoked_at is null and new.deleted_at is null;
begin
  -- Making a superadmin: only an operator (the bootstrap function sets it).
  if tg_op <> 'DELETE' and new.role = 'superadmin' and is_live
     and (tg_op = 'INSERT' or not was_live or old.role <> 'superadmin' or old.user_id <> new.user_id)
     and not identity.superadmin_override() then
    raise exception 'superadmin_protected: a superadmin is made only by an operator'
      using errcode = 'OT001';
  end if;

  -- Ending a superadmin grant: revoked, soft-deleted, renamed, moved or deleted.
  if tg_op <> 'INSERT' and old.role = 'superadmin' and was_live
     and (tg_op = 'DELETE' or not is_live or new.role <> 'superadmin' or new.user_id <> old.user_id) then
    perform identity.guard_superadmin_removal(old.user_id, 'revoke');
  end if;

  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

create trigger account_roles_guard
  before insert or update or delete on identity.account_roles
  for each row execute function identity.guard_account_roles();

-- A soft-deleted profile is a deleted account (D-147).
create function identity.guard_profile_soft_delete() returns trigger
  language plpgsql
  security definer
  set search_path to ''
  as $$
begin
  perform identity.guard_superadmin_removal(new.id, 'delete');
  return new;
end;
$$;

create trigger profiles_superadmin_guard
  before update of deleted_at on identity.profiles
  for each row
  when (old.deleted_at is null and new.deleted_at is not null)
  execute function identity.guard_profile_soft_delete();

-- A lock is banned_until in the future (D-126); deleting the sign-in is the
-- last step of a deletion (D-147). Security definer: GoTrue's own role fires
-- these too, and has no grant on identity's tables.
create function identity.guard_auth_user() returns trigger
  language plpgsql
  security definer
  set search_path to ''
  as $$
begin
  if tg_op = 'DELETE' then
    perform identity.guard_superadmin_removal(old.id, 'delete');
    return old;
  end if;
  if new.banned_until is not null and new.banned_until > now()
     and (old.banned_until is null or old.banned_until <= now()) then
    perform identity.guard_superadmin_removal(new.id, 'lock');
  end if;
  return new;
end;
$$;

drop trigger if exists ott_superadmin_lock_guard on auth.users;
create trigger ott_superadmin_lock_guard
  before update of banned_until on auth.users
  for each row
  when (new.banned_until is distinct from old.banned_until)
  execute function identity.guard_auth_user();

drop trigger if exists ott_superadmin_delete_guard on auth.users;
create trigger ott_superadmin_delete_guard
  before delete on auth.users
  for each row execute function identity.guard_auth_user();

-- ─── bootstrap: the only way a superadmin is made (D-161) ───────────────────
-- Idempotent. Promotes the live account with this email; does nothing, and
-- says so, when there is no such account yet. Run again by an operator for
-- break-glass recovery (scripts/identity-superadmin.sh); never from the API.
create function identity.bootstrap_superadmin(account_email text) returns text
  language plpgsql
  security definer
  set search_path to ''
  as $$
declare
  target   uuid;
  previous text := coalesce(current_setting('ott.superadmin_override', true), '');
begin
  select p.id into target
  from identity.profiles p
  left join auth.users u on u.id = p.id
  where p.deleted_at is null and lower(coalesce(u.email, p.email)) = lower(trim(account_email))
  order by p.created_at, p.id
  limit 1;

  if target is null then
    return 'no account';
  end if;
  if exists (select 1 from identity.account_roles r
             where r.user_id = target and r.role = 'superadmin'
               and r.revoked_at is null and r.deleted_at is null) then
    return 'already superadmin';
  end if;

  perform set_config('ott.superadmin_override', 'on', true);
  insert into identity.account_roles (user_id, role, granted_by) values (target, 'superadmin', null);
  perform set_config('ott.superadmin_override', previous, true);

  -- The operator has no account: actor is the nil uuid (D-161).
  insert into identity.admin_audit (id, actor_id, action, target_id, reason, role)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'grant_role', target,
          'bootstrap by operator', 'superadmin');
  return 'granted';
end;
$$;

revoke execute on function identity.bootstrap_superadmin(text) from public;

select identity.bootstrap_superadmin('phunguyen7122002@hcmut.edu.vn');
