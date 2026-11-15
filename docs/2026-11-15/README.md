# ott-chat Architecture Documentation

This documentation defines the software architecture of **ott-chat**, an OTT messaging system modelled on Zalo, built as a modular monorepo running TypeScript serverless services on AWS Lambda alongside PostgreSQL (Supabase + Neon), DynamoDB, SNS/SQS, CloudFront, and multi-platform clients.

---

## 1. Purpose, Audiences, and Prescriptive vs. Descriptive Nature

Architecture is design, but not all design is architecture. Structure is architectural when it governs how the system meets its quality goals—latency, independent deployability, bounded cost, strong tenant/member isolation, and safe team parallelism. Implementation choices that can change locally without affecting cross-service boundaries (such as internal UI styling or local loop style inside a single function) are non-architectural design details.

This documentation serves three purposes:
1. **Abstract comprehension:** Provide an approachable mental model of system decomposition, runtime interaction, and cloud placement without requiring readers to inspect every source file.
2. **Blueprint for construction:** State binding structural constraints enforced by static analysis, tests, SQL layout, and Terraform so engineers and coding agents build consistent modules.
3. **Basis for architectural analysis:** Record quality targets, quantitative coupling/stability metrics, trade-offs, and known divergences from early design baselines so reviewers can evaluate change impact objectively.

### Audiences by View

| Document | Primary View | Intended Audience | Core Question Answered |
|---|---|---|---|
| [README.md](./README.md) | Overview & Decisions | Tech leads, architects, evaluators, new contributors | Why is the system shaped this way, what is architectural vs. non-architectural, and what trade-offs govern it? |
| [01-module-views.md](./01-module-views.md) | Module Views | Backend/frontend developers, code reviewers, refactoring engineers | How is the codebase statically partitioned, what rules govern dependencies, and who owns which data schema? |
| [02-component-and-connector-views.md](./02-component-and-connector-views.md) | Component-and-Connector (C&C) Views | Systems engineers, backend developers, QA/E2E engineers, incident responders | What active processes exist at runtime, what protocols/contracts connect them, and how do data and control flow? |
| [03-allocation-views.md](./03-allocation-views.md) | Allocation Views | DevOps/infrastructure engineers, release managers, team leads | Where are runtime components deployed, how are build artifacts packaged and released, and who owns which parts of the repo? |

### Prescriptive Rules vs. Descriptive State

Every view in this suite separates **prescriptive rules** (what *must* be true, enforced by tooling or mandatory conventions) from **descriptive reality** (what *is* currently implemented in the repository on `main`, including intentional evolutions and known architectural variances):

| Area | Prescriptive Specification | Current Descriptive State |
|---|---|---|
| **Service Isolation** | `dependency-cruiser` enforces 5 boundary rules (`domain` pure, `application` never touches `adapters` or `@platform/*`, adapters isolated, cross-service reads limited to `contract/`, `@aws-sdk` restricted to outbound adapters & entrypoints). | Enforced on all 7 TypeScript services (`identity`, `chat`, `analytics`, `ai`, `notification`, `moderation`, `realtime`) via `pnpm exec depcruise` (`make ci`). |
| **API Type Sharing** | Service API request/response shapes belong in `services/<svc>/contract/api/` and are imported directly by clients (`D-68`), while Swagger/OpenAPI is for documentation (`D-60`). | `contract/events/` and `contract/api/socket.ts` / `contract/policy.ts` are active; `contract/api/` HTTP endpoint contracts are only partially populated (`NFR-20` code generation superseded by `D-68`). |
| **Authorisation Reads** | Authorisation reads strongly consistent local state rather than eventually-consistent replicas (`D-49`, Rule 12). | Conversation membership checks (`chat.conversation_members`) are strictly local and synchronous on Neon `ott-chat`. However, after moving `chat` to Neon (`D-129`), `chat.users.is_admin` and `chat.blocks` replicate asynchronously from `identity.outbox` (~1-minute polling cadence). |
| **Database Topology** | Historically planned as one shared Postgres database with cross-schema reads (`D-06`), evolving toward service-owned databases fed by transactional outboxes (`D-129`, `D-130`). | Split across 3 Postgres databases: **Supabase** (`auth`, `identity`, `notification`, `ai`, `public.processed_events`), **Neon `ott-chat-<env>`** (`chat.*` + replicated `users`/`blocks`), and **Neon `ott-analytics-<env>`** (`analytics.*`, local `public.processed_events`). |
| **Desktop & Mobile Packaging** | Initial desktop packaging selected Tauri (`ADR-006`). | Implemented as a native **Swift Package** multiplatform app in [`clients/macos/`](../../clients/macos/) (macOS 14 / iOS 17) mirroring Clean Architecture targets, plus an Android **Capacitor 8** wrapper in [`clients/mobile/`](../../clients/mobile/) wrapping `clients/web/dist` (`D-127`). |
| **CI/CD Automation** | Trunk-based GitHub Actions pipeline running `ci` and affected-service `deploy-dev` (`ADR-003`). | Workflows exist in [`.github/workflows/`](../../.github/workflows/) and stay maintained, but remain dormant while GitHub Actions billing is disabled; `make ci`, `make ci-full`, and `make deploy-*` execute equivalent gates locally. |

