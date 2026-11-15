# Moderation Service · 01 · Module Views (Static Structure)

This view details the static structure, two-tier rule partitioning, dependency constraints and Instability metrics, and Port–Adapter interfaces of `services/moderation` (`@moderation/*`).

---

## 1. Decomposition View (`is-part-of`)

```mermaid
flowchart TD
  Svc["services/moderation"]

  Svc --> Contract["contract/: policy.ts (Tier 1 synchronous pure check)"]
  Svc --> Internal["internal/"]
  Svc --> Tests["tests/ (unit/ & integration/)"]

  Internal --> Dom["domain/: banned-terms.ts (Tier 2 terms)"]
  Internal --> App["application/: ports.ts, moderate-message.ts"]
  Internal --> Out["adapters/outbound/"]
  Internal --> Entry["entrypoints/sqs/: lambda.ts, main.ts"]

  Out --> OutHttp["http/: retraction-client.ts"]
  Out --> OutStore["store/: processed-events-repository.ts, schema.ts"]
```

### Complete Module Inventory (`services/moderation/`)

| Layer | Files (`services/moderation/...`) | Responsibility |
|---|---|---|
| **Contract** (`@moderation/contract/*`) | `contract/policy.ts` | Exports `TIER_1_BANNED_TERMS` (`['idiot', 'scam', 'stupid']`) and `findTier1Term(text)` — imported directly by `services/chat` (`D-116`). |
| **Domain** (`@moderation/domain/*`) | `internal/domain/banned-terms.ts` | Holds async-only `TIER_2_ONLY_TERMS` (`['fraud', 'rubbish']`) and `findTier2Term(text)`. Uses stdlib only (no import from `contract/`, `kernel/` optional). |
| **Application** (`@moderation/application/*`) | `internal/application/ports.ts`, `internal/application/moderate-message.ts` | Composes `findTier1Term` + `findTier2Term`; orchestrates `hasProcessed` → `retract` → `markProcessed` ("act, then mark"). |
| **Outbound Adapters** | `adapters/outbound/http/retraction-client.ts` (`createHttpRetractionClient`), `adapters/outbound/store/{processed-events-repository,schema}.ts` | Calls `chat` `PATCH /api/v1/conversations/:id/messages/:messageId` with `X-Service-Token`; persists `(eventId, handler)` marks in Supabase `public.processed_events`. |
| **Entrypoints** | `entrypoints/sqs/lambda.ts`, `entrypoints/sqs/main.ts` | Initializes Supabase PG pool (`max: 1`) and `createHttpRetractionClient` (`CHAT_API_BASE_URL`, `SERVICE_TOKEN`) once per cold start. |
| **Database** | *None owned locally* | Reads/writes shared `public.processed_events` (`platform/db/migrations/20261029130000_platform_baseline.sql`). |

---

## 2. Layered & Dependency View (`depends-on` & Constraints)

```mermaid
flowchart LR
  Entry["entrypoints/sqs"]
  OutHttp["adapters/outbound/http"]
  OutStore["adapters/outbound/store"]
  Plat["@ott/platform"]
  ChatContract["@chat/contract/events/message-sent"]
  App["internal/application"]
  Dom["internal/domain"]
  ModContract["moderation/contract/policy"]
  Kern["@ott/kernel"]

  Entry --> OutHttp
  Entry --> OutStore
  Entry --> App
  Entry --> Plat
  OutHttp --> App
  OutHttp --> Plat
  OutStore --> App
  OutStore --> Plat
  App --> Dom
  App --> ModContract
  App --> Kern
  App --> ChatContract
```

- **Pure Tier Isolation:** `internal/domain/banned-terms.ts` intentionally avoids importing `contract/policy.ts` to preserve strict `rule-1-domain-is-pure` isolation; composition happens at `application/moderate-message.ts` (`banned-terms.ts` docstring).
- **Recorded Instability Metrics (`docs/reference/architecture-audit-2026-10.md`):**
  - `services/moderation/internal/domain`: **`I = 0%`**
  - `services/moderation/internal/application`: **`I = 50%`**
  - `services/moderation/internal/adapters`: **`I = 78%`**
  - `services/moderation/internal/entrypoints`: **`I = 100%`**

---

## 3. Generalization View (`is-a` — Ports & Adapters)

```mermaid
classDiagram
  class ProcessedEventsRepository {
    <<interface>>
    +hasProcessed(eventId, handler)
    +markProcessed(eventId, handler)
  }
  class RetractionClient {
    <<interface>>
    +retract(conversationId, messageId, reason)
  }

  ProcessedEventsRepository <|.. PgProcessedEventsRepository : "outbound/store/processed-events-repository.ts"
  RetractionClient <|.. HttpRetractionClient : "outbound/http/retraction-client.ts (createHttpRetractionClient)"
```

---

## 4. Global Data Structures & Ledger Access

`moderation` owns **no tables** of its own; it uses the shared platform idempotency ledger on Supabase PG:

| Table | Schema Owner | Usage by `moderation` |
|---|---|---|
| `public.processed_events` (`PK (event_id, handler)`) | `@ott/platform` (`20261029130000_platform_baseline.sql`) | `hasProcessed(eventId, handler)` checks before retracting; `markProcessed(eventId, handler)` inserts *after* HTTP retraction succeeds ("act, then mark"). |
