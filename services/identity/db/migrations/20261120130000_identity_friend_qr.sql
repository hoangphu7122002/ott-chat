-- F1, FR-1.17, D-175: a personal QR for adding friends. One row per user holding
-- the **current** token; rotating overwrites it, so the old link dies at once.
-- Forward-only, no foreign key, no CHECK (D-104, D-105).
--
-- The token is stored as issued, not hashed: the owner must be able to show
-- their QR again tomorrow, which a hash cannot do. It grants only "see my
-- profile and send me a friend request" - what anyone holding my user id can
-- already do through search - and it is never logged.
create table identity.friend_qr_tokens (
  user_id    uuid        primary key,                 -- identity.profiles.id; no FK (D-104)
  token      text        not null,                    -- 192-bit CSPRNG, base64url; the whole of the QR
  created_at timestamptz not null default now(),
  rotated_at timestamptz,                             -- last regeneration, null until the first
  deleted_at timestamptz
);

-- Lookup by token (scan); a token names one user at most.
create unique index friend_qr_tokens_token_key on identity.friend_qr_tokens (token);

comment on table identity.friend_qr_tokens is
  'D-175. The current friend-QR token per user. Overwritten on rotate, so a rotated token resolves to nobody.';

-- Not `public`, and RLS like every other table (20261119140000): the Data API gets no rows.
alter table identity.friend_qr_tokens enable row level security;
