# Plan — Release #3: `chat` over HTTP

Roadmap week 5. Realtime (`chat-ws`) is release #4 and deliberately **not** here: every message
in this release is sent and read over HTTP, which is what makes the WebSocket layer a pure
addition later rather than a rewrite.

**Scope**: FR-2.1 … FR-2.7 (groups, membership, roles), FR-3.2, FR-3.3, FR-3.6, FR-3.8 (history,
order, durability, duplicate-free send), FR-4.1, FR-4.2.

**Out of scope, on purpose**: FR-3.1 realtime · FR-3.4 presence · FR-3.5 typing · FR-3.7 delivery
state · FR-5 media. Each becomes a later ticket against a service that already exists.

Read [`../sop/working-in-parallel.md`](../sop/working-in-parallel.md) before configuring these.
The rules there are what produced eight merges with zero conflicts, and every one of them was
written after it was broken.

---

## Shape of the plan

```
T0  seam                      ← alone, merged to main before anything else starts
     │
     ├── T1  domain + use cases ─┐
     ├── T2  store              ─┤  three branches, disjoint folders
     ├── T3  http               ─┘
     └── T4  web: identity        (independent of chat entirely)
            │
            ▼
        T5  wire + prove         ← needs T1·T2·T3
        T6  web: chat            ← needs T3
```

**T0 must land alone.** Every other task imports what it defines. This is the one rule whose
violation has already cost this repo a day: T6 once guessed at T5's constructor, hid the mismatch
behind an `as` cast, and every route returned 500 the first time anyone made an HTTP call.

---

## T0 — the seam

**Runs alone. Nothing else starts until this is on `main`.**

| | |
|---|---|
| **File scope** | `services/chat/package.json` · `services/chat/tsconfig.json` · `services/chat/contract/api/**` · `services/chat/internal/domain/**` · `services/chat/internal/application/ports.ts` · `services/identity/contract/api/**` · `tsconfig.base.json` |
| **Reads** | [`GLOSSARY.md`](../../GLOSSARY.md) — every noun below is already defined there · [`adding-a-service.md`](../sop/adding-a-service.md) |

Deliver:

1. **The chat service skeleton**, copied from `services/identity` — same folder shape, not a new
   one. Seven service-scoped path aliases in `tsconfig.base.json`.
2. **`contract/api/`** for **both** services: the response types, defined once and imported by the
   client. AGENTS rule 14 says this is how client types work (D-68) and it has never been built —
   `services/identity/contract/` is empty today, which is why the web app cannot call anything.
3. **`internal/domain/`** — the value objects, with parsers, in the pattern `createDisplayName`
   already uses: `ConversationKind` (`direct` | `group`), `MemberRole` (`owner` | `member`),
   `MessageKind`, `GroupName`. **These lists live here and nowhere else** (D-105 removed the CHECK
   constraints that used to duplicate them).
4. **`internal/application/ports.ts`** — `ConversationRepository`, `MembershipRepository`,
   `MessageRepository`. Every method returns `Result`, and **the docstring carries the contract**:
   what "not found" means, what is idempotent, what ordering is guaranteed.

Two contracts must be written down here, because T1, T2 and T3 will each assume something about
them and they must assume the same thing:

- **`send` is idempotent on `(conversationId, clientMsgId)`.** A resend returns the existing
  message with its original `seq`. This is FR-3.8, and the unique index is already in the schema.
- **`historyBefore(conversationId, beforeSeq, limit)` reads backwards from a cursor.** Never an
  offset (FR-3.2, NFR-2), and never below the caller's `joinedAtSeq` (FR-2.3 — a new member does
  not see what was said before they joined).

**Done when**: `make ci` green, `make lint-arch-verify` green, and `pnpm typecheck` passes with the
chat service present but empty of behaviour.

---

## T1 — domain rules and use cases

| | |
|---|---|
| **File scope** | `services/chat/internal/domain/**` · `services/chat/internal/application/**` *except* `ports.ts` · `services/chat/tests/unit/**` |
| **May not** | edit `ports.ts`. If it needs changing, the seam was wrong — stop and say so rather than editing it on a branch three other tasks are building against |

Use cases, one file each: `create-group` · `list-conversations` · `add-member` · `remove-member` ·
`leave-group` · `rename-group` · `transfer-ownership` · `send-message` · `read-history` ·
`open-direct-conversation`.

The rules that belong here and nowhere else:

| Rule | FR |
|---|---|
| Only an owner may add, remove, rename, or transfer | FR-2.3, FR-2.4, FR-2.6, FR-2.7 |
| An owner must transfer ownership before leaving | FR-2.5 |
| A member sees history only from `joinedAtSeq` onward | FR-2.3 |
| A removed member receives nothing further, immediately — the check reads chat's own table, never a copy | FR-2.4, AGENTS rule 12 |
| A direct conversation is unique per pair; `direct_key` is `least(a,b):greatest(a,b)` | — |
| Time comes from the injected `Clock`, never `new Date()` | — |

Tested against fakes. **No database, no HTTP.** These tests are what prove the feature works;
everything after is plumbing.

---

## T2 — the store

| | |
|---|---|
| **File scope** | `services/chat/internal/adapters/outbound/**` · `services/chat/tests/integration/**` |

Drizzle, against the existing `chat.*` tables — **no migration is needed**, the schema is already
there. Regenerate with `pnpm drizzle-kit pull` rather than hand-writing `schema.ts`.

Four things this task has to get right, each of which has bitten before:

