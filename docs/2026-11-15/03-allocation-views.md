# 03 · Allocation Views (Deployment, Build, and Work Assignment)

This view maps **ott-chat** software elements onto external execution, build/packaging, and human team environments: AWS cloud infrastructure, external managed PostgreSQL/Auth services, client device runtimes, CI/CD & packaging artifacts, and team ownership boundaries.

---

## 1. Deployment View (Runtime → Cloud, Managed DB, & Device Environments)

**ott-chat** currently operates a single active cloud environment (`dev` under [`terraform/live/dev/`](../../terraform/live/dev/), `D-141`) in AWS region **`ap-southeast-1`** (account `810412312423`, prefix `ott-`), paired with **Supabase** (`ap-southeast-1`) and **Neon** (`aws-ap-southeast-1`).

### Physical & Cloud Deployment Diagram

```mermaid
flowchart TD
  subgraph UserDevices["End-User Execution Environments"]
    Browser["Web & Admin Browsers (HTTPS + WSS + IndexedDB)"]
    Apple["macOS 14+ & iOS 17+ Devices (SwiftUI OttApp / OttAdmin)"]
    Android["Android Devices (Capacitor 8 APK - origin https://localhost)"]
  end

  subgraph AWS["AWS Region: ap-southeast-1 (Zero VPC Topology - D-42)"]
    CFChat["CloudFront Dist: ott-chat-dev (chat.phufamily.com)"]
    CFAdmin["CloudFront Dist: ott-admin-dev (admin.chat.phufamily.com)"]

    S3Web["S3: ott-chat-web-dev-810412312423 (OAC)"]
    S3Admin["S3: ott-chat-admin-dev-810412312423 (OAC)"]
    S3Media["S3: ott-media-dev-810412312423 (OAC + AES256)"]

    HTTPGW["API GW v2 HTTP (ott-chat-dev)"]
    WSGW["API GW v2 WebSocket (ott-chat-ws-dev, stage dev)"]

    subgraph Lambdas["13 AWS Lambda Functions (nodejs22.x / arm64 / live alias)"]
      LHttp["4 HTTP: identity (128MB/10s), chat (256MB/25s), analytics (128MB/10s), ai (256MB/20s)"]
      LWs["1 WebSocket: chat-ws (128MB/10s)"]
      LSqs["5 SQS Consumers (128MB/10s): notification, chat, analytics, moderation, realtime"]
      LCron["3 Scheduled: identity-outbox (256MB/60s), chat-outbox (256MB/60s), keepalive (daily)"]
    end

    Bus["SNS ott-events-dev-topic -> 5 SQS Queues + 5 DLQs + CW Alarms"]
    DDB["DynamoDB ott-connections-dev (PAY_PER_REQUEST + GSI + TTL)"]
    SSM["AWS SSM Parameter Store (/ott-chat/dev/*)"]
  end

  subgraph ManagedExternal["External Managed Cloud Databases & AI Vendors"]
    Supa["Supabase (ap-southeast-1): Auth + PG (auth, identity, notification, ai, public)"]
    NeonChat["Neon PG 17 (ott-chat-dev, aws-ap-southeast-1, 0.25 CU, scale-to-zero)"]
    NeonAn["Neon PG 17 (ott-analytics-dev, aws-ap-southeast-1, 0.25 CU, scale-to-zero)"]
    Vendors["OpenAI API / Google Gemini API"]
  end

  Browser -->|HTTPS| CFChat
  Browser -->|HTTPS| CFAdmin
  Apple -->|HTTPS + WSS| CFChat
  Android -->|HTTPS + WSS| CFChat
  UserDevices -->|WSS| WSGW
  UserDevices -->|Presigned POST| S3Media
  Browser -->|Auth only| Supa

  CFChat --> S3Web
  CFChat --> S3Media
  CFChat --> HTTPGW
  CFAdmin --> S3Admin
  CFAdmin --> HTTPGW

  HTTPGW --> LHttp
  WSGW --> LWs
  LHttp --> Bus
  Bus --> LSqs
  LCron --> Bus

  Lambdas -->|TLS sslmode=require| Supa
  Lambdas -->|TLS sslmode=require| NeonChat
  Lambdas -->|TLS sslmode=require| NeonAn
  Lambdas --> DDB
  Lambdas --> SSM
  Lambdas --> S3Media
  Lambdas -->|HTTPS| Vendors
```