---

## 2. Architectural vs. Non-Architectural Boundary

| Dimension | Architectural (Crosses Seams / Governs Quality Goals) | Non-Architectural (Local Implementation Detail) |
|---|---|---|
| **Service & Layer Seams** | Clean Architecture inward dependencies, `@` tsconfig path aliases (no `../..`), explicit Port interfaces in `application/`, `contract/` as the sole cross-service TypeScript boundary. | Private helper functions inside an adapter or domain entity, variable naming inside a handler, local utility formatting. |
| **Database & Schema Design** | Schema ownership boundaries, absence of `FOREIGN KEY` and `CHECK` constraints (`D-104`, `D-105`), mandatory `deleted_at` soft deletes (`NFR-10`), `TEXT` columns, server-assigned `seq` ordering (`NFR-4`), transactional `outbox` tables (`D-130`), `(event_id, handler)` idempotency (`D-56`). | Index naming variations beyond required uniqueness, SQL query indentation, local CTE structuring inside a single repository file. |
| **Messaging & Realtime** | Separation of HTTP command ack from async SNS/SQS fan-out (`D-07`), ephemeral typing/heartbeat WebSocket path vs. durable messages, DLQ `maxReceiveCount = 3` with manual redrive (`D-57`). | Specific emoji string tokens (e.g., `'heart'`), client-side Toast copy, spinner animations. |
| **Media Handling** | Zero media bytes passing through Lambda; 5-minute S3 presigned POST (`content-length-range` + `uploads/<userId>/`), `HeadObject` ownership validation (`D-53`), and CloudFront RSA-signed viewing URLs valid 1–2 hours for video `Range` seeking (`D-50`, `D-117`). | Frontend drag-and-drop styling, image thumbnail CSS aspect ratios. |
| **Security & Network Topology** | Zero-VPC AWS topology (`D-42`), 7-layer Defense-in-Depth (`D-43`), CloudFront shared secret `X-Ott-Origin-Verify` (`D-99`), per-function least-privilege IAM roles, internal service authentication via `X-Service-Token`, AI two-pass secret redaction and consent gating (`D-142`). | Tailwind theme tokens, React component hook decomposition inside non-chat views. |
| **AI Guardrails** | Fail-closed SSM kill switches (`30s` cache), atomic micro-USD quota reservation (`reserved` → `settled`/`cancelled`/`reaped`) before outbound provider call, SHA-256 cache keys containing zero raw prompt text, `Speaker N` anonymization before summary prompts (`D-142`, `D-143`). | Exact LLM temperature tuning or prompt phrasing variations within a provider adapter. |

---

## 3. Architectural Goals, Quality Targets, and Explicit Non-Goals

