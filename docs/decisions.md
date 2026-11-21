# Decision log — system level

**D-01 … D-57** and **D-98**. Construction decisions (D-58…D-97) are written up as
[ADRs](./ADR/), one per topic.

> Ch1 §1.2 lists **architecture decisions** as one of the four dimensions that define an
> architecture: hard rules that constrain construction, as distinct from design principles,
> which are guidelines. Breaking one requires a **variance** that is visible in review.

## 1. Decision log

All 52 decisions, grouped (ids are non-contiguous — some were merged or withdrawn during the review). **Do not reopen without reading the reason.**

### 4.1 Style and compute

| # | Decision | Reason |
|---|---|---|
| D-01 | **Microservices** | Not for fault isolation (weak at this scale) but because it is the style that *generates the most problems the course teaches how to solve*. This is an optimisation for grading, stated honestly. |
| D-02 | **Lambda, not ECS** | API Gateway WS holds sockets for free. ECS would drag in ALB ($18/mo) + Redis backplane ($12/mo) + tasks ($9 each) = ~$102/mo for 8 services. Break-even is ~3,000 concurrent connections; NFR-3 asks for 200. |
| D-03 | **Budget $0**; RDS replaced by Supabase free tier | No provisioned concurrency, no Multi-AZ, no RDS Proxy, no WAF. X-Ray stays (100k traces/month free). |
| D-04 | **"C′" decomposition — 6 services, 9 functions** | Real chat systems keep the core few-and-large and the periphery many-and-small. Core = identity · chat · media; periphery = notification · analytics · moderation, each with its own queue and DLQ. |
| ~~D-12~~ | ~~Backend: Go~~ — **REVERSED, see D-68** | The justification rested partly on Go's concurrency model, which does not survive an audit: every concurrent operation in this system is I/O-bound, where `Promise.all` and goroutines perform identically. Meanwhile D-58 (hand-written client types) made the cost of a second language larger, not smaller. |
| **D-68** | **Backend: TypeScript on Node.js 22** · Frontend: React/TypeScript | **One language across the whole repository.** API types are *defined once* in the owning service's `contract/api/` and **imported** by the frontend — so D-58's hand-written types collapse into shared types the compiler checks. One toolchain, one linter, one test runner. `shared/kernel` becomes genuinely isomorphic: the error shape, `Result` and IDs are the same code on both sides (a payoff of D-67). Also removes one deviation from the brief, which lists `nodejs`. |
| **D-69** | **Cold start handled by free means only**: esbuild bundle, arm64, 1024 MB memory, and a scheduled warmer for `chat-ws` | ~150 ms versus Go's ~15 ms is the price paid for D-68. NFR-1 is a **p50** target and is met warm (~55–80 ms); cold start is a p99 and first-click-at-the-demo problem. The warmer sends a `{warmer:true}` event that the handler returns on immediately — three lines in the hot path, accepted deliberately |

### 4.2 Data

| # | Decision | Reason |
|---|---|---|
| D-05 | **PostgreSQL**, not MySQL | Real `SCHEMA` per service inside one database; native UTF-8 (the `utf8mb4` trap disappears entirely); real `TIMESTAMPTZ`; partial indexes for `deleted_at`. |
| ~~D-06~~ | ~~One database, many schemas, foreign keys ALLOWED~~ — **REVERSED, see D-104** | Reverses v1.0. Named pattern: **Shared Database**. Rule: *a service writes only its own schema, but may read and join across.* |
| D-36 | **Supabase** replaces RDS + Cognito — **database and auth only** | `auth.users` lives in the same Postgres, so a profile row is created by a trigger in the same transaction. No dual source of truth (which was the decisive flaw of Cognito). Supavisor removes the `max_connections` trap for free. |
| D-37 | **Hard rule: the client never talks to Supabase directly**, except the login call | If React queries Postgres through RLS, there is no service layer left and no architecture to report. |
| D-38 | Schema lives in **SQL migration files in git**, never edited on the dashboard | Preserves the IaC story for the part Terraform cannot reach. |
| D-39 | Daily cron ping | Supabase free projects pause after 7 days of inactivity. |
| D-40 | `pool max: 1` **removed** as a hard rule | Supavisor pools on Supabase's side. |
| D-41 | **`read-model` consumer deleted** | It existed only because v1.0 forbade cross-service writes. With one database, `chat` updates the conversation summary in the same transaction: always correct, one service and one queue fewer. |
| D-46 | **CQRS lives in `analytics`, not in a read-model** | Analytics is genuine CQRS: the read side has a *different shape* (aggregates), eventual consistency is *correct* there, and the live query would be genuinely expensive. Plus **materialized view + daily rollup**. |
| ~~D-47~~ | ~~`analytics.*` is the **only schema with no foreign keys**~~ — **absorbed by D-104: no schema has any** | It stores snapshots. Deleting a user must not erase last month's figures. |
| D-118 | **`/analytics/messages-per-day` returns a system-wide total, never a per-user row** | FR-6.1 says "per user", but no admin/role gate exists yet — see §18 below. |

### 4.3 Realtime and messaging

| # | Decision | Reason |
|---|---|---|
| D-07 | **Ack immediately after INSERT**, then fan out | "Sent" = durably stored. Sender latency independent of group size. Two UI states: ⏳ sending → ✓ sent. |
| D-08 | **`client_msg_id`** generated by the client | Kills duplicates on retry, enables optimistic UI, matches acks to messages. `UNIQUE (conversation_id, client_msg_id)`. |
| D-09 | Delivery/read state as **`last_delivered_seq` / `last_read_seq`** on `conversation_members` | Two columns, not a receipts table. Rows scale with members, not with messages × members. Correct for multi-device because state is per-user, not per-device. |
| D-10 | **Presence by pull**, merged into the `connections` table | Push presence is N×M and is the hardest problem in the category. FR-3.4 only asks for accuracy within 2 minutes; a 60-second heartbeat plus `lastHeartbeat` beats it. One DynamoDB table serves both routing and presence. **Amended by D-181 (FR-3.10):** a friend's first connection and last disconnection are now pushed to the online friends who may see them; pull stays the base and the safety net. |
| D-11 | **Typing: max 1 event per 3s, never stored, never on the bus, disabled in groups ≥ 10** | Highest-frequency signal in any chat system and the only one that can inflate the API Gateway bill. |
| D-119 | **The browser keeps a per-user cache in IndexedDB and catches up through `/sync`** | Every reload showed "Loading…" because all client state lived in memory. Hydrate from disk, then fetch only the delta (D-19). One database per user; sign-out deletes it. See §19. |
| D-120 | **Friendship replaces one-way contacts; blocking is enforced by `chat`** | Zalo's model: a friend accepted a request. `/contacts` keeps its shape and lists friends. `chat` reads `identity.blocks` (D-06 read) to refuse direct sends. See §20. |
| D-121 | **Group changes are system messages, written in the same transaction** | They take a `seq`, so history, `/sync`, fan-out and the client cache carry them with no new event or endpoint. See §21. |
| D-122 | **Avatars: client-resized, one object, a public CloudFront path** | Unlike attachments, an avatar is shown to anyone who sees you, so it cannot hang off a conversation's signed URL. Resize in the browser (D-52's precedent), no resize Lambda. See §22. |
| D-123 | **Media gallery and search read `chat.messages` directly, with indexes** | Both are one conversation, backwards by `seq`, under the `joinedAtSeq` floor. Postgres full-text search with `unaccent`, not a search service. See §23. |
| D-48 | **Order never derives from the event bus** | Server assigns `seq` at INSERT (`BIGSERIAL`); the client sorts by `seq`. SNS/SQS Standard, not FIFO — FIFO has no free tier and is not needed. |
| D-49 | **`chat` owns `conversation_members`** | Authorisation must never read eventually-consistent data. This also deletes the `GroupMemberAdded/Removed` events. |

### 4.4 Contracts, clients, distribution

| # | Decision | Reason |
|---|---|---|
| D-14 | **`/v1/` in every path from day one** | Packaged apps cannot be force-updated; old binaries will call old paths for months. Three characters now, impossible later. |
| ~~D-15~~ | ~~Own domain before the first app build~~ — **DROPPED, see D-98** | The risk is real but bounded: every installed copy is on the team's own machines and can be reinstalled. |
| ~~D-16/24~~ | ~~OpenAPI, spec-first, one spec per service~~ — **REVERSED, see D-58** | Assumed multi-language clients. Every client is React/TypeScript, and no service calls another service, so there is no inter-service contract for a spec to govern. |
| ~~D-26~~ | ~~`components/schemas` covers WebSocket messages and events~~ — **REVERSED, see D-61** | Events never leave the backend and no client reads them, so dressing them as part of an HTTP API bought nothing. |
| ~~D-27~~ | ~~`oapi-codegen` · `openapi-typescript`~~ — **DROPPED, see D-59** | No generated client code at all. |
| D-28 | **`oasdiff` blocks breaking changes in CI** — **DEFERRED to the first packaged-app release** | The rule it protects only bites once a binary the user cannot be forced to update exists. The spec needed to diff against comes free from D-60. |
| D-21 | **One React codebase** → web · Tauri (desktop) · Capacitor (Android) | Swift/Kotlin are not alternatives to React, they are *additions* — each multiplies the client work. Kept open for later; the backend would not change. |
| D-22 | **CORS is required — but only for the packaged app** | The Tauri webview's origin is `tauri://localhost`, so it is cross-origin to CloudFront and must be allowlisted. With D-98 the **web** app is same-origin again and needs no CORS, which restores ADR-002's original benefit. |
| ~~D-31~~ | ~~Split domains `app.` / `api.` / `ws.`~~ — **REVERSED, see D-98** | Without a custom domain there is nothing to split. |
| D-32 | Installers and the update manifest live in the same S3 bucket, under a **separate `/downloads/*` behavior** | The SPA needs `404 → index.html`; `/downloads/*` must not, or a missing file returns HTML. |
| D-33 | `apps/web` holds all logic; `apps/desktop`, `apps/mobile` are shells | Config and icons only. |
| D-34 | **Web deploys on every merge · apps build on tag** | Web is the weekly-release evidence. Apps need a macOS runner and users do not want daily updates. |
| D-35 | **No code signing** for now; installation instructions in the README | macOS Gatekeeper and Windows SmartScreen will warn. Apple Developer is $99/yr, Play Store $25 once. Know this before demo day, not on it. |
| D-19 | **`GET /v1/sync?since=<seq>`** | A device offline for a week must fetch a delta, not everything. Nearly free because `seq` is globally monotonic — a payoff from D-48. |
| D-18 | **Multi-device is supported**, not excluded | `connections` already has a `userId` GSI, and read state is per-user. The v1.0 "one active session" exclusion is deleted. |
| D-20 | Notification service written as **channel adapters** (`sendInApp`, `sendEmail`, later `sendPush`) | APNS/FCM is out of scope now but must be addable without a rewrite. |

### 4.5 Media

| # | Decision | Reason |
|---|---|---|
| D-17 | Upload via **presigned POST**, constrained | `content-length-range`, `Content-Type`, and a `uploads/<userId>/` key prefix. A bare presigned PUT lets anyone upload anything of any size. |
| D-50 | **Viewing goes through CloudFront**, signed URL valid 1–2 hours | Browsers play video with *range requests* spread over the whole viewing session; a 5-minute URL returns 403 mid-playback. CloudFront egress is also free up to 1 TB versus ~$0.09/GB from S3. |
| D-51 | **Video ≤ 25 MB, `.mp4` (H.264) only** | No multipart upload (a single 100 MB PUT dies on campus wifi) and no transcoding (ffmpeg needs >15 min and CPU — the one door Lambda closes). State it in the report as a conscious limit. |
| D-52 | Client generates the **thumbnail** with `<canvas>` before upload | A poster frame without a transcoding pipeline, for free. |
| D-53 | Server calls **`HeadObject`** before storing the key | Otherwise a client can reference a non-existent key, or someone else's. |
| D-54 | Upload to `pending/`, **lifecycle deletes after 1 day** | Orphans from users who attach and then change their mind. |
| D-117 | CloudFront **signed URLs via a trusted key group** (`aws_cloudfront_public_key` + `aws_cloudfront_key_group`), not signed cookies or trusted signer accounts | The first asymmetric secret in this project — see §17 below. |

### 4.6 Security and operations

