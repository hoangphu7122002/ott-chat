-- chat's local seed, in chat's own database (D-129). `make db-reset` runs it
-- after identity's seed and the migrations, never against a cloud project.
--
-- The people are identity's seed users (services/identity/db/seed.sql). In the
-- running system chat learns them from ProfileChanged/AdminChanged (D-130); the
-- seed writes chat's copy directly so the demo does not wait for the relay. The
-- relay's later snapshots are newer and simply win.

-- ─── chat's copy of the seed users ──────────────────────────────────────────
insert into chat.users (id, display_name, is_admin, profile_at, admin_at) values
  ('00000000-0000-4000-8000-00000000000a', 'An Nguyễn',  true,  now(), now()),
  ('00000000-0000-4000-8000-00000000000b', 'Bình Trần',  false, now(), null),
  ('00000000-0000-4000-8000-00000000000c', 'Chi Lê',     false, now(), null),
  ('00000000-0000-4000-8000-0000000000ff', 'Smoke Test', false, now(), null)
on conflict (id) do nothing;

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
