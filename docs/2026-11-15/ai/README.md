# AI Gateway Service (`services/ai`) Architecture Documentation

The **ai** service provides a vendor-agnostic AI gateway enforcing fail-closed kill switches, explicit user privacy consent, atomic micro-USD spend caps, bounded retries, SHA-256 non-PII response caching, two-pass secret redaction, and runtime switching between OpenAI and Google Gemini (`FR-10.1`–`FR-10.3`, `D-142`, Hard Rule 20).

---

## 1. Purpose, Audiences, and Prescriptive vs. Descriptive State

| Document | Primary View | Intended Audience | Core Question Answered |
|---|---|---|---|
| [README.md](./README.md) | Service Overview | Architects, backend engineers, security reviewers | How does `ai` cap provider spend, enforce consent/privacy, and isolate LLM vendors? |
| [01-module-views.md](./01-module-views.md) | Module Views | Backend developers, reviewers | How do Ports decouple OpenAI/Google adapters, SSM flags, and `ai.*` PostgreSQL ledger tables? |
| [02-component-and-connector-views.md](./02-component-and-connector-views.md) | C&C Views | Systems engineers, integration authors (`chat`), QA | How do cache-before-cap, atomic ledger reservation, provider fallback/errors, and secret redaction execute at runtime? |
| [03-allocation-views.md](./03-allocation-views.md) | Allocation Views | DevOps engineers, release owners | How is `ott-ai-dev` configured via SSM parameters, packaged, and deployed onto Supabase PG + Lambda? |

### Prescriptive Specification vs. Descriptive Reality

| Aspect | Prescriptive Rule | Current Descriptive State |
|---|---|---|
| **Spend Protection (Hard Rule 20, `D-142`)** | Every paid external AI invocation must reserve quota atomically beforehand, cap retries with `maxRetryWaitMs`, and settle or cancel afterwards. | `ai.usage_ledger` reserves micro-USD (`'reserved'`, 60s `expires_at` reaper TTL) before calling OpenAI/Gemini and transitions to `'settled'`, `'cancelled'`, or `'reaped'`; caps default to `$0.05/day` per user and `$2.00/day` system-wide. |
| **Consent & Zero Raw Text Storage (`D-142`)** | Paid generative calls require active consent under the current privacy notice version (`2026-11-15`); raw message prompts must never persist in AI caches or logs. | `ai.consent` tracks `(user_id, feature, provider)` consent (`moderation` is free/consent-exempt); `ai.result_cache` stores SHA-256 keys and generated output JSON only. |
| **Two-Pass Secret Redaction** | API keys/tokens must be stripped before errors or logs leave outbound adapters. | Enforced by pure `domain/redact.ts` and outbound redactors prior to propagating provider errors (`429 RATE_LIMITED` / `503`). |
| **Chat Route Separation (`D-143`)** | Conversation-scoped `/ai/translate` & `/ai/summarize` belong to `chat` for membership + `joinedAtSeq` checks and `Speaker N` anonymization. | API Gateway matches exact `/api/v1/ai/translate` & `/summarize` to `ott-chat-dev`, which calls `ott-ai-dev` `POST /api/v1/ai/generate` via `X-Service-Token`; wildcard `/api/v1/ai/{proxy+}` goes to `ott-ai-dev`. |
| **Zero-Lambda Media Rule Compliance (Hard Rule 10)** | Audio transcription (`postTranscribe`) must not pull media bytes through Lambda. | `TranscriptionProviderPort` binds `createDeferredTranscriptionAdapter`, keeping audio transcription deferred. |

---

## 2. Architectural vs. Non-Architectural Boundary

| Architectural Boundary | Non-Architectural Implementation Detail |
|---|---|
| Separating OpenAI and Google Gemini behind `TextProviderPort`, `ModerationProviderPort`, `EmbeddingProviderPort`, `TranscriptionProviderPort` selected by `AI_PROVIDER` | HTTP client fetch headers inside a single vendor adapter |
| Atomic reserve → vendor execute → settle/cancel ledger state machine paired with `idempotency_key` (`(caller_service, idempotency_key)`) | Exact micro-USD token cost estimation table heuristics in `pricing.ts` |
| Fail-closed SSM kill switch (`30s` TTL cache) disabling features without redeploying Lambda | Local helper types inside `guards.ts` |
| `ai.result_cache` keyed solely by SHA-256 hash (`cache-repository.ts`) with zero raw prompt text | Default 24-hour cache TTL parameter |

---

## 3. Quality Targets & Key Decisions

| Requirement / ID | Target / Decision Summary | Mechanism in `services/ai` |
|---|---|---|
| **FR-10.1 / D-142** | Cost guardrails & 30s kill switches without redeploy | SSM `FeatureFlagReader` (`30s` cache), `$0.05` daily user / `$2.00` global caps returning `429 RATE_LIMITED` (`retryAfterSec`, `resetAt`). |
| **FR-10.2 / FR-10.3 / D-143** | Cache-before-cap semantics for translate/summarize | `executeText` hits `ai.result_cache` (24h) before reserving `ai.usage_ledger` budget, preventing cached reads from consuming user quota. |
| **Rule 20** | Safe multi-provider operation & secret hygiene | Normalized `429`/`503` errors, exponential backoff capped by `maxRetryWaitMs`, two-pass secret redaction, no raw prompt logging. |
| **D-104 / D-105 / NFR-10** | Zero FKs, zero CHECK constraints, `TEXT` columns, universal `deleted_at` | Soft references `caller_user_id` and `user_id` to `identity.profiles.id`; `usage_ledger`, `usage_daily`, `consent`, `result_cache` all use `TEXT` + `deleted_at`. |

---

## 4. Cross-View Mapping Matrix

| Module (`01`) | Runtime Component (`02`) | Owned Datastore / External (`01`/`02`) | Cloud & Team Allocation (`03`) |
|---|---|---|---|
| `contract/api/`, `internal/domain/`, `internal/application/`, `internal/adapters/{inbound/http,outbound/{openai,google,ssm,store}}`, `entrypoints/http/` | `ott-ai-dev` (HTTP Lambda), `tools/dev-server` | Supabase PG (`ai.*`), AWS SSM (`/ott-chat/{env}/ai-*` & API keys), OpenAI / Google Gemini (`@google/genai/web`) | Lambda `256 MB` / `20s` (`arm64`, `nodejs22.x`, `live` alias); ZIP `ai-http`; Cross-cutting backend AI stream |

---

## Navigation

- **Up:** [System Architecture Overview](../README.md)
- **Next:** [01-module-views.md](./01-module-views.md) — Static decomposition, Port–Adapter polymorphism, and `ai` SQL ledger schema.
- [02-component-and-connector-views.md](./02-component-and-connector-views.md) — 7 HTTP endpoints, OpenAI/Gemini connectors, and cache/reserve/redaction flows.
- [03-allocation-views.md](./03-allocation-views.md) — Lambda/SSM/Supabase deployment, packaging, and ownership.
