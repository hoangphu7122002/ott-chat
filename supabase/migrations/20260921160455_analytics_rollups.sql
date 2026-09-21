-- analytics.* — the query side of the system's one real CQRS slice (D-46).
--
-- These tables have a different SHAPE from the transactional ones: aggregates,
-- not rows. Recomputing them live would mean scanning thirty days of messages on
-- every page load, and eventual consistency is *correct* here — nobody waits for
-- a statistic.
--
-- ⚠️ NO foreign keys to identity.* or chat.* (D-47). These are snapshots: deleting
-- a user must not erase last month's figures. Joining for a display name at query
-- time is still fine — a foreign key is a constraint, not a precondition for a
-- join — but a deleted subject simply loses its label, never its count.
--
-- Two writers, which is the Lambda Architecture shape: the analytics consumer
-- increments as events arrive, and the daily rollup recomputes yesterday to
-- correct any drift.
--
-- FR-6

-- ─── per user per day ───────────────────────────────────────────────────────
-- FR-6.1 messages per day per user · FR-6.3 distribution by content type
create table if not exists analytics.daily_user_activity (
  day              date   not null,
  user_id          uuid   not null,          -- no FK, deliberately
  messages_sent    bigint not null default 0,
  text_count       bigint not null default 0,
  image_count      bigint not null default 0,
  video_count      bigint not null default 0,
  document_count   bigint not null default 0,
  reactions_given  bigint not null default 0,
  updated_at       timestamptz not null default now(),
  primary key (day, user_id)
);

comment on table analytics.daily_user_activity is
  'Incremented by the analytics consumer, recomputed nightly by the rollup. The primary key is what makes an increment idempotent-safe when paired with processed_events.';

-- ─── daily active users ─────────────────────────────────────────────────────
-- FR-6.2. A separate table rather than a count over the one above, because the
-- rollup writes it once and stats-query reads one row per day.
create table if not exists analytics.daily_active_users (
  day          date   primary key,
  active_users bigint not null default 0,
  new_users    bigint not null default 0,   -- FR-6.6, from profiles.created_at — no event needed
  updated_at   timestamptz not null default now()
);

-- ─── per conversation per day ───────────────────────────────────────────────
-- FR-6.4 most active groups
create table if not exists analytics.daily_conversation_activity (
  day             date   not null,
  conversation_id uuid   not null,          -- no FK, deliberately
  message_count   bigint not null default 0,
  active_members  bigint not null default 0,
  updated_at      timestamptz not null default now(),
  primary key (day, conversation_id)
);

create index if not exists daily_conversation_activity_rank_idx
  on analytics.daily_conversation_activity (day, message_count desc);

-- ─── reactions by type ──────────────────────────────────────────────────────
-- FR-6.5. This is the table that would be impossible if the reaction character
-- were stored instead of its code.
create table if not exists analytics.daily_reactions (
  day        date   not null,
  reaction   text   not null,
  count      bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (day, reaction)
);
