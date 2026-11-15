# 02 · Component-and-Connector (C&C) Views (Runtime Structure)

This view describes the active runtime components of **ott-chat**, the connectors (protocols, event buses, internal HTTP seams, and presigned media channels) linking them, and end-to-end runtime control/data flows across execution boundaries.

---

## 1. Runtime Topology & Component Catalog

At runtime, **ott-chat** decomposes into stateless synchronous API handlers, persistent WebSocket gateway connections backed by DynamoDB, an SNS/SQS asynchronous event mesh, scheduled transactional outbox pollers, external managed PostgreSQL/Auth instances, and vendor AI APIs.

### Runtime Component-and-Connector Diagram

```mermaid
flowchart LR
  subgraph Clients["Client Processes"]
    Web["Web SPA (React 19)"]
    Admin["Admin SPA (React)"]
    Mac["macOS/iOS Native (Swift)"]
    Droid["Android App (Capacitor 8)"]
  end

  subgraph Edge["AWS Edge & Gateways"]
    CF["CloudFront (ott-chat-dev / ott-admin-dev)"]
    HTTPGW["API Gateway v2 HTTP API (ott-chat-dev)"]
    WSGW["API Gateway v2 WebSocket (ott-chat-ws-dev)"]
  end

  subgraph SyncCompute["Synchronous Compute (AWS Lambda)"]
    LId["ott-identity-dev"]
    LChat["ott-chat-dev"]
    LAnalytics["ott-analytics-dev"]
    LAi["ott-ai-dev"]
    LWs["ott-chat-ws-dev"]
  end

  subgraph AsyncBus["Async Event Backbone"]
    SNS["SNS ott-events-dev-topic (raw delivery)"]
    QNotif["SQS notification + DLQ"]
    QChat["SQS chat + DLQ"]
    QAnalytics["SQS analytics + DLQ"]
    QMod["SQS moderation + DLQ"]
    QReal["SQS realtime + DLQ"]
  end

  subgraph AsyncCompute["Async & Scheduled Compute (AWS Lambda)"]
    SNotif["ott-events-dev-notification"]
    SChat["ott-events-dev-chat"]
    SAnalytics["ott-events-dev-analytics"]
    SMod["ott-events-dev-moderation"]
    SReal["ott-events-dev-realtime"]
    CronId["ott-identity-outbox-dev (1m)"]
    CronChat["ott-chat-outbox-dev (1m)"]
    CronKeep["ott-keepalive-dev (daily)"]
  end

  subgraph Stores["Datastores & External Services"]
    Supa["Supabase (Auth + PG: identity, notification, ai, public)"]
    NeonChat["Neon PG (ott-chat: chat.*)"]
    NeonAnalytics["Neon PG (ott-analytics: analytics.*)"]
    DDB["DynamoDB (ott-connections-dev)"]
    S3["S3 (ott-media-dev / web / admin)"]
    SSM["AWS SSM Parameter Store"]
    LLM["OpenAI / Google Gemini APIs"]
  end

  Web -->|Sign-in only| Supa
  Clients -->|HTTPS| CF
  Clients <-->|WSS| WSGW
  Clients -->|Presigned POST| S3

  CF -->|/* OAC| S3
  CF -->|/uploads/* Signed| S3
  CF -->|/api/v1/* + Origin Secret| HTTPGW

  HTTPGW --> LId
  HTTPGW --> LChat
  HTTPGW --> LAnalytics
  HTTPGW --> LAi
  WSGW <--> LWs

  LId --> Supa
  LId --> S3
  LChat --> NeonChat
  LChat --> DDB
  LChat --> S3
  LChat -->|Publish| SNS
  LChat -->|HTTPS + X-Service-Token| CF
  LAnalytics --> NeonAnalytics
  LAi --> Supa
  LAi --> SSM
  LAi -->|HTTPS| LLM

  LWs --> DDB
  LWs --> NeonChat
  LWs -->|ManageConnections| WSGW

  SNS --> QNotif --> SNotif --> Supa
  SNS --> QChat --> SChat --> NeonChat
  SNS --> QAnalytics --> SAnalytics --> NeonAnalytics
  SNS --> QMod --> SMod
  SMod --> Supa
  SMod -->|PATCH + X-Service-Token| CF
  SNS --> QReal --> SReal
  SReal --> Supa
  SReal --> DDB
  SReal -->|ManageConnections| WSGW

  CronId --> Supa
  CronId -->|Publish| SNS
  CronChat --> NeonChat
  CronChat -->|Publish| SNS
  CronKeep -->|SELECT 1| Supa
```

