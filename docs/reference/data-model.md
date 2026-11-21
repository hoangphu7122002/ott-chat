# Reference — the data model, at a glance

**Derived from the migrations — `services/<svc>/db/migrations/` and `platform/db/migrations/` — which are the source of truth.** This file exists so that
"which service owns this table, and what may reference it" can be answered without reading six
migration files. When they disagree, the migrations win — and this file needs updating.

The *rules* for changing the database are in [`../sop/adding-a-migration.md`](../sop/adding-a-migration.md).
This is the map, not the procedure.

---

## Who owns what

A database per service (D-129, D-184): **four services have a Neon project of their own** —
`chat`, `analytics`, `notification` and `ai`, in `ott-<svc>-<env>`, with their schemas in
`services/<svc>/db/migrations/` — and **only `identity` stays in the Supabase database**, beside
Supabase Auth (which creates its profiles). A service writes only its own schema; one that has moved
reads nothing but its own and keeps copies instead (D-130). notification and ai needed no copies: they
read nothing another service owns.

| Schema | Owner | Holds |
| --- | --- | --- |
| `identity` | identity service | who a user is, who they know, and the record of their deletion |
| `chat` | chat service | **own database (Neon), D-129.** conversations, membership, messages, reactions, `outbox`, and copies of users (`users`) and blocks (`blocks`) fed by identity's events. The `chat` schema left in Supabase is frozen |
| `analytics` | analytics worker | **own database (Neon), D-129.** daily rollups, and copies of users (`users`) and conversations (`conversations`) fed by events. The `analytics` schema left in Supabase is frozen |
| `notification` | notification service | **own database (Neon), D-184.** `notifications`: one row per in-app notification; `devices`: one row per Android install (by FCM token, D-189) or browser push subscription (`provider = 'webpush'`, with `endpoint`/`p256dh`/`auth`, token = sha256 of the endpoint, D-191) registered for phone notifications; `push_preferences`: one row per person who changed a phone-notification switch (message, mention, social, reaction, hide-content; no row = the defaults in the domain, D-193). Reads no other service's table; the recipients (and, for a phone notification, who may be sent one) come in the event |
| `ai` | AI gateway | **own database (Neon), D-184.** `usage_ledger`, `usage_daily`, `consent`, `result_cache` (D-142). Tracks micro-USD spend, daily rollups, user consent notices, and deterministic response caches (hashes only, no raw text). The `ai` and `notification` schemas left in Supabase are frozen |
| `public` | shared | `processed_events` only — the SQS idempotency ledger (a copy in each database whose service consumes events: Supabase for identity, and chat, analytics and notification each in their own) |
| `auth` | Supabase GoTrue | not ours. Do not write to it. |

`public` holds exactly one table on purpose: Supabase exposes `public` through PostgREST, so
anything there is reachable from the internet (AGENTS rule 15).

### Who reads across, and where it is written down

"May read across" is not a licence to reach anywhere. Every cross-schema read is **declared**, in
one file per service named `internal/adapters/outbound/store/external-tables.ts`, and a repository
may only join what that file declares. The file is the list; if a table is not in it, that service
does not read it.

**Since D-129 the list is empty**: every service that read across now has its own database and
keeps a copy, or takes what it needs from the event. The table records what each one used to read,
and what replaced it.

| Reader | Reads | For |
| --- | --- | --- |
| ~~chat~~ | — | reads nothing across since D-129: `chat.users`, `chat.blocks` and `chat.friendships` are its own copies, fed by `ProfileChanged`, `AdminChanged`, `BlockChanged`, `FriendshipChanged` (D-159) |
| ~~realtime~~ | — | reads nothing across since D-129: `MessageSent` carries the `message` and `memberIds`, the reaction events carry `reactions` and `memberIds`, and `PresenceChanged` carries `audienceIds` (the friends after block and privacy, D-181; no table or migration for friends online, it reads `chat.friendships`, `chat.blocks` and `chat.users`, and the DynamoDB connections table) |
| ~~notification~~ | — | reads nothing across since D-129: who to notify is the event's `memberIds` |
| ~~analytics~~ | — | reads nothing across since D-129: `analytics.users` and `analytics.conversations` are its own copies, fed by `ProfileChanged`, `AdminChanged`, `ConversationChanged` (D-130) |

