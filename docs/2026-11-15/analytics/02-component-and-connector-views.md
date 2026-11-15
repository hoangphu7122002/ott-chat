# Analytics Service · 02 · Component-and-Connector Views (Runtime)

This view details the runtime HTTP query Lambda (`ott-analytics-dev`), the async SQS intake consumer (`ott-events-dev-analytics`), its HTTP/SQS connectors, and runtime flows.

---

## 1. Runtime Topology & Active Components

```mermaid
flowchart LR
  Clients["Web & Admin Clients"] -->|HTTPS GET /api/v1/analytics/*| CF["CloudFront + HTTP API GW"]
  CF --> LHttp["ott-analytics-dev (HTTP Lambda)"]
  LHttp -->|Read queries| Neon["Neon PG (ott-analytics-dev)"]

  SNS["SNS ott-events-dev-topic"] -->|MessageSent, ReactionAdded, ProfileChanged, AdminChanged, ConversationChanged| SQS["SQS ott-events-dev-analytics"]
  SQS -->|Failure x3| DLQ["SQS DLQ + CW Alarm"]
  SQS --> LSqs["ott-events-dev-analytics (SQS Lambda)"]
  LSqs -->|Atomic TX claim + increment / directory upsert| Neon
```

---

## 2. Connector Catalog & Contracts

### 2.1 Inbound HTTP Query Surface (`analyticsApp`, `basePath: '/api/v1/analytics'`)

Defined in [`routes.ts`](../../../services/analytics/internal/adapters/inbound/http/routes.ts):

| Method & Path | Handler | Authorization & Behavior |
|---|---|---|
| `GET /messages-per-day` | `getMessagesPerDay` | System-wide daily sum of `daily_user_activity.messages_sent` with UTC `fillGaps`. |
| `GET /dau` | `getDau` | Distinct active users per day with UTC `fillGaps`. |
| `GET /by-kind` | `getByKind` | Aggregated distribution over `text`, `image`, `video`, `document`, `reaction` across the requested range. |
| `GET /reactions` | `getReactions` | Aggregated totals by reaction code (`daily_reactions`). |
| `GET /top-groups` | `getTopGroups` | Ranked descending by message count joined with `analytics.conversations`. |
| `GET /registrations-per-day` | `getRegistrationsPerDay` | Daily new registrations from replicated `analytics.users.created_at` with `fillGaps`. |
| `GET /me` | `getMyActivity` | JWT caller's personal activity series and totals (`D-124`). |
| `GET /admin/by-user` | `getAdminByUser` | Admin-only (`IsAdmin`), keyset-paged activity totals joined with `analytics.users` (`D-125`). |

### 2.2 Inbound SQS Event Intake (`ott-events-dev-analytics`)
- **Chat Activity Events (`AnalyticsWriter.apply`):** `MessageSent` (non-system only; drops `system` events in `recordChatEvent.ts`) and `ReactionAdded` atomically insert `(eventId, 'analytics')` into local `public.processed_events` and increment `daily_active_users`, `daily_user_activity`, `daily_conversation_activity`, and `daily_reactions`.
- **Directory Snapshot Events (`DirectoryWriter.apply`):** `ProfileChanged`, `AdminChanged`, and `ConversationChanged` update `analytics.users` and `analytics.conversations` using newest-wins timestamp comparison (`occurredAt`), treating stale out-of-order arrivals as `'stale'` (non-retryable success).

---

## 3. Runtime Data & Control Flows

### Flow A: Transactional Activity Rollup (`FR-6.7`) & Directory Sync (`D-129`)

```mermaid
sequenceDiagram
  autonumber
  participant SQS as SQS (ott-events-dev-analytics)
  participant AnSqs as ott-events-dev-analytics
  participant Neon as Neon PG (ott-analytics)

  SQS->>AnSqs: Deliver batch (ChatEvent | DirectoryEvent)
  alt ChatEvent (non-system MessageSent or ReactionAdded)
    AnSqs->>Neon: BEGIN TX
    AnSqs->>Neon: INSERT public.processed_events (eventId, 'analytics') ON CONFLICT DO NOTHING
    alt Claimed
      AnSqs->>Neon: Upsert daily_user_activity, daily_active_users, daily_conversation_activity / daily_reactions
      AnSqs->>Neon: COMMIT
    else Duplicate
      AnSqs->>Neon: ROLLBACK (no-op)
    end
  else DirectoryEvent (ProfileChanged / AdminChanged / ConversationChanged)
    AnSqs->>Neon: Upsert analytics.users / analytics.conversations WHERE occurredAt > stored_at
  end
  AnSqs-->>SQS: Ack / batchItemFailures
```

### Flow B: Sparse KPI Read with UTC Day Gap-Filling

```mermaid
sequenceDiagram
  autonumber
  participant C as Web / Admin Client
  participant AnHttp as ott-analytics-dev (HTTP Lambda)
  participant Neon as Neon PG (ott-analytics)

  C->>AnHttp: GET /api/v1/analytics/messages-per-day?from=...&to=... (JWT)
  AnHttp->>AnHttp: Parse UTC StatisticsRange
  AnHttp->>Neon: SUM(messages_sent) GROUP BY day (returns sparse active days only)
  Neon-->>AnHttp: Sparse DailyCount[]
  AnHttp->>AnHttp: Domain fillGaps(range, sparseRows) -> zero-fill inactive UTC days
  AnHttp-->>C: 200 OK (dense DailyCount[])
```
