# Analytics Service (`services/analytics`) Architecture Documentation

The **analytics** service owns event-driven activity aggregations and administrative reporting KPIs (`FR-6.1`–`FR-6.7`, `D-47`, `D-124`, `D-125`, `D-129`). It runs on its own isolated Neon PostgreSQL 17 database (`ott-analytics-dev`), combining an SQS intake consumer that rolls up chat and identity events atomically with an HTTP query surface exposing 8 endpoints under `/api/v1/analytics/*`.

---

## 1. Purpose, Audiences, and Prescriptive vs. Descriptive State

| Document | Primary View | Intended Audience | Core Question Answered |
|---|---|---|---|
| [README.md](./README.md) | Service Overview | Architects, backend engineers, reviewers | Why does `analytics` maintain pre-aggregated snapshot tables without soft-delete truncation? |
| [01-module-views.md](./01-module-views.md) | Module Views | Backend developers, reviewers | How is `services/analytics` split between pure UTC day-series math, writers, readers, and Neon tables? |
| [02-component-and-connector-views.md](./02-component-and-connector-views.md) | C&C Views | Systems engineers, API consumers, QA | How do `ott-analytics-dev` (HTTP) and `ott-events-dev-analytics` (SQS) interact with SNS and Neon? |
| [03-allocation-views.md](./03-allocation-views.md) | Allocation Views | DevOps engineers, release owners | How are both Lambdas and `ott-analytics-dev` Neon database deployed and isolated? |

### Prescriptive Specification vs. Descriptive Reality

| Aspect | Prescriptive Rule | Current Descriptive State |
|---|---|---|
| **Single-Transaction Claim + Increment (`FR-6.7`)** | Consuming an SQS event claims `(event_id, 'analytics')` in `public.processed_events` **inside the same transaction** as all daily increments (`ports.ts`). | `AnalyticsWriter.apply(event)` atomically writes `public.processed_events` and increments `daily_*` tables so partial failures never silently drop a total (`D-56`). |
| **Intentional Soft-Delete Exception (`D-47`)** | Operational tables filter `deleted_at IS NULL` (`NFR-10`), while `analytics.daily_*` snapshot tables omit `deleted_at` so user/conversation deletions never erase historical metrics. | `daily_active_users`, `daily_user_activity`, `daily_conversation_activity`, and `daily_reactions` omit `deleted_at`; replicated `analytics.users` & `analytics.conversations` retain `deleted_at`. |
| **UTC Zero-Fill Boundary (`domain/daily-series.ts`)** | Repositories return sparse active days only; filling zero-count gaps stays in pure domain logic (`fillGaps`), not duplicated across SQL queries (`ports.ts`). | Enforced by `messagesPerDay`, `dailyActiveUsers`, `registrationsPerDay`, and `myActivity`. |
| **Isolated Service DB (`D-129`)** | `analytics` reads zero cross-schema tables from Supabase at query time. | `ott-events-dev-analytics` consumes `ProfileChanged`, `AdminChanged`, and `ConversationChanged` via SNS into `analytics.users` & `analytics.conversations`, using its own local `public.processed_events` on Neon. |
| **System Message Exclusion** | Group system notices (`D-121`) never count toward user activity KPIs. | `recordChatEvent` filters `kind === 'system'` before passing `ContentMessageSent` to `AnalyticsWriter`. |

---

## 2. Architectural vs. Non-Architectural Boundary

| Architectural Boundary | Non-Architectural Implementation Detail |
|---|---|
| Grouping `claim` + multi-table increments into a single `AnalyticsWriter.apply()` transaction (`FR-6.7`) | SQL `ON CONFLICT DO UPDATE` CTE aliases inside `analytics-writer.ts` |
| Maintaining separate newest-wins clocks (`profile_at` vs `admin_at` on `analytics.users`) so out-of-order `ProfileChanged` and `AdminChanged` streams never overwrite each other (`D-129`) | Internal cursor base64 encoding inside `translate/user-cursor.ts` |
| Dedicated Neon database (`ott-analytics-dev`) with local `public.processed_events` | Partitioning query handlers into separate `reads.ts`, `me.ts`, `admin.ts` files |

---

## 3. Quality Targets & Key Decisions

| Requirement / ID | Target / Decision Summary | Mechanism in `services/analytics` |
|---|---|---|
| **FR-6.1 – FR-6.6** | System messages/day, DAU, content kind breakdown, top groups, reactions, registrations/day | Aggregated continuously on SQS intake; served across `/api/v1/analytics/*`. |
| **FR-6.7 / D-56** | Replayed events never distort KPI totals | Composite primary keys `(day, ...)` paired with transactional `(event_id, 'analytics')` claim. |
| **D-124 / D-125** | Caller self-activity view (`/me`) & admin per-user breakdown (`/admin/by-user`) | Keyset-paged `activityByUser` gated by `IsAdmin`. |
| **D-47 / D-129** | Historical integrity across deletions + compute/DB isolation | Pre-aggregated `daily_*` tables decoupled on Neon `ott-analytics-dev`. |

---

## 4. Cross-View Mapping Matrix

| Module (`01`) | Runtime Component (`02`) | Owned Datastore (`01`/`02`) | Cloud & Team Allocation (`03`) |
|---|---|---|---|
| `contract/api/`, `internal/domain/`, `internal/application/`, `internal/adapters/{inbound/http,outbound/store}`, `entrypoints/http/` | `ott-analytics-dev` (HTTP Lambda), `tools/dev-server` | Reads Neon `ott-analytics-dev` (`analytics.*`) | Lambda `128 MB` / `10s` (`arm64`, `nodejs22.x`), ZIP `analytics-http`; **BE-3 / FE** |
| `internal/adapters/inbound/sqs/`, `application/{record-chat-event,record-directory-event}`, `outbound/store/{analytics-writer,directory-writer}`, `entrypoints/sqs/` | `ott-events-dev-analytics` (SQS Lambda) | Writes Neon `ott-analytics-dev` (`analytics.*` + local `public.processed_events`) | Lambda `128 MB` / `10s` (`arm64`, `nodejs22.x`), ZIP `analytics-sqs`; **BE-3 / FE** |

---

## Navigation

- **Up:** [System Architecture Overview](../README.md)
- **Next:** [01-module-views.md](./01-module-views.md) — Static decomposition, dependency metrics, ports, and Neon `ott-analytics` schema.
- [02-component-and-connector-views.md](./02-component-and-connector-views.md) — 8 HTTP endpoints, SQS event rollups, and sequence flows.
- [03-allocation-views.md](./03-allocation-views.md) — Dual-Lambda + Neon deployment, packaging, and team ownership.
