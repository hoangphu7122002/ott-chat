-- identity publishes its first events (D-130): ProfileChanged and AdminChanged.
--
-- Until now no other service could learn who a user is except by reading
-- identity.* directly. A service with its own database (D-129) cannot, so it
-- keeps a copy instead, fed by these events.
--
-- The event is written by a trigger, in the same transaction as the change:
-- sign-up creates the profile in `handle_new_user`, inside GoTrue's own
-- transaction, where no service code runs at all — a trigger is the only place
-- that sees every change. `platform/src/postgres/outbox.ts` publishes the rows.
--
-- Each event is a full snapshot of the row, not a diff, so a consumer applies
-- it newest-wins and a duplicate or a reordering changes nothing.

create table identity.outbox (
  event_id     uuid        primary key,
  type         text        not null,              -- 'ProfileChanged' | 'AdminChanged'
  payload      jsonb       not null,              -- the event as published, envelope included
  occurred_at  timestamptz not null,
  published_at timestamptz                        -- null until the relay has handed it to SNS
);

create index outbox_unpublished on identity.outbox (occurred_at) where published_at is null;

comment on table identity.outbox is
  'D-130. Events waiting to be published; written by triggers, drained by the outbox relay.';

create function identity.outbox_profile_changed() returns trigger
  language plpgsql
  set search_path = ''
as $$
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

create trigger profiles_outbox
  after insert or update on identity.profiles
  for each row execute function identity.outbox_profile_changed();

create function identity.outbox_admin_changed() returns trigger
  language plpgsql
  set search_path = ''
as $$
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

create trigger admins_outbox
  after insert or update on identity.admins
  for each row execute function identity.outbox_admin_changed();
