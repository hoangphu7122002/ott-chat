# Analytics Service · 01 · Module Views (Static Structure)

This view captures the static module tree, Clean Architecture constraints and Instability metrics, Port-to-Adapter abstractions, and Neon PostgreSQL tables of `services/analytics` (`@analytics/*`).

---

## 1. Decomposition View (`is-part-of`)

```mermaid
flowchart TD
  Svc["services/analytics"]

  Svc --> Contract["contract/api/: statistics.ts"]
  Svc --> Internal["internal/"]
  Svc --> Db["db/migrations/: 20261029000000_analytics_baseline, 20261029110000_analytics_directory"]
  Svc --> Tests["tests/ (unit/ & integration/)"]

  Internal --> Dom["domain/: day, daily-series, message-kind"]
  Internal --> App["application/: ports.ts + 8 use-case modules"]
  Internal --> InHttp["adapters/inbound/http/: routes, handlers/*, translate/*"]
  Internal --> InSqs["adapters/inbound/sqs/: translate.ts"]
  Internal --> OutStore["adapters/outbound/store/: analytics-writer, directory-writer, statistics-reader, top-groups-reader, my-activity-reader, user-activity-reader, is-admin, schema"]
  Internal --> Entry["entrypoints/: http/, sqs/"]
```

### Complete Module Inventory (`services/analytics/`)

| Layer | Files (`services/analytics/...`) | Responsibility |
|---|---|---|
| **Contract** (`@analytics/contract/*`) | `contract/api/statistics.ts` | Public REST DTOs for KPI responses (`MyActivityDto`, daily series, reaction/kind counts, admin user pages). |
| **Domain** (`@analytics/domain/*`) | `internal/domain/{day,daily-series,message-kind}.ts` | UTC day parsing/bucketing, sparse series `fillGaps`, inclusive `StatisticsRange`, valid `MessageKind` discriminants. |
| **Application** (`@analytics/application/*`) | `ports.ts` (`HANDLER = 'analytics'`), `messages-per-day.ts`, `daily-active-users.ts`, `by-kind.ts`, `reaction-counts.ts`, `registrations-per-day.ts`, `my-activity.ts`, `record-chat-event.ts`, `record-directory-event.ts` | Sparse-to-dense UTC day-series enrichment, system-message dropping (`ContentMessageSent`), chat rollup and directory snapshot orchestration. |
| **Inbound Adapters** | `http/routes.ts` (`analyticsApp`, `basePath: '/api/v1/analytics'`), `http/handlers/{reads,registrations,top-groups,me,admin,not-implemented}.ts`, `http/translate/{range-query,user-cursor}.ts`, `sqs/translate.ts` | HTTP route table, UTC query range parsing, cursor decoding, SQS envelope decoding. |
| **Outbound Adapters** | `outbound/store/{analytics-writer,directory-writer,statistics-reader,statistics-repository,statistics,top-groups-reader,my-activity-reader,user-activity-reader,is-admin,schema}.ts` | Transactional rollups, newest-wins directory sync, and read-side aggregations against Neon `ott-analytics-dev`. |
| **Entrypoints** | `entrypoints/http/{lambda,main}.ts`, `entrypoints/sqs/{lambda,main}.ts` | Wires Neon PG pool (`service_database_environment["analytics"]`) to HTTP query server and SQS intake Lambda. |
| **Database** | `db/migrations/{20261029000000_analytics_baseline,20261029110000_analytics_directory}.sql` | Creates `analytics.*` tables, local `public.processed_events`, and replicated `analytics.users`/`conversations`. |

---

## 2. Layered & Dependency View (`depends-on` & Constraints)

```mermaid
flowchart LR
  Entry["entrypoints/{http,sqs}"]
  In["adapters/inbound/{http,sqs}"]
  Out["adapters/outbound/store"]
  Plat["@ott/platform"]
  Contracts["@chat/contract/events & @identity/contract/events"]
  App["internal/application"]
  Dom["internal/domain"]
  AnContract["analytics/contract/api"]
  Kern["@ott/kernel"]

  Entry --> In
  Entry --> Out
  Entry --> App
  Entry --> Plat
  In --> App
  In --> Plat
  In --> AnContract
  Out --> App
  Out --> Dom
  Out --> Plat
  App --> Dom
  App --> Kern
  App --> Contracts
```