### Runtime Component Inventory

| Tier | Runtime Component | Primary Trigger / Protocol | Active Responsibilities & Stateful Peers |
|---|---|---|---|
| **Clients** | Web SPA, Admin SPA, Apple App, Android App | HTTPS (`TLS`), WSS (`TLS`), Browser IndexedDB | Authenticates directly against Supabase Auth only (`D-37`); sends commands/queries via `/api/v1/*` through CloudFront; keeps per-user offline cache in IndexedDB (`D-119`) and ephemeral AI summaries/translations in memory (`aiResultsStore`). |
| **Edge** | CloudFront (`ott-chat-dev`, `ott-admin-dev`) | Public HTTPS (`443`) | Single public entry (`D-43` Layer 1); serves S3 web bundles, rewrites SPA/avatar routes via CloudFront Functions, verifies RSA signatures on `/uploads/*`, and injects `X-Ott-Origin-Verify` on `/api/v1/*`. |
| **Gateways** | API Gateway HTTP API (`ott-chat-dev`) | CloudFront HTTPS (`$default` + route map) | Verifies origin secret (`D-99`), applies CORS allowlist (including `https://localhost` for Capacitor `D-127`), and routes to the 4 synchronous HTTP Lambdas. |
| **Gateways** | API Gateway WebSocket (`ott-chat-ws-dev`) | Client WSS (`$request.body.action`) | Holds long-lived WebSocket connections off Lambda compute (`D-02`); invokes `ott-chat-ws-dev` on `$connect`, `$disconnect`, `$default`; exposes `@connections` POST callback API. |
| **Sync Lambda** | `ott-identity-dev` | HTTP API routes (`/me*`, `/users*`, `/contacts*`, `/admin/me`, `/admin/users*`, `/friend-requests*`, `/friends*`, `/blocks*`) | Reads/writes Supabase `identity.*` & `auth.users` lock state (`D-126`), mints avatar S3 upload URLs. |
| **Sync Lambda** | `ott-chat-dev` | HTTP API routes (`/conversations*`, `/presence*`, `/sync`, exact `/admin/moderation`, exact `/ai/translate`, exact `/ai/summarize`) | Reads/writes Neon `chat.*`, verifies membership synchronously (`D-49`), writes `chat.messages` with DB-assigned `seq`, signs S3 upload POST (`createPresignedPost`) & CloudFront media URLs (`D-50`, `D-117`), queries DynamoDB presence, publishes chat events to SNS, and delegates chat AI prompts to `services/ai`. |
| **Sync Lambda** | `ott-analytics-dev` | HTTP API routes (`/analytics/*`) | Serves daily metrics and admin user rollups from Neon `ott-analytics`. |
| **Sync Lambda** | `ott-ai-dev` | HTTP API routes (`/ai/*`: `/status`, `/moderate`, `/generate`, `/embed`, `/transcribe`, `/consent`) | Enforces SSM kill switches, explicit user consent, SHA-256 non-PII response caching, atomic micro-USD reservation/settlement on Supabase `ai.*`, secret redaction, and OpenAI/Gemini invocation. |
| **Sync Lambda** | `ott-chat-ws-dev` | WebSocket `$connect`, `$disconnect`, `$default` | Authenticates WS handshake JWT, writes/deletes DynamoDB connection rows, throttles typing indicators (`3s` window in `tryRecordTyping`), and pushes `TypingFrame` directly via `@connections` (`D-11`). |
| **Async SQS** | `ott-events-dev-notification` | SQS (`MessageSent`, `ReactionAdded`) | Creates unread in-app notifications and coalesces rapid reactions on Supabase `notification.notifications`; deduplicates via Supabase `public.processed_events`. |
| **Async SQS** | `ott-events-dev-chat` | SQS (`ProfileChanged`, `AdminChanged`, `BlockChanged`) | Replicates directory/admin/block projections into Neon `chat.users` and `chat.blocks` using newest-wins `occurredAt` comparison. |
| **Async SQS** | `ott-events-dev-analytics` | SQS (`MessageSent`, `ReactionAdded`, `ProfileChanged`, `AdminChanged`, `ConversationChanged`) | Aggregates daily activity counts into Neon `ott-analytics` (`analytics.*`), ignoring system messages and deduplicating against local `public.processed_events`. |
| **Async SQS** | `ott-events-dev-moderation` | SQS (non-system `MessageSent`) | Scans sent text for Tier 1 + Tier 2 banned terms; calls `chat` `PATCH /api/v1/conversations/:id/messages/:messageId` to retract violations ("act, then mark" in `moderateMessage`). |
| **Async SQS** | `ott-events-dev-realtime` | SQS (`MessageSent`, `ReactionAdded`, `ReactionRemoved`) | Queries DynamoDB `ott-connections-dev` (`userId-index`) for conversation members, pushes `MessageFrame` / `ReactionFrame` to all open devices via `@connections`, and forgets `410 Gone` sockets. |
| **Scheduled** | `ott-identity-outbox-dev`, `ott-chat-outbox-dev`, `ott-keepalive-dev` | EventBridge (`rate(1 minute)` outbox, daily keepalive) | Polls `identity.outbox` (Supabase) and `chat.outbox` (Neon `ott-chat`) to publish state events reliably to SNS; pings Supabase daily (`SELECT 1`) while allowing Neon free tier to scale to zero. |

