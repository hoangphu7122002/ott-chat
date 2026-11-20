-- Receipts Phase 2 (FR-3.9, D-173): chat's copy of two privacy flags from
-- identity.profiles, fed by ProfileChanged like the name and avatar beside them
-- (D-129). Default true = shown, so a user whose ProfileChanged has not arrived
-- (or arrived before this deploy) behaves as today. Forward-only; no FK, no CHECK.

alter table chat.users
  add column show_read_receipts boolean not null default true,  -- identity.profiles.show_read_receipts
  add column show_last_seen     boolean not null default true;  -- identity.profiles.show_last_seen
