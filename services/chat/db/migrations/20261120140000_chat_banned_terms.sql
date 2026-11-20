-- An admin edits the banned-term list (FR-7.1, D-187).
-- Forward-only and additive: one new table, seeded. No foreign keys, no CHECK constraints
-- (D-104, D-105) — a term's length (2..50), the list's size (500) and what a term is are
-- `internal/domain/banned-term.ts`'s business.
--
-- The built-in English terms (D-116) are not here: they are a code floor that cannot be removed
-- through the API. This table is the editable part, read by chat on every send, edit and forward
-- (cached 60 s per instance).

create table chat.banned_terms (
  id          uuid primary key,
  term        text not null,                   -- as the admin typed it (trimmed); quoted back to a sender
  normalized  text not null,                   -- lower case, no diacritics, đ -> d, spaces collapsed; what is matched
  created_by  uuid,                            -- identity.profiles.id, the admin; null for a seeded term; no FK (D-104)
  created_at  timestamptz not null default now(),
  updated_by  uuid,                            -- identity.profiles.id; null for a seeded term; no FK (D-104)
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);

comment on table chat.banned_terms is
  'FR-7.1, D-187. Matching is a substring of `normalized` in the folded message text. Soft delete: a removed term frees its folded form for a new row.';

-- One live term per folded form: `Địt` and `dit` are the same term. A removed row does not count.
create unique index banned_terms_normalized_uq
  on chat.banned_terms (normalized)
  where deleted_at is null;

alter table chat.banned_terms enable row level security;

-- Plain insults and profanity only, kept short on purpose: an admin adds the rest. Chosen so the
-- folded form is unlikely to be an ordinary word or an English one ("dit me" would flag "edit
-- meeting", so the seed carries the longer phrase).
insert into chat.banned_terms (id, term, normalized) values
  (gen_random_uuid(), 'địt mẹ mày',   'dit me may'),
  (gen_random_uuid(), 'đụ má',        'du ma'),
  (gen_random_uuid(), 'đụ mẹ',        'du me'),
  (gen_random_uuid(), 'đồ khốn',      'do khon'),
  (gen_random_uuid(), 'thằng khốn',   'thang khon'),
  (gen_random_uuid(), 'khốn nạn',     'khon nan'),
  (gen_random_uuid(), 'lũ khốn',      'lu khon'),
  (gen_random_uuid(), 'chó chết',     'cho chet'),
  (gen_random_uuid(), 'thằng chó',    'thang cho'),
  (gen_random_uuid(), 'ngu ngốc',     'ngu ngoc'),
  (gen_random_uuid(), 'đần độn',      'dan don'),
  (gen_random_uuid(), 'mất dạy',      'mat day'),
  (gen_random_uuid(), 'vô học',       'vo hoc'),
  (gen_random_uuid(), 'đồ súc sinh',  'do suc sinh'),
  (gen_random_uuid(), 'đồ rác rưởi',  'do rac ruoi')
on conflict (normalized) where deleted_at is null do nothing;
