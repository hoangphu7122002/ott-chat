-- FR-2.11, D-171: archive a conversation and mark it unread, per member, like
-- pin and mute (FR-2.8): columns on the member's own row. Forward-only,
-- additive, no foreign keys, no CHECK constraints (D-104, D-105).
alter table chat.conversation_members
  add column archived_at      timestamptz,   -- when this member archived the thread
  add column archived_at_seq  bigint,        -- the conversation head at that moment
  add column marked_unread_at timestamptz;   -- manual "unread" flag, cleared when the thread is opened

comment on column chat.conversation_members.archived_at is
  'Set when the member archives the conversation. It counts as archived only while no message newer than archived_at_seq exists (derived by the list query, so the send path writes nothing): a new message unarchives it.';
comment on column chat.conversation_members.archived_at_seq is
  'conversations.last_message_seq when the member archived the thread.';
comment on column chat.conversation_members.marked_unread_at is
  'Set when the member marks the conversation unread by hand; cleared when they open it (mark-read). Does not change the unread count.';
