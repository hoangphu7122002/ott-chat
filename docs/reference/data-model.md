# Reference — the data model, at a glance

**Derived from `supabase/migrations/`, which is the source of truth.** This file exists so that
"which service owns this table, and what may reference it" can be answered without reading six
migration files. When they disagree, the migrations win — and this file needs updating.

The *rules* for changing the database are in [`../sop/adding-a-migration.md`](../sop/adding-a-migration.md).
This is the map, not the procedure.

---

## Who owns what

One database, one schema per service. **A service writes only its own schema**, and may read
across (AGENTS rule 6).

| Schema | Owner | Holds |
| --- | --- | --- |
| `identity` | identity service | who a user is, who they know, and the record of their deletion |
| `chat` | chat service | conversations, membership, messages, reactions — **and its own projection of users** |
| `analytics` | analytics worker | daily rollups; snapshots, referencing nothing |
| `public` | shared | `processed_events` only — the SQS idempotency ledger |
| `auth` | Supabase GoTrue | not ours. Do not write to it. |

`public` holds exactly one table on purpose: Supabase exposes `public` through PostgREST, so
anything there is reachable from the internet (AGENTS rule 15).

## Tables

### `identity`

| Table | Key | Notes |
| --- | --- | --- |
| `profiles` | `id` → `auth.users(id)` | created by the `handle_new_user` trigger on sign-up. Unique on `lower(email)` and `lower(display_name)`, among live rows only. |
| `contacts` | `(owner_id, contact_id)` | `check (owner_id <> contact_id)`. Adding twice is idempotent — a soft-deleted edge is revived, not re-inserted. |
| `account_deletions` | | the record that the application-level cascade ran (NFR-10). |

### `chat`

| Table | Key | Notes |
| --- | --- | --- |
| `user_refs` | `user_id` | chat's projection of identity's key space. **No FK to `identity`** — see below. |
| `conversations` | `id` (UUID v7) | `kind in ('direct','group')`. `direct_key` is unique, so a direct conversation cannot be created twice. Carries a denormalised last-message summary, maintained by a trigger. |
| `conversation_members` | `(conversation_id, user_id)` | `joined_at_seq` is why a new member cannot read history. `last_read_seq` / `last_delivered_seq` drive unread counts. |
| `messages` | `id` (UUID v7) | **`seq` is `generated always as identity`** — the server assigns order; the client sorts by it, never by timestamp or arrival (AGENTS rule 11). `(conversation_id, client_msg_id)` unique makes a resend idempotent. |
| `reactions` | `(message_id, user_id)` | one reaction per person per message; changing it is an update. |

### `analytics`

`daily_user_activity`, `daily_active_users`, `daily_conversation_activity`, `daily_reactions` —
keyed by `(day, …)`. **No foreign keys anywhere, deliberately**: a rollup is a snapshot of what
was true that day, and must survive the deletion of what it counted.

---

## The two things that surprise people

### No foreign key crosses a schema boundary

Not `chat` → `identity`, not `analytics` → anything (D-102).

A cross-schema FK is the one thing that genuinely couples two services: with it, splitting a
service out becomes a schema migration instead of a connection-string change. So `chat.user_refs`
mirrors `identity.profiles.id` with no FK, populated at the boundary once identity has confirmed
the user exists — an anti-corruption layer, in one table. Everything inside `chat` then references
`chat.user_refs`.

Integrity **inside** a service stays enforced by the database. The boundary **between** services is
enforced by code, which can be tested and changed.

### No `ON DELETE CASCADE`, anywhere

Every FK is `ON DELETE RESTRICT` (D-101). Deleting a user is a business process — ordered,
auditable, reversible for a window, and it emits events. `CASCADE` performs that silently inside a
transaction no application code can observe. `identity.account_deletions` is the record that the
application-level version ran.

---

## Regenerating

```bash
supabase db reset     # rebuild from zero
pnpm drizzle-kit pull # regenerate services/*/internal/adapters/outbound/store/schema.ts
```

`schema.ts` is generated and eslint-ignored. Never hand-edit it.
