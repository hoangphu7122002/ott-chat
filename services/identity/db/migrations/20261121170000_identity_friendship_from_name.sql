-- D-193, FR-8.7 — a phone notification "<name> sent you a friend request" needs the sender's name,
-- and notification has its own database and reads nothing of identity's (D-129, D-184). So the
-- FriendshipChanged snapshot carries `fromDisplayName`, read here, in the transaction that wrote the
-- request, exactly as every other enrichment is added at the source.
--
-- Additive: one new key in the payload jsonb. chat's copy of friendships (D-159) parses by name and
-- ignores it; an event written before this migration simply has no name and the notification falls
-- back to "Someone". Same trigger, same condition, same table: only the payload grows. Forward-only,
-- no foreign key, no CHECK. `create or replace` keeps the trigger bound.

create or replace function identity.outbox_friendship_changed() returns trigger
  language plpgsql
  set search_path to ''
  as $$
declare
  id uuid := gen_random_uuid();
  at timestamptz := clock_timestamp();
  from_name text;
begin
  -- Only a change of what chat copies: a new row, or a status / deletion move.
  if tg_op = 'UPDATE'
     and new.status is not distinct from old.status
     and new.deleted_at is not distinct from old.deleted_at then
    return null;
  end if;

  select p.display_name into from_name
    from identity.profiles p
   where p.id = new.from_user_id;

  insert into identity.outbox (event_id, type, payload, occurred_at)
  values (id, 'FriendshipChanged', jsonb_build_object(
    'type',            'FriendshipChanged',
    'eventId',         id,
    'occurredAt',      at,
    'requestId',       new.id,
    'fromUserId',      new.from_user_id,
    'toUserId',        new.to_user_id,
    'status',          new.status,
    'deletedAt',       new.deleted_at,
    'fromDisplayName', from_name
  ), at);
  return null;
end;
$$;
