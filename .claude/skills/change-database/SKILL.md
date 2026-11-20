---
name: change-database
description: Change the schema: migrations live with their owning service (db/migrations), forward-only, no foreign keys, no CHECK constraints, and the seed traps that cost an afternoon. Use before writing any SQL.
---

**A database per service, and each schema's migrations beside the code that owns it** (D-129).
There is no central migrations folder. Migrations are **forward-only**: there is no down migration,
and recovery is a new migration (D-93).

| Owner | Schema | Database | Migrations | Seed |
| --- | --- | --- | --- | --- |
| platform | `public.processed_events`, extensions | Supabase | `platform/db/migrations/` | — |
| identity | `identity` (+ the trigger on `auth.users`) | Supabase | `services/identity/db/migrations/` | `services/identity/db/seed.sql` |
| chat | `chat` | Neon `ott-chat-<env>` (local `neon-chat`) | `services/chat/db/migrations/` | `services/chat/db/seed.sql` |
| analytics | `analytics` | Neon `ott-analytics-<env>` (local `neon-analytics`) | `services/analytics/db/migrations/` | — |
| notification | `notification` (+ `public.processed_events`) | Neon `ott-notification-<env>` (local `neon-notification`, D-184) | `services/notification/db/migrations/` | — |
| ai | `ai` | Neon `ott-ai-<env>` (local `neon-ai`, D-184) | `services/ai/db/migrations/` | — |

`supabase/migrations/` is empty (a README points here); the old files are in git history and each
owner's `*_baseline.sql` is the schema they had built. The `chat`, `analytics`, `notification` and
`ai` schemas left in Supabase are frozen.

A service **being moved** to its own database is written in both places until its cut-over, and
`make neon-schema-diff` (run by `make ci-full`) fails when they disagree — none is, today.

---

## 1. Write the file

```bash
make db-new SVC=chat NAME=add_conversation_pinning
# → services/chat/db/migrations/20261030103000_chat_add_conversation_pinning.sql
```

The name is `<YYYYMMDDHHMMSS>_<owner>_<what>.sql`; `scripts/service-migrate.sh` refuses anything
else. Never edit a dashboard, and never edit a migration that has been applied anywhere — the
timestamp ordering *is* the history.

Applied migrations are recorded per owner in `public.service_migrations (service, version)` in
the database they ran in. One file and its ledger row run in one transaction.

---

## 2. The rules that are not negotiable

| Rule                                            | Why                                                                 |
| ----------------------------------------------- | ------------------------------------------------------------------- |
| `TEXT`, never `VARCHAR(n)`                      | Postgres stores them identically; the length limit is a business rule that belongs in `domain/` |
| Every table has `deleted_at timestamptz`        | and every query filters it                                          |
| Tables go in a service schema, never `public`   | Supabase exposes `public` through PostgREST — a table there is on the internet |
| **No foreign keys, and no `CHECK`**             | see below                                                           |

### Why no CASCADE

Deleting a user must delete their contacts, their memberships, their messages — but that deletion
is a *business process*: it is auditable, it is partially reversible for 30 days, and it emits
events. `ON DELETE CASCADE` performs it silently inside a transaction no application code can
observe.

So the cascade is application logic, and `identity.account_deletions` records that it ran.

### Why `*_refs`

**There are no foreign keys in this database** (D-104). Not across schemas, not within one, not
to `auth.users`. An id column names what it refers to in a comment, and that is all:

```sql
conversation_id uuid not null,   -- chat.conversations.id; no FK (D-104)
sender_id       uuid not null,   -- identity.profiles.id;  no FK (D-104)
```

Two reasons, and it is worth knowing both because they point different ways:

- **Across services**, a key is the coupling. With one, splitting `chat` onto its own database
  stops being a connection-string change and becomes a schema migration.
- **Within a service**, `ON DELETE RESTRICT` was doing nothing. Restrict only acts on a delete,
  and nothing here is ever deleted — every table has `deleted_at` and every query filters it
  (NFR-10). Nine constraints that could not fire are not an integrity model.

So integrity is the code that writes the row, and soft deletes are what keep a reference
resolvable. **The cost is real**: a bad id is accepted and surfaces later as a join returning
nothing. Your integration test at the service boundary is now the only place that is caught —
write it.