### AWS & Managed Infrastructure Allocation Matrix

| Environment / Resource | Resource Identifier (`dev`) | Configuration & Runtime Limits | Allocated Responsibility / Data |
|---|---|---|---|
| **HTTP Edge** | CloudFront `ott-chat-dev` (`chat.phufamily.com` + `*.cloudfront.net`) | 5 behaviors: `/*` (`s3-web` OAC + `spa-routes` Function), `/downloads/*` (`s3-web`), `/api/v1/*` (HTTP API, `CachingDisabled`, `AllViewerExceptHostHeader`, injects `X-Ott-Origin-Verify`), `/uploads/*` (`s3-media` OAC, `trusted_key_groups`, `compress = false`), `/avatars/*` (`s3-media` OAC + `avatar-paths` regex Function). | Public HTTPS entrypoint for Web/Mobile/Desktop apps (`D-43` Layer 1), signed media range streaming (`D-50`), SPA route fallback. |
| **Admin Edge** | CloudFront `ott-admin-dev` (`admin.chat.phufamily.com` + `*.cloudfront.net`) | 3 behaviors: `/*` (`s3-admin`), `/downloads/*` (`s3-admin`), `/api/v1/*` (HTTP API). | Dedicated public edge for Admin SPA (`D-125`). |
| **API Gateways** | HTTP `ott-chat-dev`; WebSocket `ott-chat-ws-dev` | HTTP CORS allows web origins + `https://localhost` (`D-127`); WS stage `dev` routes on `$request.body.action`. | HTTP origin check + route dispatch; managed stateful WebSocket termination (`D-02`). |
| **HTTP Lambdas (4)** | `ott-identity-dev`, `ott-chat-dev`, `ott-analytics-dev`, `ott-ai-dev` | `nodejs22.x`, `arm64`, alias `live`; `identity`/`analytics`: `128 MB`, `10s`; `chat`: `256 MB`, `25s`; `ai`: `256 MB`, `20s`. | Synchronous business REST handlers (`D-114` separate alias per service). |
| **WS Lambda (1)** | `ott-chat-ws-dev` | `nodejs22.x`, `arm64`, `128 MB`, `10s`, alias `live`; scoped IAM to `ott-connections-dev` + `execute-api:ManageConnections`. | `$connect`, `$disconnect`, `heartbeat`, `typing`. |
| **SQS Lambdas (5)** | `ott-events-dev-{notification,chat,analytics,moderation,realtime}` | `nodejs22.x`, `arm64`, `128 MB`, `10s`; subscribed to SNS `ott-events-dev-topic` (`raw_message_delivery = true`); per-queue DLQ (`maxReceiveCount = 3`, 14d retention, `redrivePermission = byQueue`, CloudWatch alarm `> 0`). | Idempotent async notifications, cross-DB projection sync, daily analytics, moderation retraction, and WS fan-out. |
| **Scheduled Lambdas (3)** | `ott-identity-outbox-dev`, `ott-chat-outbox-dev`, `ott-keepalive-dev` | Outbox pollers: EventBridge `rate(1 minute)`, `256 MB`, `60s`. Keepalive: EventBridge daily against SSM `/ott-chat/dev/database-url`. | Outbox relay (`D-130`); prevents 7-day Supabase free-tier auto-pause while leaving Neon free projects to scale to zero. |
| **Object Storage (3 S3)** | `ott-chat-web-dev-*`, `ott-chat-admin-dev-*`, `ott-media-dev-*` | All public access blocked, `AES256` SSE, accessible only via CloudFront OAC + presigned/signed credentials. | Static SPA bundles, desktop/mobile binaries under `/downloads/*`, user uploads & avatars. |
| **Connection Store** | DynamoDB `ott-connections-dev` | `PAY_PER_REQUEST`, PK `connectionId`, GSI `userId-index`, TTL on `expiresAt` epoch seconds. | Ephemeral WebSocket device registry & typing throttle state. |
| **Secrets & Flags** | AWS SSM Parameter Store (`/ott-chat/dev/*`) | Encrypted parameters fetched via Lambda IAM read scope (plus 30s in-memory cache for `/ott-chat/{env}/ai-*`). | Supabase/Neon `DATABASE_URL`s, JWKS/JWT config, `X-Ott-Origin-Verify`, `SERVICE_TOKEN`, CloudFront private key, OpenAI/Google keys, AI kill switches. |
| **Supabase** (`ap-southeast-1`) | Project DB + Auth (GoTrue) | Shared Supavisor pooler; Lambda client uses `max: 1`, `prepare: false`, TLS `sslmode=require`. | `auth.users`, `identity.*`, `notification.*`, `ai.*`, `public.processed_events`. |
| **Neon** (`aws-ap-southeast-1`) | `ott-chat-dev`, `ott-analytics-dev` | PostgreSQL 17, `0.25 CU`, `100 CU-hrs/mo` free quota, auto scale-to-zero after 5 minutes idle. | Isolated `chat.*` operational store and `analytics.*` KPI store (`D-129`). |

