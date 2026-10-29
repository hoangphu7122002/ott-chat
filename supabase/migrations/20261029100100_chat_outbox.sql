-- chat's transactional outbox (D-130), and its first event carried that way:
-- ConversationChanged, the state of a conversation other services keep a copy
-- of (analytics names its top groups) now that they cannot read chat.* (D-129).
--
-- ⚠️ Written twice until chat is cut over: this file, and the identical
-- services/chat/db/migrations/20261029100100_chat_outbox.sql. `make neon-schema-diff`
-- fails if they part.
--
-- MessageSent and the reaction events are still published inline by the use
-- cases, best-effort, as before; moving them onto this table is chat's cut-over.

create table chat.outbox (
  event_id     uuid        primary key,
  type         text        not null,              -- 'ConversationChanged'
  payload      jsonb       not null,              -- the event as published, envelope included
  occurred_at  timestamptz not null,
  published_at timestamptz                        -- null until the relay has handed it to SNS
);

create index outbox_unpublished on chat.outbox (occurred_at) where published_at is null;

comment on table chat.outbox is
  'D-130. Events waiting to be published; written by triggers, drained by the outbox relay.';

create function chat.outbox_conversation_changed() returns trigger
  language plpgsql
  set search_path = ''
as $$
declare
  id uuid := gen_random_uuid();
  at timestamptz := clock_timestamp();
begin
  -- `touch_conversation_summary` updates every conversation on every message;
  -- none of that is a change to the conversation itself.
  if tg_op = 'UPDATE'
     and (new.kind, new.name, new.avatar_url, new.owner_id, new.deleted_at)
         is not distinct from (old.kind, old.name, old.avatar_url, old.owner_id, old.deleted_at) then
    return null;
  end if;

  insert into chat.outbox (event_id, type, payload, occurred_at)
  values (id, 'ConversationChanged', jsonb_build_object(
    'type',           'ConversationChanged',
    'eventId',        id,
    'occurredAt',     at,
    'conversationId', new.id,
    'kind',           new.kind,
    'name',           new.name,
    'ownerId',        new.owner_id,
    'createdAt',      new.created_at,
    'deletedAt',      new.deleted_at
  ), at);
  return null;
end;
$$;

create trigger conversations_outbox
  after insert or update on chat.conversations
  for each row execute function chat.outbox_conversation_changed();