| Quality Attribute | Requirement / Decision | Target & Architectural Mechanism |
|---|---|---|
| **Message Delivery Latency** | `NFR-1`, `D-07` | Online message receipt `< 200 ms` p50 warm. `POST /api/v1/conversations/:id/messages` returns HTTP ack immediately after Neon `INSERT` assigns `seq`; fan-out happens asynchronously via SNS → SQS → `realtime`. |
| **History & Catch-up Read Speed** | `NFR-2`, `FR-9.3` | 50-message history page `< 500 ms`. Offline devices catch up deterministically via `GET /api/v1/sync?since=<seq>` ordered by server-assigned `seq` and `changed_seq`. |
| **Concurrency Capacity** | `NFR-3`, `D-02` | Support `>= 200` concurrent WebSocket clients via managed AWS API Gateway v2 WebSocket backed by DynamoDB `ott-connections-<env>` without managing stateful socket servers. |
| **Ordering & Idempotency** | `NFR-4`, `NFR-5`, `D-56` | Messages ordered solely by server `seq` (`GENERATED ALWAYS AS IDENTITY`). Every SQS handler deduplicates via `PRIMARY KEY (event_id, handler)` and returns `batchItemFailures`. |
| **Data Integrity Without FKs** | `NFR-10`, `D-104`, `D-105` | Zero SQL `FOREIGN KEY` or `CHECK` constraints anywhere; soft delete (`deleted_at`) preserves referential resolvability; domain code enforces invariants. |
| **Security & Isolation** | `NFR-6`–`NFR-9`, `D-42`, `D-43` | TLS everywhere (`sslmode=require`), CloudFront OAC + signed URLs for `/uploads/*`, JWT + internal service tokens, 7-layer defense without NAT/VPC costs. |
| **Zero Fixed Cloud Spend** | `NFR-16`, `C-8` | `$0/month` fixed infrastructure target (domain registration excluded): pay-per-request Lambda + API Gateway + DynamoDB + S3 + CloudFront free tier + Supabase Free + Neon Free (`scale-to-zero`). |
| **Independent Deployability & Weekly Cadence** | `NFR-12`, `NFR-13`, `D-70`, `D-114` | All 13 Lambda functions deploy independently via versioned aliases (`live`), `esbuild` single-file arm64 bundles, and forward-only SQL migrations (`scripts/service-migrate.sh`). |
| **AI Cost Safety & Privacy** | `FR-10.1`–`FR-10.3`, `D-142`, `D-143` | Per-user daily cap (`$0.05`) and system daily cap (`$2.00`) enforced atomically in `ai.usage_ledger`; raw message content omitted from AI cache/logs; explicit per-feature/provider consent (`CURRENT_PRIVACY_NOTICE_VERSION = 2026-11-15`). |
| **Testability** | `NFR-19` | Domain and use-case tests execute offline with zero AWS SDK dependencies through explicit outbound Port mocks; `tools/dev-server` proves Lambda-independent compute portability. |

### Explicit Non-Goals
Per [`docs/roadmap.md`](../../docs/roadmap.md) and [`docs/reference/feature-gaps.md`](../reference/feature-gaps.md), **ott-chat** intentionally excludes WebRTC voice/video calling, end-to-end encryption (E2EE), read receipts beyond sequence tracking (`last_delivered_seq`, `last_read_seq`), link previews, push notifications (FCM/APNs), and media AI transcription (`FR-10` transcription adapter is deferred because media bytes never pass through Lambda per Hard Rule 10).

---

## 4. Key Architectural Decisions & Trade-Off Register

