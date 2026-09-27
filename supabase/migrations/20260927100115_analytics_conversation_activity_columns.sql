-- FR-6.4 (ticket #59) — align analytics.daily_conversation_activity with the
-- shape T2 actually needed.
--
-- `20260921160455_analytics_rollups.sql` created this table ahead of T2's spec
-- (it predates the ticket), guessing `message_count` + `active_members`.
-- `docs/plan/release-8-statistics.md` T2 and the ticket both name the column
-- `messages_sent` — matching `daily_user_activity.messages_sent` — and no
-- writer in this release populates `active_members`. Migrations are
-- forward-only (D-93): the fix is a new migration, not an edit to that one.
--
-- The rank index (`daily_conversation_activity_rank_idx`) needs no change:
-- Postgres tracks a plain-column index by attribute number, not name, so
-- renaming the column it covers updates its definition for free.

alter table analytics.daily_conversation_activity
  rename column message_count to messages_sent;

alter table analytics.daily_conversation_activity
  drop column active_members;
