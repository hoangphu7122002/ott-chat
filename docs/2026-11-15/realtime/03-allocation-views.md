# Realtime Service · 03 · Allocation Views (Deployment, Build, & Team)

This view maps `services/realtime` onto AWS Lambda, SNS/SQS/DLQ infrastructure, packaging pipelines, and team ownership.

---

## 1. Deployment View

```mermaid
flowchart TD
  subgraph AWS["AWS ap-southeast-1 (Zero VPC)"]
    SNS["SNS ott-events-dev-topic"]
    SQS["SQS ott-events-dev-realtime (visibility timeout >= Lambda timeout)"]
    DLQ["SQS DLQ (14d retention, maxReceiveCount 3, CW Alarm > 0)"]
    Lambda["Lambda ott-events-dev-realtime (nodejs22.x / arm64 / 128MB / 10s)"]
    DDB["DynamoDB ott-connections-dev (+ userId-index)"]
    WSGW["API GW WebSocket @connections (ott-chat-ws-dev)"]
    SSM["AWS SSM (/ott-chat/dev/database-url)"]
  end

  subgraph Ext["Supabase PG (ap-southeast-1)"]
    PG["public.processed_events (Supavisor TLS)"]
  end

  SNS --> SQS --> Lambda
  SQS -->|Failure x3| DLQ
  Lambda --> DDB
  Lambda -->|execute-api:ManageConnections| WSGW
  Lambda --> SSM
  Lambda -->|max 1 pool, sslmode=require| PG
```

| Resource | Allocated Configuration (`dev`) |
|---|---|
| **`ott-events-dev-realtime`** | `nodejs22.x`, `arm64`, `128 MB`, `10s`, Lambda event-source mapping with `ReportBatchItemFailures`. |
| **Least-Privilege IAM (Layer 6)** | Scoped solely to SQS receive/delete, DynamoDB `Query`/`DeleteItem` on `ott-connections-dev` + `userId-index`, `execute-api:ManageConnections` on `ott-chat-ws-dev`, and SSM parameter read for Supabase DB URL. Zero Neon permissions. |
| **DLQ Recovery (`D-57`)** | `redrive_allow_policy` (`byQueue`) + CloudWatch alarm on `ApproximateNumberOfMessagesVisible > 0`. |

---

## 2. Implementation & Build Allocation View

```mermaid
flowchart LR
  Src["services/realtime/ + @chat/contract + kernel/ + platform/"] --> CI["make ci"]
  CI --> Bundle["scripts/bundle-service.sh (esbuild node22/esm/arm64)"]
  Bundle --> Zip["dist/lambda/realtime-sqs/function.zip"]
  Zip --> Deploy["make deploy-service SERVICE=realtime ENTRYPOINT=sqs"]
```

- **Zero Service Migrations:** Relies on `platform/db/migrations/20261029130000_platform_baseline.sql` for `public.processed_events`.
- **Testing:** `services/realtime/tests/{unit,integration}/` validates SNS envelope decoding, duplicate suppression, `410 Gone` connection pruning against DynamoDB LocalStack, and `public.processed_events` integration.

---

## 3. Work Assignment & Parallel Isolation

- **Ownership:** Maintained alongside the chat/websocket messaging stream (**BE-2**, extracted from `services/chat` in Release #5 T7).
- **Seam Safety:** Depends only on `@chat/contract/events/*` and `@chat/contract/api/socket.js`; TypeScript immediately flags wire-frame or event payload changes made by `chat` during `make ci`.

---

## Navigation

- **Index:** [Realtime README](./README.md) · [System Overview](../README.md)
- **Previous:** [01-module-views.md](./01-module-views.md) · [02-component-and-connector-views.md](./02-component-and-connector-views.md)