| # | Decision | Reason |
|---|---|---|
| D-42 | **No VPC** | A VPC protects things that listen on a port. Nothing here does: Lambda has no inbound port, and S3/DynamoDB/SNS/SQS are IAM-controlled. Because Supabase is outside AWS, a VPC would additionally force a NAT Gateway at $43/mo. |
| D-43 | **Seven security layers**, all $0 — name them **Defense in Depth / Zero Trust** | (1) CloudFront as the only public entry, (2) **a shared secret header only CloudFront sends** (D-99), (3) JWT verification, (4) business authorisation, (5) input validation at the boundary, (6) one IAM role per function, (7) narrow Postgres roles. |
| ~~D-44~~ | ~~Rate limiting in **DynamoDB with TTL**~~ — **storage REVERSED, see D-148** | Brute-force on login, message spam. The intent stands (D-148 implements it); only where the counter lives changed — D-129 gave chat and identity databases of their own, and a counter written next to the data it protects costs no new table, no IAM and no network hop. |
| D-45 | **WAF deferred**, recorded as the next layer | ~$8–10/mo. Say so in the report rather than leaving a silent gap. |
| D-55 | Hard rules kept from v1.0 | No NAT/ALB/VPC endpoint · Terraform only · never commit tfstate · secrets only in SSM · `TEXT` not `VARCHAR(n)` · `deleted_at` on every table and filtered in every query · initialise outside the handler · SQS consumers idempotent and returning `batchItemFailures` · media never through Lambda. |
| D-56 | Idempotency key is **`(event_id, handler)`**, not `event_id` | Three consumers receive the same event; each must be deduplicated independently. |
| D-57 | Every queue has a DLQ, an alarm, and a **`redrive_allow_policy`** | Without the allow policy the messages cannot be moved back. Without the alarm they expire silently after 14 days. Redrive is manual and deliberate: alarm → inspect → fix → deploy → redrive. |
| D-142 | **AI provider seam, cost guardrails, kill switch, and privacy notice** | E02 · AI provider + cost guardrails (#62). Gateway with atomic ledger reservation, 60s TTL, fail-closed SSM kill switch, per-feature privacy consent, 2-pass secret redactor, and provider 429/503 normalization. Replaces planned D-127 (which collided with CORS). |
| D-143 | **On-demand message translation and conversation summary** | E18 · Summarize & translate on demand (#78). API Gateway route ownership (chat owns user endpoints /ai/translate & /ai/summarize and calls ai /ai/generate internally), cache-before-cap semantics, Speaker N anonymization, and Vietnamese short-circuit detection. |
| D-144 | **Chat extras: forward, pin a message, pin/mute a conversation** | FR-2.8, FR-5.10, FR-5.11. (1) **Who may pin a message: any current member**, group or direct — a pin is a shared bookmark, not moderation; the abuse bound is one pin per conversation plus a system line for every change (`message_pinned`/`message_unpinned`, D-121), which is also how other members' clients learn of it live, with no new event or socket frame. (2) **Forward is server-side**, not a client re-send: a client cannot send a media key it did not upload (FR-5.9), and forwarding must keep provenance (`messages.forwarded_from_id`, always the first link — feature-gaps.md §3). The wire carries only `forwarded: true`, never the original id. (3) **Pin/mute a conversation is per member** (`conversation_members.pinned_at/muted_at`), ordered by the server so no client re-sorts; max 5 pins. Mute is presentation: the unread count stays exact (FR-8.1). Server-side suppression of notifications is **not** done — the notification service has no read of chat preferences, and adding one would be a new cross-service dependency. No new infrastructure, $0 (NFR-16). Forward-only migration `20261118100000_chat_extras.sql`. |
| D-145 | **chat's outbox relay runs after a write, not on a one-minute poll** | Neon's Free plan metered the poll: a relay that reads `chat.outbox` every minute keeps the compute awake 24/7 and spent 100 CU-hours in 17 days. The chat HTTP function now invokes the relay (`InvocationType: Event`) after a committed conversation change; the schedule is hourly, a safety net. At-least-once and the outbox as source of truth are unchanged. Corrects D-129's "scale-to-zero" and D-130's `rate(1 minute)`. |
| D-146 | **Sign-in and sign-up are one email-first flow** *(landing superseded by D-155; the emailed code and the name step stand)* | FR-1.1, FR-1.2. A first-time user who typed their email into the old password form got "wrong email or password" and had to find Sign up. Now one flow: Google or email, then a 6-digit code (Supabase `signInWithOtp`, `shouldCreateUser: true`), then a display-name step for new accounts only. New vs existing is decided from the verified session (`needsProfile`: code sign-in and no display name in metadata), never before the code, so the first screens answer the same for any address. Password sign-in, forgot and reset stay as "Use a password instead"; sign-up with a password is gone from the first screen. Supabase returns one error for a wrong and an expired code, so the UI says so. The hosted project still needs custom SMTP and `{{ .Token }}` in the Magic Link and Confirm-signup templates before addresses outside the team get codes (docs/ops/auth-providers.md). |
| D-147 | **Account deletion is a saga: identity emits `AccountDeleted`, four services erase their own data, the sign-in goes last** | FR-1.10, FR-1.11, FR-1.12, FR-2.5. E14 (#74). No cross-service transaction exists, so identity soft-deletes and anonymises the profile, ends contacts, friend requests and blocks, and bans the sign-in **in one transaction with `AccountDeleted` in its outbox** (D-130). chat, analytics, notification and media each consume it from a queue, erase idempotently and report `AccountDeletionStepReported` back; identity removes `auth.users` only when all four are done. **Messages stay as "Deleted user"** (a group's history belongs to the group); those carrying a file are retracted and the file deleted. **A group the person owned passes to its longest-standing member, or closes when nobody else is in it** — it never blocks the deletion. **No grace period**: the typed email is the safeguard. Failure is visible (`failed` on the last delivery attempt, `blocked` in the admin list) and an admin re-sends to retry. A new `services/media` consumer and an `identity` queue; Terraform written, not applied. Migration `20261118120100_identity_account_deletion_saga.sql`. |
| D-148 | **Rate limiting: API Gateway throttling at the edge, a per-user fixed-window counter in each service's own Postgres** | E06 · Rate limiting & abuse controls (#66), FR-11, NFR-21. (1) **Two layers, both $0 and no new always-on resource.** Edge: stage `default_route_settings` plus per-route `route_settings` on send message, create group, friend request and the upload-URL routes — a token bucket shared by all callers, so it bounds cost and Lambda concurrency, not one user. App: `RateLimiter` (kernel) called first in the use case for send, forward, react, create group, friend request and both searches, counted in `<schema>.rate_counters` with one atomic upsert. (2) **Postgres, not DynamoDB** (reverses D-44's storage): see §36. (3) **429 + `Retry-After`** with the ordinary envelope `{ error: { code: "RATE_LIMITED", detail: { retryAfterSec } } }` — the one `errorResponse` already emitted for AI quotas (D-142). (4) **A message is never lost**: the web client holds it in the send queue as "Retrying…" and resends the same `clientMsgId` after the wait. (5) Limits are configuration: `terraform/config/limits` → `RATE_LIMITS`; fails open if the counter is down. No WAF (D-45). |
| D-149 | **Edit a message you sent, and @mention members of a group** | FR-5.12, FR-5.13, FR-8.4. (1) **An edit is a change to a message, not a new one**: same id and `seq`, `edited_at` set, body replaced in place; published as its own `MessageEdited` event so `realtime` shows it live while `analytics` and `notification` ignore it (a shared `MessageSent` would be counted twice). A trigger bumps `changed_seq`, so an offline client converges through `/sync` (FR-9.3). (2) **Who and when**: the sender only, `text` only, within 15 minutes of *sending* (`CHAT_EDIT_WINDOW_MINUTES`, default `EDIT_WINDOW_MS`); the new text is held to the banned-term policy; no version history is kept. (3) **Replies and pins read the message, so they follow an edit; a forwarded copy is a snapshot** (copy semantics, as for a retraction). (4) **Mentions are stored, not parsed**: `messages.mentions` is `[{ userId, start, length }]` into the body, validated as group-only, text-only, at most 20, live members other than the sender. (5) **A mention notifies as `mention`, not `message`** (one row per recipient), and the list shows an '@' badge derived at read time from the unread messages — mute does not hide it. Forward-only migration `20261118120000_chat_edit_and_mentions.sql`. No new infrastructure, $0 (NFR-16). |
| D-152 | **An admin reviews what moderation retracted: approve keeps it, reject records why — and "removed by mistake" restores it** | FR-7.3. (1) **Supersedes D-126's "overturning a decision is not in scope"**: the admin app's Approve/Reject had no server behind them (they lived in `localStorage`), so a wrongly retracted message could never come back. (2) **Meaning**: *approved* = the removal was right (recorded, message stays retracted); *rejected* = doubted, with a reason (`wrongRetraction`, `needsReview`, `wrongReason`, `other`); *pending* = withdraw an earlier verdict. **Only `wrongRetraction` restores the message** — the other reasons say the removal is questionable, not that the words are acceptable, so none of them undoes it. Changing a verdict reverses a restore (the message is retracted again from the snapshot). (3) **Restore is a soft write**: `retracted_at/_by/_reason` cleared, `seq` kept, the existing trigger moves `changed_seq`, so clients converge through `/sync` exactly as they do for a retraction. The body never left the row (D-126's log reads it), so nothing is rebuilt. (4) **Audit is chat's own**: `chat.moderation_reviews`, append-only, shaped like `identity.admin_audit` (actor, action, target, reason). It is **not** `identity.admin_audit`: chat has its own database (D-129) and a service writes only its own schema, so writing identity's table would be a new cross-service dependency. It also keeps the retraction as it was, so the log can still list a message the decision restored. (5) **No event**: there is no `MessageRetracted` event to reverse, and `MessageEdited` is the sender's edit — a restore published as one would be counted by consumers. A live client therefore sees the message on its next load or `/sync`. (6) Only a *moderation* retraction can be reviewed; a sender's own (FR-5.6) is theirs and answers 404. `PUT /admin/moderation/:messageId/review`, idempotent. Forward-only migration `20261118130000_chat_moderation_reviews.sql`; the API Gateway route is in `terraform/live/dev/services.tf`, written and **not applied**. No new infrastructure, $0 (NFR-16). |
| D-151 | **Database backups: a Node `COPY` dump per table to our own versioned S3, once a day; the schema is git** | Vision Stage 1 (F3, F4, F10), D-132's intent, first slice. Supabase Free has no backups and Neon Free restores only 6 h back, in place, in the provider's account. A scheduled Lambda (`tools/backup`, 02:00 Ho Chi Minh) streams `COPY … TO STDOUT` of every table of the databases (three at first, five since D-184), one snapshot transaction each, gzipped into `daily/<db>/<stamp>/`, manifest last; Sundays are also kept under `weekly/`. **Node, not `pg_dump`**: no layer or container, no client-version matching, and the data is MB-scale. Data only — a restore applies the migrations first (D-129). **RPO ≤ 24 h as built**; the freshness alarm fires at 26 h. See §39. |
| D-153 | **1-1 voice and video calls: WebRTC peer to peer, signalled over the existing chat socket, relayed statelessly** | FR-14. (1) **No media server.** Media is WebRTC between the two browsers; public STUN by default; **TURN is rented, not run** (Cloudflare Realtime free tier, minted per request behind `IceRelayProvider`, with a no-TURN fallback) — a TURN server we ran would break NFR-16's $0. (2) **Signalling is `call` frames on chat's WebSocket**, not a new service or socket: relayed to the other person of a **direct** conversation after membership and block checks, sender taken from the connection, never stored and never on the bus (D-11's reasoning), rate-limited with the D-148 conventions (`chat.callFrame`, `chat.callInvite` in-process; `chat.callLog`, `chat.callIceServers` in Postgres). (3) **The call log is a system message** (`call_ended`, D-121) written **once by the caller's client** through `POST /calls/log`, idempotent on `callId` = `client_msg_id`: the server never sees a call begin or end, the caller always knows the outcome. (4) **Both people must have the app open; ringing a closed app is deferred as E20** (FCM/VoIP push, feature-gaps §6). (5) The call logic is a pure state machine (`clients/web/src/modules/calls/model/`); `DEV_WS=1` gives `make dev` a socket for it. (6) Found on the way: a block check built on the pool, called from inside a transaction, deadlocks on a `max: 1` pool — pin/unpin had it; `GroupStores.blocks` is now transaction-bound. Terraform (route keys, limits, optional TURN variables) written, **not applied**. $0 (NFR-16). No migration. **Amended 2026-11-19 (7): Cloudflare's key id and token are read from SSM at runtime, not passed as environment variables** — a Lambda's environment is capped at 4096 bytes, chat's was 3823 and the two secrets (330) made it 4153, which AWS refused (§42). |
| D-154 | **Admins grant and revoke admin access in the app; a revoke can never leave nobody — and the admin app signs in like the web** *(grant/revoke superseded by D-161; sign-in stands)* | FR-1.13. (1) **Amends D-125/D-126's "removing an admin is a psql change, never an API call"**: with one person able to make admins only through psql, handing the keys over needed the operator, and the Admins page had nothing to show but a list nobody could change. Admin access is now `GET/POST /admin/admins` and `DELETE /admin/admins/:userId`, all behind `authenticateAdmin` (401, then 403) — psql still works and is the way out if the roster is ever empty. (2) **Grant needs an existing account**, found by email (case-insensitive, live profile): none → 404, and **no account is ever created** here (the invitation is "sign in once, then ask an admin"; the 403 screen names the email to give). Idempotent: an admin already is one (200, `alreadyAdmin`, nothing written); a revoked row is revived (`deleted_at` cleared, `created_at` reset, so "since" is this grant). (3) **Revoke refuses yourself (409) and the last live admin (409)** — "someone else removes you" keeps a human's choice behind every revocation, and a roster of nobody cannot be repaired from the app. The last-admin rule is a **pure domain function run inside the transaction with every live row locked** (`select … for update`, fixed order), so two admins revoking each other at the same instant cannot empty the roster: the second waits, then counts one. (4) **Audit**: `identity.admin_audit` gains the actions `grant` and `revoke` (`target_id` = the person), written in the **same transaction** as the change. The table's shape already fits, so **no migration**. Who granted an admin is read back from the latest `grant` row (`null` for one added by psql or the seed). `AdminChanged` still flows from the existing `admins` trigger. (5) **Effect is immediate**: the gate reads the row on every request, so a revoked admin's token stops working at once — unlike lock (D-126), which waits for the token. (6) **Rate limit**: `identity.adminChange` 30 / h per admin (`rate_counters`, D-148). No API Gateway route key: `ANY /api/v1/admin/{proxy+}` already carries `/admin/admins[/{userId}]`. (7) **Admin sign-in = the web's**: password, *Continue with Google* (`VITE_GOOGLE_SIGN_IN`, redirect back to the admin origin, `detectSessionInUrl`), and the emailed code with **`shouldCreateUser: false`**. Only a 200 from `/admin/me` draws the app (`screenFor`); a signed-in non-admin sees the 403 screen. **Cost**: Google signs a stranger up in the shared Supabase project as it does for the web, so that stranger gets an ordinary account — the admin gate is what keeps them out. Terraform (limit only) written, **not applied**; the admin origin must be added to Supabase's redirect URLs (`docs/ops/auth-providers.md`). $0 (NFR-16). |
| D-155 | **The sign-in landing offers two choices, registration lives in the password screen, and Google always ends with an emailed code** | FR-1.1, FR-1.2, FR-1.13. (1) **Landing = exactly two choices**, *Continue with Google* and *Sign in with email and password*, in both clients; this replaces D-146's email-first landing. The emailed code stays as a minor link inside the password screen. (2) **Web only: *Create a new account* is a button inside the password screen** (email, optional name, password, confirmation, `signUp`); the **admin app has no registration button or screen anywhere**. (3) **Google never signs anyone in by itself.** After the OAuth return the client takes the email from the session, ends that session on this device (`signOut({ scope: 'local' })`: no other device is touched), asks for a 6-digit code to that address with `shouldCreateUser: false`, and counts only the session `verifyOtp` returns. The OAuth session is recognised by the `oauth` entry in its access token's `amr` claim, so a reload keeps a code session and discards a Google one. The code step survives a reload (a `sessionStorage` marker, one hour, like the code's own life). (4) **The code after Google is a UX and identity choice, not a server-enforced second factor**: the API does not check `amr`, the OAuth token was valid for the instant it existed, and a Google user's address is usually the same Google account's inbox. (5) **It costs one email per Google sign-in** against the hosted limits (60 s per user, 30 per hour for the project once custom SMTP is on; 2 per hour before it), shared with every other code, reset and confirmation mail. Terraform: none. $0 (NFR-16). |
| D-156 | **Contextual `@ottAI` assistant mention via chat-owned seam** | FR-10.4, UC-19. Two-step send-then-ask preserving FR-4.4 latency, `/api/v1/ai/ask` owned by `services/chat` delegating `smart_reply` to `services/ai`, `historyBefore` context window with `joinedAtSeq` floor, `<chat_transcript>` + `<user_question>` XML delimiter isolation, shared ARIA `MentionPicker` entry, and RAM-only `aiResultsStore` lifecycle with retraction pruning. |
| D-157 | **A retraction is pushed live (`MessageRetracted`), and a call has exactly one answerer (first answer wins, decided by one conditional write)** | FR-5.6, FR-7.2, FR-14.1; QA BUG-009, BUG-008. (1) **`MessageRetracted` is its own event**, published by `retractMessage` after the write for both callers (the sender's FR-5.6 and moderation's FR-7.2 — one use case, one path), best-effort and awaited like `MessageEdited` (D-149). **Supersedes** D-152 §5's and the 2026-11-15 C&C view's "retraction has no event / no socket frame": a retraction reaches open clients now, and `/sync` (`changed_seq`) remains the record for offline ones. Only a retraction that **happened** is published (the idempotent early return announces nothing); `eventId` is the publisher's, once, so each consumer's `(eventId, handler)` claim absorbs a redelivery (D-56). The enricher adds the exact `MessageDto` (`retractedAt` set, `body`/`media` withheld) and `memberIds`. (2) **No new frame**: `realtime` sends the ordinary `message` frame carrying that DTO; the client's `merge` replaces the held message by id, and a client that knows nothing of retraction applies it as an updated message. `analytics` and `notification` ignore the type (a retraction is not a new message). A D-152 *restore* still publishes nothing. (3) **A call has one answerer.** The relay already echoed `accept`/`decline` to the answerer's other sockets, which stops the ringing only if the echo arrives before the second device answers. The relay now also claims the call for the **first** `accept` or `decline` (`CallAnswerClaims`); a second one is answered with a new server-originated signal `answered` to that connection alone and relayed no further, so the caller sees one answer and the loser is told in words (`already-answered`) instead of negotiating a connection that fails after 30 s. (4) **The claim is one DynamoDB conditional `PutItem` in the existing connections table** (`call-answer#<conversation>#<call>`, no `userId` so never in the by-user index, `expiresAt` TTL 10 min): two containers can both receive an answer within a millisecond, which an in-process map cannot arbitrate. No Terraform, no IAM (the socket role already writes that table), no migration; the dev server uses a `Map`. The claim is taken after membership and block checks, so a stranger cannot take a call. (5) **Additive contract**: `CallSignalDto` gains `answered` (server only; a client's is dropped); the web client ignores unknown signal kinds instead of throwing. An old web client that receives `answered` in a race throws in its frame handler (the socket survives); the race is the only case it is sent. No new infrastructure, $0 (NFR-16). |
| D-158 | **Deleting a conversation is a per-member view: `hidden_at` + `cleared_before_seq` on the membership row, never `deleted_at`** | FR-2.9, BUG-010. (1) **`deleted_at` already means "left or removed"** and every authorisation read, fan-out and member list filters on it (AGENTS rule 12), so reusing it would stop a member who only tidied their list from receiving the group. Two new nullable-or-defaulted columns carry the view instead. (2) **History never comes back**: `cleared_before_seq` is set to the conversation's head *inside the same UPDATE* (no earlier read to race), and `rows.ts` exposes `joinedAtSeq = max(joined_at_seq, cleared_before_seq)`, so every floor in the application layer (history, gallery, search, AI context, forward, pin) honours it through one field; the four SQL statements that read the floor directly (list, sync, reply preview) use `greatest(...)`. (3) **Re-surfacing is derived, not written**: the list shows a hidden row when a message newer than the clear exists, so the send path (FR-4.4) writes nothing. Opening the direct conversation again clears `hidden_at` so the thread is in the list before anyone speaks, still without the old history. (4) **Deleting also unpins and moves `last_read_seq` to the head**, so nothing cleared stays unread. (5) `DELETE /api/v1/conversations/:id`, 204, idempotent, refused for a non-member; the other members, `chat.messages` and analytics are untouched. Re-adding a member who left resets both columns. A group admin system line (rename, add) also counts as "a new message" and re-surfaces the thread. |
| D-159 | **A direct conversation is for friends only; a block also cuts typing, presence, reactions and read receipts** | FR-2.10, FR-3.4, FR-3.5, FR-3.7, FR-5.5. **Amends D-120**, which only forbade blocked pairs. (1) `chat` refuses to open, send into or forward into a direct conversation between non-friends: 403 `NOT_FRIENDS`. (2) `chat` keeps `chat.friendships`, a copy of `identity.friend_requests` fed by a new `FriendshipChanged` event (D-129, D-130), not a cross-service read. (3) A block is answered `BLOCKED` first, and now also silences typing, presence, reactions and read receipts. See §46. |
| D-160 | **A Zalo-like friends area, and "people you may know" from mutual friends only** | FR-1.14, FR-1.15. Builds on D-120 and D-159; **no presence anywhere on these screens** *(amended by D-181: the friends list now shows who is online; the suggestions list still shows none)*. (1) Contacts is a menu — Friends (N), Friend requests (badge), Blocked — beside the page it points at. (2) `GET /api/v1/people/suggestions?limit=` (default 20, max 50, 400 beyond) returns friends of friends ranked by mutual count, from identity's own tables, in one bounded query over the existing `friend_requests`/`blocks` indexes: **no migration**. (3) Metered by its own per-user rule `identity.suggestions` (30/min). See §47. |
| D-161 | **Roles: admin and superadmin. A superadmin manages admins and can never be removed, locked or deleted** | FR-1.13, UC-18. **Supersedes D-154's grant/revoke rules** (any admin grants, never the last admin). (1) **Additive roles** in `identity.account_roles` (`user_id, role, granted_by, granted_at, revoked_at`); *user* is everyone and never stored; `identity.admins` is legacy, copied in as `admin`, no longer read or written. (2) **Permissions, not role names**: `domain/role.ts` maps role → permissions and rank (superadmin 30 > admin 20; a future moderator is one line); every guard is `can(roles, permission)`. Granting, editing and removing roles need `roles.manage` (superadmin only), and only a role **ranked strictly below** your own, so **no endpoint can make a superadmin**: only `identity.bootstrap_superadmin(email)`, run by an operator (migration, `scripts/identity-superadmin.sh`). (3) **A superadmin is immutable** — not revoked, locked, unlocked, deleted or edited, by anyone, themself included: the use case answers 409 `SUPERADMIN_PROTECTED` (audited as `refused`), and Postgres triggers on `account_roles`, `profiles.deleted_at` and `auth.users` (ban, delete) refuse every other path (SQLSTATE `OT001`) unless an operator sets `ott.superadmin_override`; even then the last *active* superadmin stays, counted under one advisory lock. (4) Nobody changes their own roles. (5) Audit: `grant_role`, `revoke_role`, `refused` in `identity.admin_audit` (+ `role`), same transaction. (6) The JWT carries no role: identity reads roles per request; chat and analytics keep `is_admin` from `AdminChanged` (= holds any role), so a demotion reaches them one outbox run later. Superadmin powers exist only in identity. |
| D-162 | **Region DR: pilot light with nothing running, daily backups, restore into Sydney projects** | NFR-16 ($0), HA. (1) Sydney (ap-southeast-2) holds copies of the data and an idle Terraform stack; Singapore stays primary. (2) **Backups stay daily** (D-151), RPO ≤ 24 h; the dumps are replicated to Sydney (S3 CRR) and restored into the Sydney Neon (chat, analytics, and since D-184 notification and ai) and Supabase projects. (3) **No Neon logical replication** (a subscriber keeps compute awake and burns the 100 CU-hours free) and **no continuous `auth.users` sync** (no public case, `permission denied for schema auth`). (4) Lambda, SQS consumers, schedules and alarms stay off in Sydney until a failover. (5) Failover is manual, RTO ≈ 2 to 4 h, users sign in again (new JWT keys). No restore drill by decision. See §49, `docs/ops/disaster-recovery.md`. |
| D-163 | **Someone who left a group keeps reading what was said while they were in it; added back, they see everything, the gap too** | FR-4.5, FR-2.3, FR-2.4, FR-2.5, FR-4.3; QA BUG-015. (1) **`chat.conversation_members.left_at_seq`** is the conversation head at the moment of leaving or removal, set **in the same statement** as `deleted_at` (never a head read earlier). A **former member** reads, read-only, `seq > greatest(joined_at_seq, cleared_before_seq)` and `seq <= left_at_seq`: history, gallery, search, and the media view-URL route. (2) **Nothing live**: sending, typing, reactions, calls, uploads, `/sync`, fan-out and notifications stay on the live-membership read (`find`, `deleted_at is null`), so no new message is delivered; the roster (`/members`) stays refused. (3) **The thread stays in their list** with `left: true`, `unreadCount` 0 and a preview no newer than the leave; they may delete it from their list (D-158). The web client swaps the composer for a notice. (4) **Rejoin keeps the original floor** (`joined_at_seq` untouched): old messages and **the gap are visible**; `left_at_seq` is cleared; read and delivered marks move to the head so the gap is history, not unread. **Supersedes D-158's "re-adding resets both columns"** for `cleared_before_seq`: a thread the member deleted stays cleared, `hidden_at` is reset. Amends FR-4.3's "from the moment they joined" to the **first** join. (5) **Same rule for a removal by the owner** (the code made no distinction); see §50. (6) Migration `20261119170000`: one nullable column, a backfill for rows that left earlier (newest message at or before `deleted_at`), a partial index; an erased account (FR-1.12) has no value and reads nothing. No new table, no infrastructure, $0 (NFR-16). |
| D-164 | **ECS Fargate for the HTTP services: tried on dev, not adopted. Rule 1 stays as it was** | NFR-16 ($0). (1) Built and measured on 2026-11-19 (one public-subnet VPC, Fargate Spot, API Gateway VPC Link, one route switched, no NAT/ALB/interface endpoints), then removed. (2) **Warm latency is equal** (ECS p50 43 ms, Lambda p50 61 ms, both p95 under 90 ms); the only gain is no cold start (Lambda cold about 1.8 s), which a pre-warm already covers. (3) Running cost about $6-10/month if left on, against $0 for Lambda. (4) **AGENTS rule 1 is unchanged**: never a NAT Gateway, ALB, VPC or VPC endpoint. The amendment that allowed one public VPC was reverted with the experiment. (5) Code and how to redo it: branch `experiment/ecs-fargate-api` and `docs/ops/ecs-experiment.md`. |

| D-165 | **identity wakes its own outbox relay after a write; the call route cache lives 10 s, not 60** | QA "Huy": after A blocked B, B could still message A for ~1.5 min. (1) The `identity` HTTP function invokes the identity outbox relay (`InvocationType: Event`, alias `live`) after any non-GET request that is not a 4xx, exactly as chat does (D-145): same adapter shape, `OUTBOX_RELAY_FUNCTION_NAME` + `lambda:InvokeFunction` on that one function (`outbox.tf`). Best-effort, errors swallowed and logged once; the `rate(1 minute)` schedule stays as the safety net; `event_id` keeps it idempotent. (2) `CallRouteCache` TTL 60 s to 10 s (`CALL_ROUTE_TTL_MS`): the cache is per WebSocket container and a `BlockChanged` is applied by another function, so TTL is the only bound that holds. Terraform: one IAM statement and one env var. ~$0 (NFR-16). |
| D-166 | **Message status Sent / Delivered / Seen from a real device acknowledgement; the cursor model stays, and it never gives times** | FR-3.7. Amends D-09's reading of "delivered", which the read route used to move to the same `seq` as "read". (1) **Cursor model kept**: `last_delivered_seq` / `last_read_seq` per member, no per-message table, **no migration**; `delivered >= read` always (a read lifts delivery in the same statement). (2) **Delivered = a device acknowledged having stored a `seq`**: the client sends `PUT /conversations/:id/delivered` after a push or a sync, for any conversation, in a 300 ms window, only forward; new `DeliveredAdvanced` event and `DeliveredFrame`, silenced across a block (D-159), former members refused (D-163), rate rule `chat.deliver`. (3) **Group = the minimum over the other live members**; a direct is the same rule with one member. (4) **Shown under the sender's newest message only**; partial progress is "Seen by N", and *Delivered to N of M* and the per-person Seen / Delivered / Not yet delivered live in a sheet, capped at 50 names. (5) **No per-member times**: a cursor cannot give them, unlike WhatsApp's Message info. The privacy toggle is Phase 2, not built. See §53. |
| D-167 | **A profile cover photo shares the avatar's prefix, public URL and limits; the crop editor is one component with the photo's zoom measured from Fit** | FR-1.3, FR-1.16. (1) **Same storage as the avatar, no new infrastructure:** the cover is an object under `avatars/users/<id>/` (the key shape, the CloudFront `/avatars/*` behaviour and its path rule, the bucket policy, identity's IAM and the account-deletion purge already cover it), stored as `identity.profiles.cover_url` and served unsigned like an avatar. Cost: nothing says whether a key in that prefix was an avatar or a cover, so a person may set an old avatar as their cover; both are theirs and both public, so it is harmless. (2) **Mirrors the avatar's API:** `POST /me/cover/upload-url`, `PATCH /me { coverKey }` / `{ coverUrl: null }`, the key checked as the caller's and the object looked up and re-checked (type, 512 KB). Old objects are **not** deleted on replace or remove (as for avatars); the account purge takes them. No moderation: avatars have none, and moderation here is of messages. (3) **Metered per user and per route:** `identity.coverUpload` 20 per hour and an edge throttle on `POST /me/cover/upload-url` (D-148). The avatar route has no per-user rule; not added here. (4) **The crop editor measures zoom from Fit, not from Fill:** 1x shows the whole photo, Fill is the zoom at which it first covers the frame, so a wide screenshot in a circle can show all of itself, and the slider's top is 4x or Fill if that is more. The view is stored as fractions of the frame, so the stage, the live previews and the output canvas run one transform and show one picture. Output is as wide as the cap and the source pixels allow, empty bands white, WebP then JPEG with the quality stepped down until the file fits. ~$0 (NFR-16). |
| D-168 | **Voice messages are a new content kind `audio`: the media block grows `durationMs` and a stored waveform, recording is tap-first, nothing is transcribed** | FR-5.14. (1) **A kind, not a body format:** `audio` joins `text/image/video/document` (additive, no chat migration; D-105 keeps the kind list in the domain). It reuses the media block, presign, `HeadObject` ownership check (D-53) and CloudFront signed URLs (D-50), former-member cut-off included (D-163), so retract, forward and key ownership work unchanged. Not a JSON body: a body would have bypassed every one of those checks. (2) **Caps, enforced in `domain/media.ts` and on the presign route:** content type one of `audio/webm`, `audio/ogg`, `audio/mp4`, `audio/aac`, `audio/mpeg` (bare, the client strips `;codecs=`); **10 MB**; **`durationMs` 1..300 000** (5 min). Duration is the sender's claim (checking it means decoding audio, which this system never does, D-51), so the 10 MB cap is what bounds a lie; the presign also refuses a declared duration over the cap. (3) **Peaks live in the message:** 40..64 integers 0..255 in `media_meta.peaks` (jsonb, so no migration), measured by the recorder's `AnalyserNode` while recording; the bubble draws on first paint and the server never decodes audio. webm files report `Infinity` duration, so the stored `durationMs` (the recorder's own clock) is what the UI uses. (4) **Tap-first recording:** tap to start, a draft with playback before sending, hold-to-record only as a touch shortcut with a visible button for every gesture (WCAG 2.5.1, 2.5.7); under 1 s is discarded; 5 min cap with a warning at 10 s and a stop into the draft, never an auto-send. The call module owns the microphone, so recording is refused during a call. (5) **No transcription (no paid AI, rule 20):** moderation scans text only, so tier 1 (inline, `body` is empty) and tier 2 (the consumer reads the event preview, the label `Voice message`) pass an audio message; what is skipped is the speech itself. A banned word spoken in a voice message is not caught; a moderator can still retract it by hand (FR-7.2). (6) **Everywhere else:** the event preview and the list preview read "Voice message"; a reply snapshot carries `durationMs`; analytics counts `audio` as its own kind (`audio_count`, one additive column, migration `20261120090000`); search ignores it (no body), the gallery has no audio tab (tabs are by kind, so nothing breaks); rate limits are the existing `chat.send`. Android needs `RECORD_AUDIO` (already declared for calls); Capacitor's `BridgeWebChromeClient.onPermissionRequest` already grants audio capture, so no native change. Played state is per browser (localStorage), not synced. Cost: S3 only, ~0.25 MB per minute at 32 kbps (NFR-16). |
| D-170 | **The Links tab is a query-time URL match on `text` messages, served by a partial index; no table, no write-time extraction** | FR-5.15. The gallery (D-123) already pages `image`/`video`/`document` by `seq` under the `joinedAtSeq` floor; Links is one more value of the same `kind` parameter. (1) **Query time, not write time.** A link is `kind = 'text'` and `body ~* 'https?://'`. Extracting URLs when a message is written would add a column or a table, a backfill for every old message, and a second place that must agree with edits (FR-5.12) and retraction (FR-5.6); the regexp on the read path covers old messages with no backfill and follows an edit for free. (2) **A partial index keeps it a range scan:** `messages_conversation_links_seq_idx (conversation_id, seq desc) where kind = 'text' and deleted_at is null and retracted_at is null and body ~* 'https?://'` (migration `20261120110000`, forward-only, no FK, no CHECK). The query repeats the predicate character for character, and an EXPLAIN integration test fails if they part (as D-123 does for the kind index). The write-path cost is one regexp per inserted text message, evaluated by the index. (3) **Same rules as the rest of the gallery:** membership read from the caller's own row (rule 12), floor and former-member ceiling (D-163), retracted excluded, page cap 100, one extra row to learn whether an older page exists. (4) **Deliberately simple:** the pattern is a presence test, not URL validation, so `http://` followed by junk matches; the client pulls URLs out of `body` with the same pattern, trims trailing punctuation and renders them as plain anchors (`rel=noopener noreferrer`), never as HTML. Bare domains (`example.com`) are not links. No link previews, no fetching (rule 20, D-51). `link` is a `GalleryKind` value only, not a `MessageKind`. |
| D-171 | **Archive and mark-unread are per-member columns on the membership row; archived is derived from a recorded head, so a new message unarchives with no send-path write** | FR-2.11. Same shape as pin and mute (D-144) and delete-from-my-list (D-158). (1) **Three nullable columns on `chat.conversation_members`** (migration `20261120110100`, additive, no FK, no CHECK): `archived_at`, `archived_at_seq` (the conversation head in the same statement that archives), `marked_unread_at`. Not `deleted_at` (that means left or removed, D-158). (2) **Auto-unarchive without a write:** the list query reports `archivedAt` only while `conversations.last_message_seq <= archived_at_seq`; any newer message, from anyone, makes it null, so the send path, the outbox and fan-out are untouched and a second device agrees. A system line counts (a member added to an archived group is news). Re-archiving a still-archived thread keeps its first head, so a retry or a second device changes nothing (idempotent like a pin). (3) **Mark-unread is a flag, not a fake count:** the unread count stays exact (FR-8.1); the client shows a dot and bold title. It is cleared by `markRead` in the same repository (also when the read mark did not move, because it was already at the head), by opening the conversation in a client, by an explicit `markedUnread: false`, and by deleting the thread (FR-2.9). (4) **One endpoint, not two:** `PUT /conversations/:id/preferences` grows `archived` and `markedUnread` (at least one field of the four); archiving drops the pin and pinning unarchives (a pinned row inside the Archived section would sort nowhere sensible); the list is still returned whole and the client draws the Archived section, so nothing paginates differently. (5) **Per-member rules:** a non-member gets 403, a former member's row is never written (the update filters `deleted_at is null`), and archived conversations leave the unread total (Dock badge, tab title). (6) **Rate limit:** a new rule `chat.preference` (120 per 60 s per user, in Postgres) now guards the whole preferences call, pin and mute included; the number is in `rate-rules.ts` and `terraform/config/limits` and the existing parity test keeps them equal (D-148). Applying the config is a Terraform change nobody has run here. |
| D-172 | **The macOS client gets the shared-media panel and archive / mark-unread through the same ports; the archive is optimistic with rollback, the server's list is the truth** | FR-2.11, FR-5.15 on `clients/macos`. (1) **Ports, not a new layer:** `ChatAPIPort` gains `updateConversationPreferences`, `MediaGalleryKind` gains `link`; `ConversationDto` gains optional `archivedAt` and `markedUnreadAt` (the SQLite cache decodes older rows unchanged). (2) **`SharedMediaStore`** (OttApplication) is one observable per open panel: three tabs, a cursor per server kind (Photos/Videos merges `image` and `video` newest first), `loadMore` after a failure. Membership, floor and retracted rules stay the server's. (3) **`ConversationListStore`** splits `visibleMain` / `visibleArchived`, applies an archive or flag optimistically, rolls back on a refusal and re-reads the list on success (the server owns timestamps and the pin rules); a live message clears `archivedAt` locally the way the server derives it; selecting a conversation marked unread clears the flag. (4) **Not built on macOS:** pin and mute (FR-2.8) have no macOS surface, so none was added with this. Verified by `swift test`; the SwiftUI views were compiled, not driven by hand. |
| D-173 | **Receipt privacy: two flags on the identity profile, copied to chat by `ProfileChanged`; cursors always recorded, filtering at the API and the fan-out audience** | FR-3.9. (1) `identity.profiles.show_read_receipts` and `show_last_seen` (boolean, default true, migration `20261120120000`); `PATCH /me` sets either, `GET /me` returns both (never in another user's profile). (2) **Why identity owns them, chat holds a replica:** they are a fact about the person, edited on the profile screen (identity already owns `PATCH /me`); chat must read them on hot paths (`/members`, every read event, presence) and AGENTS rule 6 forbids reading identity's tables, so they ride the existing `ProfileChanged` snapshot into `chat.users` exactly as the name and avatar do (D-129, D-130), newest-wins, default shared when absent. The `profiles_outbox` trigger now also fires on a change of either flag. Cost: a toggle takes effect after one outbox run, not instantly. (3) **Recording is untouched:** `last_read_seq` and `last_delivered_seq` always move (unread counts and multi-device sync need them). (4) **Filtering lives in three places only:** `list-members` (a cursor the caller may not see is returned as 0 with `readHidden: true`), the event enricher (the `ReadAdvanced` audience, which realtime fans out to unchanged), and `read-presence`. (5) **Reciprocal, both toggles**: a read or presence is shown only if viewer and subject both share. (6) **Delivered is never hidden** (you still see Sent and Delivered), so `DeliveredAdvanced` and `lastDeliveredSeq` are unfiltered; known leak: a delivered mark is lifted by a read, so a person who reads before their device acknowledged is inferable, accepted. (7) Block rules (D-159) unchanged and applied first. |
| D-174 | **Groups: members with receipts off are excluded from "Seen by" and the Seen minimum; voice "played" stays; presence reports offline, not unknown** | FR-3.9. (1) **Groups**: a member whose read is hidden from you (they or you turned receipts off) is never counted in "Seen by N" and never waited for in the Seen minimum: Seen means every member who shares receipts has read it, and if nobody shares the status stops at Delivered. The detail sheet shows a count of such people, not names under Seen. Alternative rejected: counting them as unread, which would pin every group at Delivered forever. (2) **Voice-message played** is per browser (D-168), not a receipt and not synced, so it is not affected. (3) **Presence** answers `online: false` for a hidden person, indistinguishable from offline (as a block already is, D-159); the heartbeat is still recorded. There is no last-seen timestamp in this system (D-10), so "last seen" and "online" are one switch. (4) Typing indicators are out of scope and unchanged. (5) macOS shows Seen once any shared reader has read (its existing rule), and omits hidden members. |
| D-175 | **A personal friend QR is a rotatable token in an `/add/<token>` link; scanning opens the profile and the ordinary friend request does the rest** | FR-1.17. (1) **One token per person, overwritten on rotate** (`identity.friend_qr_tokens`, user id primary key, unique token), 192 bits (24 bytes) from the CSPRNG, base64url, 32 characters so the QR stays small. **Stored as issued, not hashed:** the owner must show the same QR tomorrow, which a hash cannot do; the token grants only "see my profile and send me a friend request", which anyone holding my user id already can through search, and it is never logged (D-177). (2) **Scanning is a lookup, not a new flow:** `GET /users/by-qr/:token` returns exactly what `GET /users/:id` shows (no email, a block never announced), and *Add friend* is the existing `POST /friend-requests`, so block, the 60-an-hour limit, idempotency and "they already asked, so accept" are that flow's. (3) **One 404 for every miss** (malformed, unknown, rotated, owner deleted), and every attempt counts against `identity.qrResolve` (60 a minute) before the token is read; regenerating is `identity.qrRotate` (10 an hour). (4) **Reading the QR:** web uses `BarcodeDetector` where the browser has it and **jsQR** (130 KB, 47 KB gzipped, its own chunk, fetched only when a scan starts) everywhere else, because Safari on iPhone has none; the generator is the `qrcode-generator` already in the app, now also a lazy chunk. **No native scanner plugin for the Android app:** `@capacitor-mlkit/barcode-scanning` needs a native dependency, a Gradle sync, a model download and a signed APK to verify, none of which can be proved here; the WebView already has the camera permission for calls, so the web path works there and a plugin is a later swap behind the same `QrScanner`. macOS has no camera path: it shows the QR and opens a pasted link. (5) **Link origin:** `VITE_PUBLIC_WEB_URL`, else the page's own address, else `https://chat.phufamily.com` inside the native shell (whose origin `https://localhost` no other phone can open). The native shell opens `ottchat://add/<token>`; Android App Links for `/add` and `/join` need a verified `assetlinks.json` and are not set up. See §56. |
| D-176 | **A group invite link: 192-bit token stored as a SHA-256, one live link per group, joined under a row lock with one conditional `UPDATE` for the use count** | FR-2.12. (1) **`chat.group_invites`:** `token_hash` unique, `expires_at` (null = never; default now + 7 days, 1 to 365 days), `max_uses` (null = unlimited, 1 to 10 000), `use_count`, `revoked_at`; a **partial unique index** "one live link per group" so regenerating (revoke + insert in one transaction) cannot leave two. The terms are validated in `domain/group-invite.ts`, not by CHECK (D-105). (2) **Shown once:** only the hash is stored, so the token is in the reply of the call that made it and nowhere else; a page that needs it again regenerates. Clients keep it in component or store memory, never in a cache that outlives the screen. (3) **Joining:** the invite row is locked `for update` first, so two people (or one person tapping twice) are serialised; an existing member succeeds at once with nothing counted (even on a full link); then the block and removal checks; then **one conditional `UPDATE use_count = use_count + 1` guarded by not revoked, not expired and `use_count < max_uses`**, so the limit holds even without the lock; then `memberships.add` with `joinedAtSeq` = the head at that moment (FR-4.3) and a `member_joined` system line as the last write (D-121). Tested with 10 people on a link of one: exactly one member. (4) **Refusals follow the current rules, with one addition:** blocks do not reach groups (D-120), but a joiner the owner has blocked (either way) is refused **as the same 404**, so a block is not announced; there is no ban list, so "banned" is **removed by the owner**, which needed a record: `chat.conversation_members.removed_by` (set by `remove-member`, cleared by `add-member`, back-filled from the `member_removed` system lines), and such a person gets 403 `REMOVED_FROM_GROUP` (they know) while someone who **left** may rejoin and is revived with their original floor (D-163). (5) **One 404 for everything else** (malformed, unknown, regenerated, revoked, expired, used up, group deleted or not a group), the same message, so probing learns nothing; every attempt counts against `chat.inviteJoin` (30 an hour per person) before the token is read; create, regenerate and revoke are `chat.inviteManage` (30 an hour). (6) **Revoking removes nobody.** (7) **Routes** need no new Terraform noun: `/conversations/{proxy+}` already carries `/conversations/:id/invite` and `/conversations/join/:token` (a static segment, so it cannot be shadowed by `:id`; the token routes sit outside `requireUuidParams`). See §56. |
| D-177 | **Link tokens never reach a log or an error; join approval, App Links and an edge throttle are deferred** | FR-1.17, FR-2.12. (1) **Token hygiene:** a token travels only in a request path and in the one reply that made it. API Gateway's access log format names `routeKey`, never the path; no service logs a path; the drivers' error text **quotes a failed query's parameters**, so both new repositories map failures through `toAppErrorRedacted`, which strips every secret (the token and its hash) from the message, the nested cause and the stderr warning before anything is built. Tests prove it: a unit test over every join outcome including a failing store, and a Postgres test of a unique-violation. (2) **Owner approval of joins is not built.** It needs a pending-joins table, list / approve / reject endpoints, a badge and a notification, and a decision about what a pending person may see; the link's expiry and use limit already bound a leak, and the owner can revoke at once. Follow-up. (3) **Android App Links** (so a tapped `https://…/join/<token>` opens the app) need `assetlinks.json` on the web host and a signed-release fingerprint; until then the link opens the web app and `ottchat://` is handled. (4) **No edge throttle** for the two token routes: an API Gateway per-route throttle needs a route key of its own, which would add a noun to `services.tf`; the per-user rules above are the brake, and at 192 bits guessing is not the threat. (5) **Terraform is changed, not applied:** `config/limits` gains `identity.qrRotate`, `identity.qrResolve`, `chat.inviteManage`, `chat.inviteJoin`; the code defaults are the same numbers (a test holds them equal), so a deployed function is correct before and after the apply. |
| D-178 | **Link previews are fetched by the server on first render, cached by URL hash in chat's database, and carry no image** | FR-5.16. (1) **Where:** `POST /api/v1/link-preview` on the existing chat Lambda (no VPC, no NAT, rule 1; one more route key on chat's existing function and one more throttle key, no new resource); the cache is the table `chat.link_previews` (`url_hash` primary key, `expires_at` is the TTL; migration `20261120120000`). **Not a new always-on resource** (rule 1, NFR-16). (2) **Lazily on render, not on send** (decided): fetching on send would make the sender wait on a third party, store a preview on the message (a schema change and a second copy that goes stale) and still need a path for old messages. Lazy needs nothing on the message; the cache by URL means a link posted to 200 members costs one fetch, and the client keeps one answer per URL per session (a `null` is not retried in the session). Cost of the choice: the first reader pays up to 3 s of latency, and a card can differ between readers who ask a day apart. (3) **No image: the cheaper safe option, decided.** Showing `og:image` means either hotlinking it (the reader's browser then tells a stranger's server who and when, and a tracking pixel is a one-line `<meta>`) or proxy-storing a copy. The copy would pass an untrusted image **through Lambda**, which rule 10 forbids for media, and downscaling needs an image decoder (a native dependency such as `sharp`, in a bundle that ships no `node_modules`, rule 8) plus S3 storage, a CloudFront path and a way to expire it. So the card is site, title and description; the server reads no image URL and the client loads nothing third-party. A later image would be a new decision that revisits rule 10. (4) **Rate limit per user** `chat.linkPreview` 60/min (`rate-rules.ts` and `terraform/config/limits/locals.tf`, which a unit test keeps equal), **counted only on a fetch**: a history page with thirty links already cached costs no unit. The edge throttle `POST /api/v1/link-preview` 10 rps / burst 20 bounds the whole route. Any signed-in user may ask for any public URL; the call is not tied to a message the caller can read, because what comes back is what they could open in a browser minus images, through a fetcher that refuses private addresses (D-180). (5) **Answers:** a card is `{ url, host, title, description?, siteName? }`; every failure is `{ preview: null }` and a malformed or non-http(s) URL is 400. TTL 24 h for a card and 1 h for "none", so a dead link is not fetched for every reader. Cost: one small table row per distinct link; compute is the existing chat Lambda for up to 3 s per cache miss. |
| D-179 | **A poll is a message of kind `poll`; its definition lives on the message row, its votes in `chat.poll_votes`, single choice is enforced in code, and a vote reaches other screens like a reaction** | FR-5.17. (1) **A kind:** `poll` joins `text/image/video/document/audio` (D-105: the list lives in the domain). `body` is the question, so the conversation list preview, a reply quote, search, the event preview (`Poll: <question>`) and moderation's tier 2 all work on it; the options are checked by tier 1 at send time. The definition `{ options[{id,text}], multiple, anonymous, closesAt }` is `jsonb` in `chat.messages.poll` (immutable, so every path that reads a message gets it free) and a manual close is `poll_closed_at`; option ids are `o1`…`o10`. (2) **Votes:** `chat.poll_votes (message_id, voter_id, option_id, created_at, deleted_at)`, primary key = the triple (a unique key, no foreign key, no `CHECK`: D-104, D-105). **Single choice is not a key on `(message_id, voter_id)`:** it is `voteForOptions` in `domain/poll.ts` and the vote use case. The write is a transaction that takes the poll message's row lock (`for update`), re-checks that the poll is open at the clock, soft-deletes the voter's rows that are not in the new set and upserts the rest (`ON CONFLICT … SET deleted_at = null` revives a withdrawn row), so a voter's two devices, or a vote racing a close, cannot interleave; a residual `unique_violation` is caught and answered `CONFLICT` (retryable), never `INTERNAL`. A vote is the voter's **whole choice**, so cast, change and withdraw are one idempotent `PUT`. (3) **Who may vote:** a live member (chat's own table, rule 12), not across a block in a direct conversation (D-120), on a poll sent after they joined (FR-2.3), not retracted, not closed (a close is `closesAt` ≤ now, or `poll_closed_at`; derived with the clock, never a flag to flip). Only the creator closes. A poll cannot be edited or forwarded (a copy would be a second poll with its own votes). (4) **Realtime, the reaction pattern:** `PollChanged` (one event for a vote and a close) is enriched by the publisher with the poll (no tally), every live vote and the members; realtime rebuilds the **whole tally per recipient** with `tallyPoll` (`contract/api/poll.ts`, shared so the frame and a history read cannot disagree) and posts a `poll` frame, so `mine` is each member's own. **An anonymous poll never carries a voter list**: `tallyPoll` omits `voterIds`, so neither the HTTP response nor the frame has what the poll promised to hide (the bus event does carry the rows, like `ReactionAdded`; notification and analytics ignore it). A vote and a close bump `changed_seq` by trigger (FR-9.3), so offline clients converge through `/sync`. Tallies are attached by history, `/sync` and the send response, one query per page and none when the page has no live poll; search hits and the pinned message show the question without a tally, like reactions. (5) **Analytics (FR-6.3):** `poll` is its own content kind: `analytics.daily_user_activity.poll_count` (additive column, migration `20261120100100`), accepted by the event parser; a vote is not a message and counts nowhere, so the rollup cannot double count. `PollChanged` is not a rolled-up type and is acknowledged and ignored. (6) **Limits:** question 300, option 100 characters, 2..10 options, close time ≤ 30 days (`POLL_LIMITS` in the contract, pinned to the domain by a test); per user `chat.vote` 120/min for votes and closes. Cost: at most a few rows per vote, no new resource. |
| D-180 | **SSRF policy for the link-preview fetcher: an address allow-list, one resolution pinned to the connection, every redirect re-validated** | FR-5.16, D-178. The fetcher is the only place this system makes an outbound request to a user-supplied URL, from a Lambda outside any VPC (rule 1), so what it must not reach is the Lambda's own link-local services (the credentials endpoint `169.254.170.2`, the runtime API on loopback), the instance metadata address and anything private its network routes to. (1) **Allow-list, not block-list** (`domain/ip-address.ts`): an address is connectable only if it is IPv4 outside the IANA special-purpose blocks, or IPv6 global unicast (`2000::/3`) minus `2001::/23` (Teredo, IETF), `2001:db8::/32`, `2002::/16` (6to4 carries an arbitrary IPv4) and `3fff::/20`. IPv4 carried in IPv6 (`::ffff:a.b.c.d`, NAT64 `64:ff9b::/96`) is judged as the IPv4 it carries; `::`, `::1` and v4-compatible are never destinations; anything that does not parse, octal and hex forms included, is refused. (2) **Literals are normalised first:** the WHATWG parser turns `2130706433`, `0x7f.1` and `0177.0.0.1` into `127.0.0.1` before the check. (3) **Pinned resolution, so DNS rebinding is moot:** a name is resolved **once per hop**, **every** record must be public (one private record refuses the hop: an attacker controls the answer), and the transport is handed the validated address and connects there through an overridden `lookup`; the URL keeps its host so `Host`, SNI and the certificate check are the real site's. After connect, the socket's remote address is checked again. (4) **Redirects are never followed blindly:** the transport reports a 3xx and reads no body; the fetcher re-runs the whole check (scheme, port, credentials, resolution, address) on the `Location`, at most **3** hops, one 3 s deadline for all of them. Only `http`/`https`, ports 80/443 (a redirect to `:8080` or `gopher:` is refused like a first request), no credentials. (5) **Bounded reads:** HTML or XHTML only, 512 KB at most and the read stops at `</head>` (a longer page is truncated, not refused: a card needs the head), `Accept-Encoding: identity` (no inflate bomb), no cookies, no connection reuse, no proxy. (6) **Uniform failure:** every refusal and every network error is `{ preview: null }` (`ok(null)`), so the endpoint is not an oracle for the network behind it. (7) **Output is text, never markup:** entities decoded, tag-like text removed, control, zero-width and bidirectional override characters dropped, length cut by code point; the web and macOS clients render it as plain text and open the requested URL, never one the page supplied. Proved by unit tests for the address table, the URL normalisation, the hop loop (rebinding, mixed records, redirect to metadata, loopback, mapped IPv6, decimal and hex hosts, `file:`/`gopher:`, 4 hops) and the real transport against a local socket (pinning, no redirect follow, no compression, body cap). Not covered: an attacker who controls a **public** server can still make the Lambda fetch from it (that is the feature), and IPv6 egress from Lambda is not assumed. |
| D-181 | **Friends online: pulled once, pushed on a person's first connection and last disconnection, to their online friends only. Amends D-10, and D-160's "no presence on these screens"** | FR-3.10. **D-10 stays for everything else** (the per-person `GET /presence/:userId`, the heartbeat, the 2-minute window); what it ruled out was push to *everyone who could see a user*, N×M on every status change. This is the narrow version. (1) **Pull for the initial state:** `GET /presence/friends` returns `{ online: [id] }`, built from the caller's own friends only (`chat.friendships`, `chat.blocks`, `chat.users.show_last_seen`, both directions, reciprocal as D-173) intersected with who is connected; the caller is the only input. (2) **Push for changes:** chat's WebSocket function publishes `PresenceChanged { userId, online }` when a person's **first** live connection opens or their **last** closes (a second device changes nothing; *live* means a heartbeat within 2 minutes, so a killed app's lingering row neither blocks a new "online" nor keeps a person online). chat's publisher adds `audienceIds` (D-129: the eligible friends, after block and both-sides privacy); `realtime` intersects it with **who is connected right now** and posts a `PresenceFrame` (declared since release #7, never sent until now). **Why the audience is built by chat, not realtime:** realtime reads no chat table (D-129), and friends, blocks and privacy are chat's tables; the event carries them as `ReadAdvanced.memberIds` does, and realtime can only narrow the list, never widen it. (3) **Why no N×M:** a flip costs one friend-list read plus one shared read of the connections table, and a frame per *online* friend connection; an offline friend costs nothing and catches up by pull. **Why no subscription table:** the friend graph already is the subscription, and a second copy would need invalidating on every friendship, block and privacy change. (4) **Flapping:** an "offline" is held until 8 s after it happened (`PRESENCE_OFFLINE_DEBOUNCE_MS`) and the person's connections are re-read before anything is sent, so a reload inside the window sends **nothing**; a stale event (events are unordered, D-48) is dropped because the frame goes only if the live state still agrees with the event. (5) **Known limits:** offline detection can lag. After an app kill API Gateway fires `$disconnect` only when it notices, and until then friends see the person online; the 60-second pull bounds it to about 3 minutes (2-minute window plus refresh). A push missed for any reason (the 2.5 s deadline `$connect` gives the announcement, a container that has not yet seen a friend who connected 15 s ago) is healed by the next pull. A redundant "online" after a quick reload is possible and harmless (the frame sets a state). (6) **Clients:** web has `useFriendsOnline` (TanStack cache, frames applied with `setQueryData`), *Online (N)* with a green dot at the top of Danh bạ, and the conversation header reads the same list (a former friend then reads offline, the privacy-safe direction); macOS has `FriendsOnlineStore` and an *Online* section in the sidebar, its timer paused while the app is inactive. (7) The web heartbeat now runs for the whole signed-in session, not only on a conversation page: with presence shown on the friends screen, a person on any other page must not go offline after two minutes. See §57. |
| D-182 | **Friends-online caches: friend list 60 s, "who is connected" 15 s, both in the Lambda container; a presence push is not claimed in `processed_events`; Scan, not Query, for "who is connected"** | FR-3.10, D-181. (1) **The friend list** (eligible friends of a caller) is cached 60 s per person per container (bounded, single-flight, a failure is never cached; `kernel/src/ttl-cache.ts`). **Cost:** after a block or a privacy change the *pull* can keep the old answer up to 60 s (the friendship, block and profile copies are themselves eventually consistent, D-129); the push audience is built fresh and is not affected. (2) **Who is connected** is **one read of the whole `ott-connections-dev` table** (on-demand billing, about 200 bytes a row, written with a 24 h TTL), cached 15 s per container and shared by every caller and every presence event. **Why a Scan:** `userId-index` needs a partition key, so the alternative is one Query per friend on every refresh of every user (or BatchGetItem, 100 keys a call, still N); a Scan costs the size of the table once per 15 s per container (5 000 sockets is about 1 MB, about 125 read units), independent of the number of friends and callers. **Why it stays correct while rows expire:** the filter is `lastHeartbeat >= now - 2 min AND (no expiresAt OR expiresAt > now)`, so a row whose socket died and whose TTL sweep has not run (it lags for hours) is excluded by its stale heartbeat and never reported online; a scan is bounded to 50 pages. **Growth limit:** it is O(table); past about 100 000 live sockets replace it with a sparse index of online users. IAM gains `dynamodb:Scan` on the table. (3) **Staleness budget:** for a block to take effect on a screen that is already open, up to 60 s (list) + 15 s (connected) + 60 s (client interval), about 2.5 minutes; a connect appears without its push within about 75 s. (4) **A presence push is not claimed in `processed_events`** (AGENTS rule 9 still holds: it is idempotent): the frame sets a state, a client applies it twice with no effect, and the state is re-read before sending; the claim would put a Postgres write on the most frequent event on the bus. (5) **`PresenceChanged` reaches `realtime` only:** the other six subscriptions carry a filter policy (`anything-but PresenceChanged`, or no `type` attribute) so the event does not invoke them. `realtime` has none, and its timeout is 30 s because an "offline" waits up to 8 s inside the invocation (started apart from the batch's other records, so a chat message behind it is not held). (6) **Rate:** `chat.presenceFriends` 120/min per user (counted in chat's Postgres like the other `chat.*` rules) and an API Gateway throttle of 50/s, burst 100, on `GET /api/v1/presence/friends`; chat's `RATE_LIMITS` grew by one 34-byte entry. See §57. |
| D-184 | **notification and ai cut over to their own Neon projects; only identity stays on Supabase. Amends D-129's "starting with analytics"** | NFR-16 ($0), D-129, D-151, D-162. (1) **Why now:** both still shared identity's Supabase database, so a Supabase pause or a bad migration there took the AI quota ledger and the inbox down with sign-in. The audit that makes the move safe: **neither service reads any table another service owns** (their SQL and drizzle schemas touch only `notification.*`, `ai.*` and `public.processed_events`; the `identity.profiles.id` columns are plain uuids with a comment, D-104; `MessageSent` already carries its recipients, D-129), and **no other service reads theirs**. So no copy table and no new consumer is needed: the cut-over is a connection string. (2) **What:** `ott-notification-<env>` and `ott-ai-<env>` Neon projects (free, Singapore, 0.25 CU) plus Sydney DR twins, all from the one `neon_services` list in `neon.tf`; their functions' `DATABASE_URL` (+ `DB_TLS=verify`) comes from `service_database_environment`. (3) **Migrations stay `services/<svc>/db/migrations/`**, routed to Neon by `scripts/service-migrate.sh`; there was no double-write period (`supabase/migrations` was already empty), so `neon-schema-diff` has nothing to diff. Two forward-only files each: notification creates `public.processed_events` in its own database (platform's copy no longer reaches it) and both enable row level security like chat and analytics. (4) **Backups and DR cover them:** five backup targets (supabase = `public` + `identity` + the sign-in tables; chat, analytics, notification, ai = `public` + own schema) and five restore targets; a unit test holds `neon.tf`, `backup.tf`, `dr-restore.tf`, the local dump, the drill, compose and the migration router to one list. (5) **Moving the data** is `scripts/copy-service-data.sh` (per-table COPY, `ON CONFLICT DO NOTHING`, counts and md5 verified, Supabase only read), run in the order of `docs/ops/neon-service-cutover.md`; the old schemas stay in Supabase for a rollback window and are dropped by a human. (6) **Stays on Supabase:** `identity.*` and its outbox (Supabase Auth creates profiles in the same transaction as `auth.users`, so the profile trigger cannot cross a database), `auth.*`, platform's `public.processed_events` (the identity consumer's claims) and the ledger. (7) **Cost, about $0.40 a month:** the four projects are free (nine in all, under the Free cap as far as was checked; 100 CU-hours each), but the backup module's stale and slow alarms for two more targets are four CloudWatch alarms and the account is past the free ten. **notification's database wakes on every `MessageSent`** (the idempotency claim), the same trigger that wakes chat's, so a day of continuous traffic holds two computes awake instead of one (D-145); a project over its allowance is suspended and its queue backs up to the DLQ until the month turns. ai wakes only on an AI call. See §58. |
| D-185 | **The Lambda warmer is off by default: a temporary tool for demo days** | `warmer_enabled` (default false) in `terraform/live/dev/warmer.tf` creates, per user-facing function (chat HTTP, identity HTTP, chat WebSocket), one rate rule (>= 5 min, validated) targeting the `live` alias with `{"warmup":true}`. The shared `withWarmup` (`platform/src/warmup.ts`) returns before any I/O, so Neon is never woken (D-145). Keeps one instance warm only. Cost inside the Lambda free tier; the $5 budget alarm is the backstop. Details: `docs/ops/lambda-warmer.md`. |
| D-186 | **The sideloaded Android app updates itself: it checks `/download/version.json`, downloads the APK, verifies its SHA-256 and hands it to Android's installer. No Play Store.** | NFR-16 ($0), `docs/ops/android-apk-download.md`. (1) **Why not the Play Store:** a developer account costs $25 and Play review and policies come with it; the budget is $0 and the app has about a dozen users who already install from `/download`. Without a store, an installed APK never learned of a new one: a web deploy does not reach it, so every fix needed a person to revisit the page. (2) **Why a self-update and not "go to the download page":** the page works, but nobody comes back to it. The app already knows its `versionCode` and the site already publishes the latest in `version.json`; the missing piece is the hand-off to the installer. (3) **What it is:** in the installed app only (`isNativeApp()`; the web, the PWA and iOS run nothing), at launch and on return to the foreground, at most every 6 h, the web fetches `version.json` through native HTTP (the site sends no CORS headers; 5 s, `no-cache`, failure is silent) and compares `versionCode` with `@capacitor/app` `getInfo().build`. Newer: a banner *Update 1.0.x available*, **Update** / **Later**; Later stores that `versionCode` in `localStorage` and the banner stays away until a newer publish (a manual check ignores it). Settings > App shows the installed version and **Check for updates**. (4) **The native plugin** (`ApkUpdatePlugin.java`, in the repo, registered in `MainActivity`) exposes `canRequestInstall`, `openInstallSettings` and `downloadAndInstall({url, sha256, sizeBytes})` with `downloadProgress` events. It accepts only `https://chat.phufamily.com/download/ott-chat-*.apk` (no port, credentials or query), follows **no redirect**, streams to `cacheDir/apk-update/` while hashing, deletes the file and rejects `SHA256_MISMATCH` unless the digest equals the published one, then fires `ACTION_VIEW` on a `FileProvider` URI. The web checks the same URL rule first; the plugin checks again because it is the code that touches the network and the installer. (5) **What Android still requires, and we do not hide:** `REQUEST_INSTALL_PACKAGES` is declared, but each person must allow *Install unknown apps* for this app once (the UI opens that settings screen and explains in en + vi), and **every install shows Android's own confirm tap**. There is no silent update on a non-rooted, non-store, non-device-owner app, and none is attempted. (6) **Integrity is two independent checks:** the **SHA-256** in `version.json` proves the bytes are the ones published (a truncated or tampered download is refused before Android sees it), and **the same signing certificate** is what Android checks before it replaces the installed app (a different key fails with *App not installed*). The hash alone would not stop an attacker who can rewrite both `version.json` and the APK on the site; that is the signing key's job, and the key never leaves the publisher's machine. (7) **Not done:** a forced update below a minimum version, delta updates, resuming an interrupted download, and Android developer verification (see the ops note). Testing needs two real publishes: install 1.0.6, then publish 1.0.7. |
| D-187 | **The banned-term list is editable by an admin: DB terms are enforced inline (tier 1), the built-in English terms stay as a code floor, tier 2 stays code-only** | FR-7.1, FR-7.4. **Supersedes D-116's "the list is code" for the editable part** (the tier split, the port and the inline refusal stand). (1) **Storage:** `chat.banned_terms` (`term`, folded `normalized`, audit columns, soft delete; unique on `normalized` among live rows), in chat's database because moderation has none (D-184) and a service writes only its own schema. Forward-only migration `20261120140000_chat_banned_terms.sql`, seeded with 15 Vietnamese insults. **Amended:** the follow-up migration `20261120163000_chat_banned_terms_word_boundary.sql` soft-deletes the 8 seeds whose accent-stripped words are ordinary Vietnamese even on word boundaries (`đụ má` "dù mà", `đụ mẹ`, `đồ khốn`, `lũ khốn`, `thằng chó` "tháng cho", `chó chết` "để cho chết", `mất dạy` "mắt đầy", `vô học` "vợ học"; only rows with `created_by is null` and the seeded spelling), leaving 7. (2) **Matching** is one domain function (`domain/banned-term.ts`), **by whole words** (amended after QA: the first cut was a substring of the accent-stripped text, so `đồ khốn` -> `do khon` blocked "vì lý do không có tiền", and `dit me` would block "edit meeting"). Text and term are split into words (letters and digits; punctuation and spaces separate), and a term matches only when its words are **consecutive whole words** of the text. Pass 1 is as typed, lower case, `đ` read as `d`, and is the only pass for a one-word term: `chó` never flags `cho`, `scam` flags `scam!` but not `scammer`, `dm` and `đm` are one term. Pass 2 drops all accents on both sides, only for a term of two or more words and still word-aligned, so `dit me may` hits `địt mẹ mày`. A phrase that folds onto ordinary words (`dù mà` for `đụ má`) can still flag, which is why those seeds were removed and why the admin sees the exact quoted term in the refusal. The built-in English terms (D-116, `ContentPolicy`) are still substrings, unchanged. Terms are 2 to 50 characters (counted in characters) and at most 500 live. (3) **Enforcement:** `sendMessage`, `editMessage` and `forwardMessage` call one helper (`findPolicyViolation`): the built-in `ContentPolicy` first (still sync, total, unremovable), then the DB terms through a `BannedTermSource` port. DB terms are enforced **inline**: refused with the same error text, never stored, never published. The list is cached **60 s per Lambda instance** and dropped by a write on that instance, so another instance may enforce a stale list for up to a minute. (4) **Fails open:** a failed or throwing read is logged, the last good list (or none) is used and the instance retries after 5 s; sending is never blocked by this database read (FR-4.4). The built-in floor still applies. (5) **Admin API** `GET|POST /admin/moderation/terms`, `PUT|DELETE /admin/moderation/terms/:id`, admin only through `authenticateAdmin` like D-152's review route; 409 for a duplicate of a live or built-in term, 400 outside the limits, built-in terms listed read-only (`builtin: true`). Writes spend the existing `chat.preference` per-user rule: a rule of their own would add ~25 bytes to the chat function's environment, which is within a few bytes of AWS's 4 KB cap. API Gateway routes are in `terraform/live/dev/services.tf`, written and **not applied**. (6) **Tier 2 stays code-only:** it runs in moderation's SQS consumer, which has no database since D-184, and `internal/domain/banned-terms.ts` is private (rule 4) so chat cannot list it. Giving the consumer a table or an HTTP call to chat would add a dependency for the net, not the window; an admin who wants a word caught instantly adds it here, where it is enforced inline. (7) **Admin app:** a "Banned terms" section (permission `moderation.review`), with add, inline rename, delete after confirmation, search, built-in rows locked. A new migration also means the DR restore Lambda must be redeployed. No new infrastructure, $0 (NFR-16). |
| D-188 | **iPhone is a PWA from Safari's Home Screen: no native iOS app, no App Store, Web Push later, $0** | NFR-16 ($0), `docs/ops/iphone-pwa.md`. (1) **What it is:** the web client (`clients/web`) added to the Home Screen with Safari's Share > Add to Home Screen. `manifest.webmanifest` (`id`/`scope`/`start_url` `/`, `display: standalone`), a 180x180 full-bleed `apple-touch-icon`, `apple-mobile-web-app-*` metas, `viewport-fit=cover` with `env(safe-area-inset-*)` on the shell, bottom nav, composer, toasts and call screen. **No service worker** (a caching one pins old bundles across deploys; iOS installs without one). (2) **What it is not:** no Capacitor iOS shell, no Xcode project, no TestFlight or App Store (an Apple developer account is $99/year, which breaks $0). The Android app stays a sideloaded APK (D-186); no iOS shell is built or shipped, and iOS never gets the "Open in app" banner (`shouldOfferOpenInApp` is Android-only). (3) **Why PWA:** iOS Safari runs the same code the web already ships, so every web release reaches iPhone with no second pipeline. The cost is what Safari does not give: no background sockets (a call or message is received only while the app is open), no CallKit, no push until (4). (4) **Notifications later:** Web Push works on iOS 16.4+ **only for a PWA installed to the Home Screen**, which is why the install guide leads with notifications as a benefit. It is a separate change (server subscription store + sender + a service worker for the push event only) and is not part of this one. (5) **The install guide:** iOS has no install prompt, so a slim banner (iPhone/iPad **Safari in a tab**, not standalone, not native; never Android or desktop; Chrome, Firefox and the Instagram/Zalo web views are excluded because their steps differ or they have no Share sheet) shows the three steps in en and vi, is dismissible for 14 days (`localStorage`, try/catch), and an **Install on iPhone** row stays in Settings. Pure rules in `shared/model/ios-install.ts`. (6) **Known iOS limits, accepted:** the Home Screen app has its own storage, so the person signs in again there; voice messages record `audio/mp4` because Safari's `MediaRecorder` has no webm (`pickRecorderMime` picks it, D-166); the app is untested without a device, so `docs/ops/iphone-pwa.md` is the checklist. No new infrastructure. |
| D-189 | **The Android app is sent a phone notification for a new message when the person has no open socket: Firebase Cloud Messaging (HTTP v1), Android only, no `firebase-admin`, the key read from SSM at run time, $0** | FR-8.5, NFR-16 ($0), `docs/ops/android-push-firebase.md`. (1) **Why FCM, and why Android only:** a closed app holds no WebSocket, and the sideloaded Capacitor app (D-186) is an Android WebView, which has no service worker, so Web Push cannot reach it; FCM is the one route that wakes it, and it is free (Spark plan, no card, no per-message charge). iPhone is a PWA (D-188): its push is Web Push, a separate change, and **not this one**. Email for offline recipients (FR-8.3) stays unbuilt. (2) **Why no `firebase-admin` / `google-auth-library`:** a function here is one ~120 KB `index.mjs` with no `node_modules` (rule 8); those packages are tens of MB for what FCM v1 needs, which is one RS256 signature (`node:crypto`) over a service-account JWT, one POST to Google's token endpoint, one POST per device. `adapters/outbound/push/` is ~250 lines, unit-tested against a real generated key and a fake `fetch`. (3) **Why the key is read from SSM at run time:** a Lambda's environment is capped at 4096 bytes (chat was at 3823 before TURN, D-153), so the environment carries one pointer, `FCM_SSM_PREFIX` (about 30 bytes), and the function reads `<prefix>/fcm-service-account-json` through `@ott/platform/ssm` (cached 5 minutes, so a rotated key arrives without a redeploy). Terraform never reads the value (not in state), grants `ssm:GetParameter` on that one name (rule 4). **No parameter means no-op**: the sender answers `skipped`, nothing is retried and nothing reaches the DLQ, so everything here can be deployed before the Firebase project exists. (4) **Who is pushed, and why chat decides:** mutes and blocks are chat's tables and notification has its own database (D-129, D-184), so chat's event enricher adds `pushAudienceIds` to `MessageSent` (members minus the sender, minus anyone who muted the conversation, minus anyone with a block to or from the sender) and the sender's `senderName`; `realtime`'s `ReadAdvanced.memberIds` and D-181's `audienceIds` are the same pattern. A mute silences the phone even for an @mention (the in-app record still exists). An event without the field (published before this) pushes nothing. **No preview-privacy flag exists** (identity and chat carry only `show_read_receipts` and `show_last_seen`), so the body is always the preview, truncated to 100 characters (`Photo`, `Voice message`, `Poll: …` for non-text); `buildMessagePush` takes `showPreview` so such a flag is one argument, and `New message` is its fallback. (5) **No push when a socket is open:** a person with a live connection already sees the message and the badge. The rule is read where it matters, by notification at send time, from the `ott-connections` table with a **read-only `dynamodb:Query` on `userId-index`** and D-181's definition of live (a heartbeat inside 2 minutes, TTL unexpired). Rejected: chat adding presence to the event (stale by the time the queue delivers, and a read on the send path), a table of notification's own (a second presence to keep right). **Per person, not per device:** someone with the web open on a laptop gets nothing on their phone. **Known limit:** a killed app's row lingers until `$disconnect` is noticed, so for up to 2 minutes after the app is killed its person is treated as online and not pushed; a message sent in that gap is caught up on next open (FR-9.3). A presence read that fails fails the record (SQS retries): guessing would push to someone looking at the screen or drop the push. (6) **A second, independent channel of `MessageSent`**, under its own key `(eventId, 'notification-push')` and in the order *has, send, claim*, not D-56's *claim, act*: claiming first would make a 429 from FCM unretryable (the retry would look like a duplicate and the push would be lost silently). The cost is a duplicate push if the Lambda dies between send and claim, which the notification's `tag` (the conversation) collapses on the device. FCM `404 UNREGISTERED`, `403 SENDER_ID_MISMATCH` and a `400` naming `message.token` retire the device (soft delete); any other `400` is `rejected` and logged without touching tokens (a bad payload must not empty the table); `429`, `5xx`, network and a refused-token refresh fail only that record for SQS to retry, after every other device was still tried. (7) **Devices:** `notification.devices` (own Neon database, no FK, no CHECK, soft delete; token unique over all rows so registering is an upsert that also revives and re-homes a token). `POST /api/v1/devices` and `DELETE /api/v1/devices/{token}`: the app registers on every launch and token refresh and retires on sign-out (before the session is removed, 4 s deadline, so a slow server never keeps a person signed in) or when the switch is turned off. A person keeps at most **10** live devices, oldest `last_seen_at` retired first, so the per-user bound is a cap rather than a counter; the one throttle is the edge's, `POST /api/v1/devices` 5/s (config/limits). Deleting an account retires its devices (D-147). **Known limit:** a session that ends without a sign-out (revoked, expired) leaves its phone registered until that phone is next signed in, or FCM reports the token dead. (8) **The app:** `@capacitor/push-notifications` only (not also `@capacitor-firebase/messaging`: two FirebaseMessagingServices means one loses every message); `POST_NOTIFICATIONS` (Android 13+) asked **once**, at first sign-in, afterwards only by the Settings switch; channel `messages` (high importance) created natively at launch because a push can arrive while the web layer is not running; a tap opens `/c/<conversationId>` (the id is validated like a deep link); nothing is shown while the app is in the foreground (Android does not display FCM there). `google-services.json` is git-ignored and **the build does not need it**: the Gradle plugin is applied only when the file exists, and without it only registration fails, at run time, and the app reads that as push unavailable. (9) **Cost: $0.** FCM is free; the extra Lambda work is one Query per offline-eligible recipient and one SSM read per container per 5 minutes. **Not built:** an incoming-call ring (phase C): `PushPayload` already has a `call` member and the sender refuses it. Written, not applied (D-70): `terraform/live/dev/push.tf`, the `notification` entry in `services.tf`, the `edge.routes` throttle; apply, then deploy **both** notification entrypoints. |
| D-190 | **The web client signals unread messages from the tab itself: title `(N)`, app badge, and an opt-in OS notification while backgrounded. No server, no Web Push, no sound** | FR-8.1, FR-8.5, NFR-16 ($0). Tester feedback: a message arriving in a background tab was silent. (1) **One source of truth:** `N` is `totalUnread(conversationsStore)`, the number the Chats nav badge already shows (muted and archived left out, 99+ cap); nothing new counts anything. (2) **Layer 1, tab title:** `composeTabTitle` (pure, `chat/model/tab-title.ts`) yields `(N) ott-chat`, or `(N) Name · ott-chat` inside a thread; `hooks/tabTitle.ts` is the only writer of `document.title`, fed by the shell (count) and `ConversationPage` (thread name), so neither erases the other. N=0 restores the old title exactly. (3) **Layer 2, app badge:** `navigator.setAppBadge` / `clearAppBadge`, feature-detected, rejections swallowed, cleared at 0. Present only for an installed PWA (desktop Chrome/Edge, Android, iOS 16.4+ from the Home Screen); a plain tab has no API and nothing happens. (4) **Layer 3, OS notification:** `shouldNotify` (pure, `chat/model/background-notify.ts`) fires only for a **live** socket `message` frame from someone else, not `system`, in a conversation not muted, from a sender not blocked (best effort: the blocks query cache; the server already never delivers across a block, D-159), while `document.visibilityState === 'hidden'` or the window is unfocused, and not when the thread is open **and visible**. Bounded id set (200) means one message never notifies twice. **Why live events only:** the hook subscribes to `onPushedMessage`, which `useChatSocket` calls only from a socket frame, so delta sync (D-119), backfill and history pages cannot reach it; a reconnect that catches up on 40 missed messages must not raise 40 notifications. A frame whose `createdAt` is over 5 minutes old is also treated as a replay. Shown with `registration.showNotification` (the only form an installed iOS/Android PWA accepts) and `new Notification` as the desktop fallback; `tag` = conversation id, so a burst collapses to one; a click focuses the app and routes to `/c/<id>`. (5) **Permission is a gesture, never a load:** a Settings row "Desktop and background notifications" is the only caller of `Notification.requestPermission`; the on/off choice is `localStorage` (`ott.bgNotify`, try/catch); default, denied (switch inert, help text points at browser settings) and unsupported are distinct states. **The native Android shell does nothing here** (D-189's FCM owns it; the row is hidden). (6) **Privacy:** no per-user "show message text" setting exists, so the body is the neutral `New message` and the title the sender's name; `notificationContent` already builds the 100-character preview and takes `showPreview`, so a setting is one value to wire. (7) **A service worker, now, but not a caching one:** `public/sw.js` has a `notificationclick` handler and nothing else (no `fetch`, no Cache API, no push), so it cannot pin an old bundle, which is what D-188 rejected; `tests/pwaManifest.test.ts` now enforces that rather than "no file". It is registered only after the user turns notifications on. (8) **Why no server and no Web Push:** this is an open tab or a running PWA with a live socket, so the client already holds the event; Web Push (VAPID, subscription store, a sender) is for a *closed* app and is a separate change. **Known limit:** a closed iPhone PWA or a killed tab gets nothing. (9) **Why no sound:** autoplay policy blocks audio in a background tab until a gesture, the OS plays its own sound for a notification, and a sound the user cannot configure in a chat app is the thing people turn the whole app off over. **Needs a real browser / iPhone to verify** (no unit test reaches them): permission prompt and denied state in Chrome, Firefox and Safari; the notification appearing with the tab backgrounded and collapsing on a burst; click focusing the right tab and opening the thread; `(N)` in the tab strip; app badge on an installed desktop PWA and on the iPhone Home Screen (iOS 16.4+, the Settings row only works there after Add to Home Screen); nothing for a muted chat, an open visible thread, or after a reconnect; sw.js registering on the deployed origin (HTTPS, served from `/`). |
| D-191 | **Web Push (VAPID) is the second push provider, beside FCM: the iPhone Home Screen app and desktop/Android browsers get a notification for a new message while the app is closed. Hand-rolled on `node:crypto`, no `web-push` package, keys in SSM, $0** | FR-8.6, NFR-16 ($0), `docs/ops/web-push.md`. Builds on D-189 (the channel, the rules, the `devices` table) and D-188 (iPhone is a PWA). (1) **One channel, two providers:** `sendMessagePush` is unchanged in its rules (not the sender, not muted, no block, no open socket, `has` → send → `claim` under `(eventId, 'notification-push')`, 429/5xx retried by SQS, dead device retired); a `Device` now carries `provider` and the use case calls `PushSender` (FCM) or the new `WebPushSender` per device. The payload is the same facts (sender name, 100-character preview, `tag` = conversation id, `data.conversationId`). (2) **Data:** `notification.devices` gains `provider` (`fcm`\|`webpush`, default `fcm`), `endpoint`, `p256dh`, `auth`, `user_agent` (all nullable but `provider`); unique index on `endpoint`; no FK, no CHECK; the cap of 10 live devices counts both providers. A Web Push row's `token` is the **lowercase hex SHA-256 of its endpoint**, so `POST/DELETE /devices` keep one handle for both providers and a browser retires itself without storing anything. (3) **API:** `POST /api/v1/devices` also accepts `{provider:'webpush', subscription:{endpoint, keys:{p256dh, auth}}, userAgent?}` (the browser's `toJSON()`); `DELETE /devices/{sha256hex(endpoint)}`. **SSRF guard:** the server POSTs to the stored endpoint, so it is stored only if `https`, no credentials, default port and on an allow-list of push services (`fcm.googleapis.com`, `updates.push.services.mozilla.com`, `*.push.apple.com`, `*.notify.windows.com`); keys are length-checked (65-byte uncompressed point, 16-byte secret). (4) **Sender, no dependency:** VAPID JWT (ES256, 12 h, `aud` = the endpoint's origin, `sub` = `VAPID_SUBJECT`) and RFC 8291 `aes128gcm` encryption in ~150 lines of `node:crypto` (`vapid.ts`, `web-push-encryption.ts`, `web-push-sender.ts`); the encryptor reproduces the RFC 8291 §5 test vector byte for byte. **Why not `web-push`:** it is pure JS and works (the sibling project uses it), but it drags `asn1.js`, `http_ece`, `jws`, `minimist`, `agent-base` into a bundle that is ~120 KB with no `node_modules` (rule 8), and each new dependency is a supply-chain review (`docs/design/supply-chain.md`) for one signature and one header; FCM's sender made the same call (D-189). Request: `TTL: 86400`, `Urgency: high`, `Topic` = the conversation id without hyphens (RFC 8030 allows 32 characters), payload cap 3.5 KB. Responses: 2xx `sent`, 404/410 `unregistered`, 429/5xx/network `retry`, other 4xx `rejected` (logged by status, never retried, device kept). (5) **Keys:** SSM `<prefix>/vapid-public` (String) and `<prefix>/vapid-private` (SecureString), read at run time through the existing `FCM_SSM_PREFIX` pointer and cached; contact in `VAPID_SUBJECT` (an https URL of the site; ~30 bytes, the 4 KB Lambda environment budget is untouched otherwise). No pair or no subject: the sender is a no-op, so this ships before the keys exist. `scripts/gen-vapid.sh` prints a pair and writes nothing. The public key reaches the browser as `VITE_VAPID_PUBLIC_KEY`, read from SSM by `scripts/deploy-web.sh` at build time; absent, Settings does not offer Web Push. **Rotating the pair silences every subscription** (a subscription is bound to the key it was made with): people turn it on again. (6) **Client:** `public/sw.js` (D-190's worker, same registration, no second worker) gains a `push` handler and keeps `notificationclick`: it shows the notification (`tag` = conversation, `renotify`), **skips it while any window is `visible`** so the tab-level layer (D-190) and the open thread never double-notify, and a tap focuses a window and routes to `/c/<id>` or opens it. The worker still has no `fetch`, no Cache API, no sync (D-188; `tests/pwaManifest.test.ts` enforces it). Settings gets a "Push notifications" switch under the D-190 row (one notification area): the permission prompt opens **only on the tap**; on an iPhone **tab** the row offers nothing and says to add the app to the Home Screen first (iOS 16.4+ gives push to the Home Screen app only); denied and unsupported are distinct states with help text (en, vi). The state is the browser's own subscription, not a stored flag. On sign-out the subscription is dropped and `DELETE`d while the session still works (the `beforeSignOut` hook of D-189). **The native Android shell is untouched: it keeps FCM and the row is hidden there.** (7) **Known limits (iOS):** permission only after a tap; Home Screen only; delivery can be delayed or coalesced by iOS; Safari may revoke a permission whose pushes show no visible notification, which is why the worker shows one for every push it does not skip and why the server sends nothing to a person with an open socket, so the skip is the rare overlap. **Needs a real iPhone and a desktop Chrome to verify** (checklist in `docs/ops/web-push.md`). **Written, not applied/deployed:** `terraform/live/dev/push.tf` (two read grants, one env string), the migration, and the build wiring await the usual apply, `make deploy-service SERVICE=notification` (sqs and http) and a web deploy. |
| D-192 | **A dismissible "Enable notifications?" banner in the signed-in shell, so push is one tap and not a trip to Profile; it reuses the Settings switch's store action, no second enable flow** | FR-8.5, FR-8.6, `docs/ops/web-push.md`. (1) **One flow:** "Turn on" calls `setEnabled(true)` on `webPushStore` (browser, iPhone Home Screen app) or `pushStore` (Android app) straight from the tap, so permission prompt, subscribe and `POST /devices` are the Settings code path. (2) **When (pure, `model/enableBanner.ts`):** the permission is still undecided (`Notification.permission === 'default'`, or Android `prompt`) and nothing is subscribed. Never on granted (nothing to do), denied (the page cannot re-ask; Settings explains), hidden (no VAPID key, no push, wrong platform) or an iPhone Safari tab (`needs-install`; `IosInstallBanner` owns that). (3) **"Not now"** stores a timestamp in `localStorage` (try/catch; blocked storage just means it returns next visit) and silences it for 7 days, then it re-offers. After a successful enable or a refusal the state itself hides it. (4) Mounted in `ShellLayout` under `IosInstallBanner`; en and vi strings. |
| D-193 | **Push types beyond a message (@mention, friend request, added to a group, reaction), per-type switches and a hide-content option stored on the server, one Android channel per type, and a collapse tag per thing. No new event, topic, IAM or Lambda environment** | FR-8.7, builds on D-189 and D-191, NFR-16 ($0). Research: `scratchpad/research_push_design`. (1) **Which events carry which type (nothing invented):** *message* is `MessageSent` as before. *Mention* is the same event: chat adds `pushMentionIds` (the mentioned members who are not the sender and have no block with the sender, and who have not muted a **direct** chat). **A mention outranks a group's mute and never a 1:1 mute** (WhatsApp's rule: a mute silences chatter, not being asked; in a 1:1 there is no chatter to separate it from), so a member can be in `pushMentionIds` and not in `pushAudienceIds`. *Added to a group* is the `kind: 'system'` `MessageSent` chat already publishes for `members_added` and `group_created` (D-121; previously every consumer ignored it): chat adds `pushGroupAddedIds` (the named members, or a new group's founders; minus the actor, minus a block with the actor; **mute not consulted**, a conversation you were just put in has no mute), `conversationName`, and `senderName` (the actor). *Friend request received* is identity's existing `FriendshipChanged` (D-159), a `pending` snapshot that is not deleted; acceptance, refusal and unfriending are the same row with another status and tell nobody anything. The one change is **additive in the owning service**: the outbox trigger now also writes `fromDisplayName` (migration `20261121170000_identity_friendship_from_name.sql`, a `create or replace` of the same function, test in `friendship-outbox.test.ts`), because notification reads nothing of identity's (D-129, D-184); a snapshot without it says "Someone". *Reaction* is `ReactionAdded`: chat adds `pushAudienceIds` (the message owner, unless they reacted themselves, left, muted the chat or have a block with the reactor; at most one id) and `reactorName`. **Chat decides who may be told, because mutes and blocks are its tables; notification decides whether they *want* it, because preferences are its table.** The notification queue has no type filter (`event-bus.tf` skips only `PresenceChanged`), so `FriendshipChanged` already reaches it: no subscription, no SNS, no IAM change. (2) **Preferences, server-side, per person:** `notification.push_preferences` (migration `20261121180000_notification_push_preferences.sql`): `user_id` primary key, `message_enabled`, `mention_enabled`, `social_enabled`, `reaction_enabled`, `hide_content`, `deleted_at`. **No row means the defaults, which live in `domain/push-preferences.ts` only (no SQL DEFAULT): message on, mention on, social (friend request + added to a group) on, reaction OFF, hide-content off.** `GET /api/v1/notification-preferences` answers the full set; `PUT` takes one to five of the keys (`message`, `mention`, `social`, `reaction`, `hideContent`), each a boolean, saves those and keeps the rest (one `INSERT … ON CONFLICT DO UPDATE` that sets only the named columns, so two quick taps on different switches both stick), and answers the full set; an empty body, an unknown key or a non-boolean is 400. A person with a choice per device would need a row per device and a screen to explain it; one set per person holds for the Android app, every browser and a push sent while no app runs. Account erasure soft-deletes the row (D-147). Contract: `services/notification/contract/api/preferences.ts`. (3) **One pipeline:** `deliverPush(eventId, intents)` is D-189/D-191's channel generalised: for each intent skip anyone with an open socket, **then read preferences for the rest** (a failed read is retried, never guessed), pick the first *choice* the person wants (a mentioned member in the audience has `[mention, message]`, so someone who turned mentions off but not messages still hears of it; a mentioned member who muted the group and turned mentions off hears nothing), read devices, send per provider, retire the dead, claim. Still `has → send → claim` under `(eventId, 'notification-push')`: one handler key for every kind is safe because a message, a reaction and a friendship snapshot have different event ids. **Reaction push is built and defaults OFF** (WhatsApp ships it on with a toggle; the lowest-value notification, and the person opts in). (4) **Hide-content:** `hideContent` swaps the body of a `message` and a `mention` for `New message` in **both** FCM and Web Push, per recipient (the payload is built per person). Not applied to a reaction (its body carries the emoji, never the message), a friend request or a group name (not message content). The title still names the sender: that is the lock-screen trade-off the setting offers, and a person who wants more can turn the whole type off. (5) **Collapse, so a repeat replaces instead of stacking:** every payload carries a `tag`: a message's is its conversation (shared with D-190's tab-level layer), a mention `mention:<conversation>` (a later plain message must not replace "you were mentioned"), a reaction `reaction:<message>`, a friend request `friend-request:<request>`, a group `group:<conversation>`. FCM: `android.notification.tag`; Web Push: the service worker's notification `tag` with `renotify`, and the request `Topic` (RFC 8030: a bare UUID is its 32 hex digits, anything else is hashed to 32 base64url characters, so distinct tags never share a topic). **No FCM `collapse_key`:** FCM keeps at most 4 distinct collapse keys per device and a phone offline for a day has more conversations than that. (6) **Presence and visibility are unchanged from D-189:** a person with a live connection (DynamoDB `ott-connections`, heartbeat within the 2-minute window, D-10/D-181) is sent nothing, before any preference or device read. **Every notification is visible** (title and body, never data-only): FCM demotes high-priority messages that show nothing, and Safari revokes a subscription that does; the service worker shows one for every push it does not skip. (7) **Android channels** (`NotificationChannelRules`, created at every launch in `MainActivity` through `NotificationChannelsPlugin.createAll`, because a push can arrive while the web layer is not running): `messages` HIGH, `mentions` HIGH, `social` DEFAULT, `reactions` LOW, `calls` HIGH (reserved for phase C, nothing is sent to it). **Importance cannot be raised after creation** (the person owns it from the first launch, and an app can only lower it before they touch it; sound and vibration cannot be added either), so the values are chosen once: messages and mentions are a person talking to you (pop-up and sound); social is worth knowing and never urgent (sound, no pop-up: a pop-up per friend request is how apps get muted); reactions are a quiet line in the shade; `calls` will need a ringtone, which a channel that exists cannot gain, so phase C creates `calls_ring` and leaves this one for missed-call lines. Ids are never renamed or reused. The server names the channel per message (`android.notification.channel_id`); a build installed before this change has only `messages`, and FCM then uses the manifest default (`messages`), so an old APK still shows every type, on one channel. A web test reads the Java file and holds the two lists together. Settings, inside the app only, gets a row that opens Android's own notification screen (`NotificationChannels.openSettings`): the app cannot change a channel, only point at it. (8) **Client:** Settings gets a "Notification types" section (en, vi) with one switch per type and a hide-content switch, saved on the tap with only the changed field (optimistic, rolled back with an error line); **the client carries no defaults**: the switches are inert until the server answers, because drawing a guess would flash a state the person never chose. It sits beside, not inside, the "Push notifications" rows: those decide whether *this device* receives anything, these decide *what* is sent to all of them. `sw.js` shows every kind and routes the tap (`/c/<id>`, or `/contacts/requests` by a fixed path for a friend request, never a path from the payload). (9) **Budgets:** no new Lambda environment variable (still `FCM_SSM_PREFIX`, `VAPID_SUBJECT`, `CONNECTIONS_TABLE`), no per-user rate limit (a save is one small upsert; the edge throttles `PUT /notification-preferences` at 10/s, burst 20, `config/limits`), no new IAM, no new SNS event or subscription. (10) **Needs a real phone and browser to verify** (checklists in `docs/ops/android-push-firebase.md` §5 and `docs/ops/web-push.md`): a mention reaching a muted group but not a muted 1:1; each type on its own Android channel and silenced in OS settings; a friend request and a group add; hide-content on lock screens; repeats replacing; an old APK falling back to `messages`. **Written, not applied/deployed:** both migrations (`make db-migrate-cloud` runs identity and notification), `terraform/live/dev/services.tf` and `terraform/config/limits` (one route, one throttle), then `make deploy-service` of notification (sqs, http) and chat (the publisher), a web deploy and a new APK. Until chat is deployed nothing new is sent (the fields are absent) and messages are unchanged; until identity's migration is applied a friend request says "Someone". |

---

## 2. D-98 — no custom domain; the CloudFront default URL is the address

*(2026-09-21 — reverses D-15 and D-31, amends D-22)*

```
 https://d1234abcd.cloudfront.net/          one distribution, path-routed
   ├─ /*             → S3 (the SPA)
   ├─ /api/v1/*      → API Gateway HTTP API → Lambda
   └─ /downloads/*   → S3 (installers)

 wss://{api-id}.execute-api.ap-southeast-1.amazonaws.com/{stage}
```

This is the original ADR-002 shape: **one distribution, routed by path.**

| Consequence | |
|---|---|
| **The web app no longer needs CORS** | same origin as the API again — ADR-002's original benefit returns |
| **The Tauri app still does** | its origin is `tauri://localhost`, so D-22 survives, scoped to the app alone |
| **Certificates** | `*.cloudfront.net` and `execute-api` are already valid TLS — **nothing to do** |
| **Weeks 2–3 get shorter** | no domain purchase, no DNS, and above all **no ACM certificate in `us-east-1` with DNS validation**, which is one of the commonest places to get stuck |
| Two environments | two `cloudfront.net` URLs. Ugly, works |

**The accepted risk:** the Tauri binary hardcodes the distribution's URL. If the distribution is
ever destroyed and recreated, its id changes and every installed copy breaks. Acceptable here
because every copy lives on the team's own machines. The single condition is **D-96**: the URL
must be a build-time variable, never written into the source — so attaching a domain later is a
rebuild, not a code change.

`/v1/` in the path (D-14) stays. It is free and still correct.

---

## 3. What changed from v1.0, and why

| v1.0 said | v2.0 says | Why |
|---|---|---|
| MySQL on RDS | **PostgreSQL on Supabase** | schema-per-service, native UTF-8, `TIMESTAMPTZ`, partial indexes; free tier; Supavisor pooler |
| No foreign keys | **Foreign keys allowed** | consequence of one shared database; also fixes the ERD problem in §9 |
| database-per-service | **Shared Database**, acknowledged | v1.0 also claimed cross-database FKs are impossible — **that is false in MySQL**, which invalidated the original reasoning |
| Cognito | **Supabase Auth** | Cognito keeps the user directory outside your database → two sources of truth and an orphan-profile failure mode. Supabase's `auth.users` is a table in the same database. |
| 8 services / 15 Lambdas | **6 services / 9 Lambdas** | real chat systems keep the core few-and-large; `read-model` and `warmer` deleted, `rollup` merged |
| 6 events | **3 events** | `GroupMemberAdded/Removed` deleted (chat owns membership); `UserRegistered` deleted (analytics reads `profiles` directly) |
| TypeScript + Node 22 | **unchanged — TypeScript** | Go was chosen on 2026-09-21 and reversed the same day (D-68) once the concurrency argument failed an audit |
| CQRS = `message` read model | **CQRS = analytics** | the read model had the same shape as the write model, so it was CQRS in name only |
| `pool max: 1` hard rule | **removed** | Supavisor pools server-side |
| `warmer` Lambda | **restored** (D-69) | it was deleted when the backend was Go; with Node it earns its place again |
| NFR-8: all media URLs 5 min | **upload 5 min · viewing 1–2 h via CloudFront** | range requests during playback expire mid-video |
| ADR-002: no CORS | **CORS required** | packaged apps are webviews with a different origin |
| ADR-015: no Supabase because auth is the assignment | **Supabase for DB + Auth**, boundary stated | v1.0 rejected Supabase for handling auth and then chose Cognito, which also handles auth — the reasoning was self-contradictory |
| One active session only | **multi-device supported** | already true of the design; the exclusion was wrong |
| RDS free tier for 12 months | **$0 on Supabase free tier** | AWS changed its free tier in 2025; do not assume the old 12-month rule |

---

---

## 4. D-99 — API Gateway HTTP API as the origin, not Lambda Function URLs

*(2026-09-21 — supersedes the Function-URL-plus-OAC arrangement)*

### Context
Fronting Lambda Function URLs with CloudFront requires **Origin Access Control**, which signs
the origin request with SigV4 so the function can be set to `AWS_IAM` and refuse anything
unsigned. SigV4 normally covers a hash of the request body, while CloudFront streams bodies
through — leaving an unverified question over whether **POST and PUT with a body** survive
signature validation. Symptom if it does not: every read works and **every write returns 403**.

This was the only technical risk in the design that no reference project had already proven.

### Decision
```
 CloudFront ──► API Gateway HTTP API ──► Lambda
                 + a shared secret header only CloudFront sends
```

**GMCO does exactly this** — `AWS::Serverless::HttpApi` with `HttpApi` events per function, no
Function URLs anywhere. The closest project to our stack had already avoided this path.

One HTTP API with a route per service. CloudFront therefore needs **one** origin for the whole
API rather than one per service, so its behaviors collapse to three: `/*` → S3,
`/api/v1/*` → API Gateway, `/downloads/*` → S3.

### The shared secret header
`random_password` → SSM → injected both as a CloudFront **origin custom header** and as a
Lambda environment variable (D-79). A request arriving without it is rejected on the handler's
first line.

Called by its right name, this stops **opportunistic direct access** to the API Gateway
endpoint. It is not a strong credential: the value sits in the CloudFront distribution config
and anyone with console read access can see it. It is layer 2 of seven, not the only layer.
⚠️ Rotating it means changing **two places at once**; a mismatch returns 403 on the entire API.

### Consequences
| | |
|---|---|
| **Positive** | the unverified risk disappears — **no spike needed in Release #1** |
| | CloudFront drops from five-plus behaviors to three; routing moves to the component designed for it |
| | the report's *API Gateway pattern* claim gets stronger: there is now literally an API gateway |
| | it joins API Gateway WebSocket, so both entry points are one service family |
| **Negative** | one more component in the diagram |
| | free tier is **1M requests/month for 12 months**, not perpetual; afterwards $1/million — cents at this scale |
| | CloudFront is no longer the routing layer; it is CDN, TLS and edge |

### Alternatives considered
| | Why rejected |
|---|---|
| Function URLs + OAC, with a spike in week 2 | keeps an unproven risk on the critical path for no saving beyond a few cents a year |
| Function URLs with `AUTH_NONE`, protected only by the secret header | cheapest and weakest: one guessable header stands between the internet and every function |

---

## 5. D-100 — no per-service database roles

*(2026-09-21 — amends D-06 and D-65)*

### Context
Per-service Postgres roles (`ott_chat` writing only `chat.*`, and so on) would make
*"a service writes only its own schema"* something the DBMS enforces rather than something the
team agrees to. Building it out means each role needs `LOGIN` and a password, reached through
Supavisor as `<role>.<project-ref>` — **six connection strings across two environments**, each
another secret to rotate and another thing to get wrong.

**GMCO does none of this.** Its tables sit in `public`, it uses Supabase's built-in
`service_role` and `authenticated`, and it closes the door with **row-level security** on every
table.

### Decision
**No custom roles.** Lambda connects with one connection string per environment, as GMCO does.
**Schemas stay** (D-65), and they do the security work RLS does for GMCO.

### Why schemas rather than GMCO's `public` + RLS
GMCO's frontend queries Supabase directly, so RLS is unavoidable there. Ours does not (D-37),
which makes a private schema both sufficient *and simpler*:

| | `public` + RLS | a private schema |
|---|---|---|
| A newly added table is safe by default | ❌ only after someone remembers to enable RLS and write a policy | ✅ the schema is not exposed at all |
| Per-table work forever | a policy each | none |

Verified locally: `GET /rest/v1/profiles` with the anon key returns
`PGRST205 · Could not find the table`. The API cannot see the schema, so there is no policy to
forget.

### Consequences
- **Positive:** one connection string per environment; no role passwords; no RLS policy to write
  for every new table
- **Negative, and it must be stated plainly in the report:** *"a service writes only its own
  schema"* is now **a convention enforced by review and by the architecture lint rules, not by
  the database.** Defence answer Q2 has to say that rather than claiming GRANT-level separation
- The upgrade path is unchanged: adding roles later is a migration plus six secrets, with no
  application change

---

## 6. D-101 — no `ON DELETE CASCADE`; deletion is a recorded sweep

*(2026-09-21)*

### Context
The first migrations used `ON DELETE CASCADE`, copied from GMCO's `profiles` table. Three
things make that wrong here, and only the first is a matter of taste.

**1. It contradicts NFR-10.** Nothing in this system is ever hard-deleted; every table carries
`deleted_at` and every query filters it. A cascade can therefore only fire in the one situation
the design forbids — dead code that becomes catastrophic if it ever runs.

**2. The Supabase dashboard has a delete-user button, and it issues a real `DELETE`.** With
cascades in place, one click would have gone `auth.users` → `identity.profiles` →
`conversation_members` → `messages` → `reactions`, **erasing that user's messages from every
conversation and taking other people's history with them.** GMCO can use cascades safely because
nothing hangs below its `profiles` table; ours has the entire chat history.

**3. It is the opposite of D-47.** Analytics deliberately holds no foreign keys so that deleting
a user cannot erase last month's figures. Cascading through `chat` would do exactly what D-47
exists to prevent, to something less replaceable than a statistic.

### Decision
**`ON DELETE RESTRICT` everywhere.** Deletion is a soft-delete sweep performed by the identity
service in a defined order, recorded in **`identity.account_deletions`**:

| | |
|---|---|
| 1 | `profiles.deleted_at` — the account leaves search (FR-1.5) |
| 2 | `contacts.deleted_at`, both directions |
| 3 | `conversation_members.deleted_at` — they stop receiving messages (FR-2.4) |
| 4 | owned groups — **blocked** until ownership is transferred (FR-2.5) |
| 5 | **messages: kept.** A group's history belongs to the group, not to whoever is still in it |
| 6 | **analytics: kept**, and never referenced by key (D-47) |

`steps_done` makes the sweep resumable and idempotent, the same reasoning as `processed_events`
for SQS consumers (D-56). A group that would be left without an owner sets `blocked_reason`
rather than guessing.

### Consequences
- **Positive:** deleting a user is deliberate and auditable; other people's history survives;
  the Supabase dashboard's delete button fails loudly instead of quietly destroying data
- **Negative:** deletion is now application logic that must be written and tested — a cascade
  was free. Removing an account through the dashboard no longer works, which will surprise
  someone at least once

Verified locally (the `profiles_id_fkey` half of this no longer holds — see D-104, which removed
every foreign key; the sweep is now the only thing keeping the two in step): after the sweep,
Chi has zero active memberships and receives nothing, while `ok em` remains in the group history
with the sender flagged as deleted.

---

## 7. ~~D-102~~ — no cross-schema foreign keys; each service keeps its own key projection — **the projection is DROPPED, see D-103**

*(2026-09-21 — amends D-06)*

### Context
D-06 allowed foreign keys freely, including across schemas: `chat.messages.sender_id` pointed
straight at `identity.profiles.id`. That buys real integrity, and it charges for it in the one
currency this architecture cares about: **a cross-schema key is what actually ties two services
together.** Splitting `chat` onto its own database later stops being a connection-string change
and becomes a schema migration.

### Decision
Draw the line at the service boundary rather than at the database boundary.

| | Foreign key? |
|---|---|
| **Within a schema** — `chat.messages` → `chat.conversations`, `chat.reactions` → `chat.messages` | ✅ **yes.** Same service's own tables; no coupling cost, full integrity benefit |
| **Across schemas** — `chat.*` → `identity.*` | ❌ **no.** This is the coupling |

Each service keeps a **local projection of the key space it references**:

```
chat.user_refs (user_id uuid primary key)     -- mirrors identity.profiles.id, no FK
   ▲── chat.conversations.owner_id
   ▲── chat.conversation_members.user_id
   ▲── chat.messages.sender_id · retracted_by
   ▲── chat.reactions.user_id
```

Nine foreign keys inside `chat`, and **not one of them names another schema**.

`chat` upserts into `user_refs` at the boundary — when a user is first added to a conversation,
after identity has confirmed they exist. One table, and it is an **anti-corruption layer**.

### What this guarantees, precisely
`chat.user_refs` guarantees *"a user chat has been told about"*, **not** *"a user identity still
has"*. It is **weaker than a real foreign key and stronger than a bare uuid column**. The report
should use those words rather than claiming referential integrity it does not have.

### Consequences
- **Positive:** the `chat` schema is portable — moving it to its own database drops no
  constraints. The ERD for each schema is still complete, with real relationships; only the
  dashed lines between schemas are logical references, which is what §9 planned for all along
- **Positive:** cross-schema **joins are unaffected** — a foreign key is a constraint, not a
  precondition for a join, so the conversation list and every analytics query are unchanged
- **Negative:** `user_refs` can go stale. If identity soft-deletes a user, chat's row remains
  until the deletion sweep (D-101) reaches it
- **Negative:** a user must be projected into `chat` before they can be referenced — an ordering
  dependency that did not exist with a direct key

Verified locally: every foreign key in `chat` resolves to `chat.*`; inserting a message whose
sender is unknown to chat is refused by `messages_sender_id_fkey`; and joining
`chat.messages` to `identity.profiles` still returns display names.

### What was rejected
**Denormalising the display name into `chat`.** FR-1.3 requires a renamed user to appear renamed
in every conversation, and a snapshot breaks exactly that. Store the id; join when reading.

---

## 8. ~~D-103~~ — no key projection either; a foreign user id is a plain uuid — **generalised by D-104**

*(2026-09-22 — amends D-102, which amended D-06)*

### Context
D-102 kept its principle — no foreign key crosses a schema boundary — by giving each service a
local projection of the key space it references, `chat.user_refs`. Nine foreign keys inside
`chat`, none of them naming another schema.

The projection was never exercised. The chat service is not built, so the only thing that ever
wrote to `user_refs` was the seed. What the design review found, before any code depended on it,
was that the mechanism charges a **permanent** price for a **temporary** guarantee:

1. Every path that first mentions a user must upsert the ref row before it can write anything
   else. Not once — in every service, in every such path, forever.
2. That ordering requirement is invisible in the type system. It is discovered when an insert
   fails, at runtime, usually in the path that was written last.
3. What it buys is refusal of a user id `chat` has not been told about. But **nothing here is ever
   hard-deleted** (NFR-10, D-101): a referenced row does not vanish, so the failure mode the
   projection guards against is a bug in the service that wrote the id, not a race the database
   can catch.

D-102 already said the guarantee was *"weaker than a real foreign key"*. Weighed against a tax on
every future feature, weaker-than-real was not worth it.

### Decision
Drop `chat.user_refs`. A user id inside `chat` is a plain `uuid` column with a comment naming
what it refers to.

| | Foreign key? |
|---|---|
| **Within a schema** — `chat.messages` → `chat.conversations`, `chat.reactions` → `chat.messages` | ✅ **yes**, unchanged. One service's own data; the database is the right place to enforce it |
| **Across services** — a user id inside `chat` | ❌ **no**, and no projection table either. Application logic and soft deletes |

D-102's principle survives intact: **no foreign key names another schema.** Only its mechanism is
gone.

### What this guarantees, precisely
Nothing, at the database level, about a user id in `chat`. The application is responsible for it
being real, and soft deletes are what keep it resolvable afterwards.

Say this in the report in those words. It is the honest version of a **Shared Database** with
service-owned schemas, and the interesting trade-off is that we chose *portability of the schema*
over *integrity enforced by the engine* — with the deletion design (D-101) as the reason we could
afford to.

### Consequences
- **Positive:** no ordering dependency between services. A path that writes a message does not
  first have to teach `chat` who the sender is
- **Positive:** one fewer table, one fewer trigger-shaped rule to explain, and the seed loses a
  step that existed only to satisfy it
- **Positive:** the `chat` schema is still portable — it was already, and now there is less of it
- **Negative:** a bad user id is accepted by the database and found later, by a join returning no
  display name. Integration tests at the service boundary are now the only place this is caught
- **Negative:** the ERD's cross-schema lines are logical, with nothing in the database to back
  them. §9's dashed lines are now dashed everywhere

Applied by rewriting `supabase/migrations/20260921160013_chat_conversations_and_messages.sql`
rather than by a forward migration: these migrations have only ever run against a local database,
and nothing reads the tables yet. Verified by `supabase db reset` from zero.

---

## 9. D-104 — no foreign keys anywhere; soft deletes are the integrity model

*(2026-09-22 — reverses D-06, generalises D-101/D-102/D-103, absorbs D-47)*

### Context
Four decisions had been narrowing the same thing, one boundary at a time:

| | |
|---|---|
| D-47 | `analytics.*` holds no foreign keys — a rollup must outlive what it counted |
| D-101 | no `ON DELETE CASCADE` — deletion is an auditable business process, not a database effect |
| D-102 | no foreign key crosses a schema — a cross-schema key is what couples two services |
| D-103 | no key projection either — it taxed every write to catch what soft deletes prevent |

What survived was nine `ON DELETE RESTRICT` keys inside single schemas. Restrict is the setting
that does nothing while nothing is deleted — and **nothing here is ever deleted**: every table has
`deleted_at`, every query filters it (NFR-10). The remaining keys were not an integrity model.
They were the part of one that had not been removed yet.

### Decision
No foreign keys. Every id column names what it refers to in a comment, and nothing else.

```sql
conversation_id uuid not null,   -- chat.conversations.id; no FK (D-104)
sender_id       uuid not null,   -- identity.profiles.id;  no FK (D-104)
```

Integrity is **the code that writes the row**, and what keeps a reference resolvable is that
nothing is hard-deleted.

### What this costs, precisely
A row referring to something that does not exist is accepted by the database, and surfaces as a
join returning nothing — at read time, far from the write that caused it.

That is the trade, and the report should state it in those words rather than claim integrity the
schema does not have. The compensating controls are real but they are controls, not guarantees:

- nothing is hard-deleted, so a reference cannot be broken *after* it was valid — only written
  wrong in the first place
- ids are generated by the writing service in the same transaction as the row that uses them
- integration tests at the service boundary are now the place a bad reference is caught, and are
  load-bearing in a way they were not before

### Consequences
- **Positive:** every schema is portable. Lifting `chat` onto its own database drops no
  constraint, and needs no plan for what to do about the ones it would drop
- **Positive:** one integrity model instead of four rules about when a key is allowed. "Does this
  need a foreign key" stops being a question anyone has to answer
- **Positive:** no insert ordering imposed by the database, in any service
- **Negative:** a class of bug moves from "refused at write" to "empty join at read". This is the
  cost, and it is not small
- **Negative:** the ERD's relationship lines are all logical now. Every one of them is a claim the
  code makes, not one the engine enforces
- **Negative:** `delete from auth.users` is no longer refused by the database. The application is
  what keeps `identity.profiles` in step with it

Applied by rewriting the original migrations — allowed here and nowhere else, because they have
only ever run against a local database and no service reads the chat tables yet. Verified from
zero with `supabase db reset`, then by asking the database directly: `pg_constraint` has no row
with `contype = 'f'` in `identity`, `chat`, `analytics` or `public`.

---

## 10. D-105 — the database stores; the code enforces. No CHECK constraints

*(2026-09-22 — completes D-104)*

### Context
D-104 removed every foreign key on the grounds that integrity is the code that writes the row.
Eleven `CHECK` constraints were left behind, of two kinds:

| | Example | Problem |
|---|---|---|
| **Value lists** | `reaction in ('like','heart','haha','wow','sad','angry')` · `kind in ('direct','group')` · `role` · `status` | A vocabulary that grows. Adding one reaction is a migration — for a rule the domain already has to know |
| **Cross-column invariants** | `check (kind <> 'group' or name is not null)` · `contacts_not_self` | Business rules, in the database. `contacts_not_self` was already implemented in `addContact` — two definitions of one rule, free to drift |

And they had become incoherent: every cross-column check switches on `kind`, whose list the
database no longer knew once the value lists were questioned.

### Decision
No `CHECK` constraints. A value list and a cross-column invariant are both business rules, and
business rules live in `internal/domain/`, where they can be tested without a database.

**The line is rule versus mechanism**, and it is not "constraints are bad":

| | Kept | Why |
|---|---|---|
| **PRIMARY KEY** | ✅ | Identity of a row. `(message_id, user_id)` on `reactions` is *how* "one reaction per person" works — tapping again is an upsert, not a second row |
| **UNIQUE** | ✅ | Mechanisms the code depends on: `(conversation_id, client_msg_id)` is what makes a resend safe (D-08), `seq` is the order clients sort by, `direct_key` is what makes opening a direct conversation idempotent |
| **NOT NULL / defaults** | ✅ | Shape of a row, not a rule about its meaning |
| **CHECK** | ❌ | A rule about what the values *mean*. That is the domain's |
| **FOREIGN KEY** | ❌ | D-104 |

A constraint stays when removing it would break how something works. It goes when it only
restates something the code must already know.

### Consequences
- **Positive:** a new reaction, media kind or member role is a domain change and a deploy, not a
  migration. This is the one most likely to happen, and it was the trigger for this decision
- **Positive:** one definition of each rule. `contacts_not_self` lives in `addContact` and nowhere
  else
- **Positive:** the rules are unit-testable without Docker — which is where the fast tests are
- **Negative:** a bad value reaches storage. `kind = 'grup'` is accepted, and shows up as a
  conversation that renders as neither
- **Negative:** a hand-written `INSERT` — a seed, a fix applied by hand, a support script — has
  nothing checking it. Everything that writes must go through the service, and that is now a
  convention rather than something the database enforces

### Where the vocabularies live
When each service is built, its value lists go in `internal/domain/` as the type *and* the
parser — the pattern `createDisplayName` already uses: a branded type that cannot be constructed
from an invalid string.

```
chat:     conversation kind · member role · message kind · reaction code
identity: account-deletion status
```

Verified: `pg_constraint` in `identity`, `chat` and `analytics` now holds only `p` (11 primary
keys) and `u` (3 uniques) — no `c`, no `f`.

---

## 11. D-106 … D-109 — frontend, in four lines

*(2026-09-22 — written up as [ADR-007](ADR/ADR-007-frontend-architecture.md))*

| | | |
|---|---|---|
| **D-106** | **Thin view everywhere, plus a pure `model/` in `chat` only** | The requirements already mandate optimistic send, so the client owns a list the server has not acknowledged. Reconciling it — resend dedupe by `client_msg_id` (FR-3.8), ordering by `seq` (FR-3.3), the same message arriving over two transports — is logic that exists nowhere in the backend. Pure functions with unit tests, not behaviour found by throttling the network by hand. Profile and contacts have no such rules and get none of the machinery |
| **D-107** | **TanStack Query for what we ask for · Zustand for what is pushed · Context for the session** | Query's model is request → cache → invalidate, which is a contact list exactly. A conversation is a stream: no query key describes it, and `setQueryData` per socket frame is Zustand with extra steps. Auth is Context because one Supabase subscription must be created once and torn down once, which a provider makes structural |
| **D-108** | **Mock and real service implementations behind a feature flag** | Scheduling, concretely: without it a web ticket queues behind the backend ticket it calls; with it both run in the same Servant wave. Kept honest by one rule — both implementations satisfy a `T` built from the owning service's `contract/api`, so a server-side shape change fails the mock at compile time rather than at integration |
| **D-109** | **axios, and React Context — chosen over `fetch` and a Zustand-only store** | Both were my recommendation the other way (one dependency fewer; three state tools is a lot for one app). Overruled for consistency with `service-poc`, which the team reads alongside this repo, and because Context is what a subscription lifecycle is for. Recorded because a decision taken against the analysis is exactly the one a reader will otherwise assume was an oversight |

---

## 12. D-110 — WebSocket rather than polling, for latency and not for correctness

*(2026-09-25 — the decision release #4 rests on, and it had never been written down)*

### Context
Every design document here has assumed a WebSocket since v1.0 of the requirements,
and **no record compared it to the alternative.** The question was asked while
release #4 was already being ticketed, which is late, and the honest answer turned
out to be more interesting than the assumption.

**FR-3.1 does not require a socket.** It says:

> An online recipient sees the message **without reloading** — *Must*

"Without reloading" rules out the user pressing refresh. It does not rule out the
client asking. And the endpoint a poller would ask is **already a Must**:

> **FR-9.3** — `GET /v1/sync?since=<seq>` returns everything changed since

That has to be built either way, for multi-device catch-up (UC-13). So a polling
implementation of FR-3.1 is close to free: the endpoint exists, the client already
sorts by `seq`, and `merge()` already reconciles a list from several sources.

### What each actually buys

| | Polling every 3s | WebSocket |
|---|---|---|
| Correctness | identical | identical |
| Latency | 0–3 s | ~100 ms |
| Catch-up after being offline | `?since=seq` | `?since=seq` — **still needed** |
| New infrastructure | none | WebSocket API · DynamoDB `connections` · stale-connection cleanup · reconnect with backoff |
| Cost at this scale | ≈ $0 | ≈ $0 |
| Tickets | one | six |

**A WebSocket buys no correctness. It buys latency**, and at four test users neither
option costs anything.

### Decision
**WebSocket**, and for one reason stated plainly: in a chat application the delay
between sending and appearing *is the product*. Three seconds in a message thread is
not a technical detail a user tolerates — it is the difference between the thing
feeling alive and feeling broken. FR-3.1's own wording ("sees the message") is about
perception, and perception is what a socket serves.

The secondary reason is honest too: this course grades trade-off analysis, and
"we chose a stateful connection on stateless infrastructure, and here is what it
cost" is a trade-off worth writing about. Polling would have been the safer answer
and a duller one.

### What this costs, and it is not small
- **Six tickets instead of one**, with releases #5–#8 and a report still ahead
- A connection registry that can go stale, because a client that vanished never told
  anyone — so a failed post has to be *normal*, not an error
- A second entry point to secure, and a token that must travel as a query parameter
  because a browser `WebSocket` cannot set headers
- Reconnect with backoff, and a history fetch on reconnect — without which a dropped
  socket silently becomes a broken app

### The constraint that keeps it honest
**The socket must not become a second way for a message to exist.** `POST /messages`
stays the only writer; the socket announces what that write already did, and
`$default` accepts nothing. FR-3.6 — a message sent while you were away — is
satisfied by the history endpoint, not by anything the socket does.

That is what keeps polling available as a fallback: if the socket work turns out to
be more than release #4 can carry, the client can poll `?since=seq` and every other
part of the system is unchanged. **This decision is reversible, and it was designed
to be.**
## 12b. D-111, D-112, D-114 — realtime infrastructure (R4 T4)

*(2026-09-25)*

No VPC, no NAT, no ALB (rule 1, D-42): API Gateway WebSocket and DynamoDB are
both reachable over the public internet with IAM and a JWT, same as every
other resource this project has.

**Cost, at this account's dev traffic (a handful of test users, sporadic
use):** API Gateway WebSocket bills per message and per connection-minute
(no perpetual free tier, unlike DynamoDB). Referenceable published rate is
$1.00 per million messages and $0.25 per million connection-minutes
(us-east-1); Asia Pacific regions typically run 20–35% higher, so budget on
the order of $1.25–$1.35 and $0.31–$0.34 respectively for ap-southeast-1 —
confirm with the AWS Pricing Calculator before anything scales past a demo.
At this ticket's traffic that is cents, not dollars, per month. DynamoDB
on-demand is $0 here: the table's item count is one row per open socket, and
25 GB storage is free in perpetuity regardless of billing mode.

| | | |
|---|---|---|
| **D-111** | **A second, standalone WebSocket API — not a route on the shared HTTP API (D-99)** | `aws_apigatewayv2_api` with `protocol_type = "WEBSOCKET"` has its own route-selection expression, its own stage and its own deploy; bolting `$connect`/`$disconnect`/`$default` onto the HTTP API would mix a CloudFront-fronted request/response surface with a long-lived-connection one in the same resource |
| **D-112** | **DynamoDB `ott-connections-<env>`: on-demand, TTL on `expiresAt`, GSI on `userId`** | On-demand because provisioned capacity is a decision nobody will revisit weekly, and 25 GB is free forever either way. TTL because a client that vanished never told anyone (`forget` is best-effort) — without it a stale row is one fan-out (T3) tries to post to forever. The GSI is what `listForUsers` reads; without it the query is a table scan |
| **D-114** | **`chat-ws` is its own Lambda with its own `live` alias**, not a route added to an existing function | Rolls back independently of `chat`'s HTTP alias (D-70's reasoning applied a second time) — a bad chat-ws deploy should not force a rollback of message history/membership too. Its IAM role is scoped to `ott-connections-<env>` (+ its GSI) and `execute-api:ManageConnections` on this WebSocket API only, never `Resource: "*"` (D-43, layer 6) |

---

## 13. D-113 — fan-out's new home is `services/realtime`, not `chat`, `platform`, or an HTTP call

*(2026-09-26 — R5 T7, the ticket that gave `announceMessage` a caller again)*

### Context
Release #5 T1 moved chat's publish onto the event bus and dropped the inline
`await announceMessage` call from `sendMessage` (FR-4.4) — correctly, but it left
`announceMessage`, `ConnectionRepository` and `ConnectionPoster` sitting in
`services/chat/internal/` with no caller. T7's job is a fourth SQS consumer that
gives them one. Rule 4 (no service reaches into another's `internal/`) means
`services/realtime` cannot simply import chat's copies — so where does the code,
and the DynamoDB connections table it reads, actually live?

Three options, all legal under rule 4:
1. `realtime` owns fan-out outright — move the code, read the same table with a new adapter.
2. Promote `ConnectionRepository`/`ConnectionPoster` into `platform/` — but "who is connected" is
   business meaning, and `platform/` is for things that have none (rule 5's whole point).
3. `chat` exposes fan-out over HTTP, `realtime` calls it — a network hop added to something that
   was in-process, for no gain this ticket could find.

### Decision
**Option 1.** `announceMessage`, the `Connection` domain type and `ConnectionPoster`
(interface + adapter) moved into `services/realtime` unchanged in behaviour —
neither had a production caller in `chat` (T1 already stopped calling
`announceMessage`; nothing had ever constructed `ConnectionPoster`), so nothing
deployed today changes. `chat` keeps `ConnectionRepository`, trimmed to
`register`/`forget` — the only two methods `chat-ws`'s own `$connect`/`$disconnect`
lifecycle ever called.

`realtime` gets its **own** adapter for `listForUsers`/`forget` against the same
physical `ott-connections` DynamoDB table `chat-ws` registers into. This is
deliberately the same shape as the Postgres cross-schema read D-06 already allows
(`notification`'s `external-tables.ts` reading `chat.conversation_members`) —
applied to a shared DynamoDB table instead of a shared Postgres schema: two
services, two independent adapters, one physical resource, never a code import.
`realtime` also reads `chat.messages` directly the same way, because the
`MessageSentEvent` on the bus carries only a truncated `preview` — never enough to
rebuild the socket's `MessageDto` (release #4 T0's contract: the same shape the
HTTP route returns, never a variant).

### Consequences
- **Positive:** the four behaviours `announceMessage`'s tests already proved (late
  joiner still receives, removed member does not, sender's other devices do, a
  failed post is not an error) needed no re-derivation — only new tests against
  the same logic, adapted to speak `MessageDto` instead of chat's domain `Message`.
- **Positive:** `chat`'s `services.tf` entry, its HTTP/WS runtime code and its
  deployed behaviour are all unchanged — this ticket's Terraform diff is the one
  line the plan predicted (`docs/plan/release-5-events.md`): a queue and a
  subscription, not an edit to chat.
- **Negative, accepted:** the DynamoDB table name (`ott-connections`) and its GSI
  name (`userId-index`) are now hand-typed literals in two services' adapters
  (and their LocalStack test fixtures) instead of one. Nothing currently enforces
  they stay in sync if `chat-ws`'s table definition changes — the same shape of
  risk chat's own test fixture already carried alone before this ticket, now
  shared by a second consumer of the same table.

### Note for whoever reads this section next
### How §12 and §12b came to be numbered that way

These two sections were, for three releases, an **unresolved git merge conflict
committed to `main`** — literal conflict markers, with both sides numbering
their decisions `D-110` through `D-112` and meaning entirely different things.
Finding F-11 is about the mechanism: two parallel tickets each allocating the
next free number from the same starting point, neither wrong on its own branch.

Resolved on 26 Sep 2026 by keeping **both** sides, which were both correct and
neither redundant. Which one kept `D-110` was not a judgement call:
`release-4-realtime.md`, `chatSocket.ts`, `useChatSocket.ts` and
`announce-message.ts` all cite `D-110` meaning *why a socket at all*. A number
referenced from four places is the number that does not move.

So T4's three infrastructure decisions renumbered around what was already
taken: `D-111`, `D-112`, and then `D-114`, because `D-113` had meanwhile been
given to fan-out's new home. A set of three split across `111, 112, 114` reads
oddly, and that is the better trade — the alternatives were two permanent gaps
in the log, or moving a number four files depend on.

---

## 15. D-115 — one service may call another, over HTTP, with a shared secret

*(2026-09-26 — ticket #32, the first service-to-service call this system has)*

### Context

For five releases nothing needed this. Services own their own tables (D-06) and
speak to each other through the bus (release #5) — a publisher does not know who
is listening, and a consumer writes only its own schema. That held until FR-7.2:
moderation must retract a violating message, and only `chat` may write `chat`'s
tables.

Three ways to do it, and the first two are worse than they look.

**Moderation writes `chat.messages` directly.** Fastest, and it deletes D-06.
Two services owning one table is how a schema change becomes a cross-team
negotiation, and it puts a business rule — *only the sender may retract* — in
two places that will disagree.

**Chat consumes a `RetractionRequested` event.** Architecturally tidy: no new
mechanism, the bus already exists. But chat is the bus's only *publisher*, and
making it a consumer too means a second entrypoint, a fourth queue, and a
round trip for something that is a request with an answer, not an announcement.
It also inverts the failure mode: moderation would no longer know whether the
retraction happened.

**Moderation calls chat's own use case over HTTP.** Chosen.

### The decision

`PATCH /conversations/:id/messages/:messageId` serves both callers. A user
retracting their own message (FR-5.6) and moderation retracting a violating one
(FR-7.2) are the same write with a different permission check, so they are one
use case rather than two that drift.

Moderation authenticates with a **shared secret** in SSM, presented as
`X-Ott-Service-Token`. Not a user token: moderation has no Supabase account,
and giving it one means either a password in SSM that something signs in with,
or minting a JWT chat would accept — which it would not, because cloud tokens
are verified against Supabase's JWKS with a private key Supabase holds and we
do not.

**A second secret, not the origin-verify header.** `checkOrigin` (D-99) answers
*did this come through our CloudFront*. This answers *who is calling*. Sharing
one value would mean anything that reached the origin could retract anyone's
message — a far larger grant than FR-7.2 asks for, handed out by accident.

**Moderation calls CloudFront, not chat's API Gateway** (D-98). Chat rejects
anything without the origin-verify header, and CloudFront adds it; going
through the front door means moderation holds one secret instead of two. The
extra hop costs milliseconds on a consumer nobody is waiting for.

**Absent configuration means "nobody may be a service", never "skip the
check".** `checkServiceToken` returns `'invalid'` for a token presented to an
environment that has none, so `make dev` cannot be talked into accepting a
caller claiming to be a service. It is also three-valued rather than boolean:
an *invalid* token must not fall through to bearer authentication, or a caller
that failed service authentication gets a 401 about a bearer token it never
offered, and whoever is debugging it looks in the wrong system.

### What this is not

Not a service mesh, not mTLS, not per-service identities. One secret, one
route, one caller. If a second service-to-service call appears, this decision
should be revisited rather than copied — two callers sharing one secret means
revoking either one revokes both.

---

## 16. D-116 — moderation in two tiers: refuse cheaply, retract expensively

*(2026-09-26 — asked as "if A sends to B, B sees it, then it vanishes — is that right?")*

### The question that produced this

Post-hoc moderation has a window. A sends, `chat` stores and answers 201,
publishes `MessageSent`, and two consumers pick it up **in parallel**:
`realtime` posts to B's socket, `moderation` scans and retracts. Measured on
dev: retraction ~3.5s, delivery ~4.0s. Half a second apart, from two
independent cold starts — so **whether B sees the message at all was a race**,
and it resolved differently on different runs.

That is indefensible in either direction. If the purpose of FR-7.2 is that a
recipient does not see a violating message, "usually, depending on which Lambda
warms first" is not a property.

### Why not just move the check before the send

Considered, and rejected as the *whole* answer. `chat` calling moderation
before storing would mean:

- every message waits for moderation, which is FR-4.4 (sender latency
  independent of everything) back at risk
- moderation being down means **chat** is down. That is not hypothetical here:
  moderation was dead for an entire release (#32) and no one sending a message
  noticed, which is exactly the resilience the asynchronous design bought
- `chat` would know a thing called "moderation" exists, undoing what release #5
  was for

### The decision — two tiers

**Tier 1, synchronous, inside `chat`.** `services/moderation/contract/policy.ts`
publishes the cheap exact terms and a pure matching function. `sendMessage`
runs it **before the write**, behind a `ContentPolicy` port. A message caught
here is never stored, never published, never delivered — the window does not
exist, rather than being shortened.

**Tier 2, asynchronous, unchanged.** The consumer keeps its own additional
terms and keeps retracting after the fact. It is the net, and it stays the net
for: messages sent before the policy was deployed, environments with no policy
configured, DLQ replays, and anything a synchronous check is too cheap to
detect. When expensive checks arrive — image scanning, context, an ML call —
they go here, because here is where slowness is free.

### What keeps this from undoing release #5

Four things, and they are the reason this is a decision rather than a
shortcut:

1. **A port, not an import.** `sendMessage` depends on `ContentPolicy`. It does
   not know who supplies one. Only `entrypoints/http/lambda.ts` names
   moderation, and an entrypoint naming a collaborator is what an entrypoint is
   for.
2. **`contract/`, never `internal/`.** Rule 4 allows a service to read
   another's published contract and nothing else, and dependency-cruiser
   enforces it. Tier 1 is published deliberately; the rest of moderation stays
   private.
3. **Synchronous and total — no `Promise`, no `Result`.** The port's type
   forbids an implementation that could be slow or could fail. That is what
   makes it safe on the write path of every message ever sent. An
   implementation needing I/O does not belong here; it belongs on the bus.
4. **Optional at every seam.** Absent means no synchronous check, which is
   `make dev`'s behaviour and every environment's behaviour before this
   existed. Absent degrades the *window*, never the outcome.

### The lists are disjoint, and a test says so

Tier 1 holds `idiot`, `scam`, `stupid`; tier 2 adds `fraud`, `rubbish`. Not an
accident of drift — `banned-terms.test.ts` asserts each tier does **not** match
the other's terms, and `smoke-moderation.sh` sends one of each against the
deployed stack, expecting 403 for the first and a retraction for the second.

Copy a term into both and tier 2 stops being a net for it, silently. The test
is what makes that loud.

Rule 1 forced one detail worth keeping: `domain/` may not import even its own
service's `contract/`, so the two tiers are joined in
`application/moderate-message.ts`. That is right rather than a workaround —
*which* tiers a consumer checks is a policy decision about its behaviour, not
something a word list gets to know.

### What is still open

A message caught by **tier 2** still reaches open sockets before it is
retracted, and no socket frame tells a connected client about the retraction —
B sees it until the next history read. The client now renders "Message
retracted" instead of an empty bubble (FR-5.6 asks for a marker), but the
live update needs a new `SocketFrame`, which belongs to whoever owns
`contract/api/socket.ts` next. Tier 1 is what makes that gap tolerable: the
terms most likely to matter never get that far.


---

## 17. D-117 — CloudFront signed URLs via a trusted key group; the first asymmetric secret

Release #6 (T4, `terraform/modules/media`). Viewing a media object goes
through a CloudFront URL that only resolves when it carries a valid
signature (D-50) — an unsigned or expired request must 403 before it ever
reaches S3. CloudFront offers two ways to check that signature: a **trusted
signer** (an AWS account's root credentials, or a deprecated CloudFront key
pair tied to one) and a **trusted key group** (a named, rotatable set of
`aws_cloudfront_public_key` resources). Every previous secret in this project
has been symmetric — one value, generated by `random_password`, known to
both sides. A signing key is the first case where the two sides of a secret
are genuinely different values.

### The decision

**A key group**, not a trusted-signer account. AWS's own guidance deprecates
trusted signers for new distributions; a key group also **rotates without an
account-wide credential change** — replace the `aws_cloudfront_public_key`
resource's `encoded_key` and re-apply, and every URL signed against the old
key stays valid until *it* expires, because the group can hold more than one
public key at once during a rotation window.

**The public key and the key group are Terraform's. The private key never
is.** `aws_cloudfront_public_key` needs the public half to exist somewhere
Terraform can read it from — and the one place secrets already live in this
project is SSM (AGENTS rule 4) — so a human generates the RSA pair out of
band (`openssl genrsa` / `openssl rsa -pubout`, documented in
`docs/ops/media-signing-key.md`) and writes **both** halves to SSM with
`scripts/put-secrets.sh`, the same script that already carries the Supabase
values. Terraform reads the public half back with `data "aws_ssm_parameter"`
to build the key group (`terraform/live/dev/ssm.tf`,
`terraform/live/dev/media.tf`) — never a `tls_private_key` resource, which
would put the private half in state as something *Terraform* generated
rather than merely handled.

**The private half is still read back by Terraform, and handed to chat's
Lambda as an environment variable** — `MEDIA_CF_PRIVATE_KEY_PEM`, the same
pattern as `SUPABASE_JWT_SECRET` above. This is not a contradiction of the
paragraph above: Terraform never *generates* or *decides* the key, it only
relays an out-of-band value to the one function that has to sign with it
(T2's adapter), exactly as it already does for every other SSM secret.
Reading SSM at cold start instead would avoid the value landing in
Terraform state, and is a legitimate alternative — recorded as a trade-off
kept open, not decided, since it is a code change in T2's adapter rather
than an infrastructure one.

### What this means downstream

- `terraform plan` cannot fully resolve — for this key group **and** the
  chat Lambda's environment — until the two SSM parameters exist, the same
  bootstrapping requirement every other SSM-sourced secret in this file
  already has. On a brand-new environment, a plan referencing
  `data.aws_ssm_parameter.database_url` before `put-secrets.sh dev` has run
  fails exactly the same way. This is not a defect in the media plan; it is
  the pattern this project already committed to for every out-of-band
  secret, extended here to the first asymmetric one.
- The chosen environment variable name (`MEDIA_CF_PRIVATE_KEY_PEM`) and the
  decision to pass the PEM through unencoded are T4's; **how that string
  survives being read out of `process.env`** — literal newlines, `\n`
  escapes, or base64 — is T2's decision to make and document at the call
  site (ticket #44), because it is a runtime parsing concern, not an
  infrastructure one.

---

## 18. D-118 — `/analytics/messages-per-day` answers system-wide, not per-user

Release #8 (T0, the statistics seam, ticket #57). FR-6.1 reads "Messages sent
per day, per user" — but `analytics.daily_user_activity` is already keyed
`(day, user_id)` (release #5 T3), so answering the requirement literally is
one row per user per day. Whether that row may leave the server to any
signed-in caller is not a query question, and T0 exists precisely so a later
ticket does not answer it by accident while writing a handler.

### Why "per user" does not mean "expose every user's row"

`docs/requirements.md`'s own use case for this feature, UC-11 ("View activity
reports"), names its actor as **A4, Admin** — "views system-wide activity
reports". Nothing in FR-6 describes a user checking their own send count; the
feature this release builds is a dashboard for someone overseeing the whole
system, not a personal statistics page. Read that way, "per user" describes
how the source table is shaped, not what the API is required to return: a
system-wide total *is* the figure UC-11 asks for, and it is also the only
shape of this figure that carries no risk of one user reading another's
activity.

**That risk is real today, not hypothetical.** This project has no
admin/role concept at all — `docs/reference/feature-gaps.md` lists "group
roles beyond owner/member" as a gap, and that is a *group*-scoped role;
nothing system-wide exists. Every route this ticket declares is reachable by
any authenticated caller, the same as every other endpoint before an RBAC
layer exists (D-43's layer 4, business authorisation, has nothing to check
here yet). Returning `{ userId, day, count }` rows under that condition would
let any signed-in user enumerate every other user's message volume, on
purpose, through an endpoint whose own requirement never asked for that.

### The decision

`MessagesPerDayDto` (`services/analytics/contract/api/statistics.ts`) carries
`{ day, count }` — a single system-wide total per day, summed across every
user's row in `daily_user_activity` — and no route in `contract/api/statistics.ts`
returns a per-user breakdown of anyone's activity to anyone but that user.
`StatisticsReader.messagesPerDay` (`services/analytics/internal/application/ports.ts`)
is specified the same way, so an adapter implementing it in ticket #58 has no
`GROUP BY user_id` to reach for.

This is deliberately **not** "wait for RBAC and gate the route": building a
system-wide role for one read-only endpoint is out of this ticket's scope
(`docs/plan/release-8-statistics.md`'s T0 is a seam, not a feature), and an
aggregate that structurally cannot name an individual needs no gate to be
safe. When a real Admin role exists, a per-user breakdown can be added as a
second, gated route (`/analytics/messages-per-day/by-user` or similar) — it
is additive, not a breaking change to this one.

### What this means downstream

- FR-6.2 (DAU) and FR-6.6 (registrations per day) were never per-user in the
  first place — a count of distinct users, and a count of new rows — so this
  decision does not extend to them by analogy; it applies only where the
  requirement's own wording raised the question.
- FR-6.4 (most active groups, ticket #59) names a **conversation**, not a
  user, in its ranked list. A conversation's total message count is not one
  member's individual activity, so the same privacy concern does not apply
  there in the same way — though a reader should note a two-person direct
  conversation's count is, in effect, mostly one person's.

---

## 19. D-119 — a local-first client: IndexedDB per user, `/sync` for the delta

**Problem.** Every piece of client state lived in memory (Zustand for what is
pushed, TanStack Query for what is asked for, ADR-007 §5). In-app navigation
was already instant, but a reload, a new tab or a reopened browser started
from nothing: every screen said "Loading…" until the network answered, and on
the deployed stack a cold Lambda made that visible for a second or more.

**Decision.** The browser keeps what it has fetched, in **one IndexedDB
database per signed-in user** (`ClientStorage`, `clients/web/src/shared/storage`):

- The chat stores **hydrate from it on start**, so the list and the last
  messages render before any request, and **write through to it** as pages,
  acks and socket frames arrive.
- A stored **sync cursor** (`nextSince`) is what `GET /api/v1/sync` (FR-9.3,
  D-19) continues from: after a reload or a reconnect the client fetches only
  what changed, not the history again. A changed message comes back whole
  (`changed_seq`), so retractions and reaction changes reach a cached copy too.
- TanStack Query persists profile, contacts and statistics through the same
  storage, keyed by user.
- **Sign-out deletes the database** and resets every store. Two people on one
  browser never share a cache, and nothing depends on a reader remembering to
  filter by user.

**Bounds.** At most 200 messages per conversation; older ones are one
`?before=` page away, as before. Only `sent` messages are stored: a `sending`
copy belongs to one tab's in-flight request. Where IndexedDB is refused (some
private windows), the in-memory implementation is used and the app behaves
exactly as it did before this decision.

**Considered.**
- *`localStorage`*: synchronous, about 5 MB, strings only. Fine for a token,
  wrong for message history.
- *A service worker caching API responses*: caches bytes by URL, so it cannot
  apply a retraction to a cached page. It would serve stale truth, and a delta
  endpoint already exists for exactly this.
- *Only persisting TanStack Query*: covers the screens that were never the
  problem. The conversation list and the messages are Zustand, and they are what
  the reload shows first.

**Cost.** Message text now rests on the device. That is the trade every native
chat client makes. It is named here, and sign-out is where it ends.

**The first frame is the cache, and the cache can be behind.** A device that
was away when something changed paints what it last knew, then corrects itself
when the network answers. In release #10's QA (Q-6), measured locally over 5
runs: a stale unread badge was corrected 32–64 ms after the cached row painted,
and a message retracted while the device was away showed its old body for
54–56 ms before the "retracted" marker replaced it. Neither ever came back. On
the deployed stack a cold Lambda widens that window.

This is accepted, not fixed. The device had already received that body before
it was retracted, so a retraction cannot un-deliver it (FR-5.6 promises it
disappears, not that it was never seen). There is also no correct answer to show
before the network speaks: the only alternative is the old blank "Loading…"
screen, and that is what this decision exists to remove. Tests of these
screens assert the state they converge to, not the first frame.

---

## 20. D-120 — friendship replaces one-way contacts; `chat` enforces blocks

**Problem.** Contacts were one-way: adding someone put them in your list
without their say. Zalo and Messenger both ask first, and both let you block.

**Decision.** `identity` owns `friend_requests(from, to, status)` and
`blocks(blocker, blocked)`. A friend is a request someone *accepted*.
`GET /contacts` keeps its shape and returns friends, so FR-1.6 still holds,
one acceptance later. Existing contacts migrate to pending outgoing requests:
nobody becomes someone's friend without saying yes. A mutual pair (each had
added the other) migrates to one accepted friendship, since both had already
said yes — the same rule by which asking someone who already asked you accepts
their request.

A block ends the friendship and any pending request, and while it stands, the
blocked user cannot open or send in a direct conversation with the blocker.
**`chat` enforces that**, reading `identity.blocks` through a declared external
table (D-06: read across, write only your own). No event: the check reads the
current row at send time, the same way membership is checked (FR-2.4), so it
is effective immediately and there is no queue to fall behind. The refusal is
the same 403 `BLOCKED` in both directions, so probing does not tell anyone
they were blocked.

**Considered.** *An event (`UserBlocked`) that `chat` copies into its own
table*: a second copy that can lag, for a rule that must hold on the very
next send.

## 21. D-121 — group changes are system messages, in the same transaction

**Problem.** Adding a member, renaming or changing the avatar changed rows,
but no other device heard about it until it happened to refetch the list, and
nothing in the conversation said it happened.

**Decision.** Every group admin use case also inserts a `kind: 'system'`
message (`SystemEventDto`) **in the same transaction** as the change. It draws
a `seq` from the same counter, so it reaches every device through the paths
that already exist: history, `/sync` (FR-9.3), socket fan-out, and the client
cache (D-119). No new event type, no new endpoint.

It is published as `MessageSent` like any message. **Every consumer ignores
`kind: 'system'` explicitly** (F-19: an event shaped for one subscriber
breaks the others): analytics does not count it as content, moderation does
not scan it, notification does not notify about it, and it is not counted as
unread. It stores ids, never names; a client shows current names (FR-1.3).

- **Floor rule.** The system message is the **last write** in the
  transaction. `seq` is one identity counter that only moves forward, so a
  member added by the change (whose `joinedAtSeq` was taken before it) always
  sees the line about themself; founders of a new group have floor 0.
- **Stored** in `chat.messages.system_event` (`jsonb`, NULL for user
  messages) with `body = ''`, so the summary trigger's preview is `''`.
- **No client can send one** (`kind: 'system'` → 400), retract one, or react
  to one.
- **`formerMembers`** (`MemberPageDto`) means everyone who was ever a member
  and is not now: removed as well as left, including added-then-removed —
  otherwise a `member_removed` line resolves to a bare id.
- **`ConversationDto.lastMessageSystem?: SystemEventDto`** is set when the
  newest message is a system one (preview stays `''`). The UI is bilingual,
  so the server never renders the sentence; the client formats it (and skips
  the sender prefix).

## 22. D-122 — avatars: resized in the browser, one object, a public path

**Problem.** An avatar was a URL pasted into a text box. Attachments already
upload properly, but they are signed per conversation (D-117). An avatar is
shown to anyone who can see you, in every conversation and in search.

**Decision.**
- Keys `avatars/users/<userId>/<uuid>.webp` and
  `avatars/conversations/<id>/<uuid>.webp` in the media bucket.
- A CloudFront behaviour `/avatars/*` serves them **unsigned**, cached, and
  immutable: a new avatar is a new key, so no cache is ever invalidated.
- The browser crops and resizes to 512 px WebP before uploading (D-52's
  precedent). One object per avatar, no resize Lambda.
- The server presigns with a size cap, then on `PATCH { avatarKey }` it
  `HeadObject`s the key and checks the prefix belongs to the caller (profile)
  or that the caller owns the group (D-53's rule). Only then does it store the
  public URL.

**Considered.** *An S3-event resize Lambda*: several sizes, but a second
writer of avatar state, an eventual "avatar not ready yet" state, and a
Lambda to cold-start for a 512 px image a browser resizes in milliseconds.
*Signed URLs for avatars*: every list row would need a signature, and caching
would be per viewer.

**Cost.** An avatar URL is guessable by nobody (uuid) but visible to anyone
holding it. That is the same as every chat app's avatar CDN.

## 23. D-123 — media gallery and search read `chat.messages` directly

**Decision.** `GET /conversations/:id/media?kind=` and
`/messages/search?q=` are two more reads of `chat.messages`: one
conversation, backwards by `seq` with a cursor, under the caller's
`joinedAtSeq` floor (FR-4.3). Two indexes carry them: `(conversation_id, kind,
seq)`, and a GIN index over an immutable `unaccent` wrapper of `body`, so that
"tran" finds "Trần". Retracted messages never match, because their body is
already empty (FR-5.6).

**Considered.** *A search service (OpenSearch)*: NAT-free and cheap it is
not, and one conversation's history is small enough for Postgres. Revisit if
cross-conversation search is ever required.


---

## 24. D-124 — "My activity" is the caller's own rows, never a parameter

Release #12. D-118 made every `/analytics/*` figure system-wide because no
Admin role exists and a per-user breakdown would let any user read anyone's
activity. Users still want their own figures, and `analytics.daily_user_activity`
is already keyed `(day, user_id)`.

### The decision

- `GET /analytics/me?from=&to=` → `MyActivityDto` (`services/analytics/contract/api/statistics.ts`).
- The user id is the **verified caller's** (`authenticate` → `VerifiedCaller.userId`).
  There is no `userId` query or path parameter, so the route cannot name
  another user. This is authorisation by construction, the same argument
  D-118 made for the aggregate.
- It reads only the caller's `daily_user_activity` rows: messages per day, the
  per-kind counts plus `reactions_given`, and the number of active days.
- **Not included** *("my most active groups" shipped in D-150)*: reactions by code and "my most active groups". No
  per-user table carries them (`daily_reactions` is keyed `(day, reaction)`,
  `daily_conversation_activity` `(day, conversation_id)`). Adding them means a
  new rollup table, consumer changes, the nightly recompute and a backfill,
  all for a Should-level nicety. Deferred.
- The system-wide page stays as it is, at `/statistics`. The personal view
  is `/statistics/me`, with a tab switch between the two.
- **An Admin view is a separate app** (web-admin, later). When a system role
  exists, gated per-user routes belong there, not here.

### Why not reuse the existing routes with `?scope=me`

One more branch in six handlers, and a query parameter whose absence means
"everyone". A reader skimming a handler could not tell which answer it gives
without reading the parameter parsing. A separate route has a separate
contract, and a test can assert that it has no user parameter at all.

---

## 25. D-125 — Admins are a hand-written list; system statistics are admin-only

Release #13, the admin app (UC-11's actor A4). Supabase Auth users are shared
with banhloc-be-anh, so "admin" cannot be a Supabase role or a claim that a
sibling project could also grant.

### The decision

- **`identity.admins (user_id, email, created_at, deleted_at)`.** It is
  ott-chat's own list, written by hand with psql and never by the API *(an admin can now grant and
  revoke through the app — D-154)*. Being in
  `bbl_admin.admins` grants nothing here, and the reverse is also true.
- **One gate**, `authenticateAdmin` (`@ott/platform/http`): a valid token, or
  401; then a live `identity.admins` row, or 403. Each service answers
  `IsAdmin` itself. Identity reads its own table, and analytics reads it as an
  external table (D-06).
- **System statistics are admin-only.** The six D-118 routes
  (`/analytics/messages-per-day`, `/dau`, `/by-kind`, `/reactions`,
  `/top-groups`, `/registrations-per-day`) now go through the gate. The user
  web shows only "Mine" (D-124). `GET /analytics/me` stays open to every
  signed-in user.
- **The per-user breakdown D-118 deferred** is `GET /analytics/admin/by-user`,
  behind the same gate.
- **A separate app, `clients/admin`**, on its own CloudFront distribution
  (`ott-admin-dev`) built by the same `frontend` module. It sends `/api/v1/*`
  to the same HTTP API, so everything stays same-origin and needs no CORS,
  exactly as for the web (D-96). This follows banhloc-be-anh's `clients/admin`.
- `GET /api/v1/admin/me` (identity) is how the admin app learns whether its
  user is an admin. User management (lock, delete) will live under the same
  `/admin/*` prefix later.

### Why not reuse D-118's argument and leave the aggregates open

D-118 kept them open because no role existed. A system-wide count was the
safest figure to show to everyone, but the product never asked ordinary users
to see it, and the user (2026-10-03) asked for it to be removed from the
user web. Now that a role exists, the figures belong to the actor UC-11 names.

---

## 26. D-126 — Lock is Supabase's `banned_until`; moderation is reviewed, not redone

Release #14, web-admin phase 2.

### Lock

- `POST /admin/users/:id/lock` sets `auth.users.banned_until` (far future), and
  unlock clears it. GoTrue already refuses a password grant and a token
  refresh for a banned user, so a locked account stops at sign-in and at its
  next refresh. Identity writes the column directly through its own database
  connection. This needs no service-role key: no new secret, no new
  dependency. `auth` is Supabase's schema, and identity is the service that
  owns authentication in this system (FR-1), so it is the one service allowed
  to touch it.
- **Cost:** an access token already issued keeps working until it expires, at
  most one hour. Checking a lock list on every request in six services would
  remove that window, but it costs a database read per request everywhere, for
  a prototype with no abuse yet. If that changes, the check belongs in
  `authenticate` (platform), behind a short cache.
- An admin cannot lock themself or another admin (409). Removing an admin is
  a psql change to `identity.admins` (D-125), never an API call. *(Granting and revoking admin
  access became an API in D-154; the rules above about lock and delete still stand.)*
- Every lock and unlock writes `identity.admin_audit` in the same transaction.

### Moderation log

- `GET /admin/moderation` (chat) lists what moderation retracted
  (`retracted_by IS NULL`, with a reason), including the original body, so an
  admin can judge the call. It is read-only: overturning a decision is not in
  scope. *(Reviewing and restoring was added by D-152.)*
- The route is `ANY /api/v1/admin/moderation` → chat. API Gateway matches the
  exact route ahead of identity's `/admin/{proxy+}`.

### Deferred

Account deletion. `identity.account_deletions` exists, but the sweep crosses
chat's schema (memberships, owned groups), and D-06 lets a service write only
its own schema. It needs an event or a chat service route, so it is its own
release.

## 27. D-127 — CORS for the native shells only

Release #16, Capacitor apps (K3).

### Why

The Android and iOS shells are web views with their own origin:
`https://localhost` and `capacitor://localhost`. They call
`https://chat.phufamily.com/api/v1/*`, so for the first time since D-98 a
browser-like client is cross-origin to the API.

### Allow-list of exactly two origins

- The list is those two origins, no wildcard, no pattern. A request from any
  other origin gets no `Access-Control-Allow-Origin`, so a browser refuses to
  let the page read the response.
- The web app needs no entry: it is same-origin behind CloudFront.
- It is set on the HTTP API (`cors_configuration`), so API Gateway answers the
  preflight itself. The preflight never reaches a Lambda, so the origin-verify
  check (D-99, which runs in the handler) is not involved and not weakened.
- CloudFront `/api/v1/*` needed no change: it allows OPTIONS, uses
  CachingDisabled, and its AllViewerExceptHostHeader origin request policy
  already forwards `Origin` and `Access-Control-Request-*`.
- Methods GET, POST, PUT, PATCH, DELETE, OPTIONS; headers authorization,
  content-type, x-requested-with; preflight cached 600 s.

### No credentials

- Auth is a bearer token in `Authorization` (Supabase JWT), never a cookie, so
  `allow_credentials = false`. Ambient credentials are never sent cross-origin,
  and the allow-list cannot be combined with cookies by accident.

### What changes relative to D-96 and D-98

- D-98's "no CORS needed" now holds for the web app only. D-22 (CORS for the
  packaged app) is back in force, scoped to the two native origins.
- D-96 (the API URL is a build-time variable) is unchanged: the native builds
  bake in `https://chat.phufamily.com`.
- CORS is not access control; it only stops other pages from reading
  responses. Authorisation is still the token (D-99, D-43).

### WebSocket

The realtime API does not inspect `Origin`: no server code reads it, and
API Gateway WebSocket does not enforce it. The `$connect` route authenticates
by token, so there is nothing to allow-list.

**Amendment (2026-10-19, at apply).** API Gateway HTTP API rejects `capacitor://localhost` ("Invalid format for origin"); it accepts only http(s) origins. The allow-list is therefore **`https://localhost` only** (Android Capacitor, `androidScheme: 'https'`). iOS does not use Capacitor in this project (release #16: iOS is the native Swift app, which sends no `Origin` and needs no CORS). If a Capacitor iOS shell is ever added, it must use `CapacitorHttp` (native HTTP, outside CORS) rather than a custom-scheme origin. **Amendment (2026-11-19, iOS).** A Capacitor iOS shell now exists (`clients/mobile/ios`, Swift Package Manager) alongside the native-Swift plan, and it follows the rule above: `iosScheme` cannot be `https` (WKWebView refuses a handler for a scheme it already handles), so the origin stays `capacitor://localhost` and the shell enables `CapacitorHttp` (native `fetch`/`XMLHttpRequest`, no `Origin`, outside CORS). `capacitor.config.ts` turns it on only when the CLI is invoked for `ios`, leaving Android's generated config unchanged. Untested on a device: it needs Xcode (`clients/mobile/README.md` § iOS). Separately, an installable PWA (manifest, `apple-touch-icon`, no service worker) lets iPhone users "Add to Home Screen" from Safari today.

---

## 28. D-128 — Supply chain: no dependency runs code unless allow-listed

*(2026-10-27)*

### Why

A poisoned npm release runs its `postinstall` on every machine and CI runner that installs it,
before any test or review. pnpm 9 ran every package's lifecycle scripts.

### Decision

- pnpm 10, pinned with its hash. Build scripts run only for `onlyBuiltDependencies` (today:
  `esbuild`); `strictDepBuilds` makes a new one fail install until reviewed.
- `minimumReleaseAge` one day; `--frozen-lockfile` everywhere; `pnpm exec`, never `npx`.
- `pnpm audit` (prod, high+critical), gitleaks over all history, and a file guard against
  webshells, stray executables, `eval`/`new Function` in bundles and extra files in Lambda zips.
- Dependabot weekly; GitHub Actions pinned to commit SHAs.

All free. Details, and how to add a dependency with a build script or take an urgent patch:
[`docs/design/supply-chain.md`](design/supply-chain.md).

## 29. D-129 — A database per service, starting with analytics (Neon)

*(2026-10-29. **Amended by D-184 (2026-11-20, §58): notification and ai moved the same way, so four services have a Neon project and only identity shares the Supabase database. "Starting with analytics" and the lists below describe the first two.**)*

### Why

One Supabase database held every schema, and every function connected as the same user. "A
service writes only its own schema" (D-06) was a convention nothing enforced, and the cross-schema
reads it allowed made all six services one architecture quantum (Richards & Ford, ch. 7): a
change to `chat.conversations` could break `analytics` with no contract between them.

### Decision

- Each service that leaves Supabase gets its **own Neon project** (free plan, Singapore, 0.25 CU,
  scale-to-zero **only while nothing polls it** — a one-minute relay poll defeated that, D-145)
  — `terraform/live/dev/neon.tf`. Its functions' `DATABASE_URL` points there; the
  pooled endpoint matches `platform/src/postgres/client.ts` unchanged (`prepare: false`).
- A service that has moved **reads no other service's tables**. What it needs from another
  service it keeps a **copy** of, fed by that service's events (D-130). `analytics` keeps
  `analytics.users` and `analytics.conversations`.
- Its schema lives in `services/<svc>/db/migrations/` (`scripts/service-migrate.sh`). Until a
  service is cut over its migrations are written twice and `make neon-schema-diff` proves the two
  agree.
- **analytics and chat are cut over.** chat keeps `chat.users` and `chat.blocks` (identity's
  ProfileChanged, AdminChanged, BlockChanged, consumed by chat's own SQS consumer). **identity
  stays on Supabase** — Supabase Auth creates its profiles. *(D-184: notification and ai are cut over
  too; they needed no copy, because they read nothing another service owns.)*
- A service that consumed another's tables now consumes its **events**: chat's publisher adds to
  `MessageSent` the message as the API shows it and the current `memberIds`, and to the reaction
  events the message's `reactions` (`adapters/outbound/events/event-enricher.ts`). `realtime` fans
  out and `notification` addresses from those, reading no `chat.*` table.

### Cost of it

- A copy is **eventually consistent**: a new name, a granted admin or a block reaches analytics
  and chat within about a minute (one relay run; for what chat itself publishes, seconds after the
  write — D-145). A block takes effect in chat that long after it is made — accepted: before, it
  was immediate.
- Events are bigger: a `MessageSent` carries the message and the member list. Well inside SNS's
  256 KB at this scale; a group of thousands would need the list replaced by a lookup.
- Local development runs one Postgres per moved service (`docker-compose.yml`) next to Supabase: `neon-chat` 54432, `neon-analytics` 54433, `neon-notification` 54434, `neon-ai` 54435, and one PgBouncer on 54439.
- Neon free gives 100 CU-hours a month per project; exhausting it suspends that database until
  the month ends. Not pinged by keepalive for that reason.

## 30. D-130 — Events that carry state go through a transactional outbox

*(2026-10-29)*

### Why

A copy (D-129) is only as good as the events that feed it. chat publishes inline after its
commit, best-effort: a failed publish loses the event, and for a rollup that is one miscount, but
for a copy it is a row that stays wrong forever. And identity published nothing — a profile is
created by Supabase Auth's own transaction, where no service code runs.

### Decision

- Each publishing service has `<schema>.outbox`. A **trigger** writes the event in the same
  transaction as the change, so no code path — including sign-up — can change a row and skip the
  event.
- A Lambda per service (`entrypoints/outbox`) drains it to the SNS topic with
  `platform/src/postgres/outbox.ts`. At-least-once. Scheduled `rate(1 minute)` here; chat's was
  made hourly plus invoke-on-write by D-145.
- Events carried this way are **full snapshots** (`ProfileChanged`, `AdminChanged`,
  `ConversationChanged`), applied **newest-wins by `occurredAt`** — a duplicate or a reordering
  changes nothing, so consumers need no `processed_events` claim for them.
- `MessageSent` and the reaction events stay inline for now; moving them onto the outbox is part of
  chat's cut-over.

## 31. D-141 — Dev is the only environment

*(2026-10-30)*

### Why

A second environment doubles every recurring line in the bill (Neon projects, Cognito, CloudFront,
alarms) for a course project with no users outside the team. `terraform/live/prod` was never
written, so the prod workflow could not have run anyway.

### Decision

- `deploy-prod.yml`, `create-release.yml` and the `PROD_ENVIRONMENT` variable are removed. Dev is
  what the demo, the load tests and the vision's stages run against.
- The prod fence in the IAM policies (`/ott-chat/prod/*`, `ott-*-prod`) stays: it costs nothing
  and protects the name if an environment is ever added.
- Bringing prod back: `terraform/live/prod`, then restore the two workflows from git history.

## 32. D-142 — AI provider seam, cost guardrails, kill switch, and privacy notice

*(2026-11-05 — E02 · AI provider + cost guardrails, #62)*

### Why

The original ticket planned D-127 for cost guardrails, but D-127 was previously assigned to CORS
for native shells (tauri/capacitor). D-131 through D-140 were assigned to system vision stages,
and D-141 to dev-only environment. D-142 is assigned to AI provider guardrails.

Integrating external AI APIs (OpenAI) introduces committed spend risks against NFR-16 ($0/month target)
and privacy obligations:
1. Upstream AI billing can spike rapidly if messages trigger unconstrained LLM calls.
2. Provider outages or rate limits can stall Lambdas unless retry waits are capped.
3. User privacy requires explicit opt-in consent for generative processing of personal messages.
4. AGENTS.md Rule 10 strictly forbids media from passing through Lambda, meaning audio transcription
   cannot pass multipart audio directly through the API gateway.

### Decision

1. **AI Gateway (`services/ai`) owns spend and consent, not content.**
   - Chat owns embeddings, transcripts, and message vectors.
   - Moderation owns moderation audit decisions.
   - AI service maintains only `ai.usage_ledger`, `ai.usage_daily`, `ai.consent`, and `ai.result_cache`.
   - `ai.result_cache` stores only SHA-256 prompt hashes and classification JSON — never raw prompt or message text.
2. **Atomic Reservation with TTL Reaping.**
   - Before executing an LLM call, `checkAndReserve` estimates worst-case cost and atomically reserves quota.
   - If user daily cap ($0.05 / 50,000 micro-USD) or global budget ($2.00 / 2,000,000 micro-USD/day) is exceeded,
     returns `429 RATE_LIMITED` with `Retry-After`.
   - Reservations expire after 60 seconds; crashed Lambdas do not permanently lock user quotas or deadlock retries.
3. **Fail-Closed Kill Switch & Credentials via SSM Parameter Store.**
   - Reads `/ott-chat/{env}/ai-kill-switch-global` and `/ott-chat/{env}/ai-kill-switch-{feature}`.
   - Stores the provider API key in `/ott-chat/{env}/ai-provider-openai-api-key` or `/ott-chat/{env}/ai-provider-google-api-key` (`SecureString`, provisioned via `scripts/put-secrets.sh`), selected at cold start via `AI_PROVIDER` (`openai` | `google`, default `openai`).
   - Models are configuration too: `AI_TEXT_MODEL`, `AI_MODERATION_MODEL`, `AI_EMBEDDING_MODEL` (set from `local.ai_models` in `terraform/live/dev/services.tf`), each a key of the model catalog; unset keeps the provider default. The catalog carries the price the guardrails reserve and settle, so a model it does not list, of another provider or of the wrong capability fails the cold start instead of running unpriced. Added 2026-11-17.
   - 30-second in-memory cache to prevent SSM rate limits and latency spikes.
   - Fail-closed: missing or erroring credentials safely shut down AI features with `503 UNAVAILABLE`.
   - Google Gemini adapter imports `@google/genai/web` (pure `fetch`, avoiding `google-auth-library`/`child_process` flagged by `guard-files.sh`), with SDK `retryOptions: { attempts: 1 }` so bounded retries stay within Lambda timeout.
4. **Error Taxonomy & Secret Redaction.**
   - Upstream 429 with `insufficient_quota` is mapped to `503 UNAVAILABLE` (not 429 caller quota).
   - Retry ceiling `maxRetryWaitMs` (1,500ms sync) prevents Lambda timeouts on upstream `Retry-After: 60s`.
   - Two-pass secret redactor strips API keys, Bearer tokens, and secrets from all error messages and logs.
5. **Transcription Deferred.**
   - Transcription port stand-in created, but execution through Lambda is deferred in Phase 0 to preserve Rule 10.
6. **Provider per Feature & Model Selection.**
   | Feature | Provider | Default Model | Pricing (micro-USD) | Consent Required |
   | --- | --- | --- | --- | --- |
   | `moderation` | OpenAI / Google | `omni-moderation-latest` / `gemini-3.8-flash` | $0.00 (free) | No |
   | `smart_reply` | OpenAI / Google | `gpt-4o-mini` / `gemini-3.8-flash` | $0.15/$0.60 or $1.50/$7.50 per 1M ¹ | Yes |
   | `summarize` | OpenAI / Google | `gpt-4o-mini` / `gemini-3.8-flash` | $0.15/$0.60 or $1.50/$7.50 per 1M ¹ | Yes |
   | `translate` | OpenAI / Google | `gpt-4o-mini` / `gemini-3.8-flash` | $0.15/$0.60 or $1.50/$7.50 per 1M ¹ | Yes |
   | `embedding` | OpenAI / Google | `text-embedding-3-small` / `gemini-embedding-001` (768 dims) | $0.02/1M or $0.15/1M tokens | Yes |
   | `transcription` | OpenAI / Google | `whisper-1` / `gemini-3.8-flash` | $0.006/min (deferred) | Yes |

   ¹ Gemini 3.8 Flash is $0.75/$3.75 until 2026-12-31; the ledger uses the 2027 price. Text calls run at thinking level LOW with 1024 tokens of headroom on top of the answer budget, reserved in the worst-case estimate and settled as output (Google bills thinking as output). Changed 2026-11-17: `gemini-2.5-flash` and `text-embedding-004` answer 404 to keys created after their retirement.
7. **Privacy Stance: Data Sent vs Data Never Sent.**
   - **Data Sent:** Plain text of the user-selected prompt/message for the specific feature request only.
   - **Data Never Sent:** User credentials, session tokens, JWTs, emails, profile information, contacts, or unselected background messages.
8. **Privacy Notice Text & Client Placement.**
   - Notice version: `2026-11-15` (`CURRENT_PRIVACY_NOTICE_VERSION`, updated from `2026-11-10` to include Google Gemini alongside OpenAI).
   - Copy (EN): *"To use AI features (message translation, conversation summary, smart reply, audio transcription, message search), selected text or audio is processed by a third-party AI provider (OpenAI or Google Gemini, outside the Singapore region) under our strict data privacy policy. Your credentials, personal profile, contacts, and unselected messages are never sent to external AI providers."*
   - Copy (VI): *"Để sử dụng các tính năng AI (dịch tin nhắn, tóm tắt cuộc trò chuyện, trả lời thông minh, chuyển giọng nói thành văn bản, tìm kiếm tin nhắn), nội dung được bạn chọn sẽ được xử lý bởi nhà cung cấp AI bên thứ ba (OpenAI hoặc Google Gemini, bên ngoài khu vực Singapore) theo chính sách bảo mật dữ liệu nghiêm ngặt. Thông tin xác thực, hồ sơ cá nhân, danh bạ và các tin nhắn không được chọn sẽ không bao giờ được gửi tới các nhà cung cấp AI bên thứ ba."*
   - Client Placement:
     - Web (`clients/web`): Modal prompt triggered before the first invocation of smart reply, summary, translation, or vector search.
     - Mobile (`clients/mobile`): Native dialog sheet on first attempt to enable or use generative AI actions.
     - macOS (`clients/macos`): Consent sheet shown before first inline suggestion or thread summarization.

---

## 33. D-143 — On-demand message translation and conversation summary

*(2026-11-10 — E18 · Summarize & translate on demand, #78)*

### Why

Users in 1-to-1 or group conversations frequently need inline message translation (Vietnamese ↔ English)
and thread summaries (e.g. catch up on unread messages or recent group activity).
However, direct implementation in client-to-AI or chat-to-OpenAI faces four architectural and security hazards:
1. **Database ownership & authorization (D-129, Rule 12):** `chat` owns message rows and group memberships on Neon DB;
   `ai` runs against Supabase DB and must never read `chat`'s database or evaluate membership rules.
2. **PII and Data Minimization:** Sending member IDs, actual user names, or full message metadata to external AI
   providers leaks user identities.
3. **Prompt Injection & Unsafe Data:** Group chats contain untrusted, adversarial text that could alter LLM instructions.
4. **Latency & Cost Waste:** Unnecessary LLM calls for text already in the target language or previously translated/summarized.

### Decision

1. **Route Ownership and Boundary Seam:**
   - User-facing endpoints `POST /api/v1/ai/translate` and `POST /api/v1/ai/summarize` are handled by **`services/chat`**.
   - `services/chat` authenticates the caller, verifies membership in the conversation, confirms `seq > joinedAtSeq`
     (rejecting non-members and pre-join access with 403 Forbidden per FR-2.3/FR-4.3), and filters out soft-deleted,
     retracted, system, and attachment messages.
   - `services/chat` then invokes `POST /api/v1/ai/generate` on `services/ai` via CloudFront with `x-ott-service-token`.
   - `services/ai` handles status, consent, and generation (`ANY /api/v1/ai/{proxy+}`). On API Gateway v2, the exact routes
     for `/ai/translate` and `/ai/summarize` override the `{proxy+}` greedy route without conflict.

2. **Speaker Anonymization & Prompt Enclosure:**
   - For summaries, member UUIDs are mapped deterministically to `Speaker 1`, `Speaker 2`, ... in order of first appearance.
     This strips PII before data leaves the chat boundary, while ensuring identical segments generate identical prompts
     and share the SHA-256 result cache across all conversation members.
   - User messages are enclosed within XML delimiter tags (`<message>`, `<chat_transcript>`) accompanied by strict system
     instructions that the enclosed content is untrusted data and must not be interpreted as system directives.

3. **Cache-Before-Cap Semantics:**
   - In `services/ai`, the SHA-256 prompt result cache (TTL 24 hours) is evaluated before atomic quota reservation.
   - A cache hit returns `{ text, cached: true }` at $0 cost and zero quota deduction.
   - A cache miss proceeds to atomic user daily cap ($0.05) and system daily budget ($2.00) checks; exceeding either
     returns `429 RATE_LIMITED` with `detail: { retryAfterSec, resetAt, scope }`.

4. **Safe Language Short-Circuit:**
   - A pure domain function `isLikelyTargetLanguage(text, targetLang)` detects when translation can be safely skipped:
     - For target `vi`: requires distinctive Vietnamese diacritics (`ă, â, đ, ê, ô, ơ, ư` or tonal marks).
     - For target `en`: requires a clear density of common English function words without unaccented Vietnamese keywords.
   - When detected with high confidence, returns `{ text, cached: false, skipped: true }` immediately with zero provider calls.

5. **Client State Lifecycle (D-119):**
   - AI translation and summary results are stored strictly in memory (`aiResultsStore`) on the client and are never
     persisted to IndexedDB.
   - `aiResultsStore.reset()` is registered in `resetClientState.ts` so logging out or switching accounts purges all AI results.
6. **Scope (#78 / PR #179):**
   - Covers backend (`services/chat`, `services/ai`, Terraform, CI, smoke checks) and `clients/web` only;
     the `clients/macos` consent sheet and AI translate/summarize UI noted in `D-142 §8` are deferred to a separate ticket.

## 34. D-145 — chat's outbox relay runs after a write, not on a one-minute poll

*(2026-11-18)*

### Why

D-129 gave chat its own Neon project and called it scale-to-zero. It was not: D-130's relay read
`chat.outbox` every minute, Neon suspends compute only after 5 idle minutes, so the poll kept it
awake around the clock. The Free plan's 100 CU-hours a month lasted 17 days (Nov 2026), after which
the database is suspended until the month turns. Identity's relay polls Supabase, which is not
metered by compute, so it is unaffected. The poll was already cut to hourly in
`terraform/live/dev/outbox.tf`; that alone would delay every event chat publishes by up to an hour.

### Decision

- **The outbox stays the source of truth** and delivery stays at-least-once. Nothing about what is
  written, where, or by what (the `conversations_outbox` trigger, same transaction) changes.
- After a use case **has committed** a change that fired that trigger — `createGroup`,
  `renameGroup`, `changeGroupAvatar`, `transferOwnership`, and `openDirectConversation` when it
  creates the conversation — it **wakes** the relay: an asynchronous (`InvocationType: Event`)
  invoke of the chat outbox Lambda's `live` alias. Membership-only changes (add, remove, leave)
  write no outbox row and wake nothing; a message send touches `conversations` only in columns the
  trigger ignores.
- The wake sits behind a port, `OutboxRelayTrigger` (`application/ports.ts`), implemented in
  `adapters/outbound/outbox/relay-trigger.ts` on `@aws-sdk/client-lambda`. It **never throws** and
  never waits beyond a 2 s timeout; the first failure per container is logged, later ones are not.
  It is awaited rather than left running because Lambda freezes the container when the handler
  returns, which can strand an in-flight request. Cost: one Event-invoke round trip (tens of ms) on
  the rare request that writes a conversation.
- **Debounce:** one invoke per second per container, plus one trailing invoke at the end of the
  window for a wake that was skipped (it may have committed after the relay's read). The trailing
  one is best-effort — a frozen container runs it when next thawed.
- **Unset `OUTBOX_RELAY_FUNCTION_NAME`** (`make dev`, tests, the dev server — which runs its own
  relay loop) means nothing is wired and nothing is woken.
- **Overlapping relays are safe.** `relayOutbox` reads with `for update skip locked`, so two runs
  split the backlog and each event is published once; proven by an integration test with two
  connections.
- **The hourly schedule stays**, as the safety net for a lost wake (failed invoke, throttle, a
  container frozen before its trailing invoke) and for events written by anything that is not this
  function.
- Terraform: `lambda:InvokeFunction` on the relay's `live` alias ARN only, added to chat HTTP's
  existing extra policy, and `OUTBOX_RELAY_FUNCTION_NAME` in its environment (`outbox.tf`,
  `services.tf`, `event-bus.tf`). The ws and sqs functions are not granted it: none of them runs a
  command that changes a conversation.

### Cost of it

- Another outbox-writing command added later must remember to wake the relay; if it does not, its
  events are published within the hour, not lost.
- A wake keeps chat's Neon awake no longer than the write that caused it already did.
- Lambda invocations: one per conversation change plus 24 a day.

## 35. D-146 — Sign-in and sign-up are one email-first flow

*(2026-11-18)*

### Why

The sign-in page carried six modes and five paths on its first screen. A new person who entered an email and password was told the pair was wrong; nothing said they needed to sign up. Nielsen Norman Group and the vendors' own guidance favour an identifier-first flow with the code as the main path.

### Decision

Email or Google first, a 6-digit code second, a name for new accounts third. The name step shows only when the verified session came from a code and carries no display name, so the choice never leaks before the code. The password path stays for existing and demo accounts.

### Consequences

- Delivery depends on the hosted project's SMTP: the built-in sender mails only team members, two per hour.
- Wrong and expired codes cannot be told apart (one Supabase error); a 429 is shown as "too many attempts".
- Android Back does not yet return to the email step; steps are not router history.
- `useAuth.signUp` and its form rules are still exported and tested but unwired. *(Wired again by D-155: the password screen's *Create a new account*.)*

## 36. D-148 — Rate limiting: API Gateway at the edge, a per-user counter in each service's Postgres

*(2026-11-18)*

### Why

Any signed-in account could call every endpoint at any speed. Each call is a billed Lambda invocation, a Neon compute wake (D-145 showed what unmetered wakes cost) and, for a message, a fan-out. feature-gaps.md rated "no cost ceiling" the cheapest high-weight gap, and the budget is $0 (NFR-16), so a WAF (~$8-10/month, D-45) is not on the table.

### Decision

**Layer 1 — the edge (`modules/http-api`, `modules/websocket-api`).** The `$default` stage gets `default_route_settings` (50 req/s, burst 100) and `route_settings` for seven exact route keys (`POST …/messages` 20/40, `POST /conversations` 2/5, `POST /friend-requests` and `/contacts` 3/6, the avatar and media upload-URL routes 5/10 and 10/20). The chat WebSocket stage gets 50/100. API Gateway throttles **per route key and for every caller together**: it protects the Lambda bill and concurrency from a flood, and nothing else. It cannot tell one user from another, and a flood from one user can cause 429s for all until the bucket refills — which is why layer 2 exists and why the edge numbers are well above what the team uses.

Per-method throttling needs per-method route keys, so `services.tf` now lists those seven keys beside the "nouns, never routes" ones. The more specific key wins over `ANY /conversations/{proxy+}` and targets the same function; `routes.ts` is still the one definition of what a request means. `modules/http-api` refuses a throttle for a key no service declared (`routed_keys`, a precondition), so the numbers cannot drift from the routes.

**Layer 2 — per user, in the use case.** `@ott/kernel` holds the pure part (`RateRule`, `RateLimiter`, `RateCounter`, `createRateLimiter`, `resolveRateRules`): application may import kernel but never `@ott/platform` (rule 17), so the port lives where the use case can see it. `@ott/platform/postgres` holds the counter (`createRateCounter`, `createPostgresRateLimiter`). Each service that limits owns a `rate_counters` table in its own schema (rule 6): `chat.rate_counters`, `identity.rate_counters`; the same platform code serves both.

- **Fixed window**, aligned to the epoch: `insert … on conflict (counter_key, window_start) do update set hits = hits + 1 returning hits` — one statement, atomic under concurrency (proved with 25 parallel calls). Allowed while `hits <= limit`; refused after, with `retryAfterSec` = seconds to the window's end. Known weakness: up to 2 x limit across a window edge. Accepted — these are spam brakes, not contracts, and a token bucket would need a read-modify-write or stored fractional state for no gain at these numbers.
- **Pruning is piggy-backed**: the first hit of a new window deletes up to 200 expired rows (indexed on `expires_at`). No schedule, no TTL attribute, no cron. This is a **hard delete**, a declared exception to "every record is soft-deleted" (NFR-10) on the same footing as the outbox's pruning of published rows (D-130): a counter records nobody's words, has no history worth keeping, and soft-deleting it would grow the table forever. The column `deleted_at` exists because every table has one; nothing sets it.
- **The limiter is the first thing a use case does**, before any read, so a refused request costs one counter write and not a membership and conversation lookup on top.
- **Fails open.** A counter that cannot be reached lets the action through and writes one line to stderr per container. A limiter that turns its own database outage into a chat outage has traded a spam control for a worse problem, and layer 1 still stands. An unknown rule name also allows.
- **Rules** (per user): `chat.send` 300/min (forward spends the same budget), `chat.react` 300/min, `chat.createGroup` 60/h, `chat.search` 120/min, `identity.friendRequest` 60/h, `identity.search` 120/min. A person sends well under 1 message/s; 5/s is a script. The QA suite sends up to 130 messages in a burst from one account and creates fresh accounts per spec, so none of it comes near a limit.
- **Configuration, not literals.** The numbers are in `terraform/config/limits`, handed to chat and identity as `RATE_LIMITS` (JSON) and merged over the defaults compiled into `rate-rules.ts` for `make dev` and tests. A unit test fails when the two copies disagree. A malformed override is ignored rule by rule. Changing a limit is one edit, `terraform apply`, and a deploy of the function that reads it.
- **WebSocket**: `chat.wsFrame` 30 frames per 10 s per connection, counted **in the container** (`createMemoryRateCounter`) — a network call per typing frame would cost more than the flood it stops. Excess frames are dropped exactly like malformed ones, with no error channel. Per container, so a connection spread over several containers is guarded loosely; accepted. `$connect` is covered by the edge only.

**Why Postgres and not DynamoDB (D-44 said DynamoDB with TTL).**

| | DynamoDB + TTL | Postgres, the service's own schema |
|---|---|---|
| New resources | a table, IAM for chat **and** identity (identity has none today), LocalStack provisioning, dev-server wiring | none: one migration per service |
| Atomic increment | `UpdateItem ADD` | one upsert |
| Pruning | TTL attribute, free, eventually (up to 48 h) | piggy-backed delete, immediate |
| Cost | on-demand, ~$0.7 per million writes in ap-southeast-1 — not $0, and not covered by an always-free allowance | $0: one write on a connection the request already holds |
| Latency | a second network client per request | same connection, same region |
| Refused flood | never touches Neon | wakes Neon — but the edge throttle caps the rate of that, and every allowed request wakes it anyway |
| Tables | one, shared | one per service (rule 6) — a copy, not a problem |

The DynamoDB point that mattered — a refused request not waking Neon (D-145) — is bounded by layer 1 and by the fact that a user over the limit is, by definition, one whose requests would have woken it anyway. D-44 was written before D-129 gave chat and identity databases of their own; with those, the counter sits next to the data, on the same pooled connection, and needs nothing new. The cost of this choice is two migrations to keep in step (two tables, one shape) and a counter that shares the database's availability — hence fail-open.

**The 429 contract.** `errorResponse` already mapped `RATE_LIMITED` to 429, `Retry-After` and the ordinary envelope for the AI quotas (D-142); the limiter reuses it, so there is one 429 shape across the API (`RateLimitedErrorBody`, `services/chat/contract/api/message.ts`). API Gateway's own 429 is `{ "message": "Too Many Requests" }` with no header; the client treats it as "slow down" with a default wait. There is no OpenAPI or generated pipeline (D-68), so the contract is that hand-written type.

**The client.** `toApiError` lifts `Retry-After` into `detail.retryAfterSec` when the body does not carry it. On a 429 to a send, `sendRespectingRateLimit` holds the message **inside the send queue's lane** — so later messages cannot overtake it and take lower `seq`s (FR-3.3) — marks it `retrying` ("Retrying…"), raises "Too many requests, slow down" (en and vi, one key), waits `Retry-After` (1 s to 60 s; 2, 4, 8 s backoff when none is given), and resends the same `clientMsgId` (FR-3.8: one row). After 5 tries it becomes an ordinary failed send with tap-to-retry. The text is never dropped. Other 429s (reactions, search, group creation) surface as the ordinary failure of that action.

### Consequences

- Two migrations (`chat_rate_counters`, `identity_rate_counters`) and seven routes: `terraform plan` shows 7 routes added, 2 stages and 3 functions changed in place (environment), nothing destroyed.
- API Gateway throttling was not exercised against the real service from here; its behaviour (per-route bucket, 429 body, burst semantics) is as AWS documents it, not proved by this ticket. Prove it live with a loop of `curl` against a throttled route after `terraform apply`: past the burst, expect 429 `{"message":"Too Many Requests"}` with no Lambda invocation in the metrics.
- Auth endpoints (sign-in, OTP) are throttled by Supabase, not by us — not covered here (out of scope on #66).
- Not done: flagged-user multipliers (#70), WAF and IP reputation (#84, D-45), a CloudWatch alarm on 4xx — an alarm with no notification target is a console decoration, and the repo has no SNS topic for alarms yet.
- A refused request still counts: hammering past the limit keeps a user refused for the rest of the window, which is the intent.
## 37. D-149 — Edit a message you sent, and @mention members of a group

*(2026-11-18)*

Epic E16 (#76) lists edit, forward, mention, pin and polls as the gaps between this system and a
Zalo-class messenger. Forward and pin shipped as D-144. This decision takes the other two that change
the shape of a message: **editing**, which makes content mutable, and **mentions**, which are a
notification-routing rule rather than a rendering one.

### Why

1. **Edit makes four assumptions false at once.** `seq` identified immutable content; a client that
   cached a message never refetched it; the analytics roll-up counted each `MessageSent` once; and a
   reply or a pin showed text that could no longer change. Each needed an answer, and a shared answer
   ("just publish `MessageSent` again") is wrong for two of the three consumers.
2. **A mention is not text.** Parsing `@name` out of the body at read time breaks as soon as someone
   renames, two members share a name, or the body contains `@name` the sender did not mean as a
   mention. The sender's pick is the fact; the text is how it was typed.
3. **The mention marker is not state.** A flag per member that is set on send and cleared on read has
   to be reset by every path that moves a read mark; the unread messages already say it.

### Decision

**Edit (FR-5.12)**

- `PATCH /conversations/:id/messages/:messageId/body` `{ body, mentions? }`. Its own path: the existing
  `PATCH …/messages/:messageId` is retraction, and one route that sniffs its body to tell two verbs
  apart is how an edit gets read as a retraction.
- **The sender only** — not the group owner (the stance FR-5.6 takes); **`text` only**; **live and not
  retracted** (the store's WHERE makes an edit that races a retraction lose); **within 15 minutes of
  sending**, not of the last edit, or a message could be rewritten indefinitely one small change at a
  time. The window is configuration: `CHAT_EDIT_WINDOW_MINUTES`, falling back to the contract's
  `EDIT_WINDOW_MS`; a malformed value falls back rather than disabling or freeing editing. The client
  hides the action by the contract constant and is told by the server if the two ever differ.
- **The new text goes through the D-116 tier-1 policy**, or an edit is a way round it.
- **Saving identical text is a no-op** — no `edited_at`, no event — so "(edited)" always means the
  words changed. Editing to nothing is refused: that is what retracting is for.
- **No version history.** The previous text is not kept. Messenger shows prior versions on some
  builds; this system has no use for them and keeping them would put retracted-by-edit text in a table
  nobody reads.
- **The event is `MessageEdited`, not `MessageSent`.** `realtime` announces the same `message` frame a
  send produces (the client's `merge` replaces by id); `analytics` and `notification` ignore the type,
  which both already do for any unknown type — so no Terraform change and no deploy ordering among the
  consumers. `analytics.recordChatEvent` ignores it explicitly as well.
- **Offline clients converge through `/sync`.** The `bump_message_changed_seq` trigger now also fires on
  `edited_at` and `mentions`, so even an edit that re-saves the same text with different mentions moves
  the cursor.
- **Replies and pins reflect an edit; forwards do not.** A reply's quote is resolved at read time from
  the original (`replyPreviewOf`), and a pin is a pointer, so both read the edited text; the client
  prefers the loaded original over the reply's snapshot. A **forward is a snapshot**: the copy is a
  new message with its own life (the rule D-144 and the issue give for a retracted original), so
  editing the original afterwards does not rewrite it. Forwarding an edited message copies its current
  text, as a fresh message — no `edited_at`, no mentions.

**Mentions (FR-5.13)**

- `chat.messages.mentions jsonb` — `[{ userId, start, length }]`, UTF-16 ranges into `body`, in the
  shape the client's picker produced. The server validates, never derives: **group only, `text` only, at
  most 20, each range on an `@` inside the body and not overlapping, each person a live member (read
  from chat's own table, AGENTS rule 12) and not the sender.** An edit replaces the list whole.
- The composer opens a member picker on `@` that starts a word (so `me@x.com` does not). It is a
  listbox the text box drives and never leaves: ↑ ↓ Enter Tab Escape, `aria-controls` and
  `aria-activedescendant` on the text box, and a spoken result count. The ranges are computed from the
  *final trimmed text* at send, from the people picked, so typing before a name or deleting it cannot
  leave a mention naming words that are not there.
- The bubble highlights each stored range as a wash plus heavier weight (two token pairs, contrast
  tested in both themes), with a ring on a mention of the reader. A name that merely appears in the text
  is not highlighted.

**Notification (FR-8.4)**

- `MessageSent` gains `mentionedUserIds`. `notification` writes a **`mention`** row for a named
  recipient **instead of** the `message` row, never both: one per recipient per message.
- The conversation list shows an **'@' badge** from `ConversationDto.hasUnreadMention`, derived in the
  list statement from the unread messages that name the caller (the same "unread" as the count). Reading
  clears it with nothing to reset. It is drawn in the loud style on a muted conversation too: being
  named is the one thing mute should not hide. (Server-side suppression of notifications for muted
  conversations is still not done, D-144 — so a mention is not an exception to anything yet; the badge
  is what makes it one when that lands.)

**Contract.** The new fields are hand-written in `contract/api/` and `contract/events/` and imported by
the client (D-68, AGENTS rule 14). This repository has no OpenAPI document and no code generation to
run, so there is none to update; the route table test and the type checker are what carry the change.

### Consequences

- The migration must reach the database before the chat code that writes the columns (as for every
  additive migration here). The other consumers tolerate the new event type, so they may deploy in any order.
- An edit that adds a mention does not notify that person: notifications are written when a message is
  *sent*. The list badge does appear (it is derived), so they see it when they next look.
- `chat.conversations.last_message_preview` is a denormalised column no read uses (the list reads the
  newest message itself), so an edit does not touch it; if a reader is ever added it must handle edits.
- Local development has no bus (no `EVENTS_TOPIC_ARN`), so the live push is proven by unit tests of the
  consumer and by `/sync`, not by a second browser on `make dev`.
- The mention picker offers the members the open thread already loaded; a group opened and typed into
  before that list arrives offers nobody until it does. The picks behind a half-written draft are not
  persisted, so a mention in a draft restored after a reload is plain text.
- No `@all`, no mention of a person who left, no mention in a direct conversation.

## 38. D-147 — Account deletion is a saga: identity emits `AccountDeleted`, four services erase their own data, the sign-in goes last

*(2026-11-18)*

### Why

D-126 deferred deletion because the sweep crosses services and "a service writes only its own schema" (rule 6) — and, since D-129, only its own *database*. There is no transaction to wrap `identity`, `chat`, `analytics`, `notification` and the media bucket in, so the deletion has to be a **saga**: a sequence of local steps, each idempotent, each by the service that owns the data, coordinated by events. The table `identity.account_deletions` has existed since the baseline with nothing writing it.

### Decision

1. **Identity starts it, in one transaction** (`AccountDeletionRepository.request`): the profile is soft-deleted and anonymised (name "Deleted user", email `deleted-<id>@deleted.invalid`, no avatar), the person's contacts, friend requests and blocks are soft-deleted in both directions, `auth.users.banned_until` is set (sign-in and token refresh stop, as D-126's lock does), the saga row is inserted, and **`AccountDeleted` is written to `identity.outbox`** (D-130) — so an account is never marked deleted without the event that makes the rest follow. An admin's request writes `identity.admin_audit` (`delete`) in the same transaction.
2. **Four consumers, one step each**, from the queues they already have (every consumer receives every event): `chat`, `analytics`, `notification`, `media`. The last is new — `services/media`, a consumer with no database and no route (the architecture document has listed a `media` service since the first draft; nothing was built under it). Each erases its own data **idempotently** and publishes `AccountDeletionStepReported` (`done`). Reporting is part of the unit of work: if it fails the record fails and SQS redelivers, so the erasure and the report run again. Idempotency is natural (every step finds nothing the second time), so no `processed_events` claim is used — a claim taken before the work would strand a half-done step on a crash (rule 9's key matters where a claim is used; here none is needed, as for D-130's snapshots).
3. **Identity records the reports** (a new `identity` SQS consumer) under a row lock, and when the fourth step is `done` **removes the sign-in** (`delete from auth.users`) and marks the saga `completed`. Last, on purpose: a failure before it leaves an account that cannot sign in (it is banned) but is not yet gone, never the reverse.
4. **What each service does**

   | Step | Erases or anonymises |
   |---|---|
   | identity (in the request) | profile soft-deleted + anonymised; contacts, friend requests, blocks ended both ways; sign-in banned, then removed last |
   | chat | groups they own pass to the longest-standing member (an `owner_transferred` line), or close when nobody else is in them; they leave every other group (a `member_left` line) and every direct conversation (memberships soft-deleted); **messages stay**, under "Deleted user", except those carrying a file, which are retracted (`retracted_reason = account_deleted`); their reactions are removed; chat's copy of them becomes "Deleted user" with no picture; blocks involving them end; their open WebSocket connections (DynamoDB) are forgotten |
   | analytics | its copy of the user becomes "Deleted user", soft-deleted, no email; their per-user activity rows are **pseudonymised** — re-keyed to one fresh random id that names nobody — so every total, day and distinct-people count stays true |
   | notification | notifications addressed to them soft-deleted (those about them, in other people's inboxes, stay) |
   | media | every object under `uploads/<id>/` and `avatars/users/<id>/` deleted; a group's avatar belongs to the group and stays |

5. **The group rule** (FR-2.5): the owner who deletes their account does not block it and does not take the group with them. Ownership passes to whoever has been a member longest (`joined_at`, ties by id), because an ownerless group is the only state FR-2.5 forbids; a group with nobody else is closed (soft-deleted). The issue proposed a `blocked_reason` for an impossible transfer — there is none: a transfer is always possible while another member exists.
6. **Messages are kept** as "Deleted user" (the issue's decision): a group's history belongs to the group (GLOSSARY, "Account deletion"), and the name flows through the existing `ProfileChanged` snapshot into chat's and analytics' copies — no reader changes. Files are the exception: an attachment is the person's own upload, so it is retracted and the object deleted rather than left as a broken picture.
7. **Observable.** `account_deletions.steps_done` and the new `steps_failed` (step → reason) are the state; the admin Accounts page shows `pending | in_progress | completed | blocked` and, per service, `pending | done | failed`. A consumer reports `failed` on its **last** delivery attempt (`ApproximateReceiveCount` = the queue's `max_receive_count`, 3) *before* the message reaches the DLQ, so a stuck step is seen by a person, not only by an alarm. An admin who sends the request again for an unfinished saga **re-drives** it: failures are cleared and `AccountDeleted` is sent again; every step is idempotent, so it only does what is missing. A later `done` replaces an earlier `failed`; a `failed` never undoes a `done`.
8. **User flow.** Profile settings → *Delete account* → a dialog naming what is lost and asking for the account email to be re-typed (the server checks it; a wrong one is 400 and writes nothing). `POST /me/deletion` answers 202 and the client signs out. An admin account is refused (409) in both routes (D-125: admins are a psql change). `POST /admin/users/:userId/deletion` is audited; not yourself, not another admin.
9. **No grace period.** The issue proposed 14 days, cancellable by signing in. Not built: the re-typed email is the safeguard, and a pending-then-sweep state needs a scheduler this project does not have. Recorded here so it is a decision and not an omission; a cancel would be a `cancelled` status and a sweep Lambda.

### Cost of it

- **The window.** An access token already issued keeps working for up to an hour (D-126); the deleted profile makes `/me` a 404 at once, and the chat step ends memberships within seconds, but a token can still be presented anywhere that does not read the profile.
- **Eventual consistency.** Between the request and the last step, other people may still see the account's groups and name (the name changes at once, with the `ProfileChanged` the transaction writes). Authorisation does not depend on it (rule 12): membership is chat's own table, soft-deleted by the chat step.
- **Analytics keeps pseudonymised activity.** Not erasure in the strict sense: totals are the product, and re-keying removes the link to a person. Legal retention versus erasure wording is the lead's decision (issue, "Risks").
- **A late event.** A `MessageSent` already in flight can write a row under the account's id after its step ran; a redelivery or an admin retry cleans it. Not prevented.
- **Hosted Supabase.** The last step is `delete from auth.users` through identity's own database connection, as D-126's lock writes `banned_until`. Supabase's Auth admin API (`deleteUser`) is the documented way and also clears its own tables; direct SQL relies on GoTrue's own cascades. Proven against the local stack only.
- **Cost.** Two more queues with DLQs and alarms (`identity`, `media`) and two more Lambdas, scale to zero; nothing always-on. Terraform is `terraform/live/dev/account-deletion.tf` and `event-bus.tf`, written and **not applied**.


---

## 39. D-150 — Statistics round 2: richer per-user figures from what the bus already carries

*(2026-11-18)*

D-124 gave users their own activity and listed what it left out ("my most active groups", reactions by
code) because no per-user table carried it. `MessageSent` has since started carrying the whole message
(`message`, `memberIds`, D-129), so most of what a person would like to see is already on the wire.
This round adds it. The constraint is cost, not capability: the budget is $0 (NFR-16) and Neon Free
bills compute hours, so **no figure may add a write per event beyond what it needs**.

### Why

1. **Every counter that belongs to the sender folds into the upsert the event already does.**
   `daily_user_activity` is written once per message; adding replies, forwards, mentions made, media bytes
   and 24 hour-of-day buckets is more columns in that one statement (only the non-zero ones appear in
   `SET`), not more statements. A new table would have cost a write per message for nothing.
2. **"Received" is not a counter anyone can write cheaply.** A message is *received* by every other
   member; storing it means one write per member per message (a 200-member group: 200 writes per
   message). It is not stored. It is derived at read time: for each day the caller was a member of a
   conversation, the conversation's total (`daily_conversation_activity`, already kept) minus what the
   caller sent there. That needs two things the system lacked — who was in a conversation on which day,
   and what one user sent per conversation — and both are cheap (below).
3. **@mentions received was refused** for the same reason and one more: crediting the mentioned user would
   create a `daily_user_activity` row for someone who sent nothing, and the system-wide DAU figure counts
   rows in that table, so being mentioned would make a person "active". Mentions *made* are kept.
4. **A system message is a group change that happens to be published as `MessageSent`** (D-121). It stays
   out of every message count, but it carries the member list and says who joined or left, so it is no
   longer dropped: it is claimed like any event and feeds membership and churn only.

### Decision

- **`daily_user_activity` gains** `reply_count`, `forward_count`, `mention_count`, `media_bytes` (bigint:
  a day of video passes 2 GB) and `h00`…`h23` (messages sent per UTC hour). Same row, same upsert.
- **`daily_user_conversation_activity (user_id, day, conversation_id)`** — one extra upsert per message,
  in the same transaction; it serves "my top conversations" and the *sent* half of received. This is the
  only extra write per message in the round.
- **`conversation_members (conversation_id, user_id, from_day, to_day)`** — membership as UTC-day
  intervals, kept from `memberIds`. `conversation_member_state` holds a digest of the last member list
  applied, so a message from a conversation whose members did not change costs **one primary-key read and
  no write**; only a real change loads the open rows and writes the difference. Newest-wins by
  `occurredAt` (a late delivery cannot roll the list back); the state row's lock serialises two messages of
  one conversation. An empty or non-uuid list is "unknown", never "everyone left".
- **`daily_membership_churn (day)`** — members joined / left per day, system-wide, from system messages
  (`group_created` counts its founders, `members_added` its `userIds`, `member_removed` and `member_left`
  one each). Written only by system events, which are rare.
- **Read side.** `GET /analytics/me` gains `engagement`, `mediaBytesPerDay`, `hourOfDayUtc`,
  `messagesReceived`, `receivedPerDay`, `topConversations` — additive, and optional on the wire so a client
  built against the contract still reads an older server. New admin route `GET /analytics/membership-churn`
  (gap-filled, admin only, no per-user figure).
- **The hour is UTC**, like the day (the contract's decision 2). The web shifts the 24 buckets to local
  time by the browser's offset rounded to a whole hour and says so on the card.
- **At the SQS boundary** `translate.ts` reduces `message` to a small `MessageFacts` (reply?, forwarded?,
  distinct mentions, media bytes, join/leave counts); the domain never sees `MessageDto`. A `message` of an
  unexpected shape costs the extra figures, never the event (`.catch(undefined)`).
- **Erasure (D-147).** The new columns are on `daily_user_activity`, so they ride its pseudonymisation. The
  two per-user tables are **deleted** for the erased user: they exist only to be shown back to that person
  (which conversations they sent in or belonged to), and no aggregate reads them — conversation totals are in
  a table that never named a user.
- **Replay-safe (FR-6.7).** Every write is inside the `apply` transaction that holds the
  `processed_events` claim; a replay moves nothing (tested against Postgres, including the membership rows).

### Cost of it

- **Day granularity.** A member who joins on day D counts messages from the whole of D; one who leaves on D
  counts through D. A conversation seen for the first time (anything older than the deploy) opens every
  member's interval that day, so — like every figure here — received starts at deploy. No backfill.
- **`memberIds` is "current members at publish time"**, not at send time. A message published after a
  membership change can attribute the change to its own day. Off by a message or a day at a boundary, never
  by a person.
- **Reads walk membership.** Received joins the caller's membership intervals to `daily_conversation_activity`
  (new index `(conversation_id, day)`). Measured only on test data; a user in thousands of conversations with a
  90-day range is the case to watch.
- **Hour buckets start at deploy**: days before it have messages and an empty hour histogram, so the card can
  be empty while the totals are not. The card says so.
- **A half-hour zone is up to 30 minutes off**, and a range across a DST change is an hour off for the other
  side of it (one offset applies to the whole range).
- **One more migration to keep in step with nothing**: analytics' schema lives only in
  `services/analytics/db/migrations` (D-129), so `20261118140000_analytics_stats_round2.sql` is the only
  place; there is no Supabase copy.

## 40. D-152 — An admin reviews what moderation retracted

FR-7.3. The moderation page showed a log and two buttons that did nothing on the server.

### Why this is a decision

D-126 made the log read-only on purpose: reading it needed no new write path. What it left open is the case the log exists to find — a retraction that was wrong. With the buttons local to one browser, nobody could undo it and a second admin could not see the first one's verdict.

### What each button does

| Verdict | Effect on the message | Recorded |
|---|---|---|
| Approve | none — stays retracted | yes |
| Reject · *Removed by mistake* | **restored** | yes |
| Reject · *Needs a second look* / *wrong reason* / *other* | none — stays retracted | yes |
| Undo (withdraw, `pending`) | the message is retracted again if it had been restored | yes |

The reviewer's wording decides it, not the button alone: three of the four rejection reasons question the retraction without saying the words are fine, and restoring on them would publish a message nobody has judged acceptable.

### How

1. **Domain** `moderation-review.ts`: the verdicts, the reasons, `restoresMessage`, and "a rejection owes a reason, nothing else takes one".
2. **Use case** `reviewModeration`: admin-authenticated by the handler (`authenticateAdmin`, D-125); only a moderation retraction (or one a review restored) is reviewable; the same verdict twice answers the first and writes nothing; otherwise it decides the **effect** (`restore`, `retract` again, or `none`).
3. **Repository** `ModerationReviewRepository.record`: the effect on `chat.messages` and the audit row are **one transaction**, through the ordinary message repository bound to it, so a message is never restored without the row that says who restored it.
4. **Sync stays correct for free**: the retraction columns changing is what `bump_message_changed_seq` already watches. A restored message reaches an offline member with its body; `seq` and order are untouched (AGENTS rule 11).
5. **The log lists a restored message** with the retraction as the review snapshotted it and the verdict on it, so the reviewer can see what they overturned and reverse it.

### Alternatives rejected

- **Write `identity.admin_audit`.** The pattern for every other admin action (D-126, D-147), but those actions are identity's own. Chat has its own database (D-129); reaching identity's would be the cross-service coupling D-06 forbids. `chat.moderation_reviews` has the same columns' meaning (actor, action, target, reason) and lives where the data lives.
- **Publish an event for the restore.** `MessageRetracted` does not exist (retraction reaches clients through `/sync`), and `MessageEdited` is the sender's edit, which `analytics` and `notification` deliberately ignore or would miscount.
- **Restore on any rejection.** Rejected above.
- **Keep the review local.** What it was; it could not restore anything and no other admin could see it.

### Cost

- **No live push.** A member with the thread open sees the restored message on the next load or `/sync`, not instantly — the same window a retraction has.
- **A conversation list preview** is computed from `chat.messages` at read time (data-model.md), so it follows a restore; `last_message_preview` is unused for display and is not touched.
- **Precision.** A restored entry's retraction time is kept to the millisecond (the snapshot goes through a JS `Date`); only its position among entries retracted in the same millisecond is affected.
- **Infrastructure.** One more API Gateway route (`ANY /api/v1/admin/moderation/{messageId}/review`) — written in `terraform/live/dev/services.tf`, **not applied**; until it is, the call falls to identity's `/admin/{proxy+}` and answers 404.

---

**Erasure note (D-147).** `chat.moderation_reviews.reviewer_id` is an admin's profile id and is deliberately kept when that admin deletes their account: it is an append-only audit trail, the same stance as `identity.admin_audit` keeping actor ids. The profile it points at reads "Deleted user" after the saga, so the id identifies nobody.

## 41. D-151 — Database backups: a Node `COPY` dump per table to our own versioned S3, once a day

*(D-184, 2026-11-20: notification and ai have Neon projects of their own, so there are five targets, not three. The text below is the first build.)*

*(2026-11-18)*

### Why

Vision failure modes F3 (Supabase: one instance, no failover, no backup on Free), F4 (a Neon project lost
or a bad `DELETE`: the provider restores 6 hours back, in place, ≤ 1 GB) and F10 (a backup nobody ever
restored). All three databases — Supabase (identity, notification, ai, and the two sign-in tables of `auth`),
Neon `chat`, Neon `analytics` — held the only copy of their data, inside the provider's account. D-132 (in
the vision) says the project must own its backups; this is the first slice of it, sized to what is built
today (about 1.7 MB gzipped across the three, 34,000 rows) rather than to Stage 1's hourly cadence.

### Decision

1. **A Node dump, not `pg_dump`.** `tools/backup` (a Lambda, nodejs22, arm64, 1 GB, 15 min) runs
   `COPY "schema"."table" (columns) TO STDOUT` per table, gzips it in memory, and `PutObject`s it. Each
   database is read in **one `repeatable read, read only` transaction**, so the tables of a database are
   consistent with one another (what `pg_dump` does) and the code cannot write to what it dumps.
2. **A manifest per run, written last**: every table's rows, bytes, sha256 and column list, the sequences'
   last values, the server version, the timing. **A run without a manifest is not a backup** — and the
   freshness alarm counts only runs that finished.
3. **Data only; the schema is git.** The restore creates an empty database, applies the owners' migrations
   (`scripts/service-migrate.sh`, forward-only, D-129/D-93), then loads the dumps with triggers off (the outbox
   must not re-fire) and resets sequences. A dump taken at commit X restores with the migrations of X; a
   restore at a later commit is safe for a column added since (`COPY` names its columns).
4. **Layout and retention.** `daily/<db>/<stamp>/…` on every run; the Sunday run (UTC) is also copied
   server-side to `weekly/…`. S3 lifecycle: `daily/` 14 days, `weekly/` 56 days, noncurrent versions 7 days,
   lone delete markers removed. The function can `PutObject` and `GetObject` its own `daily/`, never delete
   or list — expiry is S3's job. The same numbers live in `tools/backup/src/naming.ts` and a unit test fails
   if `terraform/modules/backup/variables.tf` drifts from them.
5. **Schedule and Neon.** One run a day at 19:00 UTC (02:00 Ho Chi Minh), databases one after another, each
   failure isolated from the next, the function failing at the end if any did. Each Neon compute is awake for
   the seconds a dump takes, then suspends after 5 idle minutes: under 2 CU-hours a month of the Free plan's
   100 (D-145). **Never a poll, never hourly, on Neon Free.**
6. **Secrets.** The function is given SSM parameter *names* (`/ott-chat/dev/database-url`, and
   `/ott-chat/dev/neon/{chat,analytics}-database-url-direct`) and reads the values itself, with `ssm:GetParameters`
   on exactly those three and `kms:Decrypt` through SSM only. Nothing secret is in its environment, unlike
   the service functions (rule 4). A connection error is stripped of anything URL-shaped before it is logged.
7. **Alarms** (existing pattern, `alarm_actions` empty until Stage 3 creates the topic, vision F7): per
   database, `BackupSuccess` (an Embedded Metric Format log line, no extra IAM) summed over 26 hourly buckets
   below 1 — missing data counts as breaching, so a schedule that never fired, a failed run and a database never
   backed up all alarm; and `BackupDurationMs` over 10 of the 15 minutes the Lambda has — the early warning
   that the data outgrew this design. The function's own `Errors` alarm (modules/scheduled-function) is the
   second signal.
8. **The restore drill** is `make db-restore-drill`, run by a person (vision §3.4, T4): newest dump → scratch
   local database → migrations → load → `count(*)` against the manifest, table by table, exit 1 on any difference.
   It reads the bucket read-only and writes only to 127.0.0.1.

### Why not `pg_dump` in a layer or container

| | Node `COPY` stream | `pg_dump` in a Lambda layer | `pg_dump` in a container image |
|---|---|---|---|
| New build artefact | none — esbuild, like keepalive | an arm64 `pg_dump` 17 built for Amazon Linux 2023 and kept in step with Supabase 17.6 and Neon 17 (a client older than the server refuses) | an ECR repository, an image pipeline, a new deploy path |
| Schema | not captured; migrations are (D-129) | captured (`--schema-only`), including Supabase-only objects | same |
| Restore | `psql \copy` + migrations | `pg_restore` | same |
| Fit to this repo | rule 8 (esbuild, no `node_modules`, no new packaging) | a second packaging mechanism | the ECS door, not the Lambda one |
| Limit | one table in memory, 200 MB gzipped | 10 GB `/tmp` or streaming | same |

The choice reverses when the `BackupDurationMs` alarm fires or a single table nears 200 MB gzipped: stream the
upload (S3 multipart) first, a `pg_dump` container after that. Measured on this machine, no network: 2,000,000
rows (209 MB) in 19.7 s, 79 MB gzipped, 460 MB resident.

### Cost of it

- **RPO ≤ 24 h as built.** Everything written after the last 02:00 run is lost in a provider-account loss;
  inside Neon's own 6 h window an in-place restore still beats it. Hourly (the vision's target, RPO ≤ 1 h) is a
  schedule change for Supabase and **not** for Neon Free: see the runbook.
- **The schema is not in the dump.** A migration that cannot be re-applied from an empty database (an edited
  baseline, DDL run by hand against a dashboard — rule 15 forbids it) would make a restore fail; the drill is
  what catches it, every month, against current git.
- **Supabase `auth`.** Only `auth.users` and `auth.identities` are dumped (generated columns left out); the
  rest of GoTrue's tables (sessions, refresh tokens) are rebuilt by signing in again. Restoring them needs a
  Supabase project to restore *into*; the drill uses a text-column stand-in and proves the file, not GoTrue.
- **Backpressure is off in the Postgres stream** (`postgres-source.ts`): postgres.js can deadlock its connection
  when its COPY stream ends right after a pause. Memory is bounded by the 200 MB table cap, not by the consumer.
- **No Object Lock and no second region** (vision D-132 wants both). A leaked role cannot delete (no `s3:Delete*`)
  but the account root can. Added later with CRR, when the Sydney standby exists.
- **Terraform is written and planned, not applied** (`terraform/live/dev/backup.tf`, `terraform/modules/backup`),
  and the bucket has `prevent_destroy`. Code ships with `make deploy-backup`.

## 42. D-153 — 1-1 voice and video calls

*(2026-11-18)*

FR-14. Requirements put calls out of scope (§1.3) and `feature-gaps.md` rated them *high* because a
TURN relay "must run continuously". This decision brings **one-to-one** calls in, and says why the
objection no longer holds and what is still left out.

### Why this shape

1. **Media cannot go through this system, and does not have to.** UDP media cannot run on Lambda or
   API Gateway. WebRTC is peer to peer: after the handshake the two browsers talk to each other, and
   the backend never sees a packet. What the backend owns is the handshake.
2. **The handshake is tiny JSON, and a socket for it already exists.** An offer, an answer and a
   few dozen candidates per call. Chat's WebSocket already authenticates the connection (D-110),
   knows who holds which connection, and relays typing the same way (D-11). A call is one more frame
   kind on `$default` — not a new service, a new socket, or a new bill.
3. **TURN is the only part that costs money, so it is rented.** Roughly one call in six cannot connect
   directly (symmetric NAT, corporate firewalls); those need a relay. Running coturn is a VM, an IPv4
   address and an open UDP port range — $5–9 a month, and NFR-16 says $0. Cloudflare Realtime's TURN is
   free within a shared 1,000 GB a month, and a voice call is about 0.02 GB an hour per direction. It
   sits behind `IceRelayProvider` so the vendor is one adapter, and **unconfigured it is simply absent**:
   `GET /calls/ice-servers` returns STUN, and calls between friendly NATs work.
4. **Credentials are minted per request and never in the page.** The endpoint is rate-limited per user
   (`chat.callIceServers`), answers `Cache-Control: no-store`, and a failed mint degrades to STUN rather
   than refusing the call.

### Rules

| | |
|---|---|
| **Who may signal whom** | Only the two members of a **direct** conversation. The peer is read off the conversation's key, never off the frame; the sender off the authenticated connection (`TypingIntentFrame`'s rule). A group, a non-member, someone who left: dropped |
| **Blocks** | An `invite` across a block rings nobody; the caller is told `unavailable: blocked` (as a blocked message is told BLOCKED, D-120). **Every kind** that finds no cached route is checked against blocks, not only `invite`; a blocked person's offer, candidate or hang-up is dropped. Signals of a call in progress reuse the checked route for 10 s in the container (D-164; was 60 s) (`CallRouteCache`), so ~20 candidates cost three reads, not sixty (D-145: reads wake Neon) and a block or leave lags up to ten seconds inside a warm container |
| **Offline** | No open socket for the callee: `unavailable: offline` at once, and a *missed call* line. Nothing rings for 45 s into the void |
| **Never stored** | No SDP, candidate or signal touches Postgres, DynamoDB or the bus. The only trace of a call is the call log |
| **Limits (D-148)** | `chat.callFrame` 150 / 10 s per connection and `chat.callInvite` 6 / min per user, counted in-process beside `chat.wsFrame` (a call's candidate burst would be cut off by the 30-frame typing guard); `chat.callLog` and `chat.callIceServers` 120 / h per user in `chat.rate_counters`. **The in-process ones are per container, so they stop a loop, not an attacker: the real backstop is API Gateway's throttle on the WebSocket `$default` route** (all callers together), and on `GET /calls/ice-servers` and `POST /calls/log` (`edge.routes`) |
| **Call log** | `call_ended { actorId = caller, callId, media, outcome: completed \| missed \| declined, durationSec }`, a system message in the same transaction path as every group change (D-121). `client_msg_id = callId` is the idempotency key: a retry, or a tab closing and a reconnect, finds the line and writes nothing |
| **More than one tab** | The server tells the answerer's *other* connections about an `accept`/`decline`, so two tabs both ring and the first answer wins. A tab in a call holds a `localStorage` lease; another tab of the browser will not dial, and stays silent on an invite (the busy tab answers `busy`) |
| **Both call at once** | The lower user id keeps its call and ignores the other invite; the higher drops its own and answers. Without a rule both answer `busy` and no call happens |
| **Account deletion** | A deleted caller's `call_ended` line stays, like every system message (D-147): it carries only `actorId`, and the name a reader resolves is `Deleted user`. Tested in `calls.test.ts` |
| **Kill switch** | `CALLS_ENABLED` on both chat functions (Terraform: `local.calls_enabled` in `calls.tf`, `true` for dev; unset = on, a typo = off). Off: `call` frames are dropped before any read, every `/calls/*` route is 404, and the web client's one probe (`GET /calls/status`, 404 ⇒ off) hides the buttons. An environment variable, so flipping it is an apply plus two deploys; a runtime read per frame was refused for D-148's reason (`docs/ops/calls.md`) |
| **Closing the tab** | `pagehide` hangs up and writes the log with `fetch(keepalive)`; the peer also notices through ICE state and times out after 15 s |

### What is not built

- **A closed app does not ring (E20).** Both people need the app open. Ringing a closed one needs a push
  channel — FCM high-priority data messages on Android (plus a full-screen intent), VoIP push and CallKit on
  iOS — which is feature-gaps §6's trust boundary and a native-plugin job, and on iOS the WKWebView cannot keep a call alive in the
  background at all.
- Group calls (an SFU), screen sharing, ICE restart after a failed connection, call history screen, an
  unread badge for a missed call (system messages are never unread, GLOSSARY "System message").

### Cost of it

- **Unproven against a real network.** The relay, the state machine and the controller are tested against fakes
  and Chromium's fake media devices. Symmetric NAT, a real TURN relay, Safari/Firefox and a phone's WebView are
  not covered (`docs/ops/calls.md`).
- **A TURN credential is not per-person in Cloudflare's model**; ours is minted per request and short-lived, which is the control we have. **The `static` provider is worse**: one long-lived credential, given to every authenticated user, held in SSM, the Lambda environment and Terraform state (`docs/ops/calls.md`). A failed mint is logged (`warn`, scrubbed) and answered with STUN only.
- **The in-process route cache is per container.** A cold container re-checks; a removed member can keep signalling for up to ten seconds inside a warm one (D-164).
- **The dev socket** gives `make dev` a WebSocket (in-memory connections, the Lambda's own `createHandler`), because `make dev` had none. It is **on by default** (`DEV_WS=0` turns it off): a call check that needs a socket nobody starts silently never runs. The connection banner and the typing indicator now behave locally as they do deployed; the whole e2e suite was run with it.
- **A latent deadlock, fixed.** `pinMessage`/`unpinMessage` checked blocks through a checker built on the pool *inside* a transaction; the pool is `max: 1`, so a pin in a **direct** conversation waited for the one connection it already held. `GroupStores` now carries a transaction-bound `blocks`, and `calls.test.ts` fails without it.
- Terraform (`terraform/live/dev/calls.tf`, route keys in `services.tf`, limits in `config/limits`) is written and **not applied**.
- **Amendment, 2026-11-19: the Cloudflare secrets are read from SSM at runtime.** Passing `CALL_CF_TURN_KEY_ID` and `CALL_CF_TURN_API_TOKEN` as environment variables took the chat function's environment from 3823 to 4153 bytes; AWS caps it at 4096 and the apply failed (nothing changed). Dropping the big existing variables (the CloudFront signing key is 2.3 KB, `RATE_LIMITS` 522 B) was refused: they are not this change's to move. Now the environment carries one pointer, `CALL_CF_TURN_SSM_PREFIX=/ott-chat/dev` (36 B, final 3859 B), and the function reads `<prefix>/calls-cf-turn-key-id` and `…-api-token` through `@ott/platform/ssm` (`GetParameter`, decrypted), cached in the container for 5 minutes. Consequences: (a) Terraform grants `ssm:GetParameter` on exactly those two ARNs and holds **names only** — no data source, so the values are no longer in Terraform state, which the old design could not say; (b) a rotation reaches a warm container within 5 minutes with no apply or deploy; (c) an SSM failure degrades to STUN exactly like a failed mint, and is warned without the values; (d) the two environment variables still work and win, so `make dev` and unit tests need no SSM; (e) the socket function is not handed the pointer (it never mints). The `static` provider is unchanged. The same limit will bite the next variable added to chat: the headroom is 237 B.

---

## 43. D-154 — Admins grant and revoke admin access

> **Grant and revoke superseded by D-161** (roles; only a superadmin manages admins; the last-admin rule became superadmin immutability). The sign-in section stands.

*(2026-11-18)*

D-125 made admins a hand-written list on purpose: the Supabase users are shared with a sibling project, so "admin" could not be a role or a claim, and there was one operator. That left the admin app unable to answer the first thing an admin is asked — "make her an admin too". This decision puts the list in the app, keeps D-125's table and gate, and says what may never be allowed.

### What changes, what does not

| | |
|---|---|
| **Unchanged** | `identity.admins (user_id, email, created_at, deleted_at)`; `authenticateAdmin` (valid token, then a live row); `GET /admin/me`; `AdminChanged` from the table's trigger; `bbl_admin.admins` grants nothing |
| **New routes** | `GET /admin/admins` · `POST /admin/admins { email }` · `DELETE /admin/admins/:userId` — identity, all behind `authenticateAdmin` |
| **Superseded** | D-125 "never by the API", D-126 "removing an admin is a psql change, never an API call". psql still works |

### Rules

| | |
|---|---|
| **Grant** | The account must exist and be live: found by email, case-insensitive, in `identity.profiles` / `auth.users`. No such account is **404** and nothing is created. A malformed address is 400 |
| **Idempotent** | Granting an admin returns 200 `alreadyAdmin: true` and writes **nothing**, not even an audit row. A soft-deleted row is revived (`deleted_at = null`, `created_at = now()`) and audited as a new `grant` |
| **Revoke** | Soft delete (`deleted_at`). **Yourself: 409. The last live admin: 409.** Someone who is no live admin: 404 |
| **Why not yourself** | Every revocation is then somebody else's decision, so there is no "I locked myself out by mistake" and no admin can quietly remove the only person who could undo it |
| **Why never the last** | The app has no other way to name an admin. A roster of nobody is repaired only with psql, which is exactly what this decision stops being the *normal* path |
| **Atomic** | `revoke` locks every live row (`select … for update`, ordered by `user_id`) and runs `checkRevocation` on what it read, inside the transaction. Two admins revoking each other concurrently: the second waits for the first's commit, sees one live admin and gets 409. The integration test runs the rule on a roster of one inside a never-committed transaction (no test may count whole tables, D-90) |
| **Audit** | `identity.admin_audit`, same transaction: `action` ∈ `grant`, `revoke` (the list is `ADMIN_AUDIT_ACTIONS`, not a CHECK, D-105), `actor_id` = the admin, `target_id` = the person. The table already had the columns: **no migration** |
| **Who granted** | The email of the actor of the latest `grant` row at or after the admin's `created_at`; `null` for an admin added by psql or the seed |
| **Effect** | Immediate. The gate reads the row per request (D-125), so a revoked admin's next call is 403. Lock (D-126) cannot say that: a banned token lives up to an hour |
| **Limit** | `identity.adminChange`: 30 per hour per admin, counted in `identity.rate_counters` (D-148). `ANY /api/v1/admin/{proxy+}` already routes `/admin/admins`, so no new API Gateway route key |

### The admin app signs in like the web (FR-1.2)

- **Three ways in**: email and password; *Continue with Google* (`signInWithOAuth`, redirected back to the admin origin, `detectSessionInUrl: true`; a failed return shows one sentence); an emailed six-digit code. The admin app has its own `storageKey`, and copies the web's small pieces rather than importing them.
- **Never creates an account**: the code is requested with `shouldCreateUser: false` and answers the same sentence whether or not the address has an account. **Google does create one** (GoTrue signs up any Google user, as for the web): the stranger lands on the 403 screen, which names the email so they can ask an admin to grant exactly that — and that is the whole invitation flow: *sign in once, then be added*.
- **Nothing renders before the answer**: only `screenFor(state) === 'app'`, i.e. a 200 from `/admin/me`, mounts `AdminLayout`; restoring, checking, signed-out, refused and failed each draw a screen with no admin data and no admin request.

### Cost

- **A grant is an account-existence oracle for admins.** An admin who types an email learns whether it has an account (404 or not). Admins can already list every account (D-126), so this reveals nothing they cannot see.
- **The Google redirect must be allow-listed** in Supabase for the admin origin, or Google returns to the web app; it is a console setting nobody can commit (`docs/ops/auth-providers.md`).
- **Unproven against real Google, real mail and the hosted Supabase**: the redirect return and the emailed code are unit-tested with fakes, and the grant/revoke SQL against the local Postgres only.
- **A concurrent revoke is tested by argument and by the rule on a roster of one, not by two live connections.**

## 44. D-155 — Two sign-in choices, registration inside the password screen, Google ends with a code

*(2026-11-19)*

### Why

D-146 put an email field and *Continue* on the first screen, which answered "a new person typed their email into a password form" and left two things unsaid. Registration was no longer a thing a person could choose: `signUp` was unwired. And *Continue with Google* was a different kind of sign-in from everything else: one redirect and a live session, with no proof, in this app, that the mailbox is reachable now. The product owner asked for the opposite shape: a landing with two plain choices, registration as a deliberate act, and one way every sign-in ends.

### Decision

**The landing.** *Continue with Google* and *Sign in with email and password*, nothing else (Google is shown only where it is enabled). Both clients, separate code (the admin app never imports from the web; the small pure files are copies and say so). The order of screens is a pure function (`model/signInFlow.ts` in each client), so no `if` in a component decides it.

**Registration, web only.** The password screen has *Create a new account*, which opens a form (email, optional display name, password with the D-146 rules, confirmation) and calls `signUp` (FR-1.1). An account that needs confirming returns to the password screen with "check your email". The admin app has no such button, screen or event: `signInFlow` has no path to one, and a test enumerates every transition to prove it (FR-1.13: admin never creates an account).

**Google ends with a code.**

1. The browser returns with a Supabase session. `useAuth` (web) and `AuthProvider` (admin) read it, see `oauth` in its `amr`, and **never** mirror its token into `TokenStorage`, run the `/admin/me` guard, or draw a signed-in state.
2. The verified email is taken from the session. The session is ended with `signOut({ scope: 'local' })` — this device only; if supabase-js cannot (it returns without removing the session when it cannot read it), the stored copy is removed by hand.
3. A code is requested with `shouldCreateUser: false`: the OAuth sign-in already made the user row, and a typo must not make a second account.
4. The person is on the code step: address masked, a 60 s resend countdown, plain messages for a wrong or expired code, a rate limit and an unreachable server, a focus and `role="alert"` pattern the other screens use, `vi` and `en` strings, *Cancel and start over* as the only way out (the address is Google's to give, not ours to retype).
5. Only the session `verifyOtp` (type `email`) creates is signed in: its `amr` says `otp`, so a reload keeps it. The admin app then runs the `/admin/me` guard as before; a refused account sees the 403 screen.

**A reload mid-flow** lands on the code step again (marker: address, start, last send; one hour). If the reload comes before the OAuth session was discarded, the same detection discards it and requests the code. A marker older than the code's life, or a failed Google return, starts over on the landing. A second announcement of the same session (supabase-js sends INITIAL_SESSION and a read; React StrictMode mounts twice) asks for **one** code: a second would land inside Supabase's 60 s window.

**Mock mode.** The admin mock follows the same path: Google leaves an unverified mock session, the provider discards it and "emails" a code, `123456` signs in, and an address containing `ratelimited` answers as the hosted limit would. The web client has no mock identity (it always talks to Supabase), so its Google path is unit-tested with a fake client and checked by hand against the local stack.

### What the code is, and is not

**A UX and identity choice, not a server-enforced second factor.** Nothing on the server knows how a token was obtained: the API does not read `amr`, and the OAuth token was a valid bearer for the moment it existed (the client refuses to send it, but a modified client could). A Google user's email is usually the inbox of the same Google account, so an attacker who holds the Google session reads the code too. What the step buys is one uniform ending for every sign-in, proof that the address on the account can receive mail now, and no state in the app that means "signed in" without a code. If a real second factor is wanted, the place is the identity service (reject an OAuth-only token) and it needs its own decision.

### Consequences

- **One email per Google sign-in** against the hosted limits: 60 s per user and 30 per hour for the whole project once custom SMTP is on (2 per hour before it, D-146). The same budget pays for every emailed code, reset and confirmation mail, so about thirty sign-ins an hour exhaust it for everyone. Signing in with Google twice within a minute lands on the code step with a rate-limit message and the wait on the clock; the first code still works.
- The detection depends on Supabase putting `oauth` in `amr`. It is documented GoTrue behaviour and unit-tested here against tokens shaped like it, but **not verified against real Google**. A token whose claim cannot be read is treated as trusted, because every GoTrue token has it and failing closed would sign out every legitimate session.
- The Magic link template must carry `{{ .Token }}` for Google users too (docs/ops/auth-providers.md). A hosted project without custom SMTP can send to team members only, so Google sign-in is effectively closed to everyone else until it is on.
- **The emailed-code link on the web still creates accounts** (`shouldCreateUser: true`, D-146 unchanged, with its name step), so registration has two doors on the web: the button, and a code sent to a new address. Not changed here, because the request kept that option as it was; closing it is one argument, and a decision for the owner.
- The browser gate (`tests/e2e`) follows the new landing but does not drive Google (it needs a real Google account) or the code after it.
- Android Back and the code step: steps are still not router history (as D-146).

---

## 45. D-156 — Contextual `@ottAI` assistant mention via chat-owned seam

*(2026-11-18 — FR-10.4, UC-19)*

### Why

Users want to ask an AI assistant inside any 1-to-1 or group thread using `@ottAI <question>` with recent conversation context.
Three naive implementations would violate the system's architecture invariants:
1. **Calling the LLM synchronously inside `sendMessage`:** LLM inference takes 1–8 s, breaking `FR-4.4` / `NFR-1` (`< 200 ms` send latency independent of group size).
2. **Triggering AI asynchronously from `MessageSent` SQS events:** A background SQS consumer has no interactive UI channel to prompt `AiConsentDialog` on missing consent (`403`) or surface quota caps (`429`), causing 4 wasted retries and DLQ alerts (`NFR-15`).
3. **Writing AI answers as bot rows into `chat.messages`:** Inserting synthetic bot messages pollutes `FR-6` DAU/message analytics rollups and risks leaking content from retracted trigger messages (`FR-5.6`, `FR-7.2`).

### Decision

1. **Two-Step Invocation (`POST /conversations/:id/messages` → `POST /api/v1/ai/ask`):**
   - `@ottAI` messages are sent and persisted as ordinary `text` messages without modifying `send-message.ts` (preserving `FR-4.4` and SOLID OCP/SRP).
   - Once the message is acknowledged with a server-assigned `id` and `seq` (or when any member clicks the action on the message bubble), the client invokes `POST /api/v1/ai/ask` handled by **`services/chat`** (`ANY /api/v1/ai/ask` overriding `services/ai`'s `{proxy+}`).
2. **Context Window via `historyBefore` (Immune to Global `seq` Gaps):**
   - `services/chat` verifies caller membership, confirms `triggerMessage.seq > membership.joinedAtSeq` (`Rule 12`), and refuses deleted (`404`) or retracted (`409`) trigger messages.
   - Instead of `listInRange(fromSeq = trigger.seq - 20)` — which can return 0 rows due to global cross-conversation `seq` increments or return the oldest messages under `ORDER BY seq ASC` — `askAi` queries `historyBefore(conversationId, triggerMessage.seq, membership.joinedAtSeq, 50)`, filters to live non-empty `text` messages (`!deleted`, `!retracted`), takes the newest 20, and reverses them into ascending `seq` order.
3. **Speaker Anonymization & Dual XML Delimiter Isolation (`Rule 20`, `D-143`):**
   - All participant UUIDs across context and trigger messages are deterministically mapped to `Speaker 1`, `Speaker 2`, ... before leaving `services/chat`.
   - Context is enclosed in `<chat_transcript>` and the extracted question in `<user_question>`, both escaped against XML tag breakout, with system instructions treating enclosed text strictly as untrusted data.
   - `askAi` invokes `services/ai` `POST /api/v1/ai/generate` with `feature: 'smart_reply'` and explicit `maxTokens: 800`, and `services/ai` reserves conservative output budget (`1000` default tokens + model `thinkingHeadroomTokens`).
4. **Unified Consent, Shared `MentionPicker` & RAM-Only Client Lifecycle (`D-119`, `D-142`, `D-149`):**
   - `GET /api/v1/ai/status` exposes `smartReply` status alongside `summarize` and `translate`, and `AiConsentDialog` records consent across all three interactive generative features (`summarize`, `translate`, `smart_reply`) in one confirmation.
   - In `Composer`, `@ottAI` integrates into `origin/main`'s ARIA listbox `MentionPicker` (`OTT_AI_PICKER_ID`, available in both direct and group chats when `smartReply` is enabled outside edit mode) without adding a fake `chat.users` row or sending a synthetic `mentions` offset to the server.
   - Replies are stored only in client RAM (`aiResultsStore.asksByMessage`), never persisted to `chat.messages` or `IndexedDB`, cleared on sign-out, and pruned immediately by `pruneRetractedMessages` if the trigger message is retracted.
5. **Module Boundary Separation (`.dependency-cruiser.cjs` Rules 1 & 4b):**
   - Server domain logic (`extractAiMentionQuestion`, `buildAskAiPrompt`) lives in `services/chat/internal/domain/ai-text.ts` (pure stdlib + `@ott/kernel`, no contract import).
   - Shared wire DTOs (`AskAiRequest`, `AskAiResponse`, `OTT_AI_HANDLE`) live in `services/chat/contract/api/ai.ts`.
   - Client pure rules (`hasAiMention`, `canAskAi`, `matchesAiMentionQuery`) live in `clients/web/src/modules/chat/model/ai.ts` without importing server `internal/`.

## 46. D-159 — Direct conversations are friends only; a block cuts every side signal

*(2026-11-19 — FR-2.10, FR-3.4, FR-3.5, FR-3.7, FR-5.5; BUG-001, BUG-012. **Decided by the product owner, not yet confirmed by the team**: the rule is "friends only", as Zalo's default.)*

### Why

D-120 made friendship real and made `chat` refuse a *blocked* pair, but never said who may talk at all. `openDirectConversation` checked blocks and nothing else, so anyone found in search could be opened and written to with one tap (`POST /conversations { kind: 'direct' }` answered 201 for a stranger), and the Contacts screen offered *Message* beside *Add* on every search result (BUG-001). Separately, D-120 stopped messages but not the signals around them: typing went over the socket and presence over `GET /presence/:userId`, neither of which asked about blocks, so a blocked person still saw the blocker online and typing (BUG-012).

### Decision

**Friends only (BUG-001).** Two people may open a direct conversation, and send or forward into one, only while they are friends: a live `accepted` request between them, either direction.

- **Where.** `openDirectConversation` (for an existing conversation too), `sendMessage` and `forwardMessage`. Groups are never checked.
- **Answer.** 403 `FORBIDDEN`, `detail.reason: 'NOT_FRIENDS'` (`NOT_FRIENDS_REASON`, `chat/contract/api/conversation.ts`). It is not `BLOCKED`: the caller is told what to do next (send a friend request). **A block is checked first**, so a blocked pair hears `BLOCKED`, never `NOT_FRIENDS` — unfriending-by-block must not announce itself.
- **Existing conversations.** The rule is the same one for opening and sending, with no grandfathering: an existing conversation between two people who are not (or no longer) friends **stays in the list and its history stays readable**, but nothing new can be sent, and sending resumes the moment they are friends again. Chosen over hiding it because deleting what someone already received is a bigger loss than refusing the next message, and over a per-conversation "was friends" flag because that is a second copy of the same fact that can disagree with the first.
- **Not covered, on purpose.** Calls (D-153), pins and call-log messages in a direct conversation still check blocks only: they need an existing conversation, and the refusal of the sends that make one worth having is the rule the report tests. Revisit if a stranger-in-an-old-conversation case shows up.

**How `chat` knows (D-129).** `chat` has its own database and reads no other service's tables, so it keeps **`chat.friendships`**, a copy of `identity.friend_requests`, fed by a new **`FriendshipChanged`** event: a full snapshot of one request (`requestId`, `fromUserId`, `toUserId`, `status`, `deletedAt`), written by a trigger in the same transaction as the change (D-130), applied newest-wins by `occurredAt` like `BlockChanged`. It is keyed by request, not by pair, because a pair can hold several rows over time. `FriendshipChecker.friendsBetween(a, b)` is the port; its adapter is one indexed read of the copy, the same shape as `BlockChecker`. The migration also queues one snapshot per existing accepted friendship, so the copy is complete once the relay has drained them. Absent checker **fails closed** (500), as blocks do.

**A block cuts every signal (BUG-012).** A block (either direction) in a direct conversation now also means:

| Signal | Path | Across a block |
| --- | --- | --- |
| Typing | chat-ws, `relayTyping` | Not relayed, both ways. Dropped silently (no error channel on the socket, and the refusal must not reveal who blocked whom). Only a two-member conversation can be direct, so groups never pay for the lookup. |
| Presence | `GET /presence/:userId`, `readPresence` | `online: false`, both ways; the heartbeat is not read. A caller asking about themselves is never checked. |
| Reactions | `setReaction`, `removeReaction` | 403 `BLOCKED`, as a send. |
| Read receipts | `markRead` | The reader's own mark still moves (their unread count stays right) but `ReadAdvanced` is **not** published, so the peer sees no receipt. Not an error: opening a thread must not fail. |

The client needs no filter: the server no longer sends the frames and answers `online: false`, so the existing UI hides them. The *Message* button is the client part of BUG-001 (below).

**Client.** Search results in Contacts offer *Message* only for a friend (the contacts list, or someone whose request the caller just answered into friendship); everyone else gets *Add* or *Request sent*. The profile page already offered *Message* only to friends. A `NOT_FRIENDS` refusal reads as one sentence in `vi` and `en` (`people.notFriendsNotice`) both when opening and when a send fails (not retryable).

### Consequences

- **A new friendship reaches `chat` after one outbox relay run (about a minute), exactly as a block does (D-129).** Accepting a request and tapping *Message* within that window can answer `NOT_FRIENDS`. Accepted, as D-129 accepted it for blocks; the retry succeeds. The unfriend side lags the same way, so a just-removed friend can still be messaged for about a minute.
- **Conversations that existed before this change** between non-friends (legacy contacts migrated to pending requests by D-120, and any conversation opened through BUG-001) become read-only until they are friends.
- **Unmoved:** `read-history` and the conversation list stay readable across a block and without friendship, by the same rule (history is not a signal). Delivery marks (`markDelivered`) are not announced to anyone and are unchanged.
- Migrations `identity/20261119100000_identity_friendship_outbox.sql` (trigger and backfill) and `chat/20261119100000_chat_friendships.sql`. Both additive, forward-only, no foreign key, no CHECK. Deploy order: chat migration and code first, then identity (so chat can already consume the event), then the identity relay drains the backfill.

---

## 47. D-160 — The friends area, and people you may know

*(2026-11-19 — FR-1.14, FR-1.15. A product ask: "a friends area like Zalo's, with no online or presence anything".)*

### Why

Contacts had one list and an inbox. A person with a few hundred friends could not filter or sort it, could not unfriend or block from it without opening a profile, had to dig for who they had blocked (a section at the bottom of the request inbox), and was never shown anyone they had not already searched for. Zalo's friends area answers each: a menu, a sorted and filterable list with a row menu, a blocked list, and "people you may know".

### Decision

**The menu.** *Friends (N)* · *Friend requests* (a badge for the incoming count, D-120) · *Blocked* (`/contacts/blocked`: who the caller blocked, with Unblock; the blocked section left the request inbox). In one column the menu is a row of tabs. There is **no Groups entry**: groups live in the conversation list, and there is no group-invitation inbox to point at. The find-people search (Add / Message, D-159) stays in the menu.

**The friends page.** *Bạn bè (N)*, a filter box (accent- and case-insensitive; `đ` is `d`), A–Z / Z–A, friends under letter headers (`#` last either way), and a `…` per row: View profile, Message, **Unfriend** and **Block**, each confirming first, naming the person. Rules are pure and tested in `clients/web/src/modules/contacts/friendsList.ts`. Empty states: no friends (with a button to the search), and no match for the filter.

**People you may know (`GET /api/v1/people/suggestions?limit=20`).** Friends of the caller's friends, **ranked by how many friends they share** (ties by id), each returned as `{ id, displayName, avatarUrl, mutualCount }` — never the email. Excluded, in the query: the caller, their friends, anyone with a **pending** request either way, anyone **blocked either way**, soft-deleted profiles. A declined or cancelled request, or an ended friendship, does not exclude: they may be suggested again. **Mutual friends are the only signal**: nothing from presence, conversations, contacts imported from elsewhere or the phone book.

- **Bounded, not scanned.** One SQL statement, three index paths: the caller's friends through `friend_requests_from_idx` / `friend_requests_to_idx` (read at most `MAX_FRIENDS_SCANNED` = 1000, newest first), their friends the same way, and the exclusions through the same two indexes plus `blocks_pkey` and `blocks_blocked_idx`. The widest step is friends-of-at-most-1000-friends; `limit` is capped at 50 and the result is `limit` rows. The partial unique pair index (`least`, `greatest`) cannot serve this lookup, which is why the caller's own rows are read once into an `excluded` set rather than probed per candidate. **No migration is added**, because none is needed.
- **Metered.** A read that joins friend-of-friend rows is the one worth scraping, so it has its own per-user rule `identity.suggestions` (30 per minute; `rate-rules.ts`, `terraform/config/limits`) and, as every route that is a noun of its own, an API Gateway route key (`ANY /api/v1/people/{proxy+}`, `terraform/live/dev/services.tf`). **Deploying it needs a `terraform apply` for the route and the limit, then the identity function.** Until then the web client's suggestions read 404, and the section is simply absent (it hides itself on any failure).
- **On the screen.** Five rows, then *Show more*; each with *Kết bạn* and "N bạn chung"; after Add the row stays and says *Đã gửi lời mời* (the query is not re-read on send, because the server stops suggesting that person the moment the request exists). Accept, unfriend, block and unblock refresh it. It is asked for once per visit, not polled, unlike the friend lists around it (BUG-004).

### Consequences

- Another read path on `identity.friend_requests`, bounded as above. If a person's friend count ever passes the cap, the suggestions are computed from their 1000 newest friends: still correct, only less complete.
- The request inbox no longer shows the blocked list; its link now lives in the menu. The profile page's Unblock is unchanged.
- Unfriending from the row menu confirms; the profile page's Unfriend still does not (unchanged, out of scope).

## 48. D-161 — Roles: admin and superadmin

*(2026-11-19 — FR-1.13, UC-18. A product ask: "one superadmin who adds and removes admins, and whom nobody can remove".)*

### Why

D-154 let every admin grant and revoke every other admin, and guarded only "never the last one". Any admin could therefore remove every other admin but one, and nobody stood above the roster. The ask is a person who manages the admins and cannot be removed by anyone, with room for later roles (moderator).

### Decision

| | |
|---|---|
| **Roles** | Additive: a person holds zero or more. *user* is everyone and never stored. `identity.account_roles (id, user_id, role, granted_by, granted_at, revoked_at, deleted_at)`; one live row per `(user, role)` (partial unique index); a revoke sets `revoked_at` and a later grant adds a row, so the table is the history. No FK (D-104), no CHECK (D-105) |
| **Legacy** | `identity.admins` (D-125) is copied in as `admin` (granted_by from the latest audited grant) and kept, no longer read or written |
| **Permissions** | `services/identity/internal/domain/role.ts`: role → rank and permissions. superadmin (30): `roles.manage`, `audit.view`, and everything below; admin (20): `admin.access`, `accounts.*`, `moderation.review`, `stats.view`, `roles.view`. Guards call `can(roles, permission)`, never a role name. Adding moderator is one entry (rank 10) |
| **Rank rule** | One function, `manageableRoles`: you grant or revoke only an *assignable* role ranked strictly below your highest. superadmin is not assignable, so **no endpoint or UI can make one** |
| **Superadmin is immutable** | Not revoked, edited, locked, unlocked or deleted — by anyone, themself included. The use case answers **409 `SUPERADMIN_PROTECTED`** and audits a `refused` row. Nobody changes their own roles (409 `SELF`). A role holder is not locked or deleted (409 `HOLDS_ROLE`): remove the role first |
| **Database backstop** | Triggers on `account_roles`, on `profiles.deleted_at` and on `auth.users` (a ban into the future, a delete) raise SQLSTATE `OT001` (→ 409) for a superadmin, unless the transaction sets `ott.superadmin_override = 'on'` (an operator). Even then the change may not leave zero **active** superadmins (live role, live profile, sign-in present and not banned), counted after `pg_advisory_xact_lock(7122002161)` so two removals cannot each count the other |
| **Making one** | Only `identity.bootstrap_superadmin(email)`: idempotent, "no account" when none, audited with the nil actor. The migration runs it for the project owner's email; `make identity-superadmin EMAIL=…` / `scripts/identity-superadmin.sh` for an operator. Break-glass steps are in the script's header |
| **Routes** | Additive. `GET /admin/me` adds `roles`, `permissions`, `manageableRoles`. `POST /admin/admins { email, role? }`, `DELETE /admin/admins/:userId?role=` (role defaults to `admin`), new `PUT /admin/admins/:userId/roles { roles }` (set exactly; `admin: null` when none left), new `GET /admin/role-audit?limit&cursor` (keyset, newest first). Mutations need `roles.manage`, the audit `audit.view`, the list `roles.view` |
| **Audit** | `identity.admin_audit` + column `role`; actions `grant_role`, `revoke_role`, `refused`, written in the same transaction as the change |
| **Tokens** | The JWT carries no role. identity reads roles per request, so a change is immediate there. chat and analytics keep `is_admin` from `AdminChanged`, which now means *holds any role*: a demotion reaches them one outbox run later. Superadmin powers exist only in identity |

### Cost

- Until the bootstrap has run in an environment, nobody can grant admin there. The migration promotes the owner's email only if that account exists; otherwise an operator runs the script after they sign in once.
- An admin can no longer grant or revoke: that is a superadmin's job.
- The override is a session setting any SQL client with table rights could set; it stops mistakes, not a hostile DBA. `session_replication_role = replica` also skips triggers.
- A future moderator would hold `is_admin` in chat and analytics, because the event says "any role"; narrowing that is a contract change.

## 49. D-162 — Region disaster recovery: pilot light, nothing running

*(D-184, 2026-11-20: the Sydney side gains `ott-notification-<env>-dr` and `ott-ai-<env>-dr`, four Neon projects plus the Supabase one. The text below is the first build.)*

*(2026-11-19. Ask: "full HA at AZ and region level, SLA not needed, cost first".)*

### Why

Neon and Supabase free have no cross-region replica. Region-level logical replication keeps the Neon compute awake (the free 100 CU-hours go), and `auth.users` cannot be replicated without owner rights on the `auth` schema. No public case study of either was found; AWS's own strategies (backup and restore, pilot light) are documented but their RTO and RPO are design targets.

### Decision

| | |
|---|---|
| **Strategy** | Pilot light with no compute running. Data copies in Sydney; the Terraform stack there is built but switched off. |
| **Backups** | Daily (D-151), up to 24 h of loss. Replicated to Sydney by S3 CRR, restored into Sydney Neon and Supabase projects. |
| **Targets** | Supabase project (Sydney) and two Neon projects (Sydney, `neon-dr.tf`, scale to zero, `prevent_destroy`), URLs in SSM `/dr/`. |
| **Not built** | Neon logical replication, Supabase sync, Route 53 health checks, automatic failover, restore drill. |
| **Failover** | Manual runbook `docs/ops/dr-failover.md`. |

### As built (2026-11-19)

- `live/dev-dr` (state in Sydney) holds only the replica buckets; `live/dev` holds the replication, the daily restore Lambda (`ott-dr-restore-dev`, Singapore, 20:00 UTC) and the Sydney Neon projects. **No Sydney compute, no alarm, no KMS key, no VPC**: `scripts/dr-idle-audit.sh` fails if one appears. The restore logs one JSON line per database instead of raising an alarm, because the account is past CloudWatch's ten free alarms.
- The restore applies the owners' migrations to the standby, then truncate-and-reloads each table in its own transaction; a table it cannot write is rolled back and recorded, the rest still load. See `docs/ops/disaster-recovery.md`.

### Cost

- RPO up to 24 h and a new sign-in for everyone after a failover.
- RTO hours until the Sydney stack exists (`live/dev-dr`).
- The Sydney stack must be kept in step with each release, or a failover runs old code.

## 50. D-163 — A former group member reads read-only up to the moment they left

*(2026-11-19 — FR-4.5, BUG-015: "after leaving I cannot see the messages from when I was in the group; after being added back I do not see what was sent while I was away". The product rule is the QA sheet's.)*

### Why

Every message read asked for a **live** membership (`deleted_at is null`), so leaving cut off history the person had already been entitled to. And a revival re-set `joined_at_seq` to today's head, so a returning member lost the gap. Both come from one idea, "membership is a yes/no", where it is really three states: in, out but entitled to what they saw, never in.

### Decision

| | |
|---|---|
| **Out of the group** | A former member reads messages with `seq <= left_at_seq` and above their floor. Read-only: no composer, no typing, no reactions, no upload, no call, no ask-AI, no member list. |
| **Nothing new reaches them** | Fan-out, `/sync`, push, unread counts and notifications read live memberships only. `left_at_seq` never moves while they are out. |
| **Where it lives** | `chat.conversation_members.left_at_seq bigint null`. `MembershipRepository.findIncludingFormer` is the **only** read that returns a departed row, and only the read-only paths use it (history, gallery, search, media view URL, delete-from-my-list). `domain/membership.ts` `historyAccess` turns a membership into `{ floor, ceiling }`. A departed row with no value reads nothing. |
| **Back in** | `add` revives the row on its **original** `joined_at_seq`: old messages and the gap are visible. `left_at_seq` is cleared; `last_read_seq` / `last_delivered_seq` move to the head so the gap does not become a badge. A member who joined late still does not see what came before their first join. |
| **Their own delete (D-158)** | `cleared_before_seq` survives leaving and rejoining: deleting a thread was their choice, and it is not undone by leaving. `hidden_at` is reset on rejoin. |
| **Removed by the owner** | Same rule as leaving (no distinction existed in code). |
| **The leave line** | The `member_left` / `member_removed` system line has the next seq, after the ceiling, so the former member's own thread ends at the last message before it. |

### Privacy

- A removed member keeps what they were already shown, as anyone who left; nothing newer, and not the roster. An owner who must cut someone off from **past** content cannot do it with a removal; that would be a separate "remove and erase history for them" action, not built.
- A retraction (FR-5.6) or moderation retraction made **after** the leave still hides the body when the former member reads again, because history reads the current row; a message they already read stays read.
- Media: the signed view URL is checked against the same floor and ceiling, so a key sent after they left is refused.
- A former member's thread keeps the **names** of senders on messages (the messages carry them); the roster of current members is not exposed.

### Cost

- One nullable column, one partial index, one backfill statement; the list query reads former rows through that index.
- `left_at_seq` is correct for rows that left before this change only to the resolution of `created_at <= deleted_at`.
- An erased account's former memberships have no ceiling and read nothing (they cannot sign in anyway).

## 51. D-164 — ECS Fargate tried on dev, not adopted

*(2026-11-19. Ask: run the HTTP services on ECS Fargate on dev with idle cost about $0, and measure it against Lambda. The user first authorised one public-subnet VPC (an amendment of rule 1), then, after the measurement, dropped the idea and had it removed.)*

### Why it was tried

Rule 1 forbids a VPC because Supabase and Neon are outside AWS, which would force a NAT Gateway at $43/month. A public subnet needs no NAT, so Stage 6 of the vision (`docs/plan/architecture-vision.md` section 10) became testable at about $0 idle: `desired_count = 0`, a public IPv4 billed only while a task runs.

### Decision

| | |
|---|---|
| **Verdict** | **Not adopted.** Warm latency is equal; the only gain is no cold start, which a pre-warm already covers; running it costs about $6-10/month. |
| **Rule 1** | **Unchanged.** The amendment was reverted in the same change that recorded the verdict. This record stays because it is why the rule still stands: the question was asked, measured and answered. |
| **State** | Everything the experiment created was removed (36 resources, one `terraform apply`). Dev is back to Lambda only. |
| **Redo** | Branch `experiment/ecs-fargate-api` (not merged), described in `docs/ops/ecs-experiment.md`. |

### Numbers

Measured with `GET /api/v1/me`, straight at API Gateway: Lambda warm p50 61 ms / p95 78 ms (n = 50), ECS warm p50 43 ms / p95 88 ms (n = 50), Lambda cold about 1.83 s (n = 35, from a 40-request concurrent burst, so it includes a new TLS connection per request). Method, prices and the Neon result are in `docs/ops/ecs-experiment.md`.

## 52. D-165 — identity wakes its own outbox relay; the call route cache lives ten seconds

*(2026-11-19 — QA "Huy": "I blocked someone and they could still message me for about a minute and a half".)*

### Why

1. identity writes a block and its `identity.outbox` row in one transaction (a trigger, D-130). Nothing published the row until the relay's `rate(1 minute)` schedule fired (0 to 60 s), then SNS, SQS and chat's consumer applied it to chat's copy of blocks (a few more seconds, more on a cold container).
2. chat had already removed the same wait from its own outbox (D-145: invoke the relay right after a committed write). identity had not, because D-145 was about Neon and identity's database is Supabase, which is not metered by compute. The poll stayed at one minute for cost reasons that never applied to a wake.
3. (1) ∧ (2) → the block took effect after the schedule, not after the write.

### Decision

| | |
|---|---|

| **When** | After the response of any **non-GET request that is not a 4xx** (`entrypoints/http/main.ts`). 4xx is refused before it wrote; a 5xx is included, since `blockUser` commits the block first. A wake with nothing to publish is a no-op in the relay. |
| **Why in the entrypoint** | identity's outbox rows come from **triggers** on `profiles`, `blocks`, `friend_requests` and `account_roles`, so no use case owns "the write that queued one". One rule at the edge covers block, unblock, friend requests, role changes and profile edits, and any route added later. |
| **How** | `OutboxRelayTrigger` port (`application/ports.ts`), `wakeOutboxRelay` (swallows everything), adapter `adapters/outbound/outbox/relay-trigger.ts` (the only place `@aws-sdk/client-lambda` is imported, rule 6; 2 s timeout and log-once as chat's, but **no debounce**). Absent `OUTBOX_RELAY_FUNCTION_NAME` means no wake (`make dev`, tests). |
| **Why no debounce** | The first version copied chat's (skip a wake within 1 s, schedule a trailing one). Measured on dev: a trailing timer does not survive Lambda freezing the container, so it fired at the *next* request's thaw, before that request had written; the relay started ~70 ms after the handler, found nothing, and that request's own wake was skipped as "too soon". The block then waited for the schedule (56 s in 4 of 6 rounds). identity writes are rare and the relay is idempotent, so every mutating request invokes it. chat's adapter has the same debounce; its wakes are rarer and it was left alone. |
| **Safety net** | `rate(1 minute)` unchanged. A lost wake costs lateness, never the event. |
| **Not covered** | identity's SQS consumer (account-deletion step reports) writes no row a user waits on; it keeps the schedule. |
| **Call route cache** | `CALL_ROUTE_TTL_MS` 60 s to 10 s. It is per container, and `BlockChanged` is applied by the SQS consumer (another function), so no invalidation can reach a WebSocket container; the time-to-live is the dependable bound. Ten seconds still absorbs the ICE-candidate burst after an `invite` (D-145's reason for the cache). |

### Cost

- ~$0: one more Lambda invoke per mutating identity request (free tier), no Neon involved.
- A mutating identity request waits for the invoke call to be accepted (tens of ms; 2 s ceiling).
- A block still takes a few seconds (relay, SNS, SQS, consumer), not zero. Numbers in `docs/ops/realtime-latency.md`.
- A warm call can run up to 10 s of extra reads: three per route per 10 s, only while signals keep flowing.


## 53. D-166 — Sent / Delivered / Seen from a real device acknowledgement

*(2026-11-20 — FR-3.7. Research on how WhatsApp, Signal, Telegram, Matrix, Sendbird and Stream model receipts: servers that keep plaintext use a cursor per member; only E2EE apps with a per-message "info" screen pay a row per message per recipient.)*

### Why

1. The data was already a cursor: `conversation_members.last_delivered_seq` and `last_read_seq`, advanced with a monotonic guard (D-09).
2. But `PUT /conversations/:id/read` moved **both** to the same `seq`, so "delivered" meant "read": there was no delivery acknowledgement at all, `lastDeliveredSeq` was not in `MemberDto`, and no event, frame or screen carried it. The sender saw only "Seen by N", or nothing.
3. (1) ∧ (2) → the second tick needs a real acknowledgement and a way to show it, **not** a new table.

### Decision

| | |
|---|---|
| **Model** | Cursor kept. One number per member per conversation, so writes scale with members, not messages × members, and a second device costs nothing. `delivered >= read`: `markRead` also lifts `last_delivered_seq` with `greatest()` in the **same** statement. No migration. |
| **Delivered means** | A device of that member acknowledged **having stored** the message: sent after it lands in the client store from a socket push or a `/sync`, in any conversation, open or not. Not "arrived on a socket" (lost on a crash) and not "was on screen" (that is Seen). |
| **Route** | `PUT /conversations/:id/delivered`, body `{ seq }`, `204`, idempotent. A route of its own, not a `kind` on `/read`: a read is attention and also moves the unread badge, a delivery is a device fact sent for conversations that are not open. Same authorisation as read: the caller's live membership (a former member of D-163 is refused). |
| **Client** | `createDeliveryAcker`: a 300 ms **window** opened by the first message (a trailing debounce would be starved by a busy chat), one request per conversation carrying the highest `seq`, only above what the session already sent, never for the caller's own messages, a failure forgotten and re-sent by the next message. Not persisted: after a reload the first push or sync re-acknowledges and the server publishes nothing if nothing moved. |
| **Event / frame** | `DeliveredAdvanced` (`userId`, `lastDeliveredSeq`, `memberIds`) published **only when the mark actually advanced**; `realtime` rebroadcasts a `DeliveredFrame` to every member **except the acknowledger**. Both additive: an old client ignores an unknown frame `type`, an old consumer ignores an unknown event `type`. No SNS filter exists, so no Terraform change. A read does not publish `DeliveredAdvanced`; the client applies "read implies delivered" to a `ReadFrame`. |
| **Block / former members** | As for reads (D-159, D-163): across a block in a direct conversation the mark still moves for its owner and **nothing is published**; the fan-out list is live members only. Reading `/members` still returns the other person's cursors, as it already did for `lastReadSeq`. |
| **Limit** | `chat.deliver` 1200 per minute per user in `chat.rate_counters` (D-148), also in `terraform/config/limits`. The client batches, so only a script meets it. |
| **Aggregation** | The minimum over the **other live** members: *Delivered* when every one's delivery mark is at or past the message, *Seen* when every read mark is. A direct conversation is the same rule with one member. A member who left is not counted (D-163). |
| **Display** | Under the sender's **newest** message only, and only under their own: *Sent* / *Delivered* / *Seen*, i.e. "Đã gửi" / "Đã nhận" / "Đã xem". The existing "Seen by N" stays under the newest message that was read; "Seen by all" once nobody is left. *Delivered to N of M* is in the detail sheet only. |
| **Detail sheet** | A group's line is a button: the other members as **Seen / Delivered / Not yet delivered**, from the cursors already in `readStateStore`, the first 50 of each and a count of the rest. **No times**: a cursor says that a person is past a message, never when. WhatsApp's Message info shows a time per name because it keeps a receipt per message per recipient; adding times here would mean inventing them, and needs a decision replacing D-09. |
| **Not built** | A setting to hide your own receipts (Phase 2): it must be reciprocal (off means you do not see theirs) and gate **publication** only, never storage, because unread counts need the cursor. |

### Cost

- $0 (NFR-16): no table, no infrastructure, no migration.
- **One extra request per conversation per 300 ms burst per receiving device, and one extra event.** For a message to a group of N members that is up to N acknowledgements, each fanned out to N-1 sockets: N² frames. Fine at the group sizes here; if groups grow, the lever is to stop publishing `DeliveredAdvanced` above a member count and let the roster refresh carry it. The 300 ms window is what keeps it from being one per message.
- A missed acknowledgement costs the sender a tick until the next message, never a wrong one.

## 54. D-167 — a profile cover photo reuses the avatar's storage; the crop editor measures zoom from Fit

*(2026-11-20 — the avatar crop showed a wide screenshot in a circle with nothing to choose what part to keep.)*

### Why

1. The avatar crop could only drag a `cover`-fitted square: no zoom, no way to show the whole photo, no rotation, and a preview as large as nothing it would ever be shown at.
2. The profile card already has a flat blue band where a cover goes. A cover is the same kind of thing as an avatar (a public image the owner chose), so it should cost the same: no new bucket, no new CloudFront behaviour, no new IAM.
3. (1) ∧ (2) → fix the editor once, for every picture it frames, and add the cover as an avatar's twin.

### Decision

| | |
|---|---|
| **Storage** | `avatars/users/<userId>/<uuid>.<ext>`, the avatar's own prefix and key shape. Bucket policy, CloudFront path rule, identity IAM and the `media` purge (D-147) already match it. No Terraform beyond one route key and one throttle. |
| **Column** | `identity.profiles.cover_url text null`, forward-only, additive. Same shape as `avatar_url`: an absolute URL written by the service, never by the client. |
| **API** | `POST /me/cover/upload-url` (201, same body as an avatar's); `PATCH /me { coverKey }` sets, `{ coverUrl: null }` removes; `coverUrl` on `GET /me` and `GET /users/:id`. Additive. |
| **Checks** | Key under the caller's prefix (403 before storage is asked), object exists (404), still `image/webp\|jpeg\|png` and at most `COVER_MAX_BYTES` = `AVATAR_MAX_BYTES` (512 KB). A unit test keeps the two limits equal. |
| **Rate** | `identity.coverUpload` 20 per hour per user (`config/limits` `app`, mirrored in `rate-rules.ts` and checked by a test), and `POST /api/v1/me/cover/upload-url` 5/s burst 10 at the edge, routed in `services.tf`. |
| **Cleanup** | None on replace or remove, like an avatar; the account-deletion saga clears the column and the media step purges the prefix. Cost: orphaned objects of at most 512 KB. |
| **Moderation** | None. Avatars are not moderated; moderation in this system is of messages. |
| **Crop model** | `cropModel.ts`: zoom 1 is Fit, Fill is `fillZoom`, the slider tops out at max(4, Fill); `x` and `y` are fractions of the frame, so stage, previews and output share one `DrawTransform`; the photo is clamped inside the frame on every axis where it is larger than it. A quarter turn resets to Fill. |
| **Output** | Avatar 512 px square, cover 1500 x 500, never upscaled, white where Fit leaves a band; WebP then JPEG, quality 0.85 stepping to 0.5 until the file fits. The picked photo is held at 1600 px while editing and decoded at up to 4096 px to cut. |

### Cost

- ~$0: one more route key and throttle, no new resource.
- A cover and an avatar in one prefix cannot be told apart by key. Acceptable while both are public and owned by the same person; a separate `covers/` prefix would need a CloudFront function change and a bucket-policy change.
- Replacing a cover leaves the old object until the account is deleted.


## 55. D-173 and D-174 — receipt privacy

*(2026-11-20 — FR-3.7 shipped Sent / Delivered / Seen with the toggle deferred as Phase 2; WhatsApp's model: turning receipts off is mutual and leaves Sent and Delivered alone.)*

### Why

1. D-166 left "a setting to hide your own receipts" unbuilt, with two constraints: reciprocal, and publication only, never storage (unread counts need the cursor).
2. The cursor is read by three paths: `GET /conversations/:id/members`, the `ReadAdvanced` event that realtime fans out, and `GET /presence/:userId`. Everything else (unread badge, sync) must keep seeing the truth.
3. (1) ∧ (2) → store two flags, and filter exactly those three paths.

### Decision

| | |
|---|---|
| **Flags** | `identity.profiles.show_read_receipts`, `show_last_seen`, both `boolean not null default true`. Additive; no FK, no CHECK. |
| **Reach chat** | `ProfileChanged` gains `showReadReceipts`, `showLastSeen` (optional on the wire; absent reads as true). `chat.users` gains the same two columns (migration `20261120120000`). The directory writer copies them with the name, newest snapshot wins. analytics, notification and realtime ignore the new fields. |
| **`/members`** | For each other member: if `!(viewer shares && member shares)`, `lastReadSeq` is `0` and `readHidden: true` (omitted otherwise). `lastDeliveredSeq` is untouched. The caller's own row is never masked. |
| **Realtime** | The enricher narrows `ReadAdvanced.memberIds` to the audience: the reader's own devices always, plus other members only when the reader shares and they share. realtime is unchanged. `DeliveredAdvanced` is unfiltered. |
| **Presence** | `online: false` when either side hides last seen; asking about yourself is never filtered; no privacy reader configured fails closed (500) like the block check. |
| **Clients** | Web: Settings > Privacy (two switches, optimistic with rollback); `receiptsFor` / `receiptStatus` exclude `readHidden` members. macOS: Settings window with the same two switches, `seenBy` skips hidden members. |

### Cost

- A toggle applies after one outbox run (the relay is woken after a write, D-165; the schedule is the safety net), so for a moment the old audience still holds.
- Turning receipts off makes "Seen" unreachable for you and for people talking to you in a direct conversation: they stop at Delivered. That is the feature.
- A hidden person is indistinguishable from an offline one, and a `readHidden: true` member discloses *that* someone has receipts off, not what they read.
- $0 (NFR-16): two columns, no table, no infrastructure.
---

## 56. D-175, D-176, D-177 — the friend QR and the group invite link

*(2026-11-20 — Zalo adds a friend by scanning a QR and a group by opening a link; this system had neither.)*

### Why

1. Finding a person means typing a name or an email; finding a group means being added by its owner.
2. A QR and a link are the same idea twice: **a secret in a URL that stands for one capability**. For a person the capability is "ask this person to be friends"; for a group it is "become a member of this group". Both are already what the system does by hand (FR-1.6, FR-2.3), so neither needs a new flow: only a way to name the target without knowing its id.
3. (1) ∧ (2) → two tokens that resolve to an existing action, with the weaker one (a person's) stored plainly and rotatable, and the stronger one (a group's) hashed, bounded and revocable.

### Decision

| | Friend QR (D-175) | Group invite link (D-176) |
|---|---|---|
| **Link** | `https://<origin>/add/<token>` | `https://<origin>/join/<token>` |
| **Token** | 24 random bytes, base64url, kept as issued, one per person, overwritten on rotate | 24 random bytes, base64url, **SHA-256 stored**, one live per group |
| **Endpoints** | `GET /me/qr`, `POST /me/qr/rotate`, `GET /users/by-qr/:token` | `GET`, `POST`, `DELETE /conversations/:id/invite` (owner), `POST /conversations/join/:token` |
| **What a hit does** | the owner's profile; *Add friend* is `POST /friend-requests` | adds a Member at the head, `member_joined` line |
| **Bounds** | rotate; deleted with the account | expiry (default 7 days), max uses, revoke, regenerate |
| **Refusals** | one 404 for every miss; a block answers at the friend request | one 404 for every unusable link or a block; 403 `REMOVED_FROM_GROUP` for someone the owner removed |
| **Rates** | `identity.qrResolve` 60/min, `identity.qrRotate` 10/h | `chat.inviteJoin` 30/h, `chat.inviteManage` 30/h |
| **Migrations** | `identity.friend_qr_tokens`, RLS on | `chat.group_invites` with two indexes, RLS on; `conversation_members.removed_by`, back-filled |

### Cost

- ~$0: no new resource and no new route key. Terraform only gains four `app` limit entries.
- jsQR adds a 130 KB lazy chunk, fetched only when a camera scan starts. The generator was already shipped.
- An owner who loses a group link regenerates it; the alternative (an encrypted copy) is a key to look after for a convenience.
- A friend QR is plaintext in the database. Anyone who can read the table can ask people to be friends with a person, which anyone can already do by user id. Not hashed, so it can be shown again.

### What is not built

Owner approval of joins, Android App Links, an edge throttle on the token routes, and a native scanner plugin (D-177, D-175).

---

## 57. D-181 and D-182 — friends online, with push

*(2026-11-20 — Zalo shows who is online at the top of the contact list and updates it live; D-10 had ruled push out and the Friends screen had no presence at all.)*

### Why

1. D-10 chose pull because push presence is **N×M**: every change notifies everyone who can see the user, and the hardest part of the category is who that is. FR-3.4 only asked for two minutes of accuracy.
2. A friends list changes the question. The audience of a change is not "everyone who can see" but **the friends who are online now and may see**, a short list this system can already compute (D-120, D-159, D-173), and a screen that shows presence is wrong for a minute without push.
3. (1) ∧ (2) → keep D-10's pull as the base and the safety net, and push only the *transitions* (first connection, last disconnection) to the online, eligible friends. No new store.

### Decision

| | |
|---|---|
| **Pull** | `GET /api/v1/presence/friends` returns `{ online: string[] }`. The caller comes from the token; friends from `chat.friendships` (accepted, live), minus `chat.blocks` either way, minus anyone hiding (`chat.users.show_last_seen = false`) and everyone if the caller hides. Intersected with the connected set. Rate `chat.presenceFriends`, edge throttle on the route key. |
| **Event** | `PresenceChanged { eventId, occurredAt, userId, online, audienceIds? }` in `chat/contract/events`, published by the chat WebSocket function (SNS, through the enricher that adds `audienceIds`). New env `EVENTS_TOPIC_ARN` and `sns:Publish` on the WebSocket function. |
| **First / last** | After `register`: online if no *other* connection of the person has a heartbeat in the last 2 minutes. After `forget` (the owner is read first): offline if none remains. The opening or closing connection is excluded from its own check, because the table's index is eventually consistent. A second `$disconnect` finds no owner and announces nothing. |
| **Push** | `realtime`: audience (from the event) ∩ connections live now (cached scan) → `PresenceFrame { userId, online }` to each. "Offline" waits until 8 s after `occurredAt`; before any frame the person's live state is re-read and must equal the event. Dead connections are forgotten like every other push. |
| **Clients** | Web: `useFriendsOnline` (query key `['presence','friends']`, 60 s refetch only while the screen is mounted and the tab is visible, frames through `onChatFrame`, a refetch on reconnect), an `Online (N)` section above the A–Z list, the conversation header from the same cache. macOS: `FriendsOnlineStore` and an *Online* section in the sidebar; the 60 s timer runs only while the app is active; the frame comes through the existing `SocketStore` event. |
| **Not changed** | `GET /presence/:userId`, the heartbeat frame and its 60 s cadence, the 2-minute window (one constant, `PRESENCE_ONLINE_WINDOW_MS`, now shared by the three readers). |

### Security

- The endpoint takes no id: nothing in the path or query is read, so it cannot be asked about a stranger or a stranger's friends. A non-friend is never in the friend list, so is never in the answer, however online.
- A block either way, or a hidden last seen on *either* side, removes the pair from both the pull and the push audience. The filter is one pure function (`domain/friend-presence.ts`) behind one reader, so the two cannot drift apart.
- A hidden, a blocked and an offline friend are indistinguishable (all absent), as in `GET /presence/:userId` (D-159, D-174).
- **Not addressed:** `GET /presence/:userId` itself still answers for any user id (FR-3.4: no friend check, only block and privacy). That is older than this change and the new screen does not use it for strangers; narrowing it is a separate decision.

### Cost

- **Pull:** one Postgres rate-limit upsert per call, plus (cache misses) three small queries per person per minute and one table scan per container per 15 s.
- **Push:** per flip, one friend-list read (three queries) in the WebSocket function, one SNS publish, one `realtime` invocation, one shared scan per container per 15 s and one `PostToConnection` per online friend's connection. A flip does wake chat's Neon compute (the friend read), which the pull already does every minute while a screen is open.
- An "offline" holds a `realtime` invocation for up to 8 s (512 MB, about $0.00007 each) without delaying the batch's chat messages.
- The six other subscriptions gain a filter policy. Terraform is **changed, not applied**, by this change.

---

## 58. D-184 — notification and ai move to their own Neon projects

*(2026-11-20. Amends D-129's "starting with analytics". Terraform is written and **not applied**; nothing is deployed by this change.)*

### Why

D-129 gave a database to each service that read nothing of another's, and began with analytics and chat. notification and ai were left in the Supabase database next to identity, not because they depended on it but because nobody had moved them. That left one failure domain for three services: a Supabase pause (free projects pause after a week idle, D-39) or a migration that locked `identity` took the AI spend ledger, the consent records and the inbox down with sign-in. It also left the "one schema per service in one database" picture true for three of the five data services and false for two, which the report and the data model had to keep explaining.

### The audit (the whole reason this is safe)

1. **What notification and ai read.** Every SQL statement and drizzle table in `services/notification` and `services/ai`: `notification.notifications`, `public.processed_events` (notification only), and `ai.usage_ledger`, `ai.usage_daily`, `ai.consent`, `ai.result_cache`. The only mentions of `identity.profiles` and `chat.*` are comments on uuid columns (D-104: a column names what it refers to, nothing joins it). `MessageSent`, `ReactionAdded` and `AccountDeleted` already carry what the consumer addresses (D-129, D-147).
2. **Who reads theirs.** No other service, script or test queries `notification.*` or `ai.*`. chat reaches ai over HTTP (`/api/v1/ai/*`), never its tables.
3. (1) ∧ (2) → **no replica table, no new consumer, no new event** (D-130 is not needed here). The cut-over is a connection string plus the data.

### Decision

| | |
|---|---|
| **Projects** | `neon_services = ["chat", "analytics", "notification", "ai"]` in `terraform/live/dev/neon.tf`; `neon-dr.tf`, the SSM parameters and `prevent_destroy` follow through `for_each`. Same shape as chat's: free plan, Singapore, 0.25 CU, role `<svc>_owner`, database `<svc>`. |
| **Wiring** | `service_database_environment` gains `notification` and `ai` (`DATABASE_URL` pooled, `DB_TLS = "verify"`). `ai` receives it through `services.tf`'s lookup by service name; the `notification` consumer through `event-bus.tf`. It **replaces** `supabase_environment`'s `DATABASE_URL` (same key, merged later) and adds `DB_TLS`, 14 bytes: no function's environment grows against the 4 KB cap. `needs_supabase` stays, for the JWT settings. |
| **Migrations** | `services/notification/db/migrations/` and `services/ai/db/migrations/` stay the only source. `service-migrate.sh` sends both to Neon (direct URL from SSM `/neon/<svc>-database-url-direct`; locally 54434 and 54435). There was never a double-write period (`supabase/migrations` is empty), so there is nothing for `neon-schema-diff` to compare. New, forward-only, no foreign key, no `CHECK`: `20261120140000_notification_processed_events.sql` (`create table if not exists`, identical to platform's, so Supabase is untouched) and an idempotent `*_enable_rls.sql` for each, as chat and analytics have. |
| **Local** | `neon-notification` (54434), `neon-ai` (54435), added to the one PgBouncer (54439); `make db-reset`, `db-migrate`, `neon-check` and `db-branch` cover them; their integration tests open their own database (`NOTIFICATION_DATABASE_URL`, `AI_DATABASE_URL`) and `tools/dev-server` mounts both on it. |
| **Backups, DR** | `backup.tf` and `dr-restore.tf` gain a target each; the Supabase target is `public`, `identity`, `auth.users`, `auth.identities` and builds the standby from `platform` and `identity`. `tools/backup/tests/unit/targets.test.ts` fails if `neon.tf` and any of the lists (backup, restore, local dump, drill, compose, pooler, migration router) disagree. |
| **Data** | `scripts/copy-service-data.sh` (pause, copy, resume) and `docs/ops/neon-service-cutover.md`. `copy` migrates the target, COPYs every table through a temp table and inserts `ON CONFLICT DO NOTHING` (re-running overwrites nothing the new database wrote), and checks per table that the rows read equal the source's count; `--exact` adds equal totals and an md5 over every row. Supabase is only read. |
| **Stays on Supabase** | `identity.*` and `identity.outbox`: Supabase Auth inserts `auth.users`, and the profile trigger runs in that transaction, so profile creation cannot cross a database (D-130). `auth.*`. `public.processed_events` and `public.service_migrations` for those two. |

### Cost

- **Money:** the projects are free; **the backup module's stale and slow alarms for the two new targets are four CloudWatch alarms, about $0.40 a month** (the account is past the free ten, D-162's note). Nine Neon projects (four services, four DR twins, and `ott-dev`) against a Free-plan cap this change did not verify (believed to be ten): read the console before applying.
- **Compute:** 100 CU-hours a month per project at 0.25 CU is about 16.7 days awake. **notification's database is woken by every `MessageSent`** (the `processed_events` claim, before any notification is written), the same event that wakes chat's, and by every `ReactionAdded`. Under continuous activity that is a second compute held awake. If it runs out, Neon suspends the project until the month ends: the consumer fails, SQS retries, and the records park in the DLQ (an alarm, A5); messaging itself is unaffected (notification is a consumer, not on the send path). ai wakes only on an AI call or a consent change.
- **Latency:** a cold notification or ai call pays Neon's resume, about the same as chat's.
- **Cut-over:** ai answers 429 for the minute the copy takes (throttled to zero); notification's queue holds its events (SQS keeps them four days) and drains into Neon on resume.

### Not done, on purpose

- The old `notification` and `ai` schemas in Supabase are **not dropped** by anything in this change; they are frozen, no longer written, no longer backed up, and a person drops them once the rollback window has passed (`docs/ops/neon-service-cutover.md`, step f).
- Terraform's own `neon_database_url` SSM values hold the connection string in state, as chat's and analytics' do (D-129).
