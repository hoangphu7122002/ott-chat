# AI Gateway Service · 03 · Allocation Views (Deployment, Build, & Team)

This view maps `services/ai` onto AWS Lambda, SSM Parameter Store secrets & switches, Supabase PG `ai.*`, bundling/migration scripts, and team ownership.

---

## 1. Deployment View

```mermaid
flowchart TD
  subgraph AWS["AWS ap-southeast-1 (Zero VPC)"]
    HTTPGW["API GW v2 HTTP (ott-chat-dev: /api/v1/ai/{proxy+})"]
    Lambda["Lambda ott-ai-dev (nodejs22.x / arm64 / 256MB / 20s / live alias)"]
    SSM["AWS SSM (/ott-chat/dev/{database-url,service-token,ai-*,provider keys})"]
  end

  subgraph Ext["External Services"]
    Supa["Supabase PG (ai.* via Supavisor TLS)"]
    OpenAI["OpenAI API"]
    Gemini["Google Gemini API"]
  end

  HTTPGW --> Lambda
  Lambda --> SSM
  Lambda -->|max 1 pool, sslmode=require| Supa
  Lambda -->|HTTPS (AI_PROVIDER=openai)| OpenAI
  Lambda -->|HTTPS (AI_PROVIDER=google)| Gemini
```

| Resource | Allocated Configuration (`dev`) |
|---|---|
| **`ott-ai-dev`** | `nodejs22.x`, `arm64`, `256 MB` RAM, `20s` timeout, `live` alias; runtime switches provider via `AI_PROVIDER` (`openai` or `google`). |
| **SSM Parameters (`D-43` Layer 7)** | Holds encrypted provider API keys, Supabase `DATABASE_URL`, `SERVICE_TOKEN`, and dynamic `/ott-chat/dev/ai-*` feature/kill switches. No secrets live in git or `.tfvars`. |
| **Database Target** | Supabase PG `ai` schema (`usage_ledger`, `usage_daily`, `consent`, `result_cache`). |

---

## 2. Implementation & Build Allocation View

```mermaid
flowchart LR
  Src["services/ai/ + kernel/ + platform/"] --> CI["make ci"]
  Sql["services/ai/db/migrations/20261105000000_ai_guardrails_schema.sql"] --> Mig["scripts/service-migrate.sh -> Supabase PG"]
  CI --> Bundle["scripts/bundle-service.sh (esbuild node22/esm/arm64)"]
  Bundle --> Zip["dist/lambda/ai-http/function.zip"]
  Zip --> Deploy["make deploy-service SERVICE=ai ENTRYPOINT=http"]
  Src --> Dev["tools/dev-server/main.ts"]
```

- **Testing (`services/ai/tests/`):** Unit tests cover `catalog`, `consent`, `pricing`, `provider-error`, `usage-policy`, `redact`, OpenAI/Google executors & adapters, `ssm-feature-flag`, `http-handlers`, and all application use cases; integration tests verify `usage-repository`, `consent-repository`, `cache-repository`, and `schema` against Postgres.

---

## 3. Work Assignment & Parallel Isolation

- **Ownership:** Cross-cutting backend AI capability (`D-142`, `D-143`), coordinating with **BE-2** on `services/chat` `/ai/translate` & `/ai/summarize` route ownership and **BE-3 / FE** on `clients/web` memory-only `aiResultsStore` & consent dialogs.
- **Seam Contract:** `@ai/contract/*` defines public AI feature/provider DTOs so `chat` never reaches into `services/ai/internal/`.

---

## Navigation

- **Index:** [AI Gateway README](./README.md) · [System Overview](../README.md)
- **Previous:** [01-module-views.md](./01-module-views.md) · [02-component-and-connector-views.md](./02-component-and-connector-views.md)
