-- FriendshipChanged (D-159, BUG-001). chat refuses a direct conversation or
-- message between people who are not friends, and chat has its own database
-- (D-129), so it keeps a copy of friend_requests fed by this event, the same
-- way it keeps blocks. Forward-only, additive; no foreign key, no CHECK.

create function identity.outbox_friendship_changed() returns trigger
  language plpgsql
  set search_path to ''
  as $$
declare
  id uuid := gen_random_uuid();
  at timestamptz := clock_timestamp();
begin
  -- Only a change of what chat copies: a new row, or a status / deletion move.
  if tg_op = 'UPDATE'
     and new.status is not distinct from old.status
     and new.deleted_at is not distinct from old.deleted_at then
    return null;
  end if;

  insert into identity.outbox (event_id, type, payload, occurred_at)
  values (id, 'FriendshipChanged', jsonb_build_object(
    'type',       'FriendshipChanged',
    'eventId',    id,
    'occurredAt', at,
    'requestId',  new.id,
    'fromUserId', new.from_user_id,
    'toUserId',   new.to_user_id,
    'status',     new.status,
    'deletedAt',  new.deleted_at
  ), at);
  return null;
end;
$$;

create trigger friend_requests_outbox
  after insert or update on identity.friend_requests
  for each row execute function identity.outbox_friendship_changed();

-- Existing friendships: one snapshot each, so chat's copy is complete once the
-- relay has drained them. Only live accepted rows matter for the rule. The
-- request's own id is the event id (unique, and nothing else uses it as one).
insert into identity.outbox (event_id, type, payload, occurred_at)
select fr.id, 'FriendshipChanged', jsonb_build_object(
         'type',       'FriendshipChanged',
         'eventId',    fr.id,
         'occurredAt', clock_timestamp(),
         'requestId',  fr.id,
         'fromUserId', fr.from_user_id,
         'toUserId',   fr.to_user_id,
         'status',     fr.status,
         'deletedAt',  fr.deleted_at
       ), clock_timestamp()
from identity.friend_requests fr
where fr.status = 'accepted' and fr.deleted_at is null;
