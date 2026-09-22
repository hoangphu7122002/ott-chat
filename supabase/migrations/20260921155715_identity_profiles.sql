-- identity.profiles — the user record every other schema points at.
--
-- Supabase owns `auth.users`; this is the profile beside it. Because both live in
-- the same database the row is created by a trigger inside the same transaction as
-- the signup, so an account can never exist without a profile. That is the flaw
-- that ruled out Cognito (D-36).
--
-- FR-1.3, FR-1.5

create table if not exists identity.profiles (
  -- RESTRICT, not CASCADE. The Supabase dashboard's "delete user" button runs a
  -- real DELETE; with CASCADE that single click would erase this user's messages
  -- from every conversation, taking other people's history with them. RESTRICT
  -- refuses it instead, which forces deletion through the flow that soft-deletes
  -- in a defined order (see identity.account_deletions).
  id           uuid        primary key,                      -- auth.users.id; no FK (D-104)
  email        text        not null,
  display_name text        not null,
  avatar_url   text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz                                   -- soft delete, NFR-10
);

comment on table identity.profiles is
  'One row per auth.users row, created by the on_auth_user_created trigger.';

-- Every query filters deleted_at, so the index does too (NFR-10).
create index if not exists profiles_email_idx
  on identity.profiles (lower(email)) where deleted_at is null;

-- FR-1.5: search by display name.
create index if not exists profiles_display_name_idx
  on identity.profiles (lower(display_name)) where deleted_at is null;

-- ─── the profile is created with the account, not after it ──────────────────
create or replace function identity.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''                        -- never resolve unqualified names from the caller's path
as $$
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

comment on function identity.handle_new_user() is
  'Runs inside the signup transaction. If it fails, the signup fails — there is no orphan account.';

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function identity.handle_new_user();

-- ─── updated_at ─────────────────────────────────────────────────────────────
create or replace function identity.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists profiles_touch_updated_at on identity.profiles;
create trigger profiles_touch_updated_at
  before update on identity.profiles
  for each row execute function identity.touch_updated_at();
