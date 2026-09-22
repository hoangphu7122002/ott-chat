# SOP — changing the database

One shared PostgreSQL database, one `supabase/migrations/` folder for the whole system, one
schema per service. Migrations are **forward-only**: there is no down migration, and recovery is
a new migration (D-93).

---

## 1. Write the file

```bash
supabase migration new add_conversation_pinning
# → supabase/migrations/20260922103000_add_conversation_pinning.sql
```

Never edit the Supabase dashboard, and never edit a migration that has been pushed. The
timestamp ordering *is* the history.

You do not need a `schema_migrations` table — Supabase tracks applied migrations itself.

---

## 2. The rules that are not negotiable

| Rule                                            | Why                                                                 |
| ----------------------------------------------- | ------------------------------------------------------------------- |
| `TEXT`, never `VARCHAR(n)`                      | Postgres stores them identically; the length limit is a business rule that belongs in `domain/` |
| Every table has `deleted_at timestamptz`        | and every query filters it                                          |
| Tables go in a service schema, never `public`   | Supabase exposes `public` through PostgREST — a table there is on the internet |
| **No `ON DELETE CASCADE`**                      | see below                                                           |
| Cross-schema references go through a `*_refs` table | see below                                                       |

### Why no CASCADE

Deleting a user must delete their contacts, their memberships, their messages — but that deletion
is a *business process*: it is auditable, it is partially reversible for 30 days, and it emits
events. `ON DELETE CASCADE` performs it silently inside a transaction no application code can
observe.

So: the FK exists and is `ON DELETE RESTRICT`. The cascade is application logic, and
`identity.account_deletions` records that it ran.

### Why `*_refs`

**No foreign key crosses a service boundary** (D-103). A cross-schema key is the one thing that
genuinely ties two services together: it turns "split this service out" from a connection-string
change into a schema migration.

So a foreign user id is a plain column, with a comment naming what it refers to:

```sql
sender_id uuid not null,   -- identity.profiles.id; no FK by design (D-103)
```

There is no projection table mirroring the other service's keys either — that was tried
(`chat.user_refs`) and dropped. It charged an upsert on every path that first mentions a user,
forever, in every service, to catch something soft deletes already prevent: nothing is ever
hard-deleted, so a referenced row does not vanish.

Foreign keys **inside** a schema stay, and should: a message references its conversation, a
reaction references its message. That is one service's own data, and the database is the right
place to enforce it.

Integrity **between** services is application logic plus soft deletes. Write it that way in the
code, and say it in those words in the report — do not claim integrity the schema does not have.

`analytics.*` is the exception: it holds snapshots and references nothing (AGENTS rule 6).

---

## 3. Triggers

Two patterns are already in the repo, and both have a trap:

```sql
create or replace function identity.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''        -- ← mandatory
as $$ … $$;
```

`security definer` without `set search_path = ''` is a privilege-escalation hole: the caller
controls `search_path` and can shadow any unqualified name inside the function. Qualify every
identifier (`identity.profiles`, not `profiles`).

Write `drop trigger if exists` before `create trigger`, so a re-run is clean. `supabase db reset`
prints a `NOTICE … does not exist, skipping` on a fresh database — that is the correct output,
not a warning to fix.

---

## 4. Apply and regenerate

```bash
make dev-up
supabase db reset            # rebuilds from zero, then runs supabase/seed.sql
pnpm drizzle-kit pull        # regenerates adapters/outbound/store/schema.ts
```

`schema.ts` is **generated**. Do not hand-edit it; it is eslint-ignored precisely so a generated
file cannot fail lint over formatting.

---

## 5. Seed data

`supabase/seed.sql` creates test accounts in `auth.users` directly. Two things that will waste an
afternoon:

- **GoTrue token columns must be `''`, not `NULL`.** It scans them into Go `string`s; a NULL is a
  scan error and sign-in fails with a message that says nothing about NULL.
- **`email_confirmed_at` must be set**, or the account cannot sign in.

And from the test side: `postgres.js` will not encode a bare object into `jsonb`. Pass
`JSON.stringify(...)`. `sql.json()` does not help.

---

## 6. Prove it

```bash
make ci-full   # builds the database from zero and runs the integration tests against it
```

A migration that only works against *your* database — because you also ran something by hand —
is the failure `make ci-full` exists to catch. It resets from zero every time for that reason.

---

## Checklist

- [ ] `supabase migration new`, never a dashboard edit, never an edit to a pushed migration
- [ ] `TEXT`, `deleted_at`, service schema, not `public`
- [ ] No `ON DELETE CASCADE`; cross-schema goes through `*_refs`
- [ ] `security definer` functions have `set search_path = ''` and fully qualified names
- [ ] `drizzle-kit pull` re-run, `schema.ts` committed, not hand-edited
- [ ] `make ci-full` green from a zero database