---

## 2. Connector Catalog & Protocol Contracts

### 2.1 Edge HTTPS REST Connector (`/api/v1/*`)
- **Route Ownership & Specificity Precedence:** API Gateway v2 evaluates exact path matches ahead of proxy wildcards:
  - `ott-chat-dev` owns exact `/api/v1/admin/moderation` (overriding `ott-identity-dev`'s `/api/v1/admin/{proxy+}`) and exact `/api/v1/ai/translate` + `/api/v1/ai/summarize` (overriding `ott-ai-dev`'s `/api/v1/ai/{proxy+}`), ensuring membership/history authorization stays inside `chat` (`D-143`).
- **Headers & Security Contract:** CloudFront strips external spoofs and injects `X-Ott-Origin-Verify`; API Gateway enforces matching secret + CORS origin list (`https://localhost` for Capacitor Android + web domains). Authenticated handlers verify Supabase JWT via module-top-level JWKS cache in `@platform/http`.
- **Versioning (`NFR-17`):** Every route carries `/v1/` to preserve compatibility for packaged native clients that cannot be force-updated.

### 2.2 Full-Duplex WebSocket & `@connections` Connector
- **Protocol:** `wss://<ws-domain>/dev?token=<jwt>` handled by API Gateway v2 WebSocket (`$request.body.action`).
- **Inbound Commands (Client → `ott-chat-ws-dev`):** `heartbeat` (refreshes DynamoDB `expiresAt` TTL via `recordHeartbeat`) and `typing` (rate-limited per connection/conversation via `tryRecordTyping` 3s check, then reads `chat.conversation_members` and posts ephemeral `TypingFrame` directly to peers — typing is never persisted or sent to SNS per `D-11`).
- **Outbound Push Frames (`services/chat/contract/api/socket.ts`):** TypeScript discriminated union: `MessageFrame | ReactionFrame | ReadFrame | PresenceFrame | TypingFrame`. (`PresenceFrame` exists in the union as an unused/reserved member; online status uses pull `GET /api/v1/presence/:userId`.)
- **Self-Healing Delivery:** Whenever `@connections PostToConnection` returns HTTP `410 Gone`, `ott-events-dev-realtime` (or `chat-ws`) removes that stale `connectionId` from `ott-connections-<env>`.

### 2.3 Async Pub/Sub Event Bus (`SNS → SQS + DLQ`)
- **Delivery Semantics:** SNS `ott-events-<env>-topic` (`raw_message_delivery = true`) fans out at-least-once to five SQS queues. Every Lambda reports partial `batchItemFailures`, deduplicates via `INSERT ... ON CONFLICT (event_id, handler) DO NOTHING` (`D-56`), and retries failed items up to `maxReceiveCount = 3` before routing to a per-queue DLQ (14-day retention, `redrivePermission = byQueue`, CloudWatch alarm on `ApproximateNumberOfMessagesVisible > 0` per `D-57`).
- **Event Catalog & Producer–Consumer Matrix:**

