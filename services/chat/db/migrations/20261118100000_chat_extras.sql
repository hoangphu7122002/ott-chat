-- Chat extras: forward a message, pin a message, pin/mute a conversation.
-- Forward-only, additive, nullable — nothing existing is rewritten, no foreign
-- keys, no CHECK constraints (D-104, D-105). What may be pinned, how many and
-- who may do it is `internal/domain/`'s business, not the database's.

-- Forwarding keeps provenance (docs/reference/feature-gaps.md §3): once a
-- message can travel, "who started this" must stay answerable.
alter table chat.messages
  add column forwarded_from_id uuid;          -- chat.messages.id of the ORIGINAL (never a forward of a forward)

comment on column chat.messages.forwarded_from_id is
  'Set on a message created by forwarding. Always the first message of the chain, so provenance never needs a walk.';

-- A conversation shows at most one pinned message in a bar above its thread.
-- Changing it is a `system` message (message_pinned / message_unpinned), which
-- is how every member's client learns of it live.
alter table chat.conversations
  add column pinned_message_id uuid;          -- chat.messages.id; null when nothing is pinned

comment on column chat.conversations.pinned_message_id is
  'The message pinned at the top of the thread, or null. Shared by every member.';

-- Per member, not per conversation: my pin and my mute are mine alone.
alter table chat.conversation_members
  add column pinned_at timestamptz,           -- when this member pinned the conversation in their list
  add column muted_at  timestamptz;           -- when this member muted it

comment on column chat.conversation_members.pinned_at is
  'Pinned conversations sort first in this member''s list, newest pin first.';
comment on column chat.conversation_members.muted_at is
  'Muted: no emphasis on the unread badge and not counted in totals. Read state is unaffected.';