- **Recorded Instability Metrics (`docs/reference/architecture-audit-2026-10.md`):**
  - `services/analytics/internal/domain`: **`I = 0%`**
  - `services/analytics/internal/application`: **`I = 56%`**
  - `services/analytics/internal/adapters`: **`I = 92%`**
  - `services/analytics/internal/entrypoints`: **`I = 100%`**

---

## 3. Generalization View (`is-a` — Ports & Adapters)

```mermaid
classDiagram
  class AnalyticsWriter {
    <<interface>>
    +apply(event)
  }
  class DirectoryWriter {
    <<interface>>
    +apply(event)
  }
  class StatisticsReader {
    <<interface>>
    +messagesPerDay(range)
    +dailyActiveUsers(range)
    +byKind(range)
    +reactionCounts(range)
    +topGroups(range, limit)
    +registrationsPerDay(range)
    +myActivity(userId, range)
    +activityByUser(range, limit, cursor)
  }
  class IsAdmin {
    <<interface>>
    +isAdmin(userId)
  }

  AnalyticsWriter <|.. PgAnalyticsWriter : "outbound/store/analytics-writer.ts"
  DirectoryWriter <|.. PgDirectoryWriter : "outbound/store/directory-writer.ts"
  StatisticsReader <|.. PgStatisticsReader : "outbound/store/statistics-reader.ts"
  IsAdmin <|.. PgIsAdmin : "outbound/store/is-admin.ts"
```

---

## 4. Global Data Structures & Schema Ownership (`analytics` on Neon)

```mermaid
erDiagram
  ANALYTICS_DAILY_ACTIVE_USERS {
    date day PK
    bigint active_users
    bigint new_users
    timestamptz updated_at
  }
  ANALYTICS_DAILY_USER_ACTIVITY {
    date day PK
    uuid user_id PK
    bigint messages_sent
    bigint text_count
    bigint image_count
    bigint video_count
    bigint document_count
    bigint reactions_given
  }
  ANALYTICS_DAILY_CONV_ACTIVITY {
    date day PK
    uuid conversation_id PK
    bigint messages_sent
  }
  ANALYTICS_DAILY_REACTIONS {
    date day PK
    text reaction PK
    bigint count
  }
  ANALYTICS_USERS {
    uuid id PK
    text email
    text display_name
    timestamptz created_at
    timestamptz deleted_at
    boolean is_admin
    timestamptz profile_at
    timestamptz admin_at
  }
  ANALYTICS_CONVERSATIONS {
    uuid id PK
    text kind
    text name
    timestamptz created_at
    timestamptz deleted_at
    timestamptz source_at
  }
  PUBLIC_PROCESSED_EVENTS {
    uuid event_id PK
    text handler PK
    timestamptz processed_at
  }

  ANALYTICS_USERS ||..o{ ANALYTICS_DAILY_USER_ACTIVITY : "joins display name for admin report"
  ANALYTICS_CONVERSATIONS ||..o{ ANALYTICS_DAILY_CONV_ACTIVITY : "joins group name for top-groups"
  PUBLIC_PROCESSED_EVENTS ||..o{ ANALYTICS_DAILY_USER_ACTIVITY : "tx-coupled idempotency claim"
```

### Key Schema Details

- **Pre-Aggregated Tables (`D-47`):** All four `analytics.daily_*` tables omit `deleted_at` intentionally so totals endure even if users or conversations are soft-deleted.
- **Directory Projections (`D-129`):**
  - `analytics.users` receives `ProfileChanged` (`profile_at` clock) and `AdminChanged` (`admin_at` clock), plus `users_created_at` index (`WHERE deleted_at IS NULL`) supporting `/registrations-per-day`.
  - `analytics.conversations` receives `ConversationChanged` (`source_at` clock) supporting `/top-groups`.
- **Ranking Index:** `daily_conversation_activity_rank_idx` on `(day, messages_sent DESC)` accelerates top-group ranking queries.
- **Local Idempotency Table:** `public.processed_events` (`PK (event_id, handler)`) lives locally inside the `ott-analytics-dev` Neon DB (`20261029000000_analytics_baseline.sql`).
