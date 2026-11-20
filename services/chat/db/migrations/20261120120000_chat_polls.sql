-- Polls (FR-5.17, D-179) and the link-preview cache (FR-5.16, D-178).
-- Forward-only and additive. No foreign keys, no CHECK constraints (D-104, D-105): that a poll has
-- 2..10 options, that a single-choice poll holds one vote per person, and that nobody votes on a
-- closed poll are rules in `internal/domain/poll.ts` and the vote use case, not in the database.

-- A poll is a message of kind 'poll': its question is `body`, its definition is `poll`.
alter table chat.messages
  add column poll           jsonb,            -- { options: [{id, text}], multiple, anonymous, closesAt }; null = not a poll
  add column poll_closed_at timestamptz;      -- the creator closed it by hand; null = not (manually) closed

comment on column chat.messages.poll is
  'FR-5.17. The poll definition for kind = ''poll'': {options:[{id,text}], multiple, anonymous, closesAt|null}. Immutable after insert. NULL for every other kind.';
comment on column chat.messages.poll_closed_at is
  'FR-5.17. When the creator closed the poll by hand. A scheduled close is poll.closesAt and is never written back.';

-- One row per (poll, voter, option). A change of vote removes rows and inserts others; a vote for
-- an option someone already holds is the same row (the unique key is the mechanism that makes the
-- write idempotent and race-safe). Single choice is NOT enforced here (D-105).
create table chat.poll_votes (
  message_id uuid        not null,                    -- chat.messages.id of the poll; no FK (D-104)
  voter_id   uuid        not null,                    -- identity.profiles.id; no FK (D-104)
  option_id  text        not null,                    -- poll.options[].id, e.g. 'o2'
  created_at timestamptz not null default now(),
  deleted_at timestamptz,                             -- set when the voter withdrew or changed; revived on a re-vote
  constraint poll_votes_pkey primary key (message_id, voter_id, option_id)
);

alter table chat.poll_votes enable row level security;

-- "every live vote on these polls" — the tally's one read.
create index poll_votes_message_idx on chat.poll_votes using btree (message_id) where deleted_at is null;

-- FR-9.3: a closed poll must reach an offline client through /sync, so closing bumps `changed_seq`
-- like an edit or a retraction does. (A vote does the same through the trigger below.)
create or replace function chat.bump_message_changed_seq() returns trigger
  language plpgsql
  set search_path to ''
  as $$
begin
  if new.retracted_at is distinct from old.retracted_at
     or new.body is distinct from old.body
     or new.edited_at is distinct from old.edited_at
     or new.mentions is distinct from old.mentions
     or new.poll_closed_at is distinct from old.poll_closed_at then
    new.changed_seq := nextval(pg_catalog.pg_get_serial_sequence('chat.messages', 'seq'));
  end if;
  return new;
end;
$$;

create or replace function chat.bump_message_changed_seq_for_poll_vote() returns trigger
  language plpgsql
  set search_path to ''
  as $$
begin
  update chat.messages
     set changed_seq = nextval(pg_catalog.pg_get_serial_sequence('chat.messages', 'seq'))
   where id = coalesce(new.message_id, old.message_id);
  return null;
end;
$$;

create trigger poll_votes_bump_message_changed_seq
  after insert or update or delete on chat.poll_votes
  for each row execute function chat.bump_message_changed_seq_for_poll_vote();

-- FR-5.16: what a page said about itself, by the hash of the URL that was asked for.
-- A cache of someone else's public page, never of a conversation. `expires_at` is the TTL (a
-- row past it is ignored and replaced); a `status` of 'none' is a negative answer, kept for a
-- short while so a dead link is not fetched again for every reader.
create table chat.link_previews (
  url_hash    text        primary key,                -- sha-256 hex of the normalised URL
  url         text        not null,                   -- the normalised URL asked for
  status      text        not null,                   -- 'ok' | 'none' — parsed in domain/link-preview.ts
  title       text,
  description text,
  site_name   text,
  fetched_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  deleted_at  timestamptz
);

alter table chat.link_previews enable row level security;

create index link_previews_expiry_idx on chat.link_previews using btree (expires_at) where deleted_at is null;
