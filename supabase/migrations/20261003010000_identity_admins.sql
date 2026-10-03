-- Release #13 (D-125): who may use the admin app. Supabase Auth users are
-- shared with banhloc-be-anh (bbl_admin.admins is theirs), so ott-chat keeps
-- its own list: being an admin there grants nothing here, and the reverse.
-- Rows are written by hand (psql), never by the API:
--   insert into identity.admins (user_id, email) values ('<auth.users.id>', '<email>');
create table if not exists identity.admins (
  user_id    uuid        primary key,              -- auth.users.id; no FK (D-104)
  email      text        not null,                 -- for humans reading the table
  created_at timestamptz not null default now(),
  deleted_at timestamptz                           -- NFR-10; set to revoke
);
