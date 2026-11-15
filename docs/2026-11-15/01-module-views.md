# 01 · Module Views (Static Structure)

This view describes the static organization of the **ott-chat** codebase into source modules, permitted dependency edges, interface generalizations, and global data structures with schema ownership. It serves as the primary reference for software developers, code reviewers, and refactoring decisions.

---

## 1. Decomposition View (`is-part-of`)

At the top level, **ott-chat** is a `pnpm` workspace monorepo structured around business domains ("screaming architecture") at the workspace root and Clean Architecture layers inside each service (`ADR-001`).

### Repository Decomposition Diagram

```mermaid
flowchart TD
  Repo["ott-chat Monorepo"]

  Repo --> Kernel["kernel/ (@ott/kernel) - Pure primitives, zero I/O"]
  Repo --> Platform["platform/ (@ott/platform) - Shared HTTP, Postgres, Storage, Logger, JWT"]
  Repo --> Services["services/ (7 Domain Services)"]
  Repo --> Clients["clients/ (4 Client Applications)"]
  Repo --> Tools["tools/ (dev-server, keepalive)"]
  Repo --> Infra["terraform/ & scripts/ (IaC & Release Scripts)"]

  Services --> SIdentity["services/identity"]
  Services --> SChat["services/chat"]
  Services --> SAnalytics["services/analytics"]
  Services --> SAi["services/ai"]
  Services --> SNotif["services/notification"]
  Services --> SMod["services/moderation"]
  Services --> SRealtime["services/realtime"]

  SChat --> ChatContract["contract/ - Public API & Event Contracts"]
  SChat --> ChatInternal["internal/ - Private Service Implementation"]
  SChat --> ChatDb["db/migrations/ - Schema Migrations"]
  SChat --> ChatTests["tests/ - unit/ & integration/"]

  ChatInternal --> Domain["domain/ - Entities & Value Rules (pure)"]
  ChatInternal --> App["application/ - Use Cases & Ports"]
  ChatInternal --> Adapters["adapters/ - inbound/ & outbound/"]
  ChatInternal --> Entrypoints["entrypoints/ - http/, ws/, sqs/, outbox/"]

  Clients --> CWeb["clients/web (React 19 SPA)"]
  Clients --> CAdmin["clients/admin (React Admin SPA)"]
  Clients --> CMac["clients/macos (SwiftPM macOS 14 / iOS 17)"]
  Clients --> CMobile["clients/mobile (Capacitor 8 Android)"]
```

### Standard Service Anatomy

Every service in `services/<name>/` follows a uniform four-part layout so any developer can navigate any service predictably:

| Subfolder | Visibility | `is-part-of` Contents & Responsibility |
|---|---|---|
| `contract/` | **Public** | The **only** module other services or clients may import: domain event schemas (`contract/events/*`), WebSocket/API shapes (`contract/api/*`), and shared deterministic policies (e.g., `services/moderation/contract/policy.ts`). |
| `internal/domain/` | Private | Core entities, value invariants, error predicates, and deterministic domain logic using standard library + `@kernel/*` only. Zero I/O, zero AWS SDK, zero database drivers. |
| `internal/application/` | Private | Use cases and outbound/inbound **Port interfaces** (`ports.ts`). Orchestrates domain behavior via injected interfaces without knowing HTTP, Postgres, SQS, or LLM vendors. |
| `internal/adapters/` | Private | Concrete implementations of ports: `inbound/` (`http/`, `ws/`, `sqs/`) translating transport requests to use-case inputs, and `outbound/` (`store/`, `connections/`, `events/`, `media/`, `ai/`, `ssm/`, `openai/`, `google/`, `http/`) talking to external systems. |
| `internal/entrypoints/` | Private | Composition roots wiring module-top-level pools/clients to concrete adapters and use cases, split by deployment trigger (`http/`, `ws/`, `sqs/`, `outbox/`). Exports both Lambda handlers (`lambda.ts`) and Express/local runners (`main.ts` / `routes.ts`). |
| `db/migrations/` | Private | Forward-only timestamped SQL migrations owned exclusively by that service (`<timestamp>_<owner>_<what>.sql`). |
| `tests/` | Private | `unit/` (fast, mocked ports, no Docker) and `integration/` (real Postgres / LocalStack containers). |

