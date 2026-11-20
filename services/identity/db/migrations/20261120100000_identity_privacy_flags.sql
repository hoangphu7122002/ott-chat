-- Receipts Phase 2 (FR-3.9, D-173): two per-user privacy toggles on the profile.
-- Forward-only and additive: two NOT NULL columns with a default of true, so every
-- existing account keeps today's behaviour (receipts and presence shown). No FK, no
-- CHECK (D-104, D-105); RLS is already enabled on identity.profiles.
--
-- The flags travel to chat inside ProfileChanged, so the outbox trigger now also
-- fires when either changes and carries both. Chat keeps recording read cursors
-- always; the flags only decide what is shown (D-173).

alter table identity.profiles
  add column show_read_receipts boolean not null default true,
  add column show_last_seen     boolean not null default true;

comment on column identity.profiles.show_read_receipts is
  'D-173. false: others get no Seen for this person and this person sees no Seen from others. Cursors are still recorded.';
comment on column identity.profiles.show_last_seen is
  'D-173. false: this person reads as offline to others and sees nobody else online.';

create or replace function identity.outbox_profile_changed() returns trigger
  language plpgsql
  set search_path to ''
  as $$
declare
  id uuid := gen_random_uuid();
  at timestamptz := clock_timestamp();
begin
  -- `updated_at` moves on every update; only a change someone else could see
  -- is worth an event.
  if tg_op = 'UPDATE'
     and (new.email, new.display_name, new.avatar_url, new.deleted_at,
          new.show_read_receipts, new.show_last_seen)
         is not distinct from
         (old.email, old.display_name, old.avatar_url, old.deleted_at,
          old.show_read_receipts, old.show_last_seen) then
    return null;
  end if;

  insert into identity.outbox (event_id, type, payload, occurred_at)
  values (id, 'ProfileChanged', jsonb_build_object(
    'type',             'ProfileChanged',
    'eventId',          id,
    'occurredAt',       at,
    'userId',           new.id,
    'email',            new.email,
    'displayName',      new.display_name,
    'avatarUrl',        new.avatar_url,
    'createdAt',        new.created_at,
    'deletedAt',        new.deleted_at,
    'showReadReceipts', new.show_read_receipts,
    'showLastSeen',     new.show_last_seen
  ), at);
  return null;
end;
$$;
