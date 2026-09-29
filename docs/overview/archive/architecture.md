> Archived guide. Start with the [consolidated overview](../README.md). Claims below reflect the original review and may describe older code.

# Architecture walkthrough

Source snapshot: `77be9af`, reviewed 2026-09-27. This describes code and configuration, not observed cloud resources.

## 1. System shape

The system uses services separated by business responsibility, with Clean Architecture layers inside each service. Services share PostgreSQL but own separate schemas. Asynchronous consumers handle work outside the immediate message write.

```mermaid
flowchart TD
    Web[React client] --> Auth[Supabase Auth]
    Web --> Edge[CloudFront / API Gateway HTTP]
    Edge --> Identity[Identity HTTP]
    Edge --> Chat[Chat HTTP]
    Edge --> Queries[Analytics HTTP]
    Web <--> WS[API Gateway WebSocket / Chat WS]
    WS --> Connections[DynamoDB connections]
    Identity --> DB[(PostgreSQL)]
    Chat --> DB
    Queries --> DB
    Chat --> SNS[SNS events]
    SNS --> Queues[SQS queues and DLQs]
    Queues --> Realtime[Realtime consumer]
    Queues --> Notification[Notification consumer]
    Queues --> Analytics[Analytics consumer]
    Queues --> Moderation[Moderation consumer]
    Realtime --> WS
    Realtime --> DB
    Notification --> DB
    Analytics --> DB
    Moderation --> Chat
    Web --> Media[S3 upload / CloudFront media view]
```

## 2. Services and data

| Service | Entry points | Main responsibility |
| --- | --- | --- |
| [identity](../../../services/identity/internal) | HTTP | Profiles, user search, contacts; owns identity data |
| [chat](../../../services/chat/internal) | HTTP, WebSocket | Conversations, members, messages, reactions, media authorization, connection lifecycle |
| [realtime](../../../services/realtime/internal) | SQS | Read current messages/members/connections and deliver socket frames |
| [notification](../../../services/notification/internal) | SQS | Persist notification effects in its schema |
| [analytics](../../../services/analytics/internal) | SQS, HTTP | Maintain activity aggregates and answer statistics queries |
| [moderation](../../../services/moderation/internal) | SQS | Detect violations, call chat's retraction API, track processed events |

Current Terraform declares three HTTP functions, one chat WebSocket function, and four SQS consumer functions: eight functions across six services. Media is implemented inside chat. See [HTTP services](../../../terraform/live/dev/services.tf), [WebSocket infrastructure](../../../terraform/live/dev/websocket.tf), and [event bus](../../../terraform/live/dev/event-bus.tf).

PostgreSQL holds durable business records. DynamoDB holds transient connections and presence information. S3 holds attachment objects. The schema uses primary/unique keys, logical references without foreign keys, and soft deletion. Read [data model](../../reference/data-model.md) alongside the migrations for details.

## 3. Inside a service

```text
contract/                 public API and event types
internal/domain/          business types and validation
internal/application/     use cases and dependency interfaces (ports)
internal/adapters/        HTTP/SQS translation and database/external I/O
internal/entrypoints/     dependency assembly and deployed handlers
tests/unit/               isolated behavior checks
tests/integration/        real adapter checks
```

Application code receives dependencies through interfaces. Production entrypoints supply database and cloud adapters; tests supply fakes. Domain code should stay independent of infrastructure. Shared HTTP behavior belongs in platform; generic pure helpers belong in kernel.

Architecture rules are configured in [dependency-cruiser](../../../.dependency-cruiser.cjs) and [ESLint](../../../eslint.config.js). [The verification script](../../../scripts/verify-arch-rules.sh) checks that deliberately invalid imports are rejected. SQL schema ownership still requires review; an import checker cannot establish which schema an SQL statement writes.

## 4. Sending a message

1. The client sends an HTTP request with a `clientMsgId` and conversation ID.
2. Chat checks the conversation, current membership, content policy, and attachment metadata when applicable.
3. The repository inserts the message. A unique key on conversation and client message ID returns the existing message on retry.
4. PostgreSQL assigns `seq`; an insert trigger updates the conversation summary in the same transaction.
5. Chat attempts SNS publication and then returns the stored message. Publication is awaited but failures do not fail the send result.
6. SQS consumers independently deliver realtime frames, write notifications, update statistics, and moderate content.

Read [send-message.ts](../../../services/chat/internal/application/send-message.ts), [message repository](../../../services/chat/internal/adapters/outbound/store/message-repository.ts), and [chat migration](../../../supabase/migrations/20260921160013_chat_conversations_and_messages.sql).

The current event union is `MessageSent`, `ReactionAdded`, and `ReactionRemoved`. It does not include `MessageRetracted`. Consumer retry protection does not by itself make producer retries safe; see the [review](review-findings.md).

## 5. Client state and reconnects

The client groups behavior into auth, profile, contacts, chat, and analytics modules. React Context carries authentication, Zustand holds chat collections, and TanStack Query supports request-oriented state. Public service contracts provide shared API types.

[useChatSocket](../../../clients/web/src/modules/chat/hooks/useChatSocket.ts) merges message and reaction frames into stores. Reconnection reloads the conversation list and backfills already loaded conversations by paging backwards until it reaches known messages. Display order derives from server sequence values, not arrival order.

Media uploads go directly from the client to S3 using signed upload data. Chat verifies an uploaded object before accepting it as message content. Viewing uses authorized signed URLs; message bytes do not travel through Lambda.

## 6. Trade-offs to explain in the report

1. A shared database simplifies transactions and local setup but couples services to shared schema availability.
2. Asynchronous consumers keep recipient fan-out outside the send path but introduce eventual consistency and retry requirements.
3. Shared TypeScript contracts catch shape mismatches at compilation, while runtime validation remains necessary at external boundaries.
4. Ports make business logic independently testable, while deployment, permissions, routing, and real browser behavior still need separate checks.
5. Best-effort event publication preserves message storage success during an SNS failure but can lose downstream effects.

Use [course mapping](../../course/MAPPING.md) for SOLID, coupling/connascence, trade-offs, and the eight fallacies. Performance, cost, and deployment claims require measurements or operational evidence beyond this source review.
