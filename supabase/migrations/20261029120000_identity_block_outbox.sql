-- BlockChanged (D-130): chat refuses a direct conversation, or a message, across
-- a block (D-120). Once chat has its own database (D-129) it cannot read
-- identity.blocks, so it keeps a copy fed by this event.
--
-- A snapshot of the pair: `deletedAt` null is a live block, set is an unblock.

create function identity.outbox_block_changed() returns trigger
  language plpgsql
  set search_path = ''
as $$
declare
  id uuid := gen_random_uuid();
  at timestamptz := clock_timestamp();
begin
  if tg_op = 'UPDATE' and new.deleted_at is not distinct from old.deleted_at then
    return null;
  end if;

  insert into identity.outbox (event_id, type, payload, occurred_at)
  values (id, 'BlockChanged', jsonb_build_object(
    'type',       'BlockChanged',
    'eventId',    id,
    'occurredAt', at,
    'blockerId',  new.blocker_id,
    'blockedId',  new.blocked_id,
    'deletedAt',  new.deleted_at
  ), at);
  return null;
end;
$$;

create trigger blocks_outbox
  after insert or update on identity.blocks
  for each row execute function identity.outbox_block_changed();