| Event Type | Contract Package | Producer Mechanism | Consuming Queues | Key Synchronization Rule |
|---|---|---|---|---|
| `MessageSent` | `@chat/contract/events/message-sent.ts` | `chat` HTTP (`POST /messages`) → SNS | `realtime`, `notification`, `analytics`, `moderation` | Carries server-assigned `seq`; `analytics` & `moderation` skip system messages. |
| `ReactionAdded` | `@chat/contract/events/reaction-added.ts` | `chat` HTTP → SNS | `realtime`, `notification`, `analytics` | `notification` coalesces repeated reactions into `coalesce_count`. |
| `ReactionRemoved` | `@chat/contract/events/reaction-removed.ts` | `chat` HTTP → SNS | `realtime` | Removes reaction UI state on connected devices. |
| `ConversationChanged` | `@chat/contract/events/conversation-changed.ts` | `chat.conversations` trigger → `chat.outbox` → `ott-chat-outbox-dev` → SNS | `analytics` | Replicates conversation dimension (`analytics.conversations`). |
| `ProfileChanged` | `@identity/contract/events/profile-changed.ts` | `identity.profiles` trigger → `identity.outbox` → `ott-identity-outbox-dev` → SNS | `chat`, `analytics` | Newest-wins upsert (`occurredAt`) updating replicated user directories. |
| `AdminChanged` | `@identity/contract/events/admin-changed.ts` | `identity.admins` trigger → `identity.outbox` → `ott-identity-outbox-dev` → SNS | `chat`, `analytics` | Synchronizes `is_admin` projection across DBs. |
| `BlockChanged` | `@identity/contract/events/block-changed.ts` | `identity.blocks` trigger → `identity.outbox` → `ott-identity-outbox-dev` → SNS | `chat` | Synchronizes `chat.blocks` used to reject 1-to-1 sends (`403 BLOCKED`). |

> **Retraction behavior (descriptive fact):** Retracting a violating or user-retracted message updates `retracted_at`/`retracted_by`/`retracted_reason` and increments `changed_seq` in `chat.messages`; no `MessageRetracted` SNS event or WebSocket frame is emitted in the current codebase, so clients reconcile retractions via `GET /api/v1/sync?since=<seq>` and history fetches.

### 2.4 Service-to-Service Internal HTTP Connectors (`X-Service-Token`)
- **`chat` → `ai` (`createAiHttpClient`):** Calls `POST /api/v1/ai/generate` through CloudFront (`X-Service-Token` + origin verification) passing anonymized prompts, user id, feature key, and idempotency key (`D-143`).
- **`moderation` → `chat` (`createHttpRetractionClient`):** Calls `PATCH /api/v1/conversations/:id/messages/:messageId` through CloudFront (`CHAT_API_BASE_URL` + `X-Service-Token`) when async moderation detects prohibited content.

### 2.5 Direct Media Transfer & Signed Delivery Connectors (`D-50`, `D-53`, `D-117`)
- **Zero-Lambda Byte Plane:** Lambda never proxies upload or playback payloads (Hard Rule 10).
- **Upload Contract:** `POST` presign handler returns an S3 `createPresignedPost` policy expiring in 5 minutes, scoped to `uploads/<userId>/<uuid>`, `Content-Type`, and `content-length-range`.
- **Commit & Playback Contract:** Before inserting a media message, `chat` executes S3 `HeadObject` (`D-53`) to prove key existence and uploader prefix. Viewing returns a CloudFront Key Group RSA-signed URL valid 1–2 hours with compression disabled (`compress = false`) on `/uploads/*` so video `Range` seeks succeed seamlessly (`D-50`). Avatars (`/avatars/*`) are public immutable objects served unsigned through OAC.

### 2.6 External AI Vendor Connector (`services/ai`)
- **Vendor Abstraction:** Configured at boot via `AI_PROVIDER` (`openai` | `google`), binding `OpenAI` HTTP adapters or `@google/genai/web` Google Gemini adapters (`D-142`).
- **Protection Controls:** Fail-closed SSM feature flags (`30s` TTL); atomic quota reservation row (`ai.usage_ledger` `'reserved'` with `expires_at` 60s TTL, `'settled'` on success, `'cancelled'` on failure, `'reaped'` on expiry) enforcing `$0.05/day` per user and `$2.00/day` system caps; bounded retry with exponential backoff capped by `maxRetryWaitMs`; normalized `429 RATE_LIMITED` (`retryAfterSec`, `resetAt`) / `503` errors; two-pass secret/token redactor stripping keys before logging or surfacing errors.

