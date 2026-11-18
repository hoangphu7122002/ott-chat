-- Per-user rate limiting (E06, FR-11.1, D-148): one counter row per
-- (rule + user, window). The limiter upserts it once per limited action
-- (`platform/src/postgres/rate-counter.ts`), so two concurrent sends cannot both
-- read the same count. Forward-only, no foreign keys, no CHECK constraints
-- (D-104, D-105): what a rule allows is `kernel`'s and the service's business.
--
-- Disposable on purpose: rows live for one window plus a minute, and the first
-- hit of a new window deletes a bounded batch of expired ones. No schedule, no
-- always-on resource. `deleted_at` exists because every table has it (rule 7);
-- pruning hard-deletes, as the outbox does, because a counter has no history.

create table identity.rate_counters (
  counter_key  text        not null,              -- '<rule>:<user id>', e.g. 'identity.friendRequest:0190…'
  window_start timestamptz not null,              -- start of the fixed window, aligned to the epoch
  hits         integer     not null,
  expires_at   timestamptz not null,              -- window end + slack; past this the row is prunable
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz,
  primary key (counter_key, window_start)
);

create index rate_counters_expires on identity.rate_counters (expires_at);

comment on table identity.rate_counters is
  'D-148. Fixed-window action counters behind the per-user rate limiter. Disposable; pruned by the next window''s first hit.';
comment on column identity.rate_counters.counter_key is
  'Rule name and caller id (identity.profiles.id) — a soft reference, no foreign key.';
