# Architecture — ott-chat

**Status:** settled · **Date:** 2026-09-21
**Requirements:** [`requirements.md`](./requirements.md) · **Decision log:** [`decisions.md`](./decisions.md)
**Construction decisions:** [`ADR/`](./ADR/) · **Plan:** [`roadmap.md`](./roadmap.md)

> This document describes **what the system is**. Why each choice was made is in
> [`decisions.md`](./decisions.md) (D-01…D-57, D-98) and in the six [ADRs](./ADR/).

## 1. The architecture

```
┌─ CLIENTS ─ one React codebase ─────────────────────────────────────────────┐
│   browser (web)                      Tauri desktop (macOS / Windows)       │
└────────┬───────────────────────────────────────────┬───────────────────────┘
         │ https://d1234abcd.cloudfront.net          │ wss://{api-id}.execute-api
         │                                           │        .ap-southeast-1
         ▼                                           │        .amazonaws.com/{stage}
┌────────────────────────────────────┐               │   ← direct, deliberately
│            CloudFront              │               │     NOT through CloudFront
│  /*            → S3   (SPA)        │               │
│  /downloads/*  → S3   (.dmg)       │               │
│  /api/v1/*     → API Gateway       │               │
│                  + X-Origin-Key ───┼── from SSM    │
└─────────────────┬──────────────────┘               │
                  ▼                                  ▼
   ┌──────────────────────────┐        ┌───────────────────────────┐
   │  API Gateway HTTP API    │        │  API Gateway WebSocket    │
   │   /users/*   /chat/*     │        │   $connect · $disconnect  │
   │   /media/*   /stats/*    │        │   sendMessage             │
   │   /ai/*                  │        │                           │
   └────────────┬─────────────┘        └─────────────┬─────────────┘
                ▼                                    ▼
┌────────────────────────────────────────────────────────────────────────────┐
│           CORE — TypeScript · Node 22 · Lambda · arm64 · 10 functions      │
│                                                                            │
│   identity        chat-http       media          analytics-query           │
│   profile         groups          presign        reads analytics.* only    │
│   contacts        history                                                  │
│   search          /ai/translate · /ai/summarize · /ai/ask                  │
│                                                                            │
│   ai-http   /ai/* (status · consent · generate · moderate)                 │
│   chat-ws   send · reactions · typing · presence                           │
└──────────────────────────────┬─────────────────────────────────────────────┘
                               │ SNS "domain-events"  — every consumer
                               │ gets every event; filtering is in code
          ┌────────────┬───────┴───────┬────────────┐
          ▼            ▼               ▼            ▼
     notification   analytics      moderation    realtime
      SQS + DLQ     SQS + DLQ      SQS + DLQ     SQS + DLQ
                                                 fan-out to sockets

       maintenance  ◄── EventBridge, daily: rollup + Supabase keep-alive (both projects)

┌─ DATA ─────────────────────────────────────────────────────────────────────┐
│  Supabase PostgreSQL + Supavisor pooler                                    │
│    auth.users (Supabase-managed)  ···► identity.*   (the only service)     │
│  Neon, one project per service (D-129, D-184)                              │
│    chat.*    analytics.*    notification.*    ai.*                         │
│  DynamoDB   connections   — WebSocket routing + presence, TTL              │
│  S3         web + downloads · media                                        │
└────────────────────────────────────────────────────────────────────────────┘

Events (3):  MessageSent · ReactionChanged · MessageRetracted
Account deletion saga (D-147): identity ─ AccountDeleted (outbox) ─► chat · analytics · notification · media
                               each erases its own data ─ AccountDeletionStepReported ─► identity
                               identity removes auth.users when all four are done
```

**Two entry points, both API Gateway.** CloudFront is CDN, TLS and the single public front
door; **API Gateway does the service routing** (D-99). The WebSocket endpoint is reached
directly because a CDN cannot cache a socket and would only add a hop.

**CORS:** the web app is **same-origin** with the API, so it needs none. The Tauri app is not —
its origin is `tauri://localhost` — so the allowlist exists for the packaged app alone (D-22).

**7 logical services · 10 Lambda functions · 3 events**

### 1.1 Services and functions