### What a constraint has to earn

Primary keys, uniques, `NOT NULL` and defaults stay. `CHECK` and `FOREIGN KEY` do not (D-105).

The test is **rule versus mechanism**: does the code *depend* on this constraint, or does it
*repeat* it?

```sql
constraint messages_client_id_unique unique (conversation_id, client_msg_id)  -- ✅ mechanism:
                                    -- a resend conflicts instead of duplicating (D-08)

check (kind in ('direct', 'group'))                                           -- ❌ rule:
                                    -- a vocabulary that grows; belongs in domain/
```

A value list in the schema means adding one reaction is a migration. A cross-column invariant in
the schema means the same rule exists twice — `contacts_not_self` was already in `addContact`,
free to drift from it.

So the list, and the invariant, go in `internal/domain/` as a branded type with a parser, the way
`createDisplayName` already works. Unit-testable, no Docker.

**The cost**: `kind = 'grup'` is accepted by the database. Everything that writes must go through
the service — a convention now, not something the engine enforces. A seed or a hand-applied fix
has nothing checking it.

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

Write `drop trigger if exists` before `create trigger`, so a re-run is clean. On a fresh database
that prints a `NOTICE … does not exist, skipping` — the correct output, not a warning to fix.

---

## 4. Working on a branch, or beside other people

`make db-reset` rebuilds the `postgres` database — the one every other
checkout and every parallel agent Task is also using. In a wave of five Tasks
that is five processes resetting one database under each other. **File scopes
are disjoint; local resources are not.**

So take a database of your own:

```bash
make db-branch NAME=t2-chat-store
# → DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/ott_t2_chat_store
#   CHAT_DATABASE_URL=…  ANALYTICS_DATABASE_URL=…  NOTIFICATION_DATABASE_URL=…  AI_DATABASE_URL=…
#   (one private database on each neon-* stand-in, migrated; it prints the `env … make test-integration` line)

make db-branch-drop NAME=t2-chat-store
```

One Postgres, many databases — the container count does not change. The branch's Supabase-side
database holds platform and identity; the four services with a Neon project of their own (D-129,
D-184) get a private database on their stand-in, which must be running (`make dev-up`). Supabase's
own branching is a **hosted** feature (`supabase branches` needs a
`--project-ref`); the old local `supabase db branch` command no longer exists,
and this is the thing it was doing anyway.

**What a branch is not:** a Supabase. There is no GoTrue, so nothing can sign in
against it, and `auth.users` is a copy of the real table's *shape* so the profile
trigger has something to attach to — not a working auth system. Anything that
needs a token uses the one real local stack, or the deployed dev one.

Use it for `make test-integration`. Use the shared stack for `make dev`, e2e, and
anything with a browser in it.

## 5. Apply and regenerate

```bash
make dev-up
make db-migrate              # applies every owner's new files to the local databases
make db-reset                # or: every database from zero, migrated and seeded
# then hand-edit store/schema.ts if columns changed
make db-migrate-cloud        # dev, once merged (AWS_PROFILE)
```

`schema.ts` is **generated**. Do not hand-edit it; it is eslint-ignored precisely so a generated
file cannot fail lint over formatting.

---

## 5. Seed data

`services/identity/db/seed.sql` creates test accounts in `auth.users` directly (chat's demo
conversations are `services/chat/db/seed.sql`, in chat's database). Two things that will waste an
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

- [ ] `make db-new SVC=… NAME=…` in the owner's folder; never a dashboard edit, never an edit to an applied migration
- [ ] `TEXT`, `deleted_at`, service schema, not `public`
- [ ] `ALTER TABLE … ENABLE ROW LEVEL SECURITY` on every new table in a Supabase schema (no policies: services bypass it, the Data API gets nothing)
- [ ] No `ON DELETE CASCADE`; cross-schema goes through `*_refs`
- [ ] `security definer` functions have `set search_path = ''` and fully qualified names
- [ ] `schema.ts` updated by hand and `tests/integration/schema.test.ts` passes
- [ ] The owner's folder (table above); a schema still being moved also written in Supabase, `make neon-schema-diff` green
- [ ] `make ci-full` green from a zero database
