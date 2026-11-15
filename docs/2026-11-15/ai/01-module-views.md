# AI Gateway Service · 01 · Module Views (Static Structure)

This view details the static structure, dependency boundaries, multi-provider Port-to-Adapter hierarchy (`is-a`), and Supabase `ai` schema owned by `services/ai` (`@ai/*`).

---

## 1. Decomposition View (`is-part-of`)

```mermaid
flowchart TD
  Svc["services/ai"]

  Svc --> Contract["contract/: index.ts, api/{index.ts,ai.ts}"]
  Svc --> Internal["internal/"]
  Svc --> Db["db/migrations/: 20261105000000_ai_guardrails_schema.sql"]
  Svc --> Tests["tests/ (unit/ & integration/)"]

  Internal --> Dom["domain/: catalog, consent, feature, guards, pricing, provider-error, redact, usage-policy, index"]
  Internal --> App["application/: ports.ts, check-ai-status, check-and-reserve, execute-moderation, execute-text, execute-embedding, execute-transcription, record-consent"]
  Internal --> InHttp["adapters/inbound/http/: routes.ts, handlers.ts, types.ts"]
  Internal --> OutAdapters["adapters/outbound/"]
  Internal --> Entry["entrypoints/http/: lambda.ts, main.ts"]

  OutAdapters --> OutOpenAI["openai/: executor, moderation, text, embedding, transcription, guards, redact, types"]
  OutAdapters --> OutGoogle["google/: executor, moderation, text, embedding"]
  OutAdapters --> OutSsm["ssm/: feature-flag-reader.ts"]
  OutAdapters --> OutStore["store/: usage-repository, consent-repository, cache-repository, schema"]
```

### Complete Module Inventory (`services/ai/`)

| Layer | Files (`services/ai/...`) | Responsibility |
|---|---|---|
| **Contract** (`@ai/contract/*`) | `contract/index.ts`, `contract/api/{index,ai}.ts` | Public REST types, `AiFeature`, `AiProvider`, and `ModerationCategoryScores` imported by `chat` and frontends. |
| **Domain** (`@ai/domain/*`) | `domain/{catalog,consent,feature,guards,pricing,provider-error,redact,usage-policy,index}.ts` | Pure rules: model catalog, privacy notice versions, retry bounds, micro-USD pricing estimators, normalized provider errors, two-pass secret redaction, daily user/system spend caps. |
| **Application** (`@ai/application/*`) | `ports.ts`, `check-ai-status.ts`, `check-and-reserve.ts`, `execute-moderation.ts`, `execute-text.ts`, `execute-embedding.ts`, `execute-transcription.ts`, `record-consent.ts`, `index.ts` | Port interfaces (`8` ports) and guardrail orchestration: kill-switch check → consent verification → cache lookup → atomic reserve → provider invoke → settle/cancel. |
| **Inbound Adapters** | `adapters/inbound/http/{routes,handlers,types}.ts` | Defines `aiApp` (`basePath: '/api/v1'`) with 7 endpoints (`/ai/*`). |
| **Outbound Adapters** | `openai/{executor,moderation-adapter,text-adapter,embedding-adapter,transcription-adapter,guards,redact,types,index}.ts`, `google/{executor,moderation-adapter,text-adapter,embedding-adapter,index}.ts`, `ssm/feature-flag-reader.ts`, `store/{usage,consent,cache}-repository.ts` | OpenAI HTTP integration, Google Gemini (`@google/genai/web`) integration, SSM feature flags (`30s` cache), and Supabase `ai.*` repositories. |
| **Entrypoints** | `entrypoints/http/lambda.ts`, `entrypoints/http/main.ts` | Selects `openai` vs `google` adapters from `AI_PROVIDER`, wires PG pool (`max: 1`) + SSM reader once per cold start. |
| **Database** | `db/migrations/20261105000000_ai_guardrails_schema.sql` | Creates `ai` schema and 4 guardrail tables (`usage_ledger`, `usage_daily`, `consent`, `result_cache`). |

---

## 2. Layered & Dependency View (`depends-on` & Constraints)

```mermaid
flowchart LR
  Entry["entrypoints/http"]
  In["adapters/inbound/http"]
  OutOpen["adapters/outbound/openai"]
  OutGoogle["adapters/outbound/google"]
  OutSsm["adapters/outbound/ssm"]
  OutStore["adapters/outbound/store"]
  Plat["@ott/platform"]
  App["internal/application"]
  Dom["internal/domain"]
  Kern["@ott/kernel"]
  Cont["ai/contract"]

  Entry --> In
  Entry --> OutOpen
  Entry --> OutGoogle
  Entry --> OutSsm
  Entry --> OutStore
  Entry --> Plat
  In --> App
  In --> Plat
  In --> Cont
  OutOpen --> App
  OutOpen --> Dom
  OutGoogle --> App
  OutGoogle --> Dom
  OutSsm --> App
  OutStore --> App
  OutStore --> Plat
  App --> Dom
  App --> Kern
  App --> Cont
  Dom --> Kern
```