| Service | Lambda | Trigger | Owns |
|---|---|---|---|
| **identity** | `identity` | CloudFront → APIGW | `identity.profiles`, `identity.contacts` |
| **chat** | `chat-http` | CloudFront → APIGW | `chat.conversations`, `chat.conversation_members`, `chat.messages`, `chat.reactions` |
| | `chat-ws` | APIGW WS (all routes, switch on `routeKey`) | same |
| **media** | `media` | CloudFront → APIGW | S3 media keys |
| | `media` (consumer) | SQS | no tables: deletes a deleted account's objects (D-147) |
| **identity** (consumer) | `identity` | SQS | records each service's account-deletion report; removes the sign-in last (D-147) |
| **ai** | `ai-http` | CloudFront → APIGW (`/api/v1/ai/*`) | `ai.usage_ledger`, `ai.usage_daily`, `ai.consent`, `ai.result_cache` (own Neon database, D-184) |
| **notification** | `notification` | SQS | `notification.notifications` (own Neon database, D-184) |
| **analytics** | `analytics` | SQS | `analytics.*` |
| | `analytics-query` | CloudFront → APIGW | reads `analytics.*` only |
| **moderation** | `moderation` | SQS | publishes `MessageRetracted` |
| — | `maintenance` | EventBridge (daily) | rollup + Supabase keep-alive ping |

### 1.2 The write path (the only latency a user perceives)

```
 1. client ──wss sendMessage──► API Gateway WS                 ~20ms
 2. APIGW invokes chat-ws (Node 22, arm64)                     ~5ms
 3. verify JWT (JWKS cached at package init)                   ~0ms
 4. membership check + INSERT message → seq assigned           ~5-10ms
 5. ack to sender  ✓ Sent                    ◄── ACK HERE      ~15ms
 ─── the sender waits for nothing below this line ───
 6. look up connections (DynamoDB) + PostToConnection × N
 7. SNS publish MessageSent
 8. SQS → notification · analytics · moderation
```

Step 5 is decision D-07: **ack means "durably stored", not "everyone received it"**.
Sender latency is therefore independent of group size.

---

---

## 2. What is *not* in the system, and why

| Not built | Reason |
|---|---|
| VPC, NAT, ALB, RDS Proxy | D-42, D-02 — cost, and nothing to protect |
| Service mesh, circuit breaker | conscious scope decision at this level |
| Video transcoding | Lambda cannot; would require ECS — D-51 |
| Push notifications (APNS/FCM) | out of scope; adapter shape keeps it addable — D-20 |
| Multipart upload | `≤ 25 MB` makes it unnecessary — D-51 |
| E2E encryption, calls, payments, sticker store | REQUIREMENTS §1.3 |
| Full-text search | REQUIREMENTS §1.3 |

---

---

## 3. The weak spot: the "test" stage

The brief grades all five stages. Four of six test surfaces only fail in the cloud:

| Surface | Testable locally |
|---|---|
| Use-case logic | ✅ unit tests, no AWS |
| Repository | ✅ integration tests against Docker Postgres |
| WebSocket end-to-end | ❌ — `scripts/smoke-realtime.sh`, against the deployed stack |
| SNS → SQS → Lambda delivery | ❌ — `scripts/smoke-moderation.sh` and `smoke-statistics.sh` |
| IAM least-privilege sufficiency | ❌ |
| CloudFront path behaviors | ❌ |

> This table originally read "SNS FilterPolicy routing". There is no filter
> policy — `grep filter_policy terraform/` finds nothing. **Every consumer
> receives every event and decides for itself**, which is why
> `moderation` ignores everything that is not `MessageSent` and `analytics`
> returns `'ignored'` for `ReactionRemoved`. That is a real decision with a
> real cost (four invocations per event instead of one, and one consumer's
> parser failing on an unknown type sent messages to a DLQ for three
> releases — F-19), and a row naming a mechanism this system does not have
> was hiding it.

**The answer, and it is architectural:**
1. Handlers stay thin — parse the event, call `usecase(input) → Result`. The use case knows nothing about AWS. This is what makes the top two rows testable at all.
2. A **post-deploy smoke test** runs in GitHub Actions against `dev`: send a real message, read it back, assert `seq`. It is simultaneously the evidence for the *test* stage **and** for the *weekly release* requirement.

---

---

## 4. Cost

> **Adjusted 2026-09-21.** The project shares an existing AWS account
> ([`ops/aws-account.md`](./ops/aws-account.md)) that is **past its 12-month free tier**.
> Lambda, CloudFront, SNS, SQS and DynamoDB stay free in perpetuity; **S3 and API Gateway do
> not**. Realistically **$0.10–1.00/month** rather than exactly $0. Supabase remains free.

| | |
|---|---|
| Supabase | **$0** (free tier; pauses after 7 days idle → D-39) |
| Lambda · CloudFront · S3 · SNS · SQS · DynamoDB · API Gateway WS | **$0** at this scale (perpetual or 12-month free tiers) |
| Domain | **none** — the CloudFront default URL is used (D-98). No committed spend at all |
| X-Ray | $0 (100k traces/month) |
| Deferred | WAF ~$8–10/mo · provisioned concurrency ~$11/mo · Apple Developer $99/yr |

⚠️ **Do not create an RDS instance.** The design no longer needs one, and the AWS free
tier changed in 2025 — a new account may be billed from day one.

---
