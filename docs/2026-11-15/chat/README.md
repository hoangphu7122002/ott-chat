# Chat Service (`services/chat`) Architecture Documentation

The **chat** service is the operational core of **ott-chat**. It owns direct and group conversations, strongly consistent membership authorization, sequence-ordered messaging (`seq`), reactions, read/delivered cursors, offline delta sync, direct-to-S3 media and CloudFront viewing signing, WebSocket session/typing handling, synchronous Tier 1 content checks, conversation-scoped AI translation/summarization, and dedicated storage on Neon PostgreSQL (`ott-chat-dev`) and DynamoDB (`ott-connections-dev`).

---

## 1. Purpose, Audiences, and Prescriptive vs. Descriptive State

| Document | Primary View | Intended Audience | Core Question Answered |
|---|---|---|---|
| [README.md](./README.md) | Service Overview | Architects, backend leads, reviewers | What domain boundary and architectural decisions govern `chat`? |
| [01-module-views.md](./01-module-views.md) | Module Views | Backend developers, reviewers | How are `chat` domain, use cases, 20 ports, adapters, and Neon SQL tables structured? |
| [02-component-and-connector-views.md](./02-component-and-connector-views.md) | C&C Views | Systems engineers, API/WS consumers, QA | How do HTTP, WebSocket, SNS/SQS, S3, DynamoDB, and AI connectors run inside `chat`? |
| [03-allocation-views.md](./03-allocation-views.md) | Allocation Views | DevOps engineers, release owners | How are `chat`'s 4 Lambdas, Neon DB, DynamoDB table, and zips deployed and owned? |

### Prescriptive Specification vs. Descriptive Reality

| Aspect | Prescriptive Rule | Current Descriptive State |
|---|---|---|
| **Authorisation Reads** | Membership authorization reads strongly consistent data owned by `chat`, never replicated state (`D-49`, Rule 12). | `chat.conversation_members` lives synchronously in Neon `ott-chat-dev`. However, after the Neon split (`D-129`), `chat.users.is_admin` and `chat.blocks` replicate asynchronously via `identity.outbox` → SNS → `ott-events-dev-chat` (~1 min lag). |
| **Write-Path Fast Ack** | Sender ack happens immediately after durable message `INSERT`; fan-out is asynchronous (`D-07`). | `POST /conversations/:id/messages` assigns `seq`, commits to Neon, publishes `MessageSent` to SNS, and returns HTTP response without waiting on `realtime` WS pushes. |
| **Message Ordering & Retry** | Order strictly by DB-assigned `seq`, never event bus timestamps (`NFR-4`); retries deduplicate via `(conversation_id, client_msg_id)` (`D-08`). | `chat.messages.seq` is `GENERATED ALWAYS AS IDENTITY`; `messages_client_id_unique` guarantees idempotent retries returning original `seq`. |
| **Media Byte Isolation** | Media bytes never traverse Lambda (`NFR-8`, Hard Rule 10). | `chat` presigns 5-min S3 uploads, validates via `HeadObject` (`D-53`), and generates 1–2 hour CloudFront RSA-signed viewing URLs (`D-50`, `D-117`). |
| **Ephemeral Typing** | Typing indicators stay off DB and SNS (`D-11`). | `ott-chat-ws-dev` enforces a 3s server throttle in DynamoDB (`tryRecordTyping`) and pushes `TypingFrame` directly via `@connections`. |
| **Layered Boundaries** | Inward dependencies enforced statically by `.dependency-cruiser.cjs`. | 99 modules in `chat/internal`; `domain` `I = 11%`, `application` `I = 69%`, `adapters` `I = 89%`, `entrypoints` `I = 100%`. |

---

## 2. Architectural vs. Non-Architectural Boundary

| Architectural Boundary | Non-Architectural Implementation Detail |
|---|---|
| `TransactionRunner` coupling group mutations atomically with system messages (`D-121`) | Display phrasing of system events on client banners |
| `joined_at_seq` boundary filtering on history, browse, sync, and AI summary/translate (`FR-2.3`, `D-143`) | Internal CTE aliases in SQL queries |
| Separation between `chat-http` alias and `chat-ws` alias (`D-114`) so WS rollbacks never block HTTP history/sync | Client reconnect backoff timers |
| `chat` owning exact `/ai/translate` & `/ai/summarize` routes + `Speaker N` anonymization ahead of `ai` gateway (`D-143`) | Exact LLM system prompt wording inside translation/summarization helpers |
| Replicated `chat.users` omitting `deleted_at` intentionally so historical message sender names survive account deletion | Fallback label when `display_name` is temporarily `NULL` before `ProfileChanged` arrives |

