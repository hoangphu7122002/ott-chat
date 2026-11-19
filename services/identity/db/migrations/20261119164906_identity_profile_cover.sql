-- Profile cover photo (FR-1.3, D-166). Forward-only, additive: one nullable column.
-- Same shape as `avatar_url`: the public URL of an object under the user's own
-- `avatars/users/<id>/` prefix, set only through `PATCH /me { coverKey }` after the
-- server has looked the object up. NULL means "no cover" (the client draws its flat
-- colour). No CHECK and no foreign key (D-104, D-105); RLS is already enabled on
-- identity.profiles and an added column does not change that.

alter table identity.profiles
  add column cover_url text;   -- public URL of the cover image, or null; written by the service, never by the client

comment on column identity.profiles.cover_url is
  'D-166. Absolute URL of the profile cover (a 3:1 image under avatars/users/<id>/), or null. Cleared by the account-deletion saga.';
