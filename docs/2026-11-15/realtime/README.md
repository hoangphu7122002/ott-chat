# Realtime Service (`services/realtime`) Architecture Documentation

The **realtime** service is a stateless asynchronous fan-out worker extracted from `services/chat` in Release #5. Its single purpose is to deliver committed conversation events (`MessageSent`, `ReactionAdded`, `ReactionRemoved`) to every active WebSocket device held by conversation members, while keeping write-path latency in `chat` independent of group size (`D-07`, `NFR-1`).

---

## 1. Purpose, Audiences, and Prescriptive vs. Descriptive State

| Document | Primary View | Intended Audience | Core Question Answered |
|---|---|---|---|
| [README.md](./README.md) | Service Overview | Architects, backend engineers, incident responders | Why is fan-out separated from `chat`, and how does best-effort socket pushing behave? |
| [01-module-views.md](./01-module-views.md) | Module Views | Backend developers, reviewers | How is `services/realtime` organized statically, and which shared contracts/datastores does it touch? |
| [02-component-and-connector-views.md](./02-component-and-connector-views.md) | C&C Views | Systems engineers, QA | How does `ott-events-dev-realtime` process SQS batches, push frames via `@connections`, and prune dead sockets? |
| [03-allocation-views.md](./03-allocation-views.md) | Allocation Views | DevOps engineers, release owners | How is `realtime-sqs` packaged, scoped via IAM, and deployed? |

### Prescriptive Specification vs. Descriptive Reality

| Aspect | Prescriptive Rule | Current Descriptive State |
|---|---|---|
| **Separation of Concerns (`D-07`)** | Message persistence (`chat`) never pushes sockets on the hot HTTP write path; `realtime` fans out asynchronously from SNS/SQS. | `ott-events-dev-realtime` handles `MessageSent`, `ReactionAdded`, and `ReactionRemoved` asynchronously; ephemeral typing stays directly on `ott-chat-ws-dev` (`D-11`). |
| **Consumer Idempotency (`D-56`)** | Every SQS consumer deduplicates using `(event_id, handler)` where `handler` never changes after deployment. | Uses `HANDLER_NAME = 'realtime'` in Supabase `public.processed_events` and returns SQS `batchItemFailures`. |
| **Zero Cross-DB Reads (`D-129`)** | `realtime` reads no Neon `chat.*` tables during fan-out. | Consumes pre-enriched SNS events carrying `memberIds`, message DTOs, and reactions from `chat`'s `event-enricher`. |
| **Best-Effort Socket Delivery** | A `410 Gone` or vanished socket never fails event processing; it self-heals by forgetting the connection. | `announceMessage` and `announceReaction` call `connections.forget(connectionId)` and continue pushing to remaining devices. |
| **Layered Dependency Direction** | `domain` pure; `application` depends on `ports.ts` + `@chat/contract/*` only. | Enforced via [`.dependency-cruiser.cjs`](../../../.dependency-cruiser.cjs) (`domain` `I = 0%`, `application` `I = 71%`, `adapters` `I = 86%`, `entrypoints` `I = 100%`). |

---

## 2. Architectural vs. Non-Architectural Boundary

| Architectural Boundary | Non-Architectural Implementation Detail |
|---|---|
| Owning fan-out while leaving `$connect`/`$disconnect`/heartbeat registration in `chat-ws` | Exact `Promise.all` / sequential loop structure across target connectionIds |
| Shared `SocketFrame` (`MessageFrame` / `ReactionFrame`) wire contract owned by `@chat/contract/api/socket.ts` | Internal log message strings in `connection-poster.ts` |
| Idempotent socket cleanup via `connections.forget` upon API GW `@connections` `410 Gone` | Internal helper types inside `errors.ts` |

---

## 3. Quality Targets & Key Decisions

| Requirement / ID | Target / Decision Summary | Mechanism in `services/realtime` |
|---|---|---|
| **NFR-1 / FR-9.1** | Online multi-device receipt `< 200 ms` p50 warm | Fans out to all `connectionIds` returned from DynamoDB `userId-index` across all devices of a user. |
| **FR-9 / D-07** | Write latency independent of group member count | Runs offline from HTTP `POST /messages` behind SQS `ott-events-dev-realtime`. |
| **D-56 / NFR-5** | Consumer idempotency without suppressing sibling SQS consumers | `EventStore.claim(eventId, 'realtime')` against shared `public.processed_events`. |
| **D-57 / NFR-15** | Safe failure handling and manual replay | Reports `batchItemFailures`; routes exhausted retries (`maxReceiveCount = 3`) to DLQ. |

---

## 4. Cross-View Mapping Matrix

| Module (`01`) | Runtime Component (`02`) | Data / External Peers (`01`/`02`) | Cloud & Team Allocation (`03`) |
|---|---|---|---|
| `internal/domain/`, `internal/application/`, `internal/adapters/{inbound/sqs,outbound/{connections,store}}`, `internal/entrypoints/sqs/` | `ott-events-dev-realtime` (SQS Lambda) | Reads Supabase `public.processed_events`, reads/prunes DynamoDB `ott-connections-dev`, pushes via API GW `@connections` | Lambda `128 MB` / `10s` (`arm64`, `nodejs22.x`), ZIP `realtime-sqs`; **BE-2** stream |

---

## Navigation

- **Up:** [System Architecture Overview](../README.md)
- **Next:** [01-module-views.md](./01-module-views.md) — Static decomposition, dependency metrics, ports, and shared data structures.
- [02-component-and-connector-views.md](./02-component-and-connector-views.md) — SQS connector, WS push framing, and fan-out sequence flows.
- [03-allocation-views.md](./03-allocation-views.md) — Lambda/IAM deployment, packaging, and work ownership.
