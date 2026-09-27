-- FR-9.3, D-19 — delta sync must carry *changes* to messages the device
-- already has, not only new ones. A retraction (FR-5.6, FR-7.2) or a reaction
-- (FR-5.5) on an older message does not move its `seq`, so `GET /sync` could
-- not see it.
--
-- `changed_seq` is drawn from the SAME sequence as `seq`, so one number stays
-- a cursor for both: a device keeps the highest value it has seen and asks for
-- `greatest(seq, changed_seq) > since`. Gaps in `seq` were already normal
-- (one counter for the whole table, D-48).
--
-- Triggers rather than application code, for the reason the summary trigger
-- in 20260921160013 gives: this is an invariant, and there are two writers of
-- a retraction (the sender, and moderation through the service route) and two
-- of a reaction (set, remove). A trigger cannot be forgotten by a third.

alter table chat.messages add column if not exists changed_seq bigint;

create index if not exists messages_sync_key_idx
  on chat.messages ((greatest(seq, coalesce(changed_seq, 0))));

-- A message row itself changed in a way a reader sees.
create or replace function chat.bump_message_changed_seq()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.retracted_at is distinct from old.retracted_at
     or new.body is distinct from old.body then
    new.changed_seq := nextval(pg_catalog.pg_get_serial_sequence('chat.messages', 'seq'));
  end if;
  return new;
end;
$$;

drop trigger if exists messages_bump_changed_seq on chat.messages;
create trigger messages_bump_changed_seq
  before update on chat.messages
  for each row execute function chat.bump_message_changed_seq();

-- A reaction on a message changed: its summary is part of what a reader sees.
create or replace function chat.bump_message_changed_seq_for_reaction()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update chat.messages
     set changed_seq = nextval(pg_catalog.pg_get_serial_sequence('chat.messages', 'seq'))
   where id = coalesce(new.message_id, old.message_id);
  return null;
end;
$$;

drop trigger if exists reactions_bump_message_changed_seq on chat.reactions;
create trigger reactions_bump_message_changed_seq
  after insert or update or delete on chat.reactions
  for each row execute function chat.bump_message_changed_seq_for_reaction();