### Workspace Element Catalog

| Element | Path | Alias (`tsconfig.base.json`) | Primary Responsibility |
|---|---|---|---|
| **Kernel** | [`kernel/`](../../kernel/) (`@ott/kernel`) | `@kernel/*` | Pure primitives (`clock.ts`, `errors.ts`, `id.ts`, `result.ts`, `index.ts`). Zero external runtime dependencies or I/O. |
| **Platform** | [`platform/`](../../platform/) (`@ott/platform`) | `@platform/*` | Non-business infrastructure adapters: `src/http/` (`authenticate`, `authenticate-admin`, `handle`, `origin`, `respond`, `router`, `service-token`, `validate`, `types`), `src/postgres/` (`client`, `errors`, `outbox`), `src/storage/` (`public-object-store`), `config.ts`, `jwt.ts`, `logger.ts`, plus baseline SQL migration `platform/db/migrations/20261029130000_platform_baseline.sql`. |
| **Identity Service** | [`services/identity/`](../../services/identity/) | `@identity/*` | Profiles, friend requests (`D-120`), blocks, admin directory & user account lock/unlock audit (`D-125`, `D-126`), account deletion records, avatar object storage, and transactional `identity.outbox`. |
| **Chat Service** | [`services/chat/`](../../services/chat/) | `@chat/*` | Direct & group conversations, membership authorization (`D-49`), sequence-ordered messages (`seq`), reactions, read/delivered cursors, delta `GET /v1/sync`, presence queries, media upload/view signing (`D-50`, `D-53`), WebSocket typing/heartbeat (`D-11`), chat-level `/ai/translate` & `/ai/summarize` (`D-143`), `chat.outbox`, and replicated `users`/`blocks` directory projections. |
| **Realtime Service** | [`services/realtime/`](../../services/realtime/) | `@realtime/*` | Asynchronous WebSocket fan-out worker consuming SNS→SQS chat events (`MessageSent`, `ReactionAdded`, `ReactionRemoved`), resolving open device connections from DynamoDB, pushing frames via API Gateway `@connections`, and pruning stale `410 Gone` connections. |
| **Notification Service** | [`services/notification/`](../../services/notification/) | `@notification/*` | Asynchronous inbox notification creation on `MessageSent` and coalescing on `ReactionAdded` per recipient/message (`coalesce_count`). |
| **Moderation Service** | [`services/moderation/`](../../services/moderation/) | `@moderation/*` | Tier 1 banned-term policy (`contract/policy.ts` reused synchronously by `chat`), plus async Tier 1 + Tier 2 post-send message inspection triggering retraction via `chat` HTTP API (`FR-7`). |
| **Analytics Service** | [`services/analytics/`](../../services/analytics/) | `@analytics/*` | Event-driven daily KPI projections (`daily_user_activity`, `daily_conversation_activity`, `daily_reactions`) and query APIs (`/messages-per-day`, `/dau`, `/by-kind`, `/reactions`, `/top-groups`, `/registrations-per-day`, `/me`, `/admin/by-user`). |
| **AI Service** | [`services/ai/`](../../services/ai/) | `@ai/*` | Provider-agnostic AI gateway enforcing SSM fail-closed kill switches, per-user/system atomic daily spend limits (`$0.05` user / `$2.00` system), explicit privacy consent (`2026-11-15`), SHA-256 non-PII response caching, 2-pass secret redaction, and OpenAI / Google Gemini adapters (`D-142`). |
| **Web Client** | [`clients/web/`](../../clients/web/) | `@web/*` | React 19 + TypeScript + Vite + Tailwind web application; uses TanStack Query for HTTP requests, Zustand for pushed WebSocket state (`ADR-007`), IndexedDB (`idb`) per-user cache (`D-119`), and in-memory `aiResultsStore` cleared on sign-out (`D-143`). |
| **Admin Client** | [`clients/admin/`](../../clients/admin/) | `@admin/*` | Separate React SPA administrative portal (`D-125`) managing user locks, moderation triggers, and admin analytics. |
| **Apple Client** | [`clients/macos/`](../../clients/macos/) | SwiftPM targets | Native multiplatform Swift Package (`macOS 14` / `iOS 17`) mirroring Clean Architecture targets (`OttKernel`, `OttDomain`, `OttApplication`, `OttAdapters`, `OttPlatform`, `OttComposition`, `OttAppUI`/`OttApp`, `OttAdminUI`/`OttAdmin`). |
| **Mobile Client** | [`clients/mobile/`](../../clients/mobile/) | `@ott/mobile` | Capacitor 8 Android shell (`vn.phufamily.ottchat`) bundling `clients/web/dist` under origin `https://localhost` (`D-127`). |
| **Tools** | [`tools/dev-server/`](../../tools/dev-server/), [`tools/keepalive/`](../../tools/keepalive/) | `@keepalive/*` | Combined Express + `ws` local development runtime proving compute portability off Lambda; daily Supabase free-tier keepalive ping (`SELECT 1`). |
| **E2E Suite** | [`tests/e2e/`](../../tests/e2e/) | `@e2e/*` | Playwright verification targeting both local dev servers and deployed CloudFront environments (`ADR-005`). |

