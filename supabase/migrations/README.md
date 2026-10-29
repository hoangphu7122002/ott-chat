# Moved

No migrations live here any more. Each schema's migrations sit with the code
that owns it (D-129):

| Owner | Migrations | Database |
| --- | --- | --- |
| platform | `platform/db/migrations` | Supabase (`public.processed_events`, extensions) |
| identity | `services/identity/db/migrations` | Supabase |
| notification | `services/notification/db/migrations` | Supabase |
| chat | `services/chat/db/migrations` | Neon `ott-chat` |
| analytics | `services/analytics/db/migrations` | Neon `ott-analytics` |

`make db-reset` rebuilds them all locally, `make db-new SVC=… NAME=…` starts
one, `make db-migrate-cloud` applies them to dev. The files that used to be
here are in git history up to `20261029120000_identity_block_outbox.sql`; each
owner's `*_baseline.sql` is the schema they had built.

This folder stays only because the Supabase CLI expects it.