### Zero-VPC & 7-Layer Security Allocation (`D-42`, `D-43`)

1. **Zero-VPC Placement (`D-42`):** Because every Lambda opens outbound TLS connections to Supabase, Neon, and AI vendors rather than listening on VPC ports, placing Lambdas inside a VPC would add `$43/month` for a NAT Gateway with no security gain. All Lambdas run directly in the AWS-managed Lambda network space.
2. **7-Layer Security Allocation (`D-43`):**
   - **Layer 1 (Public Edge):** CloudFront terminates TLS and acts as the sole public HTTP surface.
   - **Layer 2 (Origin Verification):** CloudFront injects `X-Ott-Origin-Verify` (`D-99`); API Gateway rejects direct unverified calls.
   - **Layer 3 (Authentication):** `@platform/http` validates Supabase RS/ES JWTs against module-scoped JWKS cache (`NFR-6`); service routes validate `X-Service-Token`.
   - **Layer 4 (Authorization):** Service domain/application code verifies conversation membership, blocks, or admin flags (`D-49`).
   - **Layer 5 (Boundary Validation):** Schema/input validators in `@platform/http` & inbound adapters reject malformed payloads before DB writes.
   - **Layer 6 (Least-Privilege IAM):** One dedicated IAM role per Lambda (`terraform/modules/service`, `websocket-api`, `event-bus`), scoping DynamoDB/S3/SNS/`execute-api:ManageConnections` strictly to named ARNs (`D-114`).
   - **Layer 7 (Database Isolation):** Separate Neon databases and narrow Postgres credentials stored solely in SSM.

---

## 2. Implementation & Build Allocation View (Modules → Packaged Artifacts & Releases)

Infrastructure provisioning is strictly separated from code deployment (`ADR-003` / `D-70`): Terraform (`s3` state backend in `ott-tfstate-810412312423` with `use_lockfile`) creates AWS/Neon/SSM resources, while build and deploy scripts ship immutable artifacts.

### Build, Migration, and Release Pipeline Diagram