| ID / ADR | Decision | Trade-Off Accepted | Alternative Rejected |
|---|---|---|---|
| **ADR-001** | Modular monolith layout with Clean Architecture + closed layers (`domain` → `application` → `adapters`/`entrypoints`) and public `contract/` folders | More boilerplate ports and DTO mappers per service | Shared internal imports or flat MVC folders (leads to accidental coupling) |
| **ADR-002 / D-68** | TypeScript on Node.js 22 (`arm64`) end-to-end across backend and React frontend, sharing types via `contract/` | ~150 ms Node.js cold starts (vs. ~15 ms Go) | Go backend + OpenAPI type generation (all backend hotspots are I/O-bound, so extra language friction had no latency win) |
| **D-02 / D-42** | Serverless Lambda + API Gateway HTTP/WS + zero VPC | Cold-start jitter on rare invocations; outbound HTTPS to external Postgres | ECS/Fargate + ALB + Redis + VPC/NAT (`~$102/mo` + `$43/mo` NAT) |
| **D-36 / D-37** | Supabase Auth & PostgreSQL behind backend Lambdas; clients call Supabase Auth only for sign-in, never PostgREST directly | Clients wait one extra hop through API Gateway + Lambda instead of direct DB RLS | Direct client-to-Supabase PostgREST queries (would collapse the service layer) |
| **D-129 / D-130** | Split high-churn `chat` and `analytics` schemas onto separate Neon PG 17 databases fed by transactional `outbox` tables | Eventual consistency (~1 min poll) for replicated `users` & `blocks` in `chat` | Single monolithic Postgres DB (limits independent schema/compute isolation) |
| **D-104 / D-105** | Zero database `FOREIGN KEY` or `CHECK` constraints; soft deletes everywhere | Application code must maintain cross-reference hygiene and invariant tests | DB-level FKs across schemas (couples databases and blocks service splits) |
| **D-07 / FR-7** | Async SNS/SQS fan-out and post-send detect-and-retract moderation | A violating message may be visible briefly before asynchronous moderation retracts it | Synchronous blocking moderation/fan-out on `POST /messages` (increases write latency and couples moderation uptime to send path) |
| **D-50 / D-53 / D-117** | S3 presigned POST upload (`5 min`), `HeadObject` server verification, CloudFront Key Group RSA-signed viewing URLs (`1–2 h`) | Requires CloudFront key pair management in SSM/TF | Proxying bytes through Lambda (payload limits & cost) or short viewing URLs (breaks HTTP `Range` video seeking) |
| **D-43 / D-99** | 7-layer Defense-in-Depth without VPC: CloudFront entry + `X-Ott-Origin-Verify` header + JWT + membership auth + validation + per-Lambda IAM + narrow DB roles | API Gateway URL must stay restricted by origin verification header | Open API Gateway endpoint or expensive AWS WAF/VPC |
| **ADR-003 / D-70** | Terraform provisions AWS/Neon/CloudFront/SSM infrastructure only; scripts/CI bundle `esbuild` zips and update Lambda aliases | Two-stage deployment workflow (infra apply vs. function deploy) | Deploying Lambda zip code inside Terraform state (causes state churn on every commit) |
| **D-142 / D-143** | Dedicated `ai` gateway service owning quota/cache/redaction/provider ports; `chat` owns `/ai/translate` & `/ai/summarize` user endpoints | Extra internal HTTP hop from `chat` to `ai` for user chat AI actions | Calling OpenAI/Gemini directly from `chat` (duplicates billing guardrails, PII stripping, and kill switches) |

---

## 5. Master Cross-View Mapping Matrix

This table links the three primary views in this documentation suite: **Static Modules** (`01`), **Runtime Components & Datastores** (`02`), and **Cloud/Build/Team Allocation** (`03`).

| Service / Workspace | Primary Static Module (`01`) | Runtime Components (`02`) | Data Ownership (`01` / `02`) | Deployment Target & Build Artifact (`03`) |
|---|---|---|---|---|
| **Identity** | `services/identity` | `ott-identity-dev` (HTTP), `ott-identity-outbox-dev` (1-min Cron) | Supabase `identity.*`, `auth.users` lock, `identity.outbox`, S3 `avatars/users/` | Lambda HTTP + Scheduled Lambda (`identity-http`, `identity-outbox`) |
| **Chat** | `services/chat` | `ott-chat-dev` (HTTP), `ott-chat-ws-dev` (WebSocket), `ott-events-dev-chat` (SQS), `ott-chat-outbox-dev` (1-min Cron) | Neon `ott-chat` (`chat.*`, `chat.outbox`, local `users`/`blocks`), DynamoDB `ott-connections-dev`, S3 `uploads/` & `avatars/conversations/` | 4 independent Lambdas (`chat-http`, `chat-ws`, `chat-sqs`, `chat-outbox`) |
| **Realtime** | `services/realtime` | `ott-events-dev-realtime` (SQS fan-out consumer) | Reads/prunes DynamoDB `ott-connections-dev`; deduplicates on Supabase `public.processed_events` | SQS Lambda (`realtime-sqs`) calling API Gateway `@connections` |
| **Notification** | `services/notification` | `ott-events-dev-notification` (SQS consumer) | Supabase `notification.notifications`, `public.processed_events` | SQS Lambda (`notification-sqs`) |
| **Moderation** | `services/moderation` | `ott-events-dev-moderation` (SQS consumer) | Supabase `public.processed_events`; calls `chat` `PATCH .../messages/:messageId` via HTTP | SQS Lambda (`moderation-sqs`) + shared Tier 1 `contract/policy.ts` |
| **Analytics** | `services/analytics` | `ott-analytics-dev` (HTTP), `ott-events-dev-analytics` (SQS consumer) | Neon `ott-analytics` (`analytics.*`, local `users`/`conversations`, local `public.processed_events`) | 2 Lambdas (`analytics-http`, `analytics-sqs`) |
| **AI** | `services/ai` | `ott-ai-dev` (HTTP) | Supabase `ai.*` (`usage_ledger`, `usage_daily`, `consent`, `result_cache`); SSM parameters | Lambda HTTP (`ai-http`) calling OpenAI or Google Gemini |
| **Shared Libraries** | `kernel`, `platform` | Bundled in-process via `esbuild`; `platform/db/migrations/` | `public.processed_events` baseline schema | Compiled inside every service `function.zip` |
| **Frontend Clients** | `clients/web`, `clients/admin`, `clients/macos`, `clients/mobile` | Browser SPA, Admin SPA, Native macOS/iOS app, Android Capacitor app | Browser IndexedDB per-user cache (`clients/web`) | S3 + CloudFront (`ott-chat-dev`, `ott-admin-dev`), SwiftPM `.app`, Android APK |
| **Tooling & Keepalive** | `tools/dev-server`, `tools/keepalive` | Local combined Express/WS server; `ott-keepalive-dev` daily Cron | Reads SSM `/ott-chat/dev/database-url` -> `SELECT 1` on Supabase | Local dev host / Scheduled Lambda (`keepalive`) |