Two properties of these declarations are load-bearing, and both are easy to undo by accident:

- **A declaration is deliberately partial.** `identity.profiles` is declared as `(id, display_name)`
  and nothing more. `deleted_at` is *not* declared, so a reader **cannot** filter on it even by
  mistake — which is how a person who deleted their profile, or left a group, keeps their name on
  the messages they already sent. Adding a column to one of these files is a behavioural change,
  not a convenience.
- **Reading across must not cost a round trip.** These are joins inside a statement that was going
  to run anyway, never a second query and never a service-to-service HTTP call (D-06). `chat`'s
  `listForUser` stays one statement with three `left join lateral`s, proved by a test that counts
  queries and by `explain` returning a single plan.

A reader and the schema's owner have no foreign key between them (D-104), so a joined id may
resolve to nothing. That is a normal answer, not an error: it means the owning service has no row
for that id. It never means deleted.

## Tables

### `identity`

| Table | Key | Notes |
| --- | --- | --- |
| `profiles` | `id` → `auth.users(id)` | created by the `handle_new_user` trigger on sign-up. Unique on `lower(email)` and `lower(display_name)`, among live rows only. |
| `contacts` | `(owner_id, contact_id)` | **no longer read or written** (D-120): its live rows became `friend_requests` in `20260929020000`. Kept, forward-only (D-93). |
| `friend_requests` | `id` | D-120. `status` pending/accepted/declined/cancelled, parsed in `domain/friend-request.ts` (D-105). A **partial unique index on `(least, greatest)` of the pair, where live** (pending or accepted, not deleted) makes asking twice a CONFLICT the code settles, not a duplicate. A friend = a live accepted row. Unfriend and block soft-delete it. "People you may know" (D-160) walks it friend-to-friend through `friend_requests_from_idx` / `friend_requests_to_idx`, bounded (at most 1000 friends read), with no index of its own. |
| `blocks` | `(blocker_id, blocked_id)` | D-120. Soft-deleted on unblock, revived on re-block. **Read by `chat`** (its `external-tables.ts`, D-06) to refuse direct conversations. |
| `account_deletions` | | the record that the application-level cascade ran (NFR-10). |
| `account_roles` | `id` | D-161. One row per role grant: `user_id`, `role` (a name from `domain/role.ts`, no CHECK), `granted_by` (null = an operator), `granted_at`, `revoked_at` (the grant ended). Live = `revoked_at` and `deleted_at` null; one live row per `(user_id, role)` (partial unique index). Triggers: `AdminChanged` (isAdmin = holds any live role) on every change, and the **superadmin guard** (SQLSTATE `OT001`, also on `profiles.deleted_at` and `auth.users` ban/delete): no superadmin is made or removed without `ott.superadmin_override`, and never the last active one. Made only by `identity.bootstrap_superadmin(email)`. |
| `admins` | `user_id` | **Legacy** (D-125 → D-161): copied into `account_roles` as `admin`; no longer read or written. Kept, forward-only. |
| `admin_audit` | `id` | D-126, D-154, D-161. Every admin action, same transaction as the change: `lock`, `unlock`, `delete`, `grant`/`revoke` (D-154), `grant_role`/`revoke_role`/`refused` (+ `role`, D-161). The bootstrap's actor is the nil uuid. |
| `friend_qr_tokens` | `user_id` | D-175 (FR-1.17). The person's **current** friend-QR token, stored as issued (a hash could not be shown again); unique on `token`. Rotating overwrites it, so the old token resolves to nobody. Soft-deleted by the account-deletion saga. RLS on. |