---

## 2. Layered & Dependency View (`depends-on` & Constraints)

All dependencies inside **ott-chat** point strictly inward toward stable business abstractions, and horizontally across services *only* through public `contract/` folders. Relative parent-traversal imports (`../..`) are banned by ESLint; every cross-layer or cross-module import must resolve through explicit `@` path aliases defined in [`tsconfig.base.json`](../../tsconfig.base.json).

### Dependency Direction Diagram

```mermaid
flowchart LR
  subgraph Outer["Volatile Outer Rings (Entrypoints & Adapters)"]
    Entry["internal/entrypoints/*"]
    Inbound["internal/adapters/inbound/*"]
    Outbound["internal/adapters/outbound/*"]
    Plat["platform/ (@platform/*)"]
  end

  subgraph Core["Protected Inner Core (Business Logic)"]
    App["internal/application/*"]
    Dom["internal/domain/*"]
    Kern["kernel/ (@kernel/*)"]
  end

  subgraph Cross["Public Cross-Module Seams"]
    Contract["services/*/contract/*"]
    Clients["clients/*"]
  end

  Entry --> Inbound
  Entry --> Outbound
  Entry --> App
  Entry --> Plat
  Inbound --> App
  Inbound --> Plat
  Outbound --> App
  Outbound --> Plat
  Outbound --> Contract
  App --> Dom
  App --> Kern
  App --> Contract
  Dom --> Kern
  Plat --> Kern
  Clients --> Contract
  Clients --> Kern
```

### Prescriptive Dependency Constraints

Enforced automatically on every `make ci` run by [`.dependency-cruiser.cjs`](../../.dependency-cruiser.cjs) (and proved resilient to silent bypasses via `make lint-arch-verify`):

