-- D-121, release #11 B1 — group changes are system messages.
--
-- Creating a group, adding or removing a member, leaving, renaming, changing
-- the avatar and transferring ownership each also insert a `kind = 'system'`
-- row into chat.messages, in the same transaction as the change. It takes a
-- `seq` like any message, so history, /sync, fan-out and the client cache
-- carry it with nothing new.
--
-- What happened lives here, as the wire's SystemEventDto: ids, never names
-- (FR-1.3). NULL for every message a user sent. No CHECK tying it to `kind`
-- (D-105): that pairing is written by one path, `appendSystem`, and parsed
-- in domain/, not repeated here.
--
-- `body` is '' for a system row, so `touch_conversation_summary` writes an
-- empty preview rather than a sentence the server would have to localise.

alter table chat.messages add column if not exists system_event jsonb;

comment on column chat.messages.system_event is
  'D-121. SystemEventDto for kind = ''system''; NULL otherwise.';
