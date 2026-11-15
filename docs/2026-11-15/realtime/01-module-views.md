# Realtime Service · 01 · Module Views (Static Structure)

This view details the static decomposition, dependency edges and metrics, Port-to-Adapter hierarchy, and shared datastore footprint of `services/realtime` (`@realtime/*`).

---

## 1. Decomposition View (`is-part-of`)

```mermaid
flowchart TD
  Svc["services/realtime"]

  Svc --> Internal["internal/"]
  Svc --> Tests["tests/ (unit/ & integration/)"]

  Internal --> Dom["domain/: connection.ts"]
  Internal --> App["application/: ports.ts, handle-message-sent, handle-reaction-changed, announce-message, announce-reaction"]
  Internal --> InSqs["adapters/inbound/sqs/: handlers.ts, translate.ts"]
  Internal --> OutConn["adapters/outbound/connections/: connection-repository, connection-poster, errors"]
  Internal --> OutStore["adapters/outbound/store/: event-store.ts"]
  Internal --> Entry["entrypoints/sqs/: lambda.ts, main.ts"]
```

### Complete Module Inventory (`services/realtime/`)

| Layer | Files (`services/realtime/...`) | Responsibility |
|---|---|---|
| **Domain** (`@realtime/domain/*`) | `internal/domain/connection.ts` | Pure `Connection { userId, connectionId, connectedAt }` entity definition moved from `chat` during Release #5 T7 fan-out extraction. |
| **Application** (`@realtime/application/*`) | `ports.ts` (`HANDLER_NAME = 'realtime'`), `handle-message-sent.ts`, `handle-reaction-changed.ts`, `announce-message.ts`, `announce-reaction.ts` | Idempotent event claim, member connection resolution, `MessageFrame`/`ReactionFrame` formatting, best-effort fan-out with stale connection pruning. |
| **Inbound Adapters** | `adapters/inbound/sqs/handlers.ts`, `adapters/inbound/sqs/translate.ts` | Parses SNS-delivered JSON envelopes into typed `@chat/contract/events/*` inputs and dispatches handlers with `batchItemFailures` reporting. |
| **Outbound Adapters** | `adapters/outbound/connections/{connection-repository,connection-poster,errors}.ts`, `adapters/outbound/store/event-store.ts` | Reads/deletes DynamoDB `ott-connections-dev`, pushes WebSocket frames via API GW `ApiGatewayManagementApiClient`, claims `(eventId, 'realtime')` in Supabase `public.processed_events`. |
| **Entrypoints** | `entrypoints/sqs/lambda.ts`, `entrypoints/sqs/main.ts` | Initializes Supabase PG pool (`max: 1`), DynamoDB client, and API GW `@connections` management client once per cold start. |
| **Contracts** | *None owned locally* | Consumes `@chat/contract/api/socket.js` and `@chat/contract/events/*` (prescriptive Rule 4). |

---

## 2. Layered & Dependency View (`depends-on` & Constraints)

```mermaid
flowchart LR
  Entry["entrypoints/sqs"]
  In["adapters/inbound/sqs"]
  OutConn["adapters/outbound/connections"]
  OutStore["adapters/outbound/store"]
  Plat["@ott/platform"]
  ChatContract["@chat/contract/{api/socket,events/*}"]
  App["internal/application"]
  Dom["internal/domain"]
  Kern["@ott/kernel"]

  Entry --> In
  Entry --> OutConn
  Entry --> OutStore
  Entry --> App
  Entry --> Plat
  In --> App
  In --> ChatContract
  OutConn --> App
  OutConn --> Dom
  OutConn --> ChatContract
  OutStore --> App
  OutStore --> Plat
  App --> Dom
  App --> Kern
  App --> ChatContract
```

- **Enforced Constraints (`.dependency-cruiser.cjs`):** `realtime` never imports `services/chat/internal/*` (even though both read `ott-connections-dev`); all wire and event shapes cross strictly through `@chat/contract/*`. `domain` has zero external dependencies; `@aws-sdk/client-dynamodb` and `@aws-sdk/client-apigatewaymanagementapi` stay inside `adapters/outbound/connections/` & `entrypoints/`.
- **Recorded Instability Metrics (`docs/reference/architecture-audit-2026-10.md`):**
  - `services/realtime/internal/domain`: **`I = 0%`**
  - `services/realtime/internal/application`: **`I = 71%`**
  - `services/realtime/internal/adapters`: **`I = 86%`**
  - `services/realtime/internal/entrypoints`: **`I = 100%`**

---

## 3. Generalization View (`is-a` — Ports & Adapters)

```mermaid
classDiagram
  class EventStore {
    <<interface>>
    +claim(eventId, handler)
  }
  class ConnectionRepository {
    <<interface>>
    +listForUsers(userIds)
    +forget(connectionId)
  }
  class ConnectionPoster {
    <<interface>>
    +post(connectionId, frame)
  }

  EventStore <|.. PgEventStore : "outbound/store/event-store.ts"
  ConnectionRepository <|.. DynamoConnectionRepo : "outbound/connections/connection-repository.ts"
  ConnectionPoster <|.. ApiGwConnectionPoster : "outbound/connections/connection-poster.ts"
```

---

## 4. Global Data Structures & Shared Resource Ownership

`services/realtime` intentionally owns **zero** dedicated PostgreSQL schema or SQL migrations:

| External Structure | Owner | Operations by `realtime` | Key Rules |
|---|---|---|---|
| **Supabase `public.processed_events`** | `@ott/platform` (`platform/db/migrations/20261029130000_platform_baseline.sql`) | `INSERT (event_id, 'realtime') ON CONFLICT DO NOTHING` | Idempotency claim before posting frames (`D-56`). |
| **DynamoDB `ott-connections-<env>`** | `services/chat` (`chat-ws` lifecycle) | Query GSI `userId-index` (`listForUsers`); idempotent DeleteItem (`forget`) on `410 Gone` | Uses trimmed read/prune adapter mirroring the `ott-connections` item shape without owning `register` or `heartbeat` (`D-114`). |