---

## 3. Quality Targets & Key Decisions

| Requirement / ID | Target / Decision Summary | Mechanism in `services/chat` |
|---|---|---|
| **FR-2, FR-3, FR-4, FR-5** | Direct/group management, text/media/system messages, reactions, retraction | 23 REST endpoints + domain entities in `chat/internal/domain/`. |
| **FR-9.3 / D-19** | Offline delta sync without refetching full history | `GET /api/v1/sync?since=<seq>` indexed on `GREATEST(seq, COALESCE(changed_seq, 0))`. |
| **NFR-1 / D-07** | `< 200 ms` p50 warm message delivery latency | Early HTTP ack after Neon commit; `realtime` fans out via SNS/SQS. |
| **D-114 / D-02 / D-10 / D-11** | Separate `chat-ws` Lambda, pull presence (`GET /presence/:userId`), 3s server typing throttle | DynamoDB `ott-connections-<env>` stores active sockets, heartbeats, and typing timestamps. |
| **D-116** | Zero-latency synchronous Tier 1 moderation | `chat/entrypoints/http/lambda.ts` injects `@moderation/contract/policy.js#findTier1Term` via `ContentPolicy`. |
| **D-129 / D-130** | Dedicated Neon DB + `chat.outbox` | `conversations_outbox` trigger emits `ConversationChanged`; `ott-events-dev-chat` consumes identity directory snapshots. |
| **D-143** | Conversation-scoped AI translate & summary | Validates membership + `joinedAtSeq`, short-circuits Vietnamese identity checks, anonymizes speakers (`Speaker N`), invokes `services/ai`. |

---

## 4. Cross-View Mapping Matrix

| Module Slice (`01`) | Runtime Lambda (`02`) | Data / External Peers (`01`/`02`) | Cloud & Team Allocation (`03`) |
|---|---|---|---|
| `adapters/inbound/http/`, `application/`, `outbound/{store,connections,events,media,ai}` | `ott-chat-dev` (HTTP), `tools/dev-server` | Neon `ott-chat-dev`, DynamoDB `ott-connections-dev`, S3, CloudFront keys, SNS, `services/ai` HTTP | Lambda `256 MB` / `25s` (`live` alias); ZIP `chat-http`; **BE-2** (+ **BE-1** media) |
| `adapters/inbound/ws/`, `application/{record-heartbeat,relay-typing}`, `outbound/connections` | `ott-chat-ws-dev` (WS) | DynamoDB `ott-connections-dev`, Neon `chat.conversation_members`, API GW `@connections` | Lambda `128 MB` / `10s` (`live` alias); ZIP `chat-ws`; **BE-2** |
| `adapters/inbound/sqs/`, `application/record-directory-event`, `outbound/store/directory-writer` | `ott-events-dev-chat` (SQS) | SQS `ott-events-dev-chat`, Neon `chat.users` & `chat.blocks` | Lambda `128 MB` / `10s`; ZIP `chat-sqs`; **BE-2** |
| `entrypoints/outbox/`, `chat.outbox` trigger | `ott-chat-outbox-dev` (1m Cron) | Neon `chat.outbox` → SNS `ott-events-dev-topic` | Lambda `256 MB` / `60s`; ZIP `chat-outbox`; **BE-2** |

---

## Navigation

- **Up:** [System Architecture Overview](../README.md)
- **Next:** [01-module-views.md](./01-module-views.md) — Static decomposition, dependency metrics, 20 ports, and Neon schema.
- [02-component-and-connector-views.md](./02-component-and-connector-views.md) — 23 HTTP routes, WS frames, event contracts, and sequence flows.
- [03-allocation-views.md](./03-allocation-views.md) — 4 Lambdas, Neon + DynamoDB allocation, packaging, and team split.
