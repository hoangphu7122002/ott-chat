# Moderation Service (`services/moderation`) Architecture Documentation

The **moderation** service enforces two-tier content policy across **ott-chat** (`FR-7.1`, `FR-7.2`, `D-116`): a zero-I/O synchronous Tier 1 policy executed inline on message submission in `chat`, and an asynchronous SQS detect-and-retract consumer scanning committed messages for Tier 1 + Tier 2 terms and retracting violations via `chat`'s HTTP API (`D-115`).

---

## 1. Purpose, Audiences, and Prescriptive vs. Descriptive State

| Document | Primary View | Intended Audience | Core Question Answered |
|---|---|---|---|
| [README.md](./README.md) | Service Overview | Architects, backend engineers, reviewers | Why is moderation split into synchronous Tier 1 and asynchronous Tier 2, and why does it retract via HTTP? |
| [01-module-views.md](./01-module-views.md) | Module Views | Backend developers, reviewers | How does `contract/policy.ts` isolate Tier 1 while keeping `domain/` pure, and how does `moderate-message.ts` compose tiers? |
| [02-component-and-connector-views.md](./02-component-and-connector-views.md) | C&C Views | Systems engineers, QA | How does **"act, then mark"** interact with `chat` `PATCH .../messages/:messageId` and SQS DLQ retries? |
| [03-allocation-views.md](./03-allocation-views.md) | Allocation Views | DevOps engineers, release owners | How is `moderation-sqs` deployed, authenticated via SSM `SERVICE_TOKEN`, and owned? |

### Prescriptive Specification vs. Descriptive Reality

| Aspect | Prescriptive Rule | Current Descriptive State |
|---|---|---|
| **Cross-Service Policy Seam (`D-116`, Rule 4)** | External services may invoke `moderation`'s zero-I/O Tier 1 filter via `contract/policy.ts` only; async Tier 2 remains private inside `moderation`. | `chat/entrypoints/http/lambda.ts` injects `@moderation/contract/policy.js#findTier1Term` into `ContentPolicy`; `moderate-message.ts` composes Tier 1 + `domain/banned-terms.ts#findTier2Term`. |
| **No Cross-DB Table Mutation (Rule 6 & 4)** | `moderation` never writes `chat.messages` directly in SQL; it calls `chat`'s retraction endpoint using a service token (`D-115`). | `retraction-client.ts` executes `PATCH /api/v1/conversations/:id/messages/:messageId` through CloudFront (`CHAT_API_BASE_URL` + `X-Service-Token`). |
| **"Act, Then Mark" At-Least-Once Safety** | Mark `(event_id, handler)` in `public.processed_events` **after** HTTP retraction succeeds so transient retraction failures trigger SQS retry/DLQ instead of silent skips (`ports.ts`). | Enforced explicitly by `ProcessedEventsRepository.hasProcessed` → `retract` → `markProcessed` paired with `chat`'s idempotent `retract`. |
| **Post-Retraction Notification** | `FR-7.2` mentions notifying participants / retracting via `MessageRetracted`. | Retraction updates `retracted_at`/`retracted_by`/`retracted_reason` and increments `changed_seq` in `chat`; no `MessageRetracted` SNS event or WS frame is emitted today (`GET /v1/sync` delivers the update). |
| **Layered Dependency Direction** | `domain` pure (`kernel`/stdlib only — does not even import own `contract/`); `application` composes tiers cleanly. | Enforced via [`.dependency-cruiser.cjs`](../../../.dependency-cruiser.cjs) (`domain` `I = 0%`, `application` `I = 50%`, `adapters` `I = 78%`, `entrypoints` `I = 100%`). |

---

## 2. Architectural vs. Non-Architectural Boundary

| Architectural Boundary | Non-Architectural Implementation Detail |
|---|---|
| Publishing `findTier1Term` in `contract/policy.ts` as a total, zero-I/O, no-clock pure function (`D-116`) | Specific lower-casing or substring loop mechanics inside `banned-terms.ts` |
| Delegating retraction through `chat`'s idempotent `PATCH` HTTP API with `X-Service-Token` (`D-115`) instead of writing `chat.messages` | Specific reason text string passed in the HTTP body |
| **"Act, then mark"** ordering over `public.processed_events` | Internal fetch wrapper helper details inside `retraction-client.ts` |

---

## 3. Quality Targets & Key Decisions

| Requirement / ID | Target / Decision Summary | Mechanism in `services/moderation` |
|---|---|---|
| **FR-7.1 / D-116** | Content scanning without slowing message writes | Synchronous `findTier1Term` rejects obvious terms before DB commit; async consumer scans non-system `MessageSent` for Tier 1 + Tier 2 terms. |
| **FR-7.2 / D-115** | Retract violating messages without creating fake user accounts | Service-to-service `X-Service-Token` call to `chat`; preserves first retraction reason idempotently. |
| **D-56 / D-57 / NFR-5** | Safe SQS replay and failure visibility | Keyed by `(event_id, handler)` in `public.processed_events`; 3 failed deliveries route to DLQ with CloudWatch alarm. |

---

## 4. Cross-View Mapping Matrix

| Module (`01`) | Runtime Component (`02`) | Data / External Peers (`01`/`02`) | Cloud & Team Allocation (`03`) |
|---|---|---|---|
| `contract/policy.ts` | Executed in-process inside `ott-chat-dev` | Zero external I/O | Bundled inside `chat-http` `function.zip` |
| `internal/domain/`, `internal/application/`, `internal/adapters/outbound/{http,store}`, `internal/entrypoints/sqs/` | `ott-events-dev-moderation` (SQS Lambda) | Reads/writes Supabase `public.processed_events`; calls `chat` `PATCH .../messages/:messageId` via CloudFront | Lambda `128 MB` / `10s` (`arm64`, `nodejs22.x`), ZIP `moderation-sqs`; **BE-3 / FE** |

---

## Navigation

- **Up:** [System Architecture Overview](../README.md)
- **Next:** [01-module-views.md](./01-module-views.md) — Static structure, dependency metrics, ports, and ledger usage.
- [02-component-and-connector-views.md](./02-component-and-connector-views.md) — SQS connector, `X-Service-Token` retraction HTTP seam, and flows.
- [03-allocation-views.md](./03-allocation-views.md) — Lambda/SQS deployment, SSM tokens, and ownership.