| Rule ID | Severity | Prescriptive Constraint | Rationale |
|---|---|---|---|
| `rule-1-domain-is-pure` | Error | `services/*/internal/domain` may import only itself, `kernel/`, `@types/*`, and Node core modules. | Domain invariants stay pure, deterministic, and portable. |
| `rule-2-application-never-imports-adapters` | Error | `services/*/internal/application` must never import `internal/adapters`. | Use cases depend strictly on Port interfaces (Dependency Inversion), keeping business flows testable offline. |
| `rule-3-adapters-never-import-each-other` | Error | Sibling adapter groups (`inbound/http`, `inbound/ws`, `inbound/sqs`, `outbound/store`, `outbound/events`, etc.) must not import one another. | Swapping Postgres, S3, SNS, or an AI provider affects only one isolated adapter folder. |
| `rule-4-no-service-reaches-into-another` | Error | Service `A` must not import `services/B/internal/`. Only `services/B/contract/` is permitted. | Prevents hidden tight coupling and protects future extraction into independent repositories/deployments. |
| `rule-4-clients-never-reach-service-internal` | Error | `clients/*` must not import `services/*/internal/`. Only `contract/` (and `kernel/`) may cross to frontends. | Prevents backend internals from leaking into client bundles and enforces `D-68`. |
| `rule-5-application-never-imports-shared-platform` | Error | `domain/` and `application/` must never import `platform/`. | `@platform/*` touches HTTP, Postgres, and storage I/O; business logic remains infrastructure-blind. |
| `rule-6-aws-stays-at-the-edge` | Error | `domain/`, `application/`, and `adapters/inbound/` cannot import `@aws-sdk/*` or `@types/aws-lambda`. | Restricts AWS runtime SDK coupling to `adapters/outbound/` and `entrypoints/` (enabling `tools/dev-server`). |
| `no-circular` | Error | Circular dependencies are forbidden anywhere across `services/`, `platform/`, `kernel/`, and `clients/`. | Prevents initialization deadlocks and layered erosion. |
| `no-orphans` | Warn | Flags unreferenced internal source files (excluding tests, configs, entrypoints, migrations, contracts). | Surfaces dead code early. |
| **Apple Client Mirror** | Build Error | `Package.swift` in `clients/macos/` enforces target isolation via `--explicit-target-dependency-import-check error` plus `ArchitectureTests`. | Applies identical inward dependency guarantees (`OttKernel` ← `OttDomain` ← `OttApplication` ← `OttAdapters`/`OttPlatform` ← `OttComposition`) to native Apple apps. |

### Quantitative Coupling & Stability Metrics

From the recorded dependency-cruiser metrics snapshot in [`docs/reference/architecture-audit-2026-10.md`](../reference/architecture-audit-2026-10.md) (`I = Ce / (Ca + Ce)`, where `0%` = maximally depended upon / stable core and `100%` = pure leaf / unstable shell):

> **Scope note:** This audit covers `kernel`, `platform`, and the 6 backend services present in October 2026 (`analytics`, `chat`, `identity`, `moderation`, `notification`, `realtime`). `services/ai` was added in November 2026 following the same layered layout, and is not included in the October table.

| Module / Layer | Afferent (`Ca`) | Efferent (`Ce`) | Instability (`I`) | Architectural Interpretation |
|---|---|---|---|---|
| `kernel/` | `183` | `0` | **`0%`** | Maximally stable core shared across all backend services, `platform`, and frontends without outbound drag. |
| `platform/` overall (`postgres` / `http`) | — | — | **`18%`** (`7%` / `19%`) | Shared infrastructure ring; stable enough for all adapters without leaking upward into `application/`. |
| `services/analytics` (`domain` / `app` / `adapters` / `entry`) | — | — | **`0%` / `56%` / `92%` / `100%`** | Textbook strictly increasing instability profile from domain (`0%`) to Lambda entrypoints (`100%`). |
| `services/chat` (`domain` / `app` / `adapters` / `entry`) | `chat/app`: — | `chat/app`: `108`, `chat/adapters`: `198` | **`11%` / `69%` / `89%` / `100%`** | Largest subsystem (99 modules in `chat/internal`); highest outbound adapter surface due to HTTP, WS, media, DynamoDB, SNS, and AI integrations. |
| `services/identity` (`domain` / `app` / `adapters` / `entry`) | — | — | **`14%` / `63%` / `92%` / `100%`** | Clean monotonic gradient from entities to edge triggers. |
| `services/moderation` (`domain` / `app` / `adapters` / `entry`) | — | — | **`0%` / `50%` / `78%` / `100%`** | Small focused pipeline; `contract/policy.ts` exports pure Tier 1 matcher. |
| `services/notification` (`domain` / `app` / `adapters` / `entry`) | — | — | **`20%` / `58%` / `87%` / `100%`** | Monotonic gradient; slightly higher domain `I` due to `@kernel/*` type imports. |
| `services/realtime` (`domain` / `app` / `adapters` / `entry`) | — | — | **`0%` / `71%` / `86%` / `100%`** | Stateless fan-out coordinator reading connections + posting frames. |

