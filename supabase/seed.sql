-- Local seed. Runs on `supabase db reset`, never against a cloud project.
--
-- Two jobs: enough data to see the UI do something, and the fixed smoke-test
-- account (D-82) whose rows stay confined to one conversation so a demo database
-- can be cleaned without touching anything else.

-- ─── people ─────────────────────────────────────────────────────────────────
-- Inserting into auth.users fires the trigger that creates identity.profiles,
-- which is the point: the seed exercises the same path a real signup takes.
-- confirmation_token / recovery_token / email_change_token_new / email_change have
-- no column default, unlike GoTrue's other token columns, and GoTrue scans all of
-- them as non-nullable Go strings: a NULL fails every password grant with
-- "Database error querying schema". They must be '', not NULL.
--
-- email_confirmed_at is set directly because `enable_confirmations = false` only
-- auto-confirms GoTrue's own signup flow, not a row inserted straight into
-- auth.users — without it GoTrue answers "Email not confirmed" instead of issuing
-- a token.
insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  raw_user_meta_data, raw_app_meta_data, email_confirmed_at,
  confirmation_token, recovery_token, email_change_token_new, email_change,
  email_change_token_current, phone_change, phone_change_token, reauthentication_token,
  created_at, updated_at
)
select
  u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
  u.email, crypt(u.password, gen_salt('bf')),
  jsonb_build_object('display_name', u.display_name),
  '{"provider":"email","providers":["email"]}'::jsonb, now(),
  '', '', '', '', '', '', '', '',
  now(), now()
from (values
  ('00000000-0000-4000-8000-00000000000a'::uuid, 'an@example.com',   'An Nguyễn',  'correct-horse-8'),
  ('00000000-0000-4000-8000-00000000000b'::uuid, 'binh@example.com', 'Bình Trần',  'correct-horse-8'),
  ('00000000-0000-4000-8000-00000000000c'::uuid, 'chi@example.com',  'Chi Lê',     'correct-horse-8'),
  -- The smoke test signs in as this one, in every environment (D-82).
  ('00000000-0000-4000-8000-0000000000ff'::uuid, 'smoke@ott.local',  'Smoke Test', 'smoke-test-only-8')
) as u(id, email, display_name, password)
on conflict (id) do nothing;

-- ─── admins (D-125) ─────────────────────────────────────────────────────────
-- An may use the admin app, in every environment the seed reaches.
insert into identity.admins (user_id, email) values
  ('00000000-0000-4000-8000-00000000000a', 'an@example.com')
on conflict do nothing;

-- ─── friends and requests (D-120) ───────────────────────────────────────────
-- An and Bình are friends; An has asked Chi, who has not answered. The same
-- outcome the 20260929020000 data migration gives the old contact seed.
insert into identity.friend_requests (id, from_user_id, to_user_id, status, responded_at) values
  ('01900000-0000-7000-8000-0000000000f1','00000000-0000-4000-8000-00000000000a','00000000-0000-4000-8000-00000000000b','accepted', now()),
  ('01900000-0000-7000-8000-0000000000f2','00000000-0000-4000-8000-00000000000a','00000000-0000-4000-8000-00000000000c','pending', null)
on conflict do nothing;

-- ─── a direct conversation ──────────────────────────────────────────────────
insert into chat.conversations (id, kind, direct_key) values
  ('01900000-0000-7000-8000-000000000001','direct',
   '00000000-0000-4000-8000-00000000000a:00000000-0000-4000-8000-00000000000b')
on conflict (id) do nothing;

insert into chat.conversation_members (conversation_id, user_id, role) values
  ('01900000-0000-7000-8000-000000000001','00000000-0000-4000-8000-00000000000a','member'),
  ('01900000-0000-7000-8000-000000000001','00000000-0000-4000-8000-00000000000b','member')
on conflict do nothing;

-- ─── a group ────────────────────────────────────────────────────────────────
insert into chat.conversations (id, kind, name, owner_id) values
  ('01900000-0000-7000-8000-000000000002','group','Lớp CO5185','00000000-0000-4000-8000-00000000000a')
on conflict (id) do nothing;

insert into chat.conversation_members (conversation_id, user_id, role) values
  ('01900000-0000-7000-8000-000000000002','00000000-0000-4000-8000-00000000000a','owner'),
  ('01900000-0000-7000-8000-000000000002','00000000-0000-4000-8000-00000000000b','member'),
  ('01900000-0000-7000-8000-000000000002','00000000-0000-4000-8000-00000000000c','member')
on conflict do nothing;

-- ─── the smoke test's own conversation, so its rows stay confined ───────────
insert into chat.conversations (id, kind, name, owner_id) values
  ('01900000-0000-7000-8000-0000000000ff','group','Smoke Test','00000000-0000-4000-8000-0000000000ff')
on conflict (id) do nothing;

insert into chat.conversation_members (conversation_id, user_id, role) values
  ('01900000-0000-7000-8000-0000000000ff','00000000-0000-4000-8000-0000000000ff','owner')
on conflict do nothing;

-- ─── messages ───────────────────────────────────────────────────────────────
-- Emoji on purpose: FR-5.1 is a Must, and this is the data that would have needed
-- utf8mb4 on MySQL.
insert into chat.messages (id, conversation_id, sender_id, kind, body, client_msg_id) values
  ('01900001-0000-7000-8000-000000000001','01900000-0000-7000-8000-000000000001',
   '00000000-0000-4000-8000-00000000000a','text','Chào Bình 👋','00000000-0000-4000-9000-000000000001'),
  ('01900001-0000-7000-8000-000000000002','01900000-0000-7000-8000-000000000001',
   '00000000-0000-4000-8000-00000000000b','text','Chào An, khoẻ không?','00000000-0000-4000-9000-000000000002'),
  ('01900001-0000-7000-8000-000000000003','01900000-0000-7000-8000-000000000002',
   '00000000-0000-4000-8000-00000000000a','text','Mai họp lúc 9h nhé cả nhà 👨‍👩‍👧‍👦','00000000-0000-4000-9000-000000000003'),
  ('01900001-0000-7000-8000-000000000004','01900000-0000-7000-8000-000000000002',
   '00000000-0000-4000-8000-00000000000c','text','ok em','00000000-0000-4000-9000-000000000004')
on conflict do nothing;

insert into chat.reactions (message_id, user_id, reaction) values
  ('01900001-0000-7000-8000-000000000003','00000000-0000-4000-8000-00000000000b','heart'),
  ('01900001-0000-7000-8000-000000000003','00000000-0000-4000-8000-00000000000c','like')
on conflict do nothing;