- **Take the database as a constructor argument.** Not a module singleton.
- **Return `Result`, never throw.** `platform/src/postgres/errors.ts` maps the driver's codes.
- **Filter `deleted_at` in every read.** Every table has it.
- **The word "postgres" appears in no file name and no exported name.** The folder is `store/`.

And one that is new since D-104/D-105: **the database no longer checks anything.** There are no
foreign keys and no CHECK constraints, so a bad `conversation_id` or a `kind` of `'grup'` will be
accepted and stored. The integration tests are now the only place that is caught — write them as
if they are, because they are.

---

## T3 — the HTTP adapter

| | |
|---|---|
| **File scope** | `services/chat/internal/adapters/inbound/**` · `services/chat/internal/entrypoints/**` |
| **Reads** | [`adding-an-endpoint.md`](../sop/adding-an-endpoint.md) §5 |

Uses `@ott/platform/http` — the router, responder, bearer-token reader and zod wrapper are
already shared and must not be reimplemented. What this task writes is `routes.ts`, `handlers.ts`,
`types.ts` (just `ChatDeps`), `translate/dto.ts`, `translate/request.ts`, and an entrypoint that
is `handleRequest` plus API Gateway's event shape.

```
POST   /api/v1/conversations                  open a direct conversation, or create a group
GET    /api/v1/conversations                  FR-2.2, FR-4.1
GET    /api/v1/conversations/:id/messages     FR-3.2 — ?before=<seq>&limit=50, never OFFSET
POST   /api/v1/conversations/:id/messages     FR-3.8 — body carries clientMsgId
PATCH  /api/v1/conversations/:id              FR-2.6
POST   /api/v1/conversations/:id/members      FR-2.3
DELETE /api/v1/conversations/:id/members/:userId   FR-2.4, FR-2.5
POST   /api/v1/conversations/:id/owner        FR-2.5 transfer
```

A handler is **translate · call · respond**, and nothing else. Never write a status code as a
literal — `errorResponse` maps `AppError` through the shared `STATUS_BY_CODE`, which is what keeps
two services from disagreeing about what 409 means.

`assertRoutesAreUnambiguous(routes)` at module load. Note `/conversations/:id/members/:userId` and
`/conversations/:id/owner` coexist — static beats dynamic, so this is fine, and the assertion is
what proves it stays fine.

---

## T4 — the web app calls identity

**Independent of chat. Can run from the start, in parallel with T0.**

| | |
|---|---|
| **File scope** | `clients/web/**` |

The app signs in and then shows nothing, because there is no API client. Build:

- a fetch wrapper that attaches the Supabase access token and maps the error envelope to a
  discriminated union — the shape `Result` already uses on the server
- the profile screen (`GET /me`, `PATCH /me`) and the contacts screen (`GET /contacts`,
  `POST`, `DELETE`, `GET /users?q=`)
- types **imported from `@identity/contract/api`**, not redeclared. If T0 has not landed, wait —
  do not hand-write them "for now", because "for now" is how two definitions of one shape start
  drifting

---

## T5 — wire it together and prove the boundary

**Needs T1, T2, T3 merged.**

| | |
|---|---|
| **File scope** | `tools/dev-server/main.ts` · `scripts/verify-arch-rules.sh` · `tests/e2e/**` · `supabase/seed.sql` |

1. Mount chat in the dev server. **One line** — `mounts.push(serviceMount(chatApp, chatDeps))`.
   If it takes more, the HTTP kit is being worked around.
2. **Add the rule-4 probe.** "No service reaches into another service's `internal/`" has never
   been verifiable, because there has only ever been one service. Add the probe, delete the
   `⏭ needs a second service` line, and `make lint-arch-verify` must print `✅ rule 4 fires`.
   **Until it does, the service boundary is a naming convention, not a rule.**
3. A Playwright e2e: sign in → create a group → add a member → send → the member reads it.

---

## T6 — the web app calls chat

**Needs T3.** Scope: `clients/web/**`. Conversation list, message view with cursor pagination, a
composer that generates `clientMsgId` before sending so a retry cannot duplicate (FR-3.8).

Do not add TanStack Query here without a decision recorded first. When realtime arrives in
release #4, messages will be pushed in — and whether that means `setQueryData` or a refetch is a
choice that has to be made once, not per screen.

---

## Configuring these as Servant tickets

Each ticket must carry: **the file scope verbatim**, the FR ids, and the two gates
(`make ci-full`, `make lint-arch-verify`).

Three rules that are not optional, from [`working-in-parallel.md`](../sop/working-in-parallel.md):

1. **T0 alone, merged, before T1–T3 open.** Not "started" — merged.
2. **Do not push to `main` while a wave is in flight.** PR #8 went CONFLICTING because a seed fix
   went straight to main mid-task; the task was blameless.
3. **`make install` in every clone**, including a Task's. `core.hooksPath` is git configuration
   and does not survive a clone, so without it there is no `pre-push` hook.

Review each PR with the `arch-reviewer` agent before merging. It looks for what `make ci` cannot
see — a check that stopped checking, an `as` across a seam, behaviour changed under a refactor's
name.

## What is deliberately not in this release

| | Why |
|---|---|
| Realtime | Release #4. HTTP first means the WebSocket layer adds a transport to a working service rather than being the only way to use it |
| Media | Release #6, and it touches no chat logic — a message with a `media_key` is still a message |
| Delivery / read state | Release #7. The columns exist (`last_delivered_seq`, `last_read_seq`); nothing writes them yet |
| OpenAPI | Reversed (D-58, then D-68). Types are defined in `contract/api/` and imported — T0 builds that |