Every single audited service exhibits **strictly monotonic increasing Instability** (`domain` 0–20% < `application` 50–71% < `adapters` 78–92% < `entrypoints` 100%), validating the Stable Dependencies Principle quantitatively.

---

## 3. Generalization & Port–Adapter View (`is-a`)

Business use cases depend on abstract TypeScript interfaces (`ports.ts`) in `internal/application/`, while concrete classes or factory closures implementing those interfaces live in `internal/adapters/` and are bound at startup in `internal/entrypoints/`.

### Port-to-Adapter Hierarchy (`services/ai` & `services/chat` Example)

```mermaid
classDiagram
  class TextProviderPort {
    <<interface>>
    +generateText(req)
  }
  class ModerationProviderPort {
    <<interface>>
    +moderateText(req)
  }
  class EmbeddingProviderPort {
    <<interface>>
    +embed(req)
  }
  class TranscriptionProviderPort {
    <<interface>>
    +transcribe(req)
  }
  class AiTextPort {
    <<interface>>
    +generate(input)
  }
  class ContentPolicy {
    <<interface>>
    +findMatch(text)
  }

  TextProviderPort <|.. OpenAITextAdapter : "createTextAdapter (AI_PROVIDER=openai)"
  TextProviderPort <|.. GoogleTextAdapter : "createGoogleTextAdapter (AI_PROVIDER=google)"
  ModerationProviderPort <|.. OpenAIModerationAdapter : "createModerationAdapter"
  ModerationProviderPort <|.. GoogleModerationAdapter : "createGoogleModerationAdapter"
  EmbeddingProviderPort <|.. OpenAIEmbeddingAdapter : "createEmbeddingAdapter"
  EmbeddingProviderPort <|.. GoogleEmbeddingAdapter : "createGoogleEmbeddingAdapter"
  TranscriptionProviderPort <|.. DeferredTranscriptionAdapter : "createDeferredTranscriptionAdapter (Rule 10)"
  AiTextPort <|.. AiHttpClient : "createAiHttpClient (services/chat/adapters/outbound/ai)"
  ContentPolicy <|.. Tier1PolicyFn : "findTier1Term (services/moderation/contract/policy.ts)"
```

### Complete Service Port–Adapter Binding Catalog

