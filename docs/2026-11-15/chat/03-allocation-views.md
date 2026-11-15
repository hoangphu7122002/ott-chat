# Chat Service · 03 · Allocation Views (Deployment, Build, & Team)

This view maps `services/chat` onto its four AWS Lambda runtime units, dedicated Neon database, shared DynamoDB connection table, S3/CloudFront media tier, build/deployment artifacts, and team ownership.

---

## 1. Deployment View

```mermaid
flowchart TD
  subgraph Edge["AWS Edge & API Gateways (ap-southeast-1)"]
    CF["CloudFront ott-chat-dev"]
    HTTPGW["API GW v2 HTTP (ott-chat-dev)"]
    WSGW["API GW v2 WebSocket (ott-chat-ws-dev)"]
  end

  subgraph Compute["4 Independent Lambdas (nodejs22.x / arm64 / live alias)"]
    LHttp["ott-chat-dev (256MB / 25s)"]
    LWs["ott-chat-ws-dev (128MB / 10s)"]
    LSqs["ott-events-dev-chat (128MB / 10s)"]
    LCron["ott-chat-outbox-dev (256MB / 60s, rate 1m)"]
  end

  subgraph DataAndAws["AWS Storage & External Neon DB"]
    Neon["Neon PG 17 ott-chat-dev (aws-ap-southeast-1, 0.25 CU, scale-to-zero)"]
    DDB["DynamoDB ott-connections-dev (PAY_PER_REQUEST + GSI userId-index + TTL)"]
    S3["S3 ott-media-dev-* (uploads/, avatars/conversations/)"]
    SNS["SNS ott-events-dev-topic + SQS chat + DLQ"]
    SSM["SSM (/ott-chat/dev/* + CloudFront private key)"]
  end

  CF --> HTTPGW --> LHttp
  CF -->|/uploads/* signed| S3
  WSGW <--> LWs
  SNS --> LSqs

  LHttp -->|TLS sslmode=require| Neon
  LWs -->|TLS sslmode=require| Neon
  LSqs -->|TLS sslmode=require| Neon
  LCron -->|TLS sslmode=require| Neon

  LHttp --> DDB
  LWs --> DDB
  LHttp --> S3
  LHttp --> SNS
  LHttp --> SSM
  LWs -->|ManageConnections| WSGW
  LCron --> SNS
```

| Lambda / Resource | Configuration & Scope (`dev`) |
|---|---|
| **`ott-chat-dev`** | `nodejs22.x`, `arm64`, `256 MB`, `25s`, `live` alias; `service_database_environment["chat"]` injects Neon `DATABASE_URL`; IAM scoped to `ott-connections-dev`, S3 `uploads/` & `avatars/conversations/`, SNS publish, SSM keys (`X-Service-Token`, CloudFront media signing key). |
| **`ott-chat-ws-dev`** | `nodejs22.x`, `arm64`, `128 MB`, `10s`, separate `live` alias (`D-114`); IAM strictly scoped to `ott-connections-dev` (+ `userId-index`) and `execute-api:ManageConnections` on `ott-chat-ws-dev` only. |
| **`ott-events-dev-chat`** | `nodejs22.x`, `arm64`, `128 MB`, `10s`; subscribed to SNS filtered/delivered messages with SQS DLQ (`maxReceiveCount = 3`, 14d retention, alarm `> 0`). |
| **`ott-chat-outbox-dev`** | `nodejs22.x`, `arm64`, `256 MB`, `60s`; EventBridge `rate(1 minute)` publishing `ConversationChanged` from `chat.outbox`. |
| **Neon `ott-chat-dev`** | PostgreSQL 17, `0.25 CU`, `100 CU-hrs/mo` free tier in `aws-ap-southeast-1`, scales to zero after 5 min idle (intentionally omitted from `ott-keepalive-dev`). |

---

## 2. Implementation & Build Allocation View

```mermaid
flowchart LR
  Src["services/chat/ + kernel/ + platform/ + @moderation/contract"] --> CI["make ci"]
  Sql["services/chat/db/migrations/*.sql"] --> Mig["scripts/service-migrate.sh -> Neon ott-chat"]
  CI --> Bundle["scripts/bundle-service.sh (esbuild node22/esm/arm64)"]
  Bundle --> Z1["dist/lambda/chat-http/function.zip"]
  Bundle --> Z2["dist/lambda/chat-ws/function.zip"]
  Bundle --> Z3["dist/lambda/chat-sqs/function.zip"]
  Bundle --> Z4["dist/lambda/chat-outbox/function.zip"]
  Z1 --> Deploy["scripts/deploy-service.sh -> publish version -> shift live alias"]
  Z2 --> Deploy
  Z3 --> Deploy
  Z4 --> Deploy
  Src --> Dev["tools/dev-server/main.ts (Express + ws)"]
```

| Stage | Command | Output / Verification |
|---|---|---|
| **DB Migrations** | `scripts/service-migrate.sh` | Runs `20261029000000_chat_baseline.sql`, `20261029100100_chat_outbox.sql`, `20261029120100_chat_directory.sql` DB-first against Neon `ott-chat`. |
| **Per-Entrypoint Deploy** | `make deploy-service SERVICE=chat ENTRYPOINT=http|ws|sqs|outbox` | Each Lambda updates and rolls back its own `live` alias independently (`NFR-12`, `D-114`). |
| **Test Suites** | `services/chat/tests/{unit,integration}/` | 15+ integration suites testing Neon SQL, GIN search, system messages, DynamoDB connections, and S3/CF media signing; comprehensive unit fakes in `tests/unit/`. |

---

## 3. Work Assignment & Parallel Isolation

- **Team Ownership ([`docs/roadmap.md`](../../roadmap.md)):**
  - **BE-2:** Owns `chat` HTTP & `chat-ws` hot path, membership, ordering (`seq`), `/sync`, typing/presence.
  - **BE-1:** Co-owns media upload/signing workflows (`handlers/media.ts`, `adapters/outbound/media/`).
  - **Cross-Cutting (`ai`):** Chat AI handlers (`handlers/ai.ts`, `summarize-conversation.ts`, `translate-message.ts`) collaborate with `services/ai` via `@ai/contract/*`.
- **Seam Protection:** `routes.ts` registers paths eagerly with `assertRoutesAreUnambiguous` to eliminate route merge conflicts across parallel feature branches (`D-11`, `D-19`, `D-123`).

---

## Navigation

- **Index:** [Chat README](./README.md) · [System Overview](../README.md)
- **Previous:** [01-module-views.md](./01-module-views.md) · [02-component-and-connector-views.md](./02-component-and-connector-views.md)
