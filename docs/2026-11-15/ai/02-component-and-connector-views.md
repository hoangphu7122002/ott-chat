# AI Gateway Service · 02 · Component-and-Connector Views (Runtime)

This view details the runtime execution of `ott-ai-dev`, its HTTP route surface, SSM/Postgres/LLM connectors, and atomic quota + privacy flows.

---

## 1. Runtime Topology & Active Components

```mermaid
flowchart LR
  Clients["Web / Admin / App Clients"] -->|HTTPS GET/POST /api/v1/ai/{status,consent,moderate,embed,transcribe}| CF["CloudFront + HTTP API GW"]
  ChatL["ott-chat-dev (Lambda)"] -->|POST /api/v1/ai/generate + X-Service-Token| CF
  CF --> AiL["ott-ai-dev (HTTP Lambda)"]

  AiL -->|Read flags (30s cache)| SSM["AWS SSM (/ott-chat/{env}/ai-*)"]
  AiL -->|Reserve/Settle/Consent/Cache| Supa["Supabase PG (ai.*)"]
  AiL -->|HTTPS (AI_PROVIDER=openai)| OpenAI["OpenAI API"]
  AiL -->|HTTPS (AI_PROVIDER=google)| Gemini["Google Gemini API (@google/genai/web)"]
```

---

## 2. Connector Catalog & Contracts

### 2.1 Inbound HTTP Route Surface (`aiApp`, `basePath: '/api/v1'`)

Declared in [`routes.ts`](../../../services/ai/internal/adapters/inbound/http/routes.ts):

| Method & Path | Handler | Authorization & Role |
|---|---|---|
| `GET /ai/status` | `getAiStatus` | Exposes enabled status of AI features & active provider (`checkAiStatus`). |
| `POST /ai/moderate` | `postModerate` | Free safety check (`executeModeration`; does not require paid consent). |
| `POST /ai/generate` | `postGenerate` | Paid text generation endpoint (`executeText`), invoked internally by `chat` using `X-Service-Token` for `/ai/translate` & `/ai/summarize` (`D-143`) and gated by kill switch, consent, SHA-256 cache, and atomic micro-USD reserve. |
| `POST /ai/embed` | `postEmbed` | Embedding vector generation (`executeEmbedding`). |
| `POST /ai/transcribe` | `postTranscribe` | Wired to `createDeferredTranscriptionAdapter` (deferred per Hard Rule 10). |
| `GET /ai/consent`, `POST /ai/consent` | `getConsent`, `postConsent` | Reads/records explicit user opt-in under `CURRENT_PRIVACY_NOTICE_VERSION = '2026-11-15'`. |

> **Route Precedence Note (`D-143`):** User-facing endpoints `POST /api/v1/ai/translate` and `POST /api/v1/ai/summarize` are matched by **exact** API Gateway routes on `ott-chat-dev`, not `ott-ai-dev`'s `/api/v1/ai/{proxy+}` catch-all.

### 2.2 Outbound Infrastructure & Vendor Connectors
- **SSM Feature Flag Connector (`FeatureFlagReader`):** Reads `/ott-chat/{env}/ai-*` flags with a 30-second cache and fails closed (`false`) if missing or unreadable.
- **Ledger / Consent / Cache Store (`ai.*` on Supabase PG):** Uses Postgres serial/transactional checks in `usage-repository.ts` to reap expired `'reserved'` entries, verify `user:<uuid>` daily (`$0.05`) + `global` daily (`$2.00`) caps, settle actual token spend, and serve SHA-256 cache hits prior to reserving quota (`D-143`).
- **Vendor Executors (`openai/executor.ts` & `google/executor.ts`):** Apply bounded retry with exponential backoff capped by `maxRetryWaitMs`, normalize vendor 429/5xx codes into `provider-error.ts`, and run two-pass secret redaction before surfacing any error.

---

## 3. Runtime Data & Control Flows

### Flow A: Cache-Before-Cap Paid Generation Lifecycle (`FR-10.1`, `D-142`, `D-143`)

```mermaid
sequenceDiagram
  autonumber
  participant Caller as ott-chat-dev or Client
  participant AiL as ott-ai-dev (Lambda)
  participant SSM as AWS SSM (/ott-chat/dev/ai-*)
  participant Supa as Supabase PG (ai.*)
  participant LLM as OpenAI / Google Gemini

  Caller->>AiL: POST /api/v1/ai/generate (feature, prompt, callerUserId, idempotencyKey)
  AiL->>SSM: isFeatureEnabled(feature) (30s cache)
  alt Flag Disabled or Read Error
    AiL-->>Caller: 503 Feature Disabled (fail-closed)
  end
  AiL->>Supa: findConsent(userId, feature, provider) for notice 2026-11-15
  AiL->>Supa: get(sha256Key) in ai.result_cache
  alt Cache Hit
    Supa-->>AiL: Cached result_json
    AiL-->>Caller: 200 OK (cached: true, zero quota deducted)
  else Cache Miss
    AiL->>Supa: reserveUsage(reservedCostMicroUsd, expires_at=+60s)
    alt Exceeds $0.05 user/day or $2.00 system/day
      Supa-->>AiL: Cap exceeded
      AiL-->>Caller: 429 RATE_LIMITED (retryAfterSec, resetAt)
    else Reserved
      AiL->>LLM: Generate text (bounded retry, maxRetryWaitMs)
      alt Provider Succeeded
        LLM-->>AiL: output + inputTokens/outputTokens
        AiL->>Supa: settleUsage(actualCost) + upsert ai.usage_daily + cache set (24h, zero raw prompt)
        AiL-->>Caller: 200 OK (cached: false)
      else Provider Failed
        LLM-->>AiL: Vendor error (2-pass redacted)
        AiL->>Supa: cancelUsage(id, reason) (restores reserved quota)
        AiL-->>Caller: Normalized 503 / 429 error
      end
    end
  end
```
