-- Account deletion saga (FR-1.10 … FR-1.12, D-147). Forward-only, additive.
-- `identity.account_deletions` has existed since the baseline with nothing
-- writing it; the saga needs one more column — where a step that gave up is
-- recorded, so an admin can see which service is stuck and why. The order of
-- the steps is business logic and stays in `internal/domain/account-deletion.ts`
-- (D-105): no CHECK, no foreign key (D-104).

alter table identity.account_deletions
  add column steps_failed jsonb not null default '{}'::jsonb;   -- step -> why it failed; a step is never here and in steps_done

comment on column identity.account_deletions.steps_failed is
  'D-147. {"chat": "reason"} for each service whose last delivery attempt failed. Cleared when an admin re-sends the request, and per step when that step reports done.';