```mermaid
flowchart LR
  subgraph Source["Source Workspaces"]
    SvcSrc["services/<svc> + kernel + platform"]
    SqlSrc["services/<svc>/db/migrations/*.sql & platform/db/migrations/*.sql"]
    WebSrc["clients/web & clients/admin"]
    MacSrc["clients/macos (SwiftPM)"]
    MobSrc["clients/mobile (Capacitor 8)"]
  end

  subgraph Gates["Verification & Build"]
    Supply["make supply-chain (script allowlist + release cooldown)"]
    CI["make ci / make ci-full (types, lint, depcruise, unit + int tests)"]
    Guard["scripts/guard-files.sh"]
    Esbuild["scripts/bundle-service.sh (esbuild node22/esm/arm64)"]
    Vite["vite build -> dist/"]
  end

  subgraph Artifacts["Packaged Release Artifacts"]
    Zip["dist/lambda/<svc>-<ep>/function.zip (zero node_modules)"]
    SqlRun["scripts/service-migrate.sh (forward-only DDL)"]
    SpaDist["Static HTML/JS/CSS bundles"]
    NativePkg["OttApp.app / Android Debug APK"]
  end

  subgraph Targets["Target Deployment Mechanics"]
    LambdaDeploy["scripts/deploy-service.sh -> publish version -> shift alias live -> smoke test -> 10m alarm rollback"]
    DBs["Supabase PG + Neon ott-chat + Neon ott-analytics"]
    S3CF["scripts/deploy-web.sh / deploy-admin.sh -> S3 sync + CloudFront invalidation"]
    LocalDev["tools/dev-server/main.ts (Express + ws host on developer machine)"]
  end

  SvcSrc --> Supply --> CI --> Guard --> Esbuild --> Zip --> LambdaDeploy
  SvcSrc --> LocalDev
  SqlSrc --> SqlRun --> DBs
  WebSrc --> Vite --> SpaDist --> S3CF
  WebSrc --> MobSrc --> NativePkg
  MacSrc --> NativePkg
```

### Build & Deployment Artifact Table

| Artifact / Stage | Producing Command / Script | Packaged Output / Format | Target Allocation & Safety Controls |
|---|---|---|---|
| **Backend Lambda Zips** | [`scripts/bundle-service.sh`](../../scripts/bundle-service.sh) (`esbuild`) | `dist/lambda/<svc>-<ep>/function.zip` (`node22`, `esm`, `arm64`, single tree-shaken file, zero `node_modules`) | Shipped by `scripts/deploy-service.sh` (`make deploy-service SERVICE=<svc> [ENTRYPOINT=<ep>]`): publishes new Lambda version, shifts `live` alias, runs post-deploy smoke checks, and automatically rolls back `live` if CloudWatch alarms trip during the 10-minute watch window. |
| **SQL Migrations** | `scripts/service-migrate.sh` | Timestamped `<ts>_<owner>_<what>.sql` (`D-93` forward-only) | Executed **before** function deployment against Supabase and Neon (`deploy-dev.yml` runs migrations DB-first so schemas always lead Lambda code). |
| **Web & Admin Bundles** | `make deploy-web`, `make deploy-admin` (`scripts/deploy-{web,admin}.sh`) | Vite static SPA `dist/` | Synced to private `ott-chat-web-dev-*` / `ott-chat-admin-dev-*` S3 buckets followed by CloudFront cache invalidation. |
| **Apple Native Binary** | `make mac-cert`, `make mac-build`, `make mac-test` | Signed `clients/macos/build/OttApp.app` (`SwiftPM`) | Runs natively on macOS 14+ / iOS 17+ using explicit Swift target isolation (`ArchitectureTests`). |
| **Android APK** | `make mobile-build`, `make mobile-sync`, `make mobile-android` | Capacitor 8 Android APK (`vn.phufamily.ottchat`) | Embeds built `clients/web/dist` targeting CloudFront `/api/v1/*` with origin `https://localhost`. |
| **Local Runtime** | `make dev-up`, `make dev`, `make ci`, `make ci-full` | Docker Compose (Supabase + LocalStack / test DBs) + local [`tools/dev-server/main.ts`](../../tools/dev-server/main.ts) | Proves compute portability (`ADR-004`): all HTTP/WS handlers execute locally in Express + `ws` without Lambda. |
| **CI/CD Status** | [`.github/workflows/deploy-dev.yml`](../../.github/workflows/deploy-dev.yml) | Uses `dorny/paths-filter` for affected-service-only deployment (`ADR-003`) | Kept up-to-date in git; currently **dormant** due to GitHub Actions billing limits, so `make install` installs local `pre-push` hooks and developers run `make ci-full` / `make verify-clean` / `make deploy-*` locally. |

