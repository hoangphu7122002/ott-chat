# Notification Service (`services/notification`) Architecture Documentation

The **notification** service generates persistent in-app notifications asynchronously when messages or reactions occur (`FR-8.1`, `FR-8.2`). It ensures sender latency remains unaffected by notification storage (`D-07`) and coalesces bursts of emoji reactions on a message into a single notification row within a 5-minute window.

---

## 1. Purpose, Audiences, and Prescriptive vs. Descriptive State

| Document | Primary View | Intended Audience | Core Question Answered |
|---|---|---|---|
| [README.md](./README.md) | Service Overview | Architects, backend engineers, reviewers | What domain boundary and coalescing semantics govern `notification`? |
| [01-module-views.md](./01-module-views.md) | Module Views | Backend developers, reviewers | How is `services/notification` split into domain rules, ports, repositories, and SQL indexes? |
| [02-component-and-connector-views.md](./02-component-and-connector-views.md) | C&C Views | Systems engineers, QA | How does `ott-events-dev-notification` consume events, serialize concurrent reaction upserts, and prevent duplicates? |
| [03-allocation-views.md](./03-allocation-views.md) | Allocation Views | DevOps engineers, release owners | How is `notification-sqs` packaged, migrated onto Supabase, and owned by the team? |

### Prescriptive Specification vs. Descriptive Reality

| Aspect | Prescriptive Rule | Current Descriptive State |
|---|---|---|
| **Coalesce Rule Placement (`D-105`)** | Time-window coalescing rules live in `internal/domain/`, never in SQL `CHECK` constraints (`withinCoalesceWindow` = 5 minutes). | `coalesce-window.ts` exports `COALESCE_WINDOW_MS = 5 * 60 * 1000`; `upsertReactionNotification` wraps Postgres advisory-lock atomicity around the domain rule. |
| **Consumer Idempotency (`D-56`)** | Every event is claimed in `public.processed_events` via `(event_id, 'notification')` before side effects. | Implemented in `event-store.ts` with `HANDLER_NAME = 'notification'` and SQS `batchItemFailures` error isolation. |
| **Layered Dependency Direction** | `domain` pure; `application` never touches Postgres adapters or `@platform/*`. | Enforced via [`.dependency-cruiser.cjs`](../../../.dependency-cruiser.cjs) (`domain` `I = 20%`, `application` `I = 58%`, `adapters` `I = 87%`, `entrypoints` `I = 100%`). |
| **Channel Scope (`FR-8.3`)** | In-app notifications (`FR-8.1`, `FR-8.2`) are required; email/push notifications remain optional/excluded. | Writes `notification.notifications` (`'message'` and `'reaction'` types); email/push delivery is out of scope (`docs/roadmap.md`). |

---

## 2. Architectural vs. Non-Architectural Boundary

| Architectural Boundary | Non-Architectural Implementation Detail |
|---|---|
| Transaction-scoped PostgreSQL advisory lock keyed by `(recipientId, messageId)` inside `upsertReactionNotification` preventing race conditions across parallel SQS Lambdas | Default preview string truncation formatting |
| Partial unique index `notifications_reaction_open_unique` (`WHERE deleted_at IS NULL AND type = 'reaction'`) | Exact `COALESCE_WINDOW_MS` constant tuning (currently 5 minutes) |
| Immutable `HANDLER_NAME = 'notification'` key in `public.processed_events` (`D-56`) | Internal adapter SQL column mapping helpers |

---

## 3. Quality Targets & Key Decisions

| Requirement / ID | Target / Decision Summary | Mechanism in `services/notification` |
|---|---|---|
| **FR-8.1** | In-app notification per recipient on new message | `handleMessageSent` emits one `'message'` row per conversation recipient (excluding sender). |
| **FR-8.2** | Coalesce rapid reactions into a single notification | `handleReactionAdded` increments `coalesce_count` and refreshes reaction text within `COALESCE_WINDOW_MS`. |
| **D-56 / NFR-5** | Idempotent at-least-once SQS consumption | Claims `(eventId, 'notification')` in Supabase `public.processed_events`. |
| **D-104 / D-105 / NFR-10** | Zero FKs, zero CHECK constraints, `deleted_at` soft delete everywhere | Uses partial indexes over `WHERE deleted_at IS NULL` and domain predicates. |

---

## 4. Cross-View Mapping Matrix

| Module (`01`) | Runtime Component (`02`) | Data / External Peers (`01`/`02`) | Cloud & Team Allocation (`03`) |
|---|---|---|---|
| `internal/domain/`, `internal/application/`, `internal/adapters/{inbound/sqs,outbound/store}`, `internal/entrypoints/sqs/`, `db/migrations/` | `ott-events-dev-notification` (SQS Lambda) | Supabase PG (`notification.notifications`, `public.processed_events`) | Lambda `128 MB` / `10s` (`arm64`, `nodejs22.x`), ZIP `notification-sqs`; **BE-3 / FE** |

---

## Navigation

- **Up:** [System Architecture Overview](../README.md)
- **Next:** [01-module-views.md](./01-module-views.md) — Static decomposition, dependency metrics, ports, and `notification` schema.
- [02-component-and-connector-views.md](./02-component-and-connector-views.md) — SQS triggers, reaction coalescing concurrency, and flows.
- [03-allocation-views.md](./03-allocation-views.md) — Lambda deployment, Supabase migrations, and ownership.
