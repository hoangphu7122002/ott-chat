-- BUG-010: "delete conversation" from my own list. Forward-only, additive, no
-- foreign keys, no CHECK constraints (D-104, D-105).
--
-- Per member, never per conversation: the other side keeps everything. This is
-- NOT `deleted_at` — that column means "left or removed" and is what every
-- authorisation and fan-out read filters on, so reusing it would make a member
-- who hid a thread stop receiving it (and, in a group, stop being in it).
alter table chat.conversation_members
  add column hidden_at          timestamptz,                 -- when this member deleted the thread from their list
  add column cleared_before_seq bigint not null default 0;   -- history at or below this is gone for this member

comment on column chat.conversation_members.hidden_at is
  'Set when the member deletes the conversation from their own list. The row still reads as a live membership. The conversation shows again as soon as a message newer than cleared_before_seq exists (derived by the list query, so the send path writes nothing).';
comment on column chat.conversation_members.cleared_before_seq is
  'The conversation head when the member deleted it. Their history floor is greatest(joined_at_seq, cleared_before_seq), so cleared history never returns.';