---

## 3. Work Assignment View (Modules → Team Roles & Parallel Workflow)

Work is organized across a four-person coursework team ([`docs/roadmap.md`](../../docs/roadmap.md)) supported by automated branch/database isolation so multiple streams—human engineers or autonomous Servant tasks ([`docs/ops/servant.md`](../ops/servant.md))—develop and merge without stepping on shared state.

### Team Role Ownership Matrix

| Team Role | Baseline Ownership (`docs/roadmap.md` §1) | Associated Repository Paths | Cross-Cutting / Post-Baseline Extensions |
|---|---|---|---|
| **Lead / Infra** | Terraform IaC, CI/CD pipelines, `docs/`, ADRs, PR review | [`terraform/`](../../terraform/), [`scripts/`](../../scripts/), [`.github/workflows/`](../../.github/workflows/), [`docs/`](../../docs/), [`kernel/`](../../kernel/), [`platform/`](../../platform/) | Shared release tagging (`v1`…`v8`+), CloudFront/SSM operations, supply-chain reviews (`make supply-chain`). |
| **BE-1** | `identity` service & direct-to-S3 media pipeline | [`services/identity/`](../../services/identity/), media upload/signing paths (`D-50`, `D-53`) | Auth triggers, admin lock/audit (`D-125`, `D-126`), friend-request/block flows (`D-120`). |
| **BE-2** | `chat` HTTP + `chat-ws` hot path | [`services/chat/`](../../services/chat/) | High-throughput message ordering (`seq`), `GET /v1/sync`, DynamoDB presence/typing, and [`services/realtime/`](../../services/realtime/) fan-out extracted from the hot path. |
| **BE-3 / FE** | `notification`, `analytics`, `moderation` + Web UI | [`services/notification/`](../../services/notification/), [`services/analytics/`](../../services/analytics/), [`services/moderation/`](../../services/moderation/), [`clients/web/`](../../clients/web/) | Extended frontend surfaces (`clients/admin`, `clients/macos`, `clients/mobile`) and end-to-end Playwright coverage (`tests/e2e/`). |
| **Cross-Cutting (`ai`)** | AI guardrails & chat summarization/translation | [`services/ai/`](../../services/ai/), `services/chat` AI handlers (`D-142`, `D-143`) | Spans service-gateway seam (`services/ai` owned jointly under backend standards) and client memory store (`aiResultsStore`). |

### Parallel Development & Isolation Mechanisms

| Mechanism | Purpose | How Teams Avoid Merge & Environment Collisions |
|---|---|---|
| **`services/<svc>/contract/` Seam** | Decouples API/event consumers from service producers | Producers evolve `internal/` freely; breaking shape changes surface immediately via TypeScript across importing services/clients (`D-68`). |
| **Owner-Prefixed Forward Migrations** | Prevents migration sequence & schema collisions | Files live inside `services/<svc>/db/migrations/<timestamp>_<owner>_<what>.sql` and mutate only that service's schema. |
| **Isolated DB Branches (`make db-branch`)** | Gives parallel feature branches private database state | `make db-branch NAME=<branch>` and `make db-branch-drop NAME=<branch>` create/teardown isolated test databases; `make verify-clean` runs the full CI gate inside an isolated git worktree against `origin/main` + a clean DB. |
| **Servant Ticket Workflow + `make install`** | Standardizes autonomous / multi-agent task branches | Cloned task workspaces run `make install` first to bind `pre-push` hooks (`core.hooksPath`), `make ci` verifies lint/types/5 depcruise rules/unit/integration suites before any PR merges. |

---

## Navigation

- **Index:** [README.md](./README.md) — Architectural boundary, quality targets, design decisions, and cross-view mapping.
- **Previous:** [01-module-views.md](./01-module-views.md) · [02-component-and-connector-views.md](./02-component-and-connector-views.md)