### `chat`

| Table | Key | Notes |
| --- | --- | --- |
| `conversations` | `id` (UUID v7) | `kind` is `'direct'` or `'group'` — enforced in the domain, not by the schema. `direct_key` is unique, so a direct conversation cannot be opened twice. Carries a denormalised last-message summary, maintained by a trigger — **do not read it; see below**. |
| `conversation_members` | `(conversation_id, user_id)` | `joined_at_seq` is why a new member cannot read history. `last_read_seq` / `last_delivered_seq` drive unread counts. `deleted_at` = left or removed (authorisation). `removed_by` (D-176) = the owner who removed this member, null if they left themselves; an invite link refuses a row with it set, and `add-member` clears it. `hidden_at` + `cleared_before_seq` = deleted from my own list (D-158); still a member, history floor is `greatest(joined_at_seq, cleared_before_seq)`. |
| `group_invites` | `id` | D-176 (FR-2.12). A group's invite link: `token_hash` is the **SHA-256** (the token is never stored, and shown once), unique; `expires_at` null = never, `max_uses` null = unlimited, `use_count` moved only by one conditional `UPDATE`, `revoked_at`. A **partial unique index** on `conversation_id` where not revoked and not deleted makes "one live link per group" a constraint. RLS on. |
| `messages` | `id` (UUID v7) | **`seq` is `generated always as identity`** — the server assigns order; the client sorts by it, never by timestamp or arrival (AGENTS rule 11). `(conversation_id, client_msg_id)` unique makes a resend idempotent. |
| `reactions` | `(message_id, user_id)` | the key *is* the rule: one per person per message, so tapping again is an update. `reaction` holds a **code** (`'heart'`), never the character — an emoji is a rendering choice and cannot be counted by type (FR-6.5). The list of codes is open, and lives in the domain. |
| `poll_votes` | `(message_id, voter_id, option_id)` | FR-5.17, D-179. The key is the whole triple and what it guarantees is idempotence (voting for an option you hold is the same row). **Single choice is not a key on `(message_id, voter_id)`** — it is application code behind the poll message's row lock (D-105). A withdrawn or changed vote is soft-deleted and a re-vote revives it. The poll's definition is not here: it is `chat.messages.poll` (jsonb, immutable) with `poll_closed_at`. A vote bumps the message's `changed_seq` by trigger, so `/sync` carries it. |
| `link_previews` | `url_hash` | FR-5.16, D-178. A cache of what a public page said about itself (`title`, `description`, `site_name`), keyed by the sha-256 of the normalised URL; `expires_at` is the TTL and a `status` of `none` is a remembered negative answer. **Holds no image and no conversation data.** |
| `moderation_reviews` | `id` (UUID v7) | FR-7.3, D-152. Append-only: one row per admin decision on a moderation retraction (`approved` / `rejected` + reason / `pending`); the newest row of a `message_id` is its review state. `restored` and the `retracted_at` / `retracted_reason` snapshot are written with the decision, so the moderation log still lists a message the decision restored. Chat's own audit in the shape of `identity.admin_audit`, which chat cannot write (D-129). |
| `banned_terms` | `id` (UUID v7) | FR-7.4, D-187. The admin-editable banned terms: `term` as typed, `normalized` (lower case, no accents, `đ` as `d`) is what a phrase of two or more words is matched against, as whole words. Unique on `normalized` among live rows (a partial index), so a duplicate answers 409 even under a race; soft delete frees the spelling. Seeded with 15 Vietnamese insults, 8 of which a later migration soft-deletes as too risky (7 remain). The built-in English terms are code, not rows. |

#### `conversations.last_message_seq` / `_preview` / `_at` are stale by construction

They exist, they are populated, and they are **not the answer to "what was said last here".**
`chat.touch_conversation_summary()` fires `after insert on chat.messages` and nothing else — no
update trigger, no revision anywhere. So:

- a message that has since been **soft-deleted** is still named by them;
- a message that has since been **retracted** still has its body sitting in `last_message_preview`,
  which is the one place FR-5.6 and FR-7.2 say it must not be;
- they are the **same for every member**, so they know nothing about `joined_at_seq` and would show
  a member something said before they joined (FR-2.3).

`GET /v1/conversations` therefore computes its preview, its timestamp and its unread count from
`chat.messages` directly, per caller, in one statement with two lateral joins
(`chat/internal/adapters/outbound/store/conversation-repository.ts`). Nothing else reads these
three columns.

**One thing still does depend on `last_message_seq`, correctly:**
`chat.set_joined_at_seq()` reads it to seed a new member's `joined_at_seq`. That wants the head of
the conversation at the moment of joining, which is exactly what an insert-only trigger gives — so
the column is right for that one use and wrong for every other. Dropping the other two is a
migration with a dependency to think about first, and migrations here are forward-only (D-93,
AGENTS rule 16); it needs its own ticket.

### `analytics`

`daily_user_activity`, `daily_active_users`, `daily_conversation_activity`, `daily_reactions` —
keyed by `(day, …)`. Statistics round 2 (D-150) adds columns to `daily_user_activity` (replies,
forwards, mentions, media bytes, 24 UTC hour buckets) and four tables:
`daily_user_conversation_activity`, `conversation_members` (membership as day intervals),
`conversation_member_state` (digest of the last member list) and `daily_membership_churn`. No keys, like everything else (D-104) — but here it was always
deliberate: a rollup is a snapshot of what was true that day, and must survive the deletion of
what it counted.

---

## The two things that surprise people

### The database stores; the code enforces

`pg_constraint` in our schemas holds **only primary keys and uniques**. No `CHECK`, no
`FOREIGN KEY` (D-104, D-105). The line is *rule versus mechanism*: a constraint stays when
removing it would break how something works, and goes when it only restates what the code must
already know.

So `(conversation_id, client_msg_id)` unique stays — it is what makes a resend safe. But
`check (kind in ('direct','group'))` is gone: that list is a vocabulary, it grows, and it belongs
in `internal/domain/` where it can be tested without a database.

The cost: `kind = 'grup'` is accepted by the database. Anything that writes must go through the
service — which is now a convention, not something the engine enforces.

### No foreign keys, anywhere

Not across schemas, not inside one, not to `auth.users` (D-104).

Every id column carries a comment naming what it refers to, and that is the whole mechanism:

```sql
conversation_id uuid not null,   -- chat.conversations.id; no FK (D-104)
```

Integrity is the code that writes the row. What keeps a reference resolvable is that **nothing is
ever hard-deleted** — every table has `deleted_at`, every query filters it (NFR-10) — so a
reference cannot break *after* it was valid. It can only be written wrong to begin with, and that
surfaces at read time as a join returning nothing.

Say that in the report in those words. Do not claim referential integrity this schema does not
have.

### Deletion is a business process, not a database effect

There is no `CASCADE` — and now no key for one to hang off (D-101, then D-104). Deleting a user is
ordered, auditable, reversible for a window, and emits events; `CASCADE` would perform it silently
inside a transaction no application code can observe. `identity.account_deletions` is the record
that the application-level sweep ran, and since D-104 that sweep is the *only* thing keeping
`identity.profiles` in step with `auth.users`.

---

## Regenerating

```bash
make db-reset         # every database from zero, migrated and seeded
# then update services/*/internal/adapters/outbound/store/schema.ts by hand
```

`schema.ts` is **hand-written** — it describes what the migrations produce, in the shape Drizzle
needs to build a query. `tests/integration/schema.test.ts` asks the live database for its columns
and fails when the two disagree, in either direction. It was generated once; the generation
promised the types could not drift and they drifted anyway, because nothing ran it.
