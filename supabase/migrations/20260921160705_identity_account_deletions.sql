-- identity.account_deletions — deletion as a recorded process, not a cascade.
--
-- Nothing in this system is hard-deleted (NFR-10), and no foreign key cascades.
-- Removing an account is therefore a sweep the identity service performs in a
-- defined order, and this table is what makes that sweep resumable: it can be
-- interrupted, retried, and audited.
--
-- The order matters, and it is deliberate:
--
--   1. profiles.deleted_at          the account stops appearing in search (FR-1.5)
--   2. contacts.deleted_at          both directions
--   3. conversation_members.deleted_at   they stop receiving messages (FR-2.4)
--   4. owned groups                 ownership must be transferred first (FR-2.5)
--   5. messages                     KEPT. A group's history belongs to the group,
--                                   not to whoever is still a member of it.
--   6. analytics.*                  KEPT, and never referenced by key (D-47)
--
-- Steps 5 and 6 are the reason cascades were removed. A cascade would have made
-- them impossible to express.

create table if not exists identity.account_deletions (
  user_id      uuid        primary key,                 -- identity.profiles.id; no FK (D-104)
  requested_by uuid        not null,                    -- identity.profiles.id; no FK (D-104)
  reason       text,

  -- 'pending' | 'in_progress' | 'completed' | 'blocked'. The list lives in
  -- domain/, not here (D-105).
  status       text        not null default 'pending',

  -- Which steps have run. The sweep is idempotent, so a retry resumes rather
  -- than repeating — the same reasoning as processed_events for SQS (D-56).
  steps_done   text[]      not null default '{}',

  -- Set when a group would be left without an owner: FR-2.5 requires the transfer
  -- to happen first, so the sweep stops and says why instead of guessing.
  blocked_reason text,

  requested_at timestamptz not null default now(),
  completed_at timestamptz
);

create index if not exists account_deletions_pending_idx
  on identity.account_deletions (requested_at) where status in ('pending', 'in_progress');

comment on table identity.account_deletions is
  'One row per account deletion request. The identity service works the queue; the database enforces nothing about the order, because the order is business logic (FR-1, FR-2.5).';
