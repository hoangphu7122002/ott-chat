-- identity.contacts — FR-1.6.
--
-- Directed, not mutual: An having Bình in their contacts says nothing about the
-- reverse. A messenger is not a friendship graph, and requiring acceptance would
-- add a state machine FR-1.6 does not ask for.

-- No ON DELETE CASCADE anywhere: nothing is ever hard-deleted (NFR-10), so a
-- cascade could only ever fire in the situation the design forbids.

create table if not exists identity.contacts (
  owner_id   uuid        not null,                    -- identity.profiles.id; no FK (D-104)
  contact_id uuid        not null,                    -- identity.profiles.id; no FK (D-104)
  alias      text,                                     -- a name the owner chose
  created_at timestamptz not null default now(),
  deleted_at timestamptz,                              -- NFR-10

  primary key (owner_id, contact_id),
  constraint contacts_not_self check (owner_id <> contact_id)
);

-- The contact list, and "is this person already a contact?" during search (FR-1.5).
create index if not exists contacts_owner_idx
  on identity.contacts (owner_id) where deleted_at is null;
