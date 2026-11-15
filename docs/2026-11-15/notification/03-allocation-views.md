# Notification Service · 03 · Allocation Views (Deployment, Build, & Team)

This view maps `services/notification` onto AWS Lambda, SNS/SQS/DLQ queues, Supabase PG, build packaging, and team responsibilities.

---

## 1. Deployment View

```mermaid
flowchart TD
  subgraph AWS["AWS ap-southeast-1 (Zero VPC)"]
    SNS["SNS ott-events-dev-topic"]
    SQS["SQS ott-events-dev-notification"]
    DLQ["SQS DLQ (14d, maxReceiveCount 3, CW Alarm > 0)"]
    Lambda["Lambda ott-events-dev-notification (nodejs22.x / arm64 / 128MB / 10s)"]
    SSM["AWS SSM (/ott-chat/dev/database-url)"]
  end

  subgraph Ext["Supabase PG (ap-southeast-1)"]
    Supa["notification.notifications & public.processed_events (Supavisor TLS)"]
  end

  SNS --> SQS --> Lambda
  SQS -->|Failure x3| DLQ
  Lambda --> SSM
  Lambda -->|max 1 pool, sslmode=require| Supa
```

- **Compute & IAM:** `ott-events-dev-notification` runs `nodejs22.x` on `arm64` (`128 MB`, `10s`), scoped solely to SQS polling and SSM read for Supabase `DATABASE_URL` (`D-43` Layer 6).
- **DLQ Safety (`D-57`):** Per-queue DLQ retains failed deliveries for 14 days with `redrivePermission = byQueue` and a CloudWatch alarm.

---

## 2. Implementation & Build Allocation View

```mermaid
flowchart LR
  Src["services/notification/ + @chat/contract/events + kernel/ + platform/"] --> CI["make ci"]
  Sql["services/notification/db/migrations/20261029130200_notification_baseline.sql"] --> Mig["scripts/service-migrate.sh -> Supabase PG"]
  CI --> Bundle["scripts/bundle-service.sh (esbuild node22/esm/arm64)"]
  Bundle --> Zip["dist/lambda/notification-sqs/function.zip"]
  Zip --> Deploy["make deploy-service SERVICE=notification ENTRYPOINT=sqs"]
```

- **Testing (`services/notification/tests/`):** Unit tests verify `coalesce-window.ts`, `reaction-notice.ts`, `handle-message-sent.ts`, `handle-reaction-added.ts`, and SQS handlers; integration tests (`event-store`, `external-tables`, `notification-repository`, `schema`) test SQL advisory-lock coalescing and constraint correctness directly against Postgres.

---

## 3. Work Assignment & Parallel Isolation

- **Ownership ([`docs/roadmap.md`](../../roadmap.md)):** **BE-3 / FE** owns `services/notification` alongside `analytics`, `moderation`, and the web UI.
- **Parallel Safety:** Owns its private schema `notification` via `20261029130200_notification_baseline.sql` and depends only on `@chat/contract/events/*`; parallel feature branches test in isolation via `make db-branch NAME=<branch>`.

---

## Navigation

- **Index:** [Notification README](./README.md) · [System Overview](../README.md)
- **Previous:** [01-module-views.md](./01-module-views.md) · [02-component-and-connector-views.md](./02-component-and-connector-views.md)