| Service | Application Port (`internal/application/ports.ts`) | Concrete Adapter Implementation / Wiring |
|---|---|---|
| **`chat`** | `ConversationRepository`, `MembershipRepository`, `MessageRepository`, `TransactionRunner` (`GroupStores`), `ReactionRepository`, `ReadStateRepository`, `SyncReader`, `ConversationBrowser`, `CommonGroupsReader`, `BlockChecker`, `ModerationLog`, `DirectoryWriter` | PostgreSQL repositories in `chat/internal/adapters/outbound/store/` against Neon `ott-chat`. |
| **`chat`** | `ConnectionRepository`, `ConnectionPoster` | DynamoDB `ott-connections-<env>` adapter + API Gateway `@connections` poster. |
| **`chat`** | `EventPublisher`, `EventEnricher` | SNS topic publisher (`ott-events-<env>-topic`). |
| **`chat`** | `MediaUrlSigner`, `AvatarStorage` | S3 presigned POST + CloudFront RSA key-group URL signer (`D-117`); S3 public avatar store. |
| **`chat`** | `ContentPolicy` | Wired in `chat/entrypoints/http/lambda.ts` to `findTier1Term` imported from `@moderation/contract/policy.js`. |
| **`chat`** | `AiTextPort` | `createAiHttpClient` in `chat/internal/adapters/outbound/ai/ai-http-client.ts` calling `services/ai` `POST /api/v1/ai/generate` with `X-Service-Token`. |
| **`ai`** | `TextProviderPort`, `ModerationProviderPort`, `EmbeddingProviderPort` | Selected at module init in `ai/entrypoints/http/lambda.ts` via `AI_PROVIDER` (`openai` → `adapters/outbound/openai/*`, `google` → `adapters/outbound/google/*`). |
| **`ai`** | `TranscriptionProviderPort` | `createDeferredTranscriptionAdapter` (intentionally unimplemented/deferred because media bytes never traverse Lambda per Hard Rule 10). |
| **`ai`** | `FeatureFlagReader` | `adapters/outbound/ssm/feature-flag-reader.ts` (reads `/ott-chat/{env}/ai-*` SSM parameters with 30s cache, fail-closed). |
| **`ai`** | `UsageStore`, `ConsentStore`, `ResultCacheStore` | `usage-repository.ts`, `consent-repository.ts`, `cache-repository.ts` against Supabase `ai.*`. |
| **`identity`** | `ProfileRepository`, `FriendRequestRepository`, `BlockRepository`, `AdminDirectory`, `AdminAccountRepository` | PostgreSQL repositories in `identity/internal/adapters/outbound/store/` against Supabase `identity.*` & `auth.users`. |
| **`identity`** | Avatar Storage | `createPublicObjectStoreFromConfig` from `@ott/platform/storage` targeting `avatars/users/`. |
| **`analytics`** | `AnalyticsWriter`, `DirectoryWriter`, `StatisticsReader`, `IsAdmin` | `createStatisticsReader(db)` and PostgreSQL stores against Neon `ott-analytics`. |
| **`notification`** | `EventStore`, `NotificationRepository` | Supabase `public.processed_events` and `notification.notifications`. |
| **`moderation`** | `ProcessedEventsRepository`, `RetractionClient` | Supabase `public.processed_events` and `createHttpRetractionClient` calling `chat` `PATCH /api/v1/conversations/:id/messages/:messageId`. |
| **`realtime`** | `EventStore`, `ConnectionRepository`, `ConnectionPoster` | Supabase `public.processed_events`, DynamoDB `ott-connections-<env>`, API Gateway `@connections`. |

---

## 4. Global Data Structures & Schema Ownership View

**ott-chat** partitions relational state across three PostgreSQL instances (`D-129`) plus DynamoDB for ephemeral socket connections and S3 for media blobs.

### Logical Data Model (`erDiagram`)

*Dashed lines indicate logical cross-table or cross-database references maintained by application code (`D-104` forbids physical SQL `FOREIGN KEY` constraints everywhere).*

