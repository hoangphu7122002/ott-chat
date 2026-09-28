-- identity.friend_requests and identity.blocks — D-120, FR-1.6.
--
-- A friend is someone who ACCEPTED a request. `identity.contacts` (directed,
-- no consent) stops being read; it stays, forward-only (D-93), and its live
-- rows are migrated below.
--
-- No FKs, no CHECKs (D-104, D-105): `status` is parsed in
-- internal/domain/friend-request.ts; "not yourself" is a use-case rule.

create table if not exists identity.friend_requests (
  id           uuid        primary key,
  from_user_id uuid        not null,                  -- identity.profiles.id; no FK (D-104)
  to_user_id   uuid        not null,                  -- identity.profiles.id; no FK (D-104)
  status       text        not null default 'pending', -- pending | accepted | declined | cancelled
  created_at   timestamptz not null default now(),
  responded_at timestamptz,                           -- when it left 'pending'
  deleted_at   timestamptz                            -- NFR-10; set on unfriend and on block
);

-- Mechanism, not rule: one LIVE relationship per unordered pair — either a
-- pending request or a friendship. Sending twice, or both sides sending at
-- once, conflicts here instead of duplicating; the code depends on it.
create unique index if not exists friend_requests_live_pair_idx
  on identity.friend_requests (least(from_user_id, to_user_id), greatest(from_user_id, to_user_id))
  where deleted_at is null and status in ('pending', 'accepted');

-- Incoming and outgoing lists; the friend list reads both columns.
create index if not exists friend_requests_to_idx
  on identity.friend_requests (to_user_id) where deleted_at is null;
create index if not exists friend_requests_from_idx
  on identity.friend_requests (from_user_id) where deleted_at is null;

create table if not exists identity.blocks (
  blocker_id uuid        not null,                    -- identity.profiles.id; no FK (D-104)
  blocked_id uuid        not null,                    -- identity.profiles.id; no FK (D-104)
  created_at timestamptz not null default now(),
  deleted_at timestamptz,                             -- NFR-10; set on unblock, cleared on re-block

  primary key (blocker_id, blocked_id)
);

-- `chat` asks "is there a block either way between a and b?" on every direct
-- send (D-120); the primary key serves one direction, this the other.
create index if not exists blocks_blocked_idx
  on identity.blocks (blocked_id) where deleted_at is null;

-- ─── data: existing contacts become requests ────────────────────────────────
--
-- Each live one-way contact becomes a PENDING request from its owner: nobody
-- becomes a friend without saying yes (D-120).
--
-- A mutual pair (An has Bình AND Bình has An) is both sides having asked,
-- which is exactly what `sendFriendRequest` turns into an acceptance. So a
-- mutual pair migrates to ONE accepted row, not two pending ones (which the
-- live-pair index would refuse anyway). Idempotent: a pair that already has
-- a live row is skipped.
insert into identity.friend_requests (id, from_user_id, to_user_id, status, created_at, responded_at)
select gen_random_uuid(),
       c.owner_id,
       c.contact_id,
       case when r.owner_id is null then 'pending' else 'accepted' end,
       c.created_at,
       case when r.owner_id is null then null else greatest(c.created_at, r.created_at) end
  from identity.contacts c
  left join identity.contacts r
    on r.owner_id = c.contact_id and r.contact_id = c.owner_id and r.deleted_at is null
 where c.deleted_at is null
   and c.owner_id <> c.contact_id
   -- the mutual pair once: from the earlier adder (ties broken by id)
   and (r.owner_id is null or (c.created_at, c.owner_id) < (r.created_at, r.owner_id))
   and not exists (
     select 1 from identity.friend_requests f
      where f.deleted_at is null and f.status in ('pending', 'accepted')
        and least(f.from_user_id, f.to_user_id) = least(c.owner_id, c.contact_id)
        and greatest(f.from_user_id, f.to_user_id) = greatest(c.owner_id, c.contact_id)
   );
