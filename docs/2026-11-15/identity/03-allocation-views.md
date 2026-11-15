# Identity Service · 03 · Allocation Views (Deployment, Build, & Team)

This view maps `services/identity` onto AWS Lambda, Supabase PG, S3, local/cloud build pipelines, and team ownership.

---

## 1. Deployment View

```mermaid
flowchart TD
  subgraph AWS["AWS ap-southeast-1 (Zero VPC)"]
    HTTPGW["API Gateway v2 HTTP (ott-chat-dev)"]
    Sched["EventBridge Schedule (rate 1 minute)"]
    LHttp["Lambda ott-identity-dev (nodejs22.x / arm64 / 128MB / 10s / live alias)"]
    LCron["Lambda ott-identity-outbox-dev (nodejs22.x / arm64 / 256MB / 60s)"]
    SNS["SNS ott-events-dev-topic"]
    S3["S3 ott-media-dev-* (avatars/users/*)"]
    SSM["AWS SSM (/ott-chat/dev/*)"]
  end

  subgraph Ext["External Managed Supabase (ap-southeast-1)"]
    Supa["Supabase Auth & PG (auth.users, identity.* via Supavisor TLS)"]
  end

  HTTPGW --> LHttp
  Sched --> LCron
  LHttp -->|max 1 pool, prepare false| Supa
  LHttp --> S3
  LHttp --> SSM
  LCron -->|max 1 pool| Supa
  LCron --> SNS
```

| Resource / Target | Allocated Runtime Specs & Security (`dev`) |
|---|---|
| **`ott-identity-dev`** | `nodejs22.x`, `arm64`, `128 MB` RAM, `10s` timeout, `live` alias; least-privilege IAM for SSM parameters and S3 `PutObject`/`HeadObject` on `avatars/users/*`. |
| **`ott-identity-outbox-dev`** | `nodejs22.x`, `arm64`, `256 MB` RAM, `60s` timeout; IAM scoped to publish to `ott-events-dev-topic` and read SSM DB URL. |
| **Database Target** | Supabase PG (`ap-southeast-1`, `sslmode=require`, Supavisor `max: 1`, `prepare: false`) kept warm daily by `ott-keepalive-dev`. |
| **Security Application (`D-43`)** | Enforces CloudFront `X-Ott-Origin-Verify`, JWT signature verification (`NFR-6`), `identity.admins` authorization (`D-125`), input validation, single-function IAM, and SSM secrets. |

---

## 2. Implementation & Build Allocation View

```mermaid
flowchart LR
  Src["services/identity/ + kernel/ + platform/"] --> CI["make ci (tsc, eslint, depcruise, unit/int tests)"]
  Sql["services/identity/db/migrations/*.sql"] --> Mig["scripts/service-migrate.sh -> Supabase PG (DB-first)"]
  CI --> Bundle["scripts/bundle-service.sh (esbuild node22/esm/arm64)"]
  Bundle --> ZipHttp["dist/lambda/identity-http/function.zip"]
  Bundle --> ZipOut["dist/lambda/identity-outbox/function.zip"]
  ZipHttp --> Deploy["scripts/deploy-service.sh -> version -> live alias + smoke test + 10m rollback"]
  ZipOut --> Deploy
  Src --> Dev["tools/dev-server/main.ts (Express mount at /api/v1)"]
```

| Stage | Command / Script | Artifact & Verification |
|---|---|---|
| **DB Migrations** | `scripts/service-migrate.sh` | Applies `20261029130100_identity_baseline.sql` and `20261030170000_identity_oauth_profile_trigger.sql` forward-only (`D-93`) before code rollout. |
| **Lambda Packaging** | `scripts/bundle-service.sh` | Single-file `esbuild` bundle (`arm64`, zero `node_modules`) into `dist/lambda/identity-{http,outbox}/function.zip`. |
| **Release & Rollback** | `make deploy-service SERVICE=identity` (`ENTRYPOINT=http|outbox`) | Updates Lambda code, shifts `live` alias, executes post-deploy HTTP probe, auto-rolls back if CloudWatch alarms trip. |
| **Automated Tests** | `services/identity/tests/{unit,integration}/` | Covers domain objects, all application use cases, HTTP handler/route contracts, and real Postgres integration repositories (`profile`, `friend-request`, `block`, `admin-directory`, `admin-account`, `schema`). |

---

## 3. Work Assignment & Parallel Isolation

- **Primary Team Role ([`docs/roadmap.md`](../../roadmap.md)):** **BE-1** owns `services/identity` along with the direct-to-S3 avatar/media upload contract.
- **Isolation Guarantees:** Changes to DTOs or event schemas surface immediately across `chat`, `analytics`, and frontends via `@identity/contract/*`; migrations reside solely inside `services/identity/db/migrations/` and target schema `identity`; feature branches test against private schemas using `make db-branch NAME=<branch>`.

---

## Navigation

- **Index:** [Identity README](./README.md) · [System Overview](../README.md)
- **Previous:** [01-module-views.md](./01-module-views.md) · [02-component-and-connector-views.md](./02-component-and-connector-views.md)