```mermaid
erDiagram
  %% Supabase Auth & Identity
  AUTH_USERS {
    text id PK
    timestamptz banned_until
  }
  IDENTITY_PROFILES {
    text user_id PK
    text display_name
    text avatar_url
    text email
    timestamptz deleted_at
  }
  IDENTITY_FRIEND_REQUESTS {
    text id PK
    text requester_id
    text recipient_id
    text status
    timestamptz deleted_at
  }
  IDENTITY_BLOCKS {
    text blocker_id PK
    text blocked_id PK
    timestamptz deleted_at
  }
  IDENTITY_ADMINS {
    text user_id PK
    timestamptz deleted_at
  }
  IDENTITY_ADMIN_AUDIT {
    text id PK
    text admin_id
    text target_user_id
    text action
  }
  IDENTITY_OUTBOX {
    text event_id PK
    text type
    jsonb payload
    timestamptz occurred_at
    timestamptz published_at
  }

  %% Neon ott-chat
  CHAT_CONVERSATIONS {
    text id PK
    text kind
    text direct_key UK
    bigint last_message_seq
    timestamptz deleted_at
  }
  CHAT_CONVERSATION_MEMBERS {
    text conversation_id PK
    text user_id PK
    bigint joined_at_seq
    bigint last_delivered_seq
    bigint last_read_seq
    timestamptz deleted_at
  }
  CHAT_MESSAGES {
    text id PK
    text conversation_id
    text client_msg_id
    bigint seq
    bigint changed_seq
    text sender_id
    jsonb system_event
    timestamptz retracted_at
    timestamptz deleted_at
  }
  CHAT_REACTIONS {
    text message_id PK
    text user_id PK
    text code
    timestamptz deleted_at
  }
  CHAT_USERS_REPLICA {
    text user_id PK
    boolean is_admin
    timestamptz deleted_at
  }
  CHAT_BLOCKS_REPLICA {
    text blocker_id PK
    text blocked_id PK
    timestamptz deleted_at
  }
  CHAT_OUTBOX {
    text event_id PK
    text type
    jsonb payload
    timestamptz published_at
  }

  %% Supabase Notification & AI & Shared Ledger
  NOTIFICATION_NOTIFICATIONS {
    text id PK
    text recipient_id
    text message_id
    text type
    int coalesce_count
    timestamptz deleted_at
  }
  AI_USAGE_LEDGER {
    text id PK
    text caller_service
    text idempotency_key
    text status
    bigint reserved_cost_micro_usd
    bigint settled_cost_micro_usd
    timestamptz expires_at
  }
  AI_USAGE_DAILY {
    text scope PK
    text day PK
    bigint spent_micro_usd
  }
  AI_CONSENT {
    text user_id PK
    text feature PK
    text provider PK
    text notice_version
  }
  AI_RESULT_CACHE {
    text cache_key PK
    jsonb result_json
    timestamptz expires_at
  }
  PUBLIC_PROCESSED_EVENTS {
    text event_id PK
    text handler PK
  }

  %% Neon ott-analytics
  ANALYTICS_DAILY_USER {
    text day PK
    text user_id PK
    int message_count
  }
  ANALYTICS_DAILY_CONV {
    text day PK
    text conversation_id PK
    int message_count
  }
  ANALYTICS_DAILY_REACTIONS {
    text day PK
    text code PK
    int count
  }

  %% DynamoDB Connections
  DDB_CONNECTIONS {
    string connectionId PK
    string userId GSI
    number expiresAt TTL
  }

  AUTH_USERS ||..|| IDENTITY_PROFILES : "signup trigger creates"
  IDENTITY_PROFILES ||..o{ IDENTITY_FRIEND_REQUESTS : "requester / recipient"
  IDENTITY_PROFILES ||..o{ IDENTITY_BLOCKS : "blocker / blocked"
  IDENTITY_PROFILES ||..o{ IDENTITY_OUTBOX : "DB trigger emits"
  IDENTITY_OUTBOX ..o{ CHAT_USERS_REPLICA : "replicated via SNS/SQS"
  IDENTITY_OUTBOX ..o{ CHAT_BLOCKS_REPLICA : "replicated via SNS/SQS"
  CHAT_CONVERSATIONS ||..o{ CHAT_CONVERSATION_MEMBERS : "owns"
  CHAT_CONVERSATIONS ||..o{ CHAT_MESSAGES : "orders by seq"
  CHAT_CONVERSATIONS ||..o{ CHAT_OUTBOX : "DB trigger emits"
  CHAT_MESSAGES ||..o{ CHAT_REACTIONS : "receives"
  IDENTITY_PROFILES ||..o{ AI_CONSENT : "grants feature consent"
  IDENTITY_PROFILES ||..o{ DDB_CONNECTIONS : "holds WebSocket"
```

### Physical Datastore & Schema Ownership Matrix

