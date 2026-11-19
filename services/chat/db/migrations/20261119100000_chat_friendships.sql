-- chat's own copy of identity.friend_requests (D-129, D-157), fed by
-- FriendshipChanged. Read to refuse a direct conversation or message between
-- people who are not friends (BUG-001). Forward-only, additive.
-- Two people are friends when a live row between them has status 'accepted'.

create table chat.friendships (
  request_id   uuid        primary key,       -- identity.friend_requests.id
  from_user_id uuid        not null,          -- identity.profiles.id
  to_user_id   uuid        not null,          -- identity.profiles.id
  status       text        not null,          -- 'pending' | 'accepted' | ... — meaning lives in identity's domain
  deleted_at   timestamptz,                   -- set once the friendship or request ended
  source_at    timestamptz not null           -- occurredAt of the FriendshipChanged applied
);

create index friendships_from_idx on chat.friendships (from_user_id) where deleted_at is null and status = 'accepted';
create index friendships_to_idx   on chat.friendships (to_user_id)   where deleted_at is null and status = 'accepted';

comment on table chat.friendships is
  'D-157. Copy of identity.friend_requests, fed by FriendshipChanged. Read to refuse a direct conversation between non-friends.';