---

## 3. Runtime Data & Control Flows

### Flow 1: Message Write Path, Fast Ack, and Async Multi-Consumer Fan-Out

Optimizes p50 delivery latency (`NFR-1`, `D-07`) by committing the message to Neon and returning immediately after assigning `seq`, while pushing WebSocket frames, notifications, analytics, and moderation asynchronously.

```mermaid
sequenceDiagram
  autonumber
  participant C as Client App
  participant CF as CloudFront + HTTP API
  participant ChatL as ott-chat-dev (Lambda)
  participant Neon as Neon PG (ott-chat)
  participant SNS as SNS (ott-events-dev-topic)
  participant Real as SQS -> ott-events-dev-realtime
  participant DDB as DynamoDB (ott-connections-dev)
  participant WS as API GW @connections
  participant Recip as Recipient Devices
  participant Notif as SQS -> notification / analytics / moderation

  C->>CF: POST /api/v1/conversations/:id/messages (JWT, clientMsgId, body)
  CF->>ChatL: Forward + X-Ott-Origin-Verify
  ChatL->>ChatL: Verify JWT + findTier1Term(body) sync policy check
  ChatL->>Neon: TX: check membership + blocks, INSERT message (assign seq)
  Neon-->>ChatL: Committed row (seq, id, createdAt)
  ChatL->>SNS: Publish MessageSent event
  ChatL-->>CF: 201 Created (seq) - sender ack
  CF-->>C: Message confirmed (sent)

  par Asynchronous SQS Fan-Out
    SNS->>Real: Deliver MessageSent
    Real->>DDB: Query userId-index for member connectionIds
    Real->>WS: PostToConnection (MessageFrame)
    WS-->>Recip: Push MessageFrame via WSS
    Note over Real,DDB: On 410 Gone, Real deletes stale connectionId
  and
    SNS->>Notif: Deliver MessageSent (parallel queues)
    Note over Notif: Deduplicate via (event_id, handler) in processed_events
  end
```

### Flow 2: Direct-to-S3 Media Upload and Signed `Range` Video Playback

Keeps large binary objects off AWS Lambda while guaranteeing upload ownership (`D-53`) and uninterrupted HTTP byte-range streaming (`D-50`).

```mermaid
sequenceDiagram
  autonumber
  participant C as Client App
  participant ChatL as ott-chat-dev (Lambda)
  participant S3 as S3 (ott-media-dev-*)
  participant Neon as Neon PG (ott-chat)
  participant CF as CloudFront (/uploads/* Signed)

  C->>ChatL: Request upload URL (contentType, contentLength)
  ChatL->>S3: createPresignedPost (5m TTL, prefix uploads/<userId>/, size range)
  ChatL-->>C: Presigned POST fields + S3 object key
  C->>S3: Multipart POST media bytes directly (bypasses Lambda)
  S3-->>C: 204 No Content

  C->>ChatL: POST /api/v1/conversations/:id/messages (attachmentKey)
  ChatL->>S3: HeadObject(attachmentKey) verify existence & user prefix
  S3-->>ChatL: Metadata OK
  ChatL->>Neon: INSERT message referencing attachmentKey
  ChatL-->>C: 201 Created

  C->>ChatL: Request history / media view URL
  ChatL->>ChatL: RSA sign CloudFront URL (Key Group, 1-2h TTL)
  ChatL-->>C: Signed https://<cf>/uploads/... URL
  C->>CF: GET /uploads/... (Range: bytes=0-...)
  CF->>S3: Fetch via Origin Access Control (OAC)
  CF-->>C: 206 Partial Content (supports video seeking)
```

### Flow 3: On-Demand AI Summary/Translation & Async Detect-and-Retract Moderation

Illustrates the two-service AI seam (`chat` enforces conversation authorization and PII anonymization; `ai` enforces budget, consent, caching, and LLM calls) alongside post-send moderation retraction (`FR-7`, `FR-10`, `D-142`, `D-143`).