- **Enforced Constraints (`.dependency-cruiser.cjs`):** `openai/`, `google/`, `ssm/`, and `store/` outbound groups cannot import each other (`rule-3`), preserving complete isolation when swapping LLM providers or SSM backends. `application/` never imports `@ott/platform` (`rule-5`) or `@aws-sdk/*` (`rule-6`).
- **Metrics Scope Note:** `services/ai` was introduced in November 2026 (`20261105000000_ai_guardrails_schema.sql`) after the October 2026 snapshot in [`docs/reference/architecture-audit-2026-10.md`](../../reference/architecture-audit-2026-10.md); its layer graph conforms to the exact same `dependency-cruiser` checks enforced on every `make ci` run.

---

## 3. Generalization View (`is-a` — Multi-Vendor Ports & Guardrail Stores)

```mermaid
classDiagram
  class TextProviderPort {
    <<interface>>
    +generateText(params)
  }
  class ModerationProviderPort {
    <<interface>>
    +moderate(text)
  }
  class EmbeddingProviderPort {
    <<interface>>
    +generateEmbeddings(texts)
  }
  class TranscriptionProviderPort {
    <<interface>>
    +transcribe(audioUrl)
  }
  class UsageStore {
    <<interface>>
    +reserveUsage(reservation)
    +settleUsage(id, cost, inTok, outTok, ms)
    +cancelUsage(id, reason)
  }
  class FeatureFlagReader {
    <<interface>>
    +isFeatureEnabled(feature)
  }

  TextProviderPort <|.. OpenAIText : "openai/text-adapter.ts"
  TextProviderPort <|.. GoogleText : "google/text-adapter.ts"
  ModerationProviderPort <|.. OpenAIMod : "openai/moderation-adapter.ts"
  ModerationProviderPort <|.. GoogleMod : "google/moderation-adapter.ts"
  EmbeddingProviderPort <|.. OpenAIEmbed : "openai/embedding-adapter.ts"
  EmbeddingProviderPort <|.. GoogleEmbed : "google/embedding-adapter.ts"
  TranscriptionProviderPort <|.. DeferredTranscribe : "openai/transcription-adapter.ts"
  UsageStore <|.. PgUsageRepository : "store/usage-repository.ts"
  FeatureFlagReader <|.. SsmFeatureFlagReader : "ssm/feature-flag-reader.ts"
```

Plus `ConsentStore` (`consent-repository.ts`) and `ResultCacheStore` (`cache-repository.ts`) bound to Supabase `ai.*`.

---

## 4. Global Data Structures & Schema Ownership (`ai` on Supabase PG)

```mermaid
erDiagram
  AI_USAGE_LEDGER {
    text id PK
    text caller_service
    text caller_user_id
    text feature
    text provider
    text model
    text status
    bigint reserved_cost_micro_usd
    bigint settled_cost_micro_usd
    int input_tokens
    int output_tokens
    text idempotency_key
    timestamptz expires_at
    timestamptz deleted_at
  }
  AI_USAGE_DAILY {
    text scope PK
    date day PK
    bigint total_cost_micro_usd
    int total_requests
    timestamptz deleted_at
  }
  AI_CONSENT {
    text user_id PK
    text feature PK
    text provider PK
    text notice_version
    timestamptz consented_at
    timestamptz revoked_at
    timestamptz deleted_at
  }
  AI_RESULT_CACHE {
    text cache_key PK
    text feature
    text provider
    text model
    text result_json
    timestamptz expires_at
    timestamptz deleted_at
  }

  AI_CONSENT ||..o{ AI_USAGE_LEDGER : "user_id matches caller_user_id (soft ref)"
  AI_USAGE_LEDGER }o..|| AI_USAGE_DAILY : "aggregates settled/reserved spend into scope/day"
```

### Schema Design Rules (`20261105000000_ai_guardrails_schema.sql`)

- **`TEXT` Columns, Zero FKs (`D-104`), Zero CHECKs (`D-105`), Soft Delete (`deleted_at`):** Every column uses `TEXT` (even UUID strings like `caller_user_id`) and soft references `identity.profiles.id`.
- **Ledger Idempotency & Reaper Recovery:** Partial unique index `usage_ledger_caller_idempotency_idx` on `(caller_service, idempotency_key) WHERE deleted_at IS NULL` deduplicates concurrent retries; `usage_ledger_status_expires_idx` lets `reserveUsage` reap stale uncommitted reservations past their 60-second `expires_at` TTL.
- **Privacy Guarantee on `ai.result_cache`:** Keyed purely by SHA-256 (`cache_key PK`), stores `result_json` + `expires_at`, and strictly forbids persisting raw message bodies or unredacted user prompts (`D-142`, Rule 20).
