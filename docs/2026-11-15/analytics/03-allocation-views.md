# Analytics Service · 03 · Allocation Views (Deployment, Build, & Team)

This view maps `services/analytics` onto its dual AWS Lambdas, isolated Neon PG 17 database (`ott-analytics-dev`), packaging pipeline, and team ownership.

---

## 1. Deployment View

```mermaid
flowchart TD
  subgraph AWS["AWS ap-southeast-1 (Zero VPC)"]
    HTTPGW["API GW v2 HTTP (ott-chat-dev)"]
    SNS["SNS ott-events-dev-topic"]
    SQS["SQS ott-events-dev-analytics"]
    DLQ["SQS DLQ (14d, maxReceiveCount 3, CW Alarm > 0)"]
    LHttp["Lambda ott-analytics-dev (nodejs22.x / arm64 / 128MB / 10s)"]
    LSqs["Lambda ott-events-dev-analytics (nodejs22.x / arm64 / 128MB / 10s)"]
    SSM["AWS SSM (/ott-chat/dev/*)"]
  end

  subgraph Ext["External Managed Neon (aws-ap-southeast-1)"]
    Neon["Neon PG 17 ott-analytics-dev (0.25 CU, 100 CU-hrs/mo, scale-to-zero)"]
  end

  HTTPGW --> LHttp
  SNS --> SQS --> LSqs
  SQS -->|Failure x3| DLQ
  LHttp --> SSM
  LSqs --> SSM
  LHttp -->|max 1 pool, sslmode=require| Neon
  LSqs -->|max 1 pool, sslmode=require| Neon
```

| Resource | Configuration & Notes (`dev`) |
|---|---|
| **`ott-analytics-dev`** | `nodejs22.x`, `arm64`, `128 MB`, `10s`, `live` alias; `service_database_environment["analytics"]` directs `DATABASE_URL` to Neon `ott-analytics-dev`. |
| **`ott-events-dev-analytics`** | `nodejs22.x`, `arm64`, `128 MB`, `10s`; triggered by SQS with `ReportBatchItemFailures` and DLQ alarm monitoring. |
| **Neon `ott-analytics-dev`** | Dedicated PG 17 project (`0.25 CU`, scales to zero after 5 min idle). Holds zero Supabase cross-schema dependencies post-`D-129`. |

---

## 2. Implementation & Build Allocation View

```mermaid
flowchart LR
  Src["services/analytics/ + @chat/contract + @identity/contract + kernel/ + platform/"] --> CI["make ci"]
  Sql["services/analytics/db/migrations/*.sql"] --> Mig["scripts/service-migrate.sh -> Neon ott-analytics"]
  CI --> Bundle["scripts/bundle-service.sh (esbuild node22/esm/arm64)"]
  Bundle --> Z1["dist/lambda/analytics-http/function.zip"]
  Bundle --> Z2["dist/lambda/analytics-sqs/function.zip"]
  Z1 --> D1["make deploy-service SERVICE=analytics ENTRYPOINT=http"]
  Z2 --> D2["make deploy-service SERVICE=analytics ENTRYPOINT=sqs"]
```

- **Database Migrations:** `20261029000000_analytics_baseline.sql` and `20261029110000_analytics_directory.sql` deploy before Lambda rollouts via `scripts/service-migrate.sh`.
- **Verification (`services/analytics/tests/`):** 9 integration suites verify SQL queries against Postgres alongside full unit coverage of domain `daily-series`, HTTP handlers, and SQS event translators.

---

## 3. Work Assignment & Parallel Isolation

- **Ownership ([`docs/roadmap.md`](../../roadmap.md)):** **BE-3 / FE** owns `services/analytics` (plus Admin/Web statistics screens).
- **Seam Convention (`routes.ts`):** All 8 routes were pre-declared inside `routes.ts` upfront so ticket handlers (`reads.ts`, `registrations.ts`, `top-groups.ts`, `me.ts`, `admin.ts`) could land concurrently without touching shared routing files.

---

## Navigation

- **Index:** [Analytics README](./README.md) · [System Overview](../README.md)
- **Previous:** [01-module-views.md](./01-module-views.md) · [02-component-and-connector-views.md](./02-component-and-connector-views.md)