| Physical Store | Schema / Container | Writer Owner | Key Tables / Items | Reader Scope & Notes |
|---|---|---|---|---|
| **Supabase PG** (`ap-southeast-1`) | `auth` | Supabase GoTrue + `identity` (admin lock via `banned_until`, `D-126`) | `auth.users` | Auth service + `identity` signup trigger creates `identity.profiles` in the same transaction (`D-36`). |
| **Supabase PG** | `identity` | `services/identity` | `profiles`, `friend_requests`, `blocks`, `admins`, `admin_audit`, `account_deletions`, `outbox` (+ legacy pre-`D-120` `contacts`) | `identity` only post-`D-129`; `outbox` drains to SNS (`ProfileChanged`, `AdminChanged`, `BlockChanged`). |
| **Supabase PG** | `notification` | `services/notification` | `notifications` (partial unique `notifications_reaction_open_unique` on `(recipient_id, message_id)` where `deleted_at is null and type = 'reaction'`) | `notification` SQS consumer. |
| **Supabase PG** | `ai` | `services/ai` | `usage_ledger` (partial unique `(caller_service, idempotency_key)`), `usage_daily` (`PK (scope, day)`), `consent` (`PK (user_id, feature, provider)`), `result_cache` | `services/ai` HTTP Lambda only; `result_cache` stores SHA-256 keys and translated/summarized JSON, **never raw prompts**. |
| **Supabase PG** | `public` | `notification`, `moderation`, `realtime` | `processed_events` (`PK (event_id, handler)`) | Shared SQS idempotency ledger (`platform/db/migrations/20261029130000_platform_baseline.sql`). Exposed PostgREST `public` is locked away from direct clients (`D-37`). |
| **Neon `ott-chat-<env>`** (PG 17) | `chat` | `services/chat` (HTTP, WS, Outbox, SQS) | `conversations` (`direct_key` unique), `conversation_members`, `messages` (`seq GENERATED ALWAYS AS IDENTITY`, unique `(conversation_id, client_msg_id)`, `changed_seq`), `reactions`, `outbox`, `users` (replica), `blocks` (replica) | Exclusive operational store for `chat`; `conversations` retains historical summary columns that are stale except `last_message_seq` (used by `set_joined_at_seq()`). |
| **Neon `ott-analytics-<env>`** (PG 17) | `analytics`, `public` | `services/analytics` (SQS) | `daily_user_activity`, `daily_conversation_activity`, `daily_reactions`, `users` (replica), `conversations` (replica), local `public.processed_events` | **Exception to soft-delete rule:** `analytics` aggregation tables omit `deleted_at` intentionally so historical snapshots survive user/conversation deletion. |
| **DynamoDB** | `ott-connections-<env>` | `chat-ws` (writes); `realtime` (prunes stale) | `PK connectionId`, `GSI userId-index` (`userId`), `TTL expiresAt` | Shared between `chat-ws`, `chat` HTTP (`GET /presence/:userId`), and `realtime` SQS fan-out. |
| **Amazon S3** | `ott-media-<env>-<account>` | Client (presigned POST to `uploads/`); `identity` & `chat` (avatars) | `uploads/<userId>/<uuid>`, `avatars/users/<id>/<uuid>.*`, `avatars/conversations/<id>/<uuid>.*` | `/uploads/*` strictly private behind CloudFront RSA Key Group signed URLs; `/avatars/*` served via OAC + URL-rewrite CloudFront Function. |

### Prescriptive Data & Schema Rules

1. **Schema isolation:** Every table sits in its owning service's named schema (never `public`, except `public.processed_events` idempotency ledger).
2. **`TEXT` over `VARCHAR(n)`:** All variable string columns use `TEXT`.
3. **Zero Foreign Keys (`D-104`) and Zero `CHECK` Constraints (`D-105`):** Referential comments document parent identifiers; `domain/` enforces invariants so schema splits (such as `D-129`) require no cross-DB FK untangling.
4. **Universal soft deletes (`NFR-10`):** Operational tables carry `deleted_at`, and every operational query explicitly filters `deleted_at IS NULL`.
5. **Deterministic ordering & replay (`NFR-4`, `NFR-5`):** Message sequence numbers (`seq` and `changed_seq`) are database-assigned at write time; SNS/SQS event order is never used for ordering, and all SQS consumers deduplicate with `(event_id, handler)`.
6. **Transactional Outbox (`D-130`):** State changes producing downstream projections (`identity` profiles/admins/blocks, `chat` conversation metadata) record events inside an atomic DB transaction via triggers into `<schema>.outbox` rather than dual-writing Postgres and SNS directly.
