-- Edit a message you sent, and @mention people in a group (FR-5.12, FR-5.13, D-149).
-- Forward-only and additive: two nullable columns, one replaced trigger function and one index.
-- No foreign keys, no CHECK constraints (D-104, D-105) — who may edit, for how long, and which
-- mentions are valid are `internal/domain/`'s business, not the database's.

alter table chat.messages
  add column edited_at timestamptz,           -- when the body was last changed by its sender; null = never edited
  add column mentions  jsonb;                 -- [{ "userId": uuid, "start": int, "length": int }]; null = none

comment on column chat.messages.edited_at is
  'FR-5.12. Set by an edit of the body; the row keeps its seq. Never set by a retraction or a reaction.';
comment on column chat.messages.mentions is
  'FR-5.13. Who the sender @mentioned, as the client picked them: userId (identity.profiles.id; no FK) plus the UTF-16 range of the @name token in body. Stored, never parsed from body at read time.';

-- FR-9.3: `changed_seq` is what makes a changed message reach an offline client through /sync.
-- The trigger already bumped it for a body or retraction change; an edit that changes only the
-- mentions, or re-saves the same text, must bump it too, so `edited_at` and `mentions` join the list.
create or replace function chat.bump_message_changed_seq() returns trigger
  language plpgsql
  set search_path to ''
  as $$
begin
  if new.retracted_at is distinct from old.retracted_at
     or new.body is distinct from old.body
     or new.edited_at is distinct from old.edited_at
     or new.mentions is distinct from old.mentions then
    new.changed_seq := nextval(pg_catalog.pg_get_serial_sequence('chat.messages', 'seq'));
  end if;
  return new;
end;
$$;

-- The conversation list asks, per conversation, "is there an unread message that mentions me"
-- (the '@' badge). Containment on the jsonb array, only for rows that mention anyone.
create index messages_mentions_idx on chat.messages using gin (mentions jsonb_path_ops)
  where mentions is not null and deleted_at is null;
