-- An admin reviews what moderation retracted (FR-7.3, D-152).
-- Forward-only and additive: one new table. No foreign keys, no CHECK constraints
-- (D-104, D-105) — which decisions exist, which reasons a rejection may give and what a
-- decision does to the message are `internal/domain/moderation-review.ts`'s business.
--
-- This is chat's audit trail for the action, in the shape of `identity.admin_audit`
-- (actor, action, target, reason). It is not that table: chat has its own database
-- (D-129) and writes only its own schema.

create table chat.moderation_reviews (
  id                uuid primary key,
  message_id        uuid not null,          -- chat.messages.id, the target; no FK (D-104)
  reviewer_id       uuid not null,          -- identity.profiles.id, the admin; no FK (D-104)
  decision          text not null,          -- 'approved' | 'rejected' | 'pending' — parsed in domain/moderation-review.ts
  reason            text,                   -- only on a rejection: why the removal is doubted
  restored          boolean not null,       -- true when, after this decision, the message is back in its conversation
  retracted_at      timestamptz not null,   -- the moderation retraction under review (a restore clears the message's own copy)
  retracted_reason  text not null,
  created_at        timestamptz not null default now(),
  deleted_at        timestamptz
);

comment on table chat.moderation_reviews is
  'FR-7.3. Append-only: one row per decision. The newest row of a message is its review state; `pending` withdraws an earlier decision.';
comment on column chat.moderation_reviews.restored is
  'Set from the decision, not read back from the message: it is what lets the moderation log keep listing a message that a decision restored.';

-- "The newest review of this message" (the use case) and the same for a page of the log.
create index moderation_reviews_message_idx
  on chat.moderation_reviews (message_id, created_at desc, id desc)
  where deleted_at is null;