```mermaid
sequenceDiagram
  autonumber
  participant C as Client App
  participant ChatL as ott-chat-dev (Lambda)
  participant AiL as ott-ai-dev (Lambda)
  participant SSM as AWS SSM (/ott-chat/dev/ai-*)
  participant Supa as Supabase PG (ai.*)
  participant LLM as OpenAI / Google Gemini
  participant ModL as SQS -> ott-events-dev-moderation

  Note over C,LLM: Path A - On-Demand Summary / Translate
  C->>ChatL: POST /api/v1/ai/summarize or /ai/translate (JWT)
  ChatL->>ChatL: Verify membership & msg >= joinedAtSeq (403 if pre-join)
  ChatL->>ChatL: Filter deleted/retracted, anonymize senders to Speaker N
  ChatL->>AiL: POST /api/v1/ai/generate (X-Service-Token, anonymized prompt)
  AiL->>SSM: Read kill switch & feature flag (30s cache, fail-closed)
  AiL->>Supa: Check ai.consent (user_id, feature, provider) & ai.result_cache (SHA-256)
  alt Cache Miss & Consent Valid
    AiL->>Supa: Atomic INSERT ai.usage_ledger ('reserved') & check $0.05 user / $2.00 system daily caps
    AiL->>LLM: Generate text (bounded retry, 2-pass secret redactor)
    LLM-->>AiL: Result + token usage
    AiL->>Supa: Settle ai.usage_ledger, update ai.usage_daily, write ai.result_cache (24h, no raw prompt)
  end
  AiL-->>ChatL: Generated output (429 with retryAfterSec/resetAt if capped)
  ChatL-->>C: Translated/summarized response (stored only in memory aiResultsStore)

  Note over C,ModL: Path B - Async Moderation Detect-and-Retract
  ModL->>ModL: Check non-system MessageSent against Tier 1 + Tier 2 policy
  alt Violation Detected
    ModL->>ChatL: PATCH /api/v1/conversations/:id/messages/:messageId (X-Service-Token)
    ChatL->>ChatL: Set retracted_at / retracted_by / retracted_reason & bump changed_seq
    ModL->>Supa: Mark (event_id, handler) in public.processed_events ("act, then mark")
    C->>ChatL: GET /api/v1/sync?since=<seq> (reconciles retracted state)
  end
```

### Flow 4: Transactional Outbox Cross-Database Directory Synchronization (`D-129`, `D-130`)

Keeps Supabase `identity` decoupled from Neon `ott-chat` and Neon `ott-analytics` while surviving SNS/SQS failures and out-of-order deliveries.

```mermaid
sequenceDiagram
  autonumber
  participant C as Client App
  participant IdL as ott-identity-dev
  participant Supa as Supabase PG (identity.*)
  participant OutboxCron as ott-identity-outbox-dev (1m)
  participant SNS as SNS (ott-events-dev-topic)
  participant ChatSqs as ott-events-dev-chat (SQS)
  participant NeonChat as Neon PG (ott-chat)
  participant AnSqs as ott-events-dev-analytics (SQS)
  participant NeonAn as Neon PG (ott-analytics)

  C->>IdL: Update Profile / Admin / Block
  IdL->>Supa: TX: UPDATE table + Trigger INSERT INTO identity.outbox (published_at=NULL)
  IdL-->>C: 200 OK

  loop Every 1 minute (EventBridge)
    OutboxCron->>Supa: SELECT unpublished rows FROM identity.outbox
    OutboxCron->>SNS: Publish ProfileChanged / AdminChanged / BlockChanged
    OutboxCron->>Supa: UPDATE identity.outbox SET published_at = NOW()
  end

  par Downstream Eventual Projections (~1m lag)
    SNS->>ChatSqs: Consume event
    ChatSqs->>NeonChat: Newest-wins upsert (chat.users / chat.blocks by occurredAt)
  and
    SNS->>AnSqs: Consume event
    AnSqs->>NeonAn: Deduplicate (public.processed_events) + upsert analytics.users
  end
```

---

## Navigation

- **Previous:** [01-module-views.md](./01-module-views.md) — Static decomposition, dependency rules, ports, and schema ownership.
- **Next:** [03-allocation-views.md](./03-allocation-views.md) — Cloud deployment, 7-layer security, packaging/CI-CD pipelines, and team work assignment.
