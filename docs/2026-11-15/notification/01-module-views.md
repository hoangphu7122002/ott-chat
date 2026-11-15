# Notification Service · 01 · Module Views (Static Structure)

This view details the static structure, Clean Architecture dependency boundaries and Instability metrics, Port–Adapter abstractions, and PostgreSQL schema of `services/notification` (`@notification/*`).

---

## 1. Decomposition View (`is-part-of`)

```mermaid
flowchart TD
  Svc["services/notification"]

  Svc --> Internal["internal/"]
  Svc --> Db["db/migrations/: 20261029130200_notification_baseline.sql"]
  Svc --> Tests["tests/ (unit/ & integration/)"]

  Internal --> Dom["domain/: coalesce-window, notification-type, reaction-notice"]
  Internal --> App["application/: ports.ts, handle-message-sent, handle-reaction-added"]
  Internal --> InSqs["adapters/inbound/sqs/: handlers.ts, translate.ts"]
  Internal --> OutStore["adapters/outbound/store/: event-store, notification-repository, external-tables, schema"]
  Internal --> Entry["entrypoints/sqs/: lambda.ts, main.ts"]
```

### Complete Module Inventory (`services/notification/`)

| Layer | Files (`services/notification/...`) | Responsibility |
|---|---|---|
| **Domain** (`@notification/domain/*`) | `domain/coalesce-window.ts`, `domain/notification-type.ts`, `domain/reaction-notice.ts` | Pure rules: `COALESCE_WINDOW_MS` (5 min), `withinCoalesceWindow` boundary predicate, `'message' | 'reaction'` discriminants. |
| **Application** (`@notification/application/*`) | `application/ports.ts`, `application/handle-message-sent.ts`, `application/handle-reaction-added.ts` | Claiming `(eventId, 'notification')`, batch message notification fan-out, and reaction coalescing orchestration. |
| **Inbound Adapters** | `adapters/inbound/sqs/handlers.ts`, `adapters/inbound/sqs/translate.ts` | Parses SNS JSON payloads (`MessageSent`, `ReactionAdded`) and handles per-record batch failure propagation. |
| **Outbound Adapters** | `adapters/outbound/store/{event-store,notification-repository,external-tables,schema}.ts` | Supabase PG claim ledger, batch inserts, advisory-locked reaction notification coalescing upsert. |
| **Entrypoints** | `entrypoints/sqs/lambda.ts`, `entrypoints/sqs/main.ts` | Wires module-scoped PG pool (`max: 1`) and repository adapters to SQS handlers. |
| **Database** | `db/migrations/20261029130200_notification_baseline.sql` | Creates `notification` schema, `notification.notifications` table, partial unique index, and recipient index. |

---

## 2. Layered & Dependency View (`depends-on` & Constraints)

```mermaid
flowchart LR
  Entry["entrypoints/sqs"]
  In["adapters/inbound/sqs"]
  Out["adapters/outbound/store"]
  Plat["@ott/platform"]
  ChatContract["@chat/contract/events/*"]
  App["internal/application"]
  Dom["internal/domain"]
  Kern["@ott/kernel"]

  Entry --> In
  Entry --> Out
  Entry --> App
  Entry --> Plat
  In --> App
  In --> ChatContract
  Out --> App
  Out --> Dom
  Out --> Plat
  App --> Dom
  App --> Kern
  App --> ChatContract
  Dom --> Kern
```

- **Enforced Constraints (`.dependency-cruiser.cjs`):** Zero cycles (`no-circular`), no `../..` relative traversal, `domain` depends only on stdlib + `@ott/kernel`, `application` never touches `adapters` or `@platform/*`.
- **Recorded Instability Metrics (`docs/reference/architecture-audit-2026-10.md`):**
  - `services/notification/internal/domain`: **`I = 20%`**
  - `services/notification/internal/application`: **`I = 58%`**
  - `services/notification/internal/adapters`: **`I = 87%`**
  - `services/notification/internal/entrypoints`: **`I = 100%`**

---

## 3. Generalization View (`is-a` — Ports & Adapters)

```mermaid
classDiagram
  class EventStore {
    <<interface>>
    +claim(eventId, handler)
  }
  class NotificationRepository {
    <<interface>>
    +createMessageNotifications(notifications)
    +upsertReactionNotification(input, windowMs)
  }

  EventStore <|.. PgEventStore : "outbound/store/event-store.ts"
  NotificationRepository <|.. PgNotificationRepository : "outbound/store/notification-repository.ts"
```

---

## 4. Global Data Structures & Schema Ownership (`notification` on Supabase PG)

```mermaid
erDiagram
  NOTIFICATION_NOTIFICATIONS {
    uuid id PK
    uuid recipient_id
    text type
    uuid conversation_id
    uuid message_id
    uuid actor_id
    text preview
    text reaction
    int coalesce_count
    timestamptz read_at
    timestamptz created_at
    timestamptz updated_at
    timestamptz deleted_at
  }
  PUBLIC_PROCESSED_EVENTS {
    uuid event_id PK
    text handler PK
    timestamptz processed_at
  }

  PUBLIC_PROCESSED_EVENTS ||..o{ NOTIFICATION_NOTIFICATIONS : "deduplicates writes via HANDLER_NAME=notification"
```

### Schema Rules & Indexes

- **`notifications_reaction_open_unique`:** Partial unique index on `(recipient_id, message_id) WHERE deleted_at IS NULL AND type = 'reaction'`, guaranteeing at most one active reaction summary notice per user/message pair.
- **`notifications_recipient_idx`:** `(recipient_id, created_at DESC) WHERE deleted_at IS NULL` for inbox retrieval ordering.
- **No FKs / CHECKs (`D-104`, `D-105`):** Soft delete uses `deleted_at` (`NFR-10`), while advisory locks inside `PgNotificationRepository.upsertReactionNotification` serialize concurrent SQS invocations before reading/merging inside the 5-minute window (`coalesce-window.ts`).