---

## 6. Service-Level Architecture Suites (Micro Views)

Each backend domain service owns a self-contained four-document architecture suite mirroring the system-level views at module, runtime connector, and infrastructure granularity:

| Service | Source Path | Overview | Module Views | Component-and-Connector Views | Allocation Views |
|---|---|---|---|---|---|
| **Identity** | `services/identity` | [README](./identity/README.md) | [01-module-views](./identity/01-module-views.md) | [02-component-and-connector-views](./identity/02-component-and-connector-views.md) | [03-allocation-views](./identity/03-allocation-views.md) |
| **Chat** | `services/chat` | [README](./chat/README.md) | [01-module-views](./chat/01-module-views.md) | [02-component-and-connector-views](./chat/02-component-and-connector-views.md) | [03-allocation-views](./chat/03-allocation-views.md) |
| **Realtime** | `services/realtime` | [README](./realtime/README.md) | [01-module-views](./realtime/01-module-views.md) | [02-component-and-connector-views](./realtime/02-component-and-connector-views.md) | [03-allocation-views](./realtime/03-allocation-views.md) |
| **Notification** | `services/notification` | [README](./notification/README.md) | [01-module-views](./notification/01-module-views.md) | [02-component-and-connector-views](./notification/02-component-and-connector-views.md) | [03-allocation-views](./notification/03-allocation-views.md) |
| **Moderation** | `services/moderation` | [README](./moderation/README.md) | [01-module-views](./moderation/01-module-views.md) | [02-component-and-connector-views](./moderation/02-component-and-connector-views.md) | [03-allocation-views](./moderation/03-allocation-views.md) |
| **Analytics** | `services/analytics` | [README](./analytics/README.md) | [01-module-views](./analytics/01-module-views.md) | [02-component-and-connector-views](./analytics/02-component-and-connector-views.md) | [03-allocation-views](./analytics/03-allocation-views.md) |
| **AI** | `services/ai` | [README](./ai/README.md) | [01-module-views](./ai/01-module-views.md) | [02-component-and-connector-views](./ai/02-component-and-connector-views.md) | [03-allocation-views](./ai/03-allocation-views.md) |

---

## Navigation

- **Next:** [01-module-views.md](./01-module-views.md) — Static decomposition, dependency constraints & coupling metrics, Port–Adapter generalizations, and global schema ownership.
- [02-component-and-connector-views.md](./02-component-and-connector-views.md) — Runtime topology, connector contracts, event payloads, and end-to-end sequence flows.
- [03-allocation-views.md](./03-allocation-views.md) — AWS/Supabase/Neon/Client deployment, 7-layer security, CI/CD & packaging pipeline, and team work assignment.
