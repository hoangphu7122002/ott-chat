-- Local seed. Runs on `supabase db reset`, never against a cloud project.
--
-- Two jobs: enough data to see the UI do something, and the fixed smoke-test
-- account (D-82) whose rows stay confined to one conversation so a demo database
-- can be cleaned without touching anything else.

-- ─── people ─────────────────────────────────────────────────────────────────
-- Inserting into auth.users fires the trigger that creates identity.profiles,
-- which is the point: the seed exercises the same path a real signup takes.
-- confirmation_token / recovery_token / email_change_token_new / email_change have
-- no column default (unlike the other GoTrue token columns) and are set to '' here
-- because GoTrue scans them as non-nullable strings: a NULL fails every password
-- grant with "Database error querying schema". email_confirmed_at is set directly
-- because `enable_confirmations = false` only auto-confirms GoTrue's own signup
-- flow, not a row inserted straight into auth.users — without it GoTrue answers
-- "Email not confirmed" instead of issuing a token (T8's repro needs sign-in to work).
insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change, email_confirmed_at
)
values
  ('00000000-0000-4000-8000-00000000000a','00000000-0000-0000-0000-000000000000','authenticated','authenticated',
   'an@example.com',   crypt('correct-horse-8', gen_salt('bf')), '{"display_name":"An Nguyễn"}',   now(), now(), '', '', '', '', now()),
  ('00000000-0000-4000-8000-00000000000b','00000000-0000-0000-0000-000000000000','authenticated','authenticated',
   'binh@example.com', crypt('correct-horse-8', gen_salt('bf')), '{"display_name":"Bình Trần"}',   now(), now(), '', '', '', '', now()),
  ('00000000-0000-4000-8000-00000000000c','00000000-0000-0000-0000-000000000000','authenticated','authenticated',
   'chi@example.com',  crypt('correct-horse-8', gen_salt('bf')), '{"display_name":"Chi Lê"}',      now(), now(), '', '', '', '', now()),
  -- The smoke test signs in as this one, in every environment (D-82).
  ('00000000-0000-4000-8000-0000000000ff','00000000-0000-0000-0000-000000000000','authenticated','authenticated',
   'smoke@ott.local',  crypt('smoke-test-only-8', gen_salt('bf')), '{"display_name":"Smoke Test"}', now(), now(), '', '', '', '', now())
on conflict (id) do nothing;

-- ─── contacts ───────────────────────────────────────────────────────────────
insert into identity.contacts (owner_id, contact_id) values
  ('00000000-0000-4000-8000-00000000000a','00000000-0000-4000-8000-00000000000b'),
  ('00000000-0000-4000-8000-00000000000a','00000000-0000-4000-8000-00000000000c'),
  ('00000000-0000-4000-8000-00000000000b','00000000-0000-4000-8000-00000000000a')
on conflict do nothing;

-- ─── chat learns which users exist ──────────────────────────────────────────
-- In the running system the chat service upserts these at the boundary, when a
-- user is first added to a conversation, after identity has confirmed they exist.
-- The seed does the same thing by hand (D-102).
insert into chat.user_refs (user_id)
select id from identity.profiles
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
