# OTT Chat — project overview

This is the main reading guide for the project: system architecture, A-to-B chat flow, socket implementation, recovery, and source references. Diagrams are embedded below; click an image to open it at full size.

Based on source `490259a`, reviewed on 2026-09-28. This guide describes code and Terraform configuration; it does not establish deployment status or runtime test results.

## Contents

1. [Project and stack](#1-project-and-stack)
2. [System architecture](#2-system-architecture)
3. [Connect A and B](#3-connect-a-and-b)
4. [A sends a message to B](#4-a-sends-a-message-to-b)
5. [HTTP and WebSocket responsibilities](#5-http-and-websocket-responsibilities)
6. [Offline and reconnect behavior](#6-offline-and-reconnect-behavior)
7. [Delivery limits](#7-delivery-limits)
8. [Code map](#8-code-map)
9. [Local development](#9-local-development)
10. [Diagram files and earlier notes](#10-diagram-files-and-earlier-notes)

## 1. Project and stack

OTT Chat is a Zalo-inspired messaging application for HCMUT Software Architecture coursework. Users manage profiles, friends and blocks; create direct and group conversations; send messages and attachments; react to messages; and view activity statistics.

| Layer | Technology and responsibility |
| --- | --- |
| Client | React 19, TypeScript, Vite, Tailwind; Zustand for chat state |
| Backend | TypeScript, Node.js 22, AWS Lambda; domain rules, use cases, ports, and adapters |
| Authentication | Supabase Auth issues tokens; backend handlers authenticate business requests |
| Durable data | Shared Supabase PostgreSQL with service schemas |
| Live connections | API Gateway WebSocket and a DynamoDB connection registry |
| Background work | SNS publishes events; separate SQS queues invoke consumers |
| Media | Direct uploads to S3; CloudFront serves media |
| Infrastructure | Terraform; pnpm workspace; local checks and deployment scripts |

## 2. System architecture

[![System architecture](assets/images/project-overview.png)](assets/images/project-overview.png)

The current Terraform configuration defines **six logical services and eight Lambda functions**: three HTTP handlers, one chat WebSocket handler, and four SQS consumers.

| Service | Entry points | Responsibility |
| --- | --- | --- |
| Identity | HTTP | Profiles, user search, friends, blocks, avatar upload signing |
| Chat | HTTP and WebSocket | Conversations, membership, messages, reactions, history, sync, media authorization, connection lifecycle and typing |
| Realtime | SQS | Deliver message and reaction frames to connected members |
| Notification | SQS | Persist notification effects |
| Analytics | HTTP and SQS | Answer statistics queries and maintain aggregates |
| Moderation | SQS | Inspect content and request retraction through chat’s API |

1. **HTTP requests:** client → CloudFront → API Gateway → the owning service.
2. **Live connections:** client ↔ API Gateway WebSocket. Chat handles connection events; realtime pushes message frames.
3. **Events:** chat → SNS → one SQS queue and dead-letter queue per consumer. The event union is `MessageSent`, `ReactionAdded`, and `ReactionRemoved`.
4. **Storage:** PostgreSQL holds business records; DynamoDB locates live connections; S3 holds media objects. Business writes go through the backend.
5. **Media:** the client requests upload/view authorization, then transfers bytes directly through S3/CloudFront. Chat verifies uploaded attachments before accepting them as message content.

Inside a service, adapters translate HTTP, socket, queue, database, and cloud operations. Application use cases depend on port interfaces; domain code holds business rules. API and event types are shared through service contracts.

**The chat flow:** A sends through HTTP → PostgreSQL stores the message → SNS/SQS schedules delivery → realtime finds B’s connection → API Gateway pushes a frame → B’s UI updates.

The following example assumes A and B already belong to the same direct conversation.

## 3. Connect A and B

[![Socket connection flow](assets/images/chat-socket-connection.png)](assets/images/chat-socket-connection.png)

1. A and B sign in through Supabase Auth and obtain access tokens.
2. Each client opens a browser `WebSocket` to the configured endpoint, passing its token as `?token=...`. A browser WebSocket cannot set an arbitrary Authorization header.
3. API Gateway assigns a `connectionId` and invokes the chat WebSocket Lambda’s `$connect` route.
4. The handler verifies the JWT, obtains the authenticated `userId`, and registers the connection in DynamoDB. Invalid or missing tokens reject the handshake.
5. The browser’s `onopen` callback runs after connection succeeds. API Gateway holds the open connection; the Lambda invocation can finish.

Example registry entries:

| connectionId | userId | Meaning |
| --- | --- | --- |
| `conn-A-tab` | A | A’s browser tab |
| `conn-B-laptop` | B | B’s laptop |
| `conn-B-phone` | B | B’s other active client |

These identifiers are illustrative. The registry also stores `connectedAt`, `lastHeartbeat`, and `expiresAt`. A `userId-index` lets the realtime service find all connections for each conversation member.

There is no `joinRoom` or conversation-subscription frame in this protocol. At delivery time, the server reads the conversation’s current membership and finds those users’ connections. A and B communicate through the server; they do not establish a direct peer connection.

## 4. A sends a message to B

[![A-to-B message delivery](assets/images/chat-message-delivery.png)](assets/images/chat-message-delivery.png)

1. **Show immediate feedback.** A’s client adds a local message with `status: 'sending'` and a `clientMsgId`.
2. **Send the HTTP request.** The client calls `POST /api/v1/conversations/:id/messages` through CloudFront and API Gateway, with authentication and the message body.
3. **Validate the operation.** Chat checks the conversation, A’s active membership, blocks for direct conversations, content rules, and attachment metadata when applicable.
4. **Store the message.** PostgreSQL assigns its durable ID and server `seq`. Retrying the same `(conversationId, clientMsgId)` returns the existing message rather than inserting another row.
5. **Attempt event publication.** Chat awaits publication of `MessageSent` to SNS after storing the message. Publication failure does not turn the stored send into an error.
6. **Respond to A.** The HTTP response carries the stored message. A merges it into the UI and changes the local sending copy to `sent`.
7. **Run downstream delivery.** SNS forwards the event to the realtime SQS queue. SQS invokes the realtime Lambda. Other queues independently feed notification, analytics, and moderation.
8. **Find the recipients.** Realtime claims the event under `(eventId, handler)`, reads the authoritative message and current conversation members from PostgreSQL, then queries DynamoDB for their connection IDs.
9. **Push the frame.** For each connection, the adapter calls the API Gateway Management API’s `PostToConnection`, carrying `{ type: 'message', message: ... }`. API Gateway sends those bytes over the existing socket.
10. **Render at B.** The browser’s `onmessage` callback parses the frame. `useChatSocket` merges the message into the Zustand message store, and React renders the updated list.

The diagram shows one possible timing. After publication, queued processing proceeds independently: B’s frame may arrive before or after A’s HTTP response. Fan-out also includes A and A’s other devices. The client merges stored messages by server ID, replaces the optimistic copy using `clientMsgId`, and sorts stored messages by `seq`, so receiving both an HTTP response and a socket frame does not create two chat bubbles.

## 5. HTTP and WebSocket responsibilities

| Action | Channel | Implementation |
| --- | --- | --- |
| Send a message | HTTP | Chat validates and stores it, then publishes an event. |
| Receive a live message or reaction | WebSocket | Realtime consumer pushes a frame through API Gateway. |
| Set or remove a reaction | HTTP | Chat changes state and publishes a reaction event. |
| Send a typing hint | WebSocket | `{ type: 'typing', conversationId }` reaches `$default`. Chat resolves the sender from the connection, checks membership, and relays directly to the other members. |
| Update presence | WebSocket heartbeat | `{ type: 'heartbeat' }` updates the registered connection’s heartbeat. Presence is read on demand. |
| Mark visible messages as read | HTTP | `PUT /api/v1/conversations/:id/read` advances B’s read position. |
| Load history / recover missed changes | HTTP | History endpoints and `GET /api/v1/sync` return durable data. |

Typing is transient: its content is neither saved as a chat message nor sent through SNS. The server limits it to once per three seconds per connection and disables it for conversations with ten or more members.

A successful HTTP send confirms storage. Successful `PostToConnection` means the gateway accepted the push. Neither confirms that B has read the message. The read-receipt hook separately reports the highest visible `seq`, debounced by 800 ms, and refreshes membership read state. The presence of a `ReadFrame` type in the contract alone does not establish that this path broadcasts read receipts.

## 6. Offline and reconnect behavior

1. `$disconnect` attempts to remove the registry entry. Because disconnect events can be missed, connection records also have expiry timestamps. Fan-out removes a connection if its push fails.
2. A’s message remains in PostgreSQL even if B has no open connection.
3. B’s socket client retries with delays of 0.5 s, 1 s, 2 s, 4 s, and so on, capped at 30 s. Each attempt reads the access token again.
4. After an established socket reconnects, the client reloads the conversation list and backfills loaded conversations through HTTP history pages until it catches up.
5. When client storage is available, delta sync also runs on reconnect, browser `online`, and returning to a visible tab. It uses the saved sync cursor; a socket message does not advance that cursor.
6. A fresh client loads conversation history when needed. If there is neither a saved sync cursor nor any known message sequence, the delta-sync runner waits until there is state to synchronize.

## 7. Delivery limits

These details explain why HTTP recovery is part of the design:

1. **Storage and publication are separate.** If SNS publication fails after the database write, the message remains available through history/sync, but notification, analytics, moderation, or realtime effects can be missed.
2. **Claiming precedes delivery.** Realtime persists its processed-event claim before reading and pushing the message. A failure after that claim can cause a later retry to be skipped as a duplicate. The current implementation does not guarantee exactly-once delivery or successful replay after every failure.
3. **Push is best effort.** The fan-out function removes connections on a failed push and continues. It does not wait for a browser acknowledgement or retry each recipient until receipt.

## 8. Code map

| Responsibility | Source |
| --- | --- |
| Open socket, parse frames, reconnect backoff | [chatSocket.ts](../../clients/web/src/modules/chat/services/chatSocket.ts) |
| Apply frames and backfill on reconnect | [useChatSocket.ts](../../clients/web/src/modules/chat/hooks/useChatSocket.ts) |
| Optimistic send and retry | [useSendMessage.ts](../../clients/web/src/modules/chat/hooks/useSendMessage.ts) |
| Deduplicate and order UI messages | [merge.ts](../../clients/web/src/modules/chat/model/merge.ts) |
| Authenticate and handle socket routes | [WS handlers](../../services/chat/internal/adapters/inbound/ws/handlers.ts) |
| Register connections and heartbeat state | [Chat connection repository](../../services/chat/internal/adapters/outbound/connections/connection-repository.ts) |
| Validate and store a send | [send-message.ts](../../services/chat/internal/application/send-message.ts) |
| Claim event and fetch authoritative message | [handle-message-sent.ts](../../services/realtime/internal/application/handle-message-sent.ts) |
| Find members and fan out | [announce-message.ts](../../services/realtime/internal/application/announce-message.ts) |
| Push through API Gateway | [connection-poster.ts](../../services/realtime/internal/adapters/outbound/connections/connection-poster.ts) |
| Claim persistence | [event-store.ts](../../services/realtime/internal/adapters/outbound/store/event-store.ts) |
| Delta sync | [useSync.ts](../../clients/web/src/modules/chat/hooks/useSync.ts) |
| Report visible messages as read | [useReadReceipts.ts](../../clients/web/src/modules/chat/hooks/useReadReceipts.ts) |


## 9. Local development

Use Node.js 22, the pinned pnpm version, Docker, Supabase CLI, GNU Make, and Bash. Follow [AGENTS.md](../../AGENTS.md) and the [getting-started skill](../../.claude/skills/getting-started/SKILL.md).

Run from the repository root:

```bash
nvm use
make install
make dev-up
make env-local
make dev
```

The local entry point is [tools/dev-server/main.ts](../../tools/dev-server/main.ts). It composes service dependencies for local use; production entrypoints and Terraform define the deployed wiring.

| Check | Purpose |
| --- | --- |
| `make ci` | Types, lint, formatting, architecture imports, unit and integration tests |
| `make ci-full` | Start dependencies, reset the local database, and run the local pipeline |
| `make lint-arch-verify` | Verify that architecture rules reject intentional violations |
| `make test-e2e` | Run browser scenarios against the configured application |

`make ci-full` resets the local database. Consult the [Makefile](../../Makefile) for the exact command composition and prerequisites. No application tests were run for this documentation reorganization; diagram files and local links were checked.

## 10. Diagram files and earlier notes

This folder has one main reading entry point:

```text
overview/
├── README.md                 This guide, with embedded diagrams
├── assets/
│   ├── images/               PNG diagrams
│   └── editable/             Draw.io documents
└── archive/                  Earlier guides, preserved for reference
```

| Diagram | PNG | Editable source |
| --- | --- | --- |
| System overview | [Open image](assets/images/project-overview.png) | [Project draw.io](assets/editable/project-overview.drawio) — page 1 |
| Summary message flow | [Open image](assets/images/message-flow.png) | [Project draw.io](assets/editable/project-overview.drawio) — page 2 |
| Socket connection | [Open image](assets/images/chat-socket-connection.png) | [Chat draw.io](assets/editable/chat-socket-flow.drawio) — page 1 |
| Detailed A-to-B delivery | [Open image](assets/images/chat-message-delivery.png) | [Chat draw.io](assets/editable/chat-socket-flow.drawio) — page 2 |

<details>
<summary>Earlier guides and reviews</summary>

These preserve earlier explanations and review history. Their implementation claims may be outdated; use the sections above for the current walkthrough.

- [Previous overview](archive/previous-overview.md)
- [Earlier architecture walkthrough](archive/architecture.md)
- [Earlier visual guide](archive/visual-guide.md)
- [Earlier development guide](archive/development.md)
- [Review findings from 2026-09-27](archive/review-findings.md)
- [Original standalone chat walkthrough](archive/chat-socket-flow.md)

</details>

Project references: [glossary](../../GLOSSARY.md), [requirements](../requirements.md), [data model](../reference/data-model.md), and [architecture decisions](../ADR).

The separate [module-based Terraform guide](../../terraform/README.md) explains the AWS resources, S3 state, module inputs and deployment boundary.
