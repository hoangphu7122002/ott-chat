# Moderation Service · 03 · Allocation Views (Deployment, Build, & Team)

This view maps `services/moderation` onto AWS Lambda, SQS/DLQ queues, SSM service-token configuration, packaging artifacts, and team ownership.

---

## 1. Deployment View

```mermaid
flowchart TD
  subgraph AWS["AWS ap-southeast-1 (Zero VPC)"]
    SNS["SNS ott-events-dev-topic"]
    SQS["SQS ott-events-dev-moderation"]
    DLQ["SQS DLQ (14d, maxReceiveCount 3, CW Alarm > 0)"]
    Lambda["Lambda ott-events-dev-moderation (nodejs22.x / arm64 / 128MB / 10s)"]
    SSM["AWS SSM (/ott-chat/dev/{database-url,service-token})"]
    CF["CloudFront ott-chat-dev (CHAT_API_BASE_URL)"]
  end

  subgraph Ext["Supabase PG (ap-southeast-1)"]
    Supa["public.processed_events (Supavisor TLS)"]
  end

  SNS --> SQS --> Lambda
  SQS -->|Failure x3| DLQ
  Lambda --> SSM
  Lambda -->|max 1 pool, sslmode=require| Supa
  Lambda -->|HTTPS PATCH + X-Service-Token| CF
```

- **Lambda & Env Config:** `ott-events-dev-moderation` runs `nodejs22.x`, `arm64`, `128 MB`, `10s`, receiving `CHAT_API_BASE_URL` and reading Supabase `DATABASE_URL` + `SERVICE_TOKEN` from SSM.
- **Note on Tier 1 Binary Deployment:** Because `chat` imports `@moderation/contract/policy.js`, Tier 1 updates ship with `chat-http` (`dist/lambda/chat-http/function.zip`), whereas Tier 2 policy/retraction updates ship independently with `moderation-sqs`.

---

## 2. Implementation & Build Allocation View

```mermaid
flowchart LR
  Src["services/moderation/ + @chat/contract/events + kernel/ + platform/"] --> CI["make ci"]
  CI --> Bundle["scripts/bundle-service.sh (esbuild node22/esm/arm64)"]
  Bundle --> Zip["dist/lambda/moderation-sqs/function.zip"]
  Zip --> Deploy["make deploy-service SERVICE=moderation ENTRYPOINT=sqs"]
```

- **Zero Service Migrations:** Uses `platform/db/migrations/20261029130000_platform_baseline.sql`.
- **Verification:** `services/moderation/tests/{unit,integration}/` tests `banned-terms.ts`, "act, then mark" retry semantics in `moderate-message.ts`, `retraction-client.ts`, and real Postgres `processed-events-repository.ts`.

---

## 3. Work Assignment & Parallel Isolation

- **Ownership ([`docs/roadmap.md`](../../roadmap.md)):** **BE-3 / FE** owns `services/moderation`.
- **Seam Contract:** Must preserve pure determinism in `contract/policy.ts` (`rule-1` / `D-116`) so `chat` write-path latency and unit tests remain I/O-free.

---

## Navigation

- **Index:** [Moderation README](./README.md) · [System Overview](../README.md)
- **Previous:** [01-module-views.md](./01-module-views.md) · [02-component-and-connector-views.md](./02-component-and-connector-views.md)
