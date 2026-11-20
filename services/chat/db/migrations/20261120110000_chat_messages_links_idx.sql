-- FR-5.15, D-170: the shared-media "Links" tab. A link is a live `text` message
-- whose body contains an http(s) URL; found at query time, so nothing is written
-- on the send path and old messages are covered with no backfill. Forward-only,
-- additive, no foreign keys, no CHECK constraints (D-104, D-105).
--
-- Partial: only messages that can ever be a link are indexed (a few percent of
-- the table), and the predicate is the one the gallery query repeats verbatim.
create index messages_conversation_links_seq_idx
  on chat.messages (conversation_id, seq desc)
  where kind = 'text'
    and deleted_at is null
    and retracted_at is null
    and body ~* 'https?://';
