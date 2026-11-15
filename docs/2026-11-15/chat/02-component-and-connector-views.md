# Chat Service · 02 · Component-and-Connector Views (Runtime)

This view details the runtime processes of `services/chat`, its 23 HTTP routes, WebSocket frame handlers, SNS/SQS/outbox event connectors, internal service-to-service HTTP calls, media pipelines, and end-to-end sequences.

---

## 1. Runtime Topology & Active Components

```mermaid
flowchart LR
  Clients["Client Apps"] -->|HTTPS /api/v1/*| CF["CloudFront + HTTP API GW"]
  Clients <-->|WSS| WSGW["API GW WebSocket (ott-chat-ws-dev)"]
  Clients -->|Presigned POST| S3["S3 ott-media-dev"]

  CF -->|"23 chat REST routes"| LHttp["ott-chat-dev (HTTP Lambda)"]
  WSGW -->|"$connect, $disconnect, $default"| LWs["ott-chat-ws-dev (WS Lambda)"]

  LHttp --> Neon["Neon PG (ott-chat-dev)"]
  LHttp --> DDB["DynamoDB (ott-connections-dev)"]
  LHttp --> S3
  LHttp -->|Publish MessageSent, ReactionAdded, ReactionRemoved| SNS["SNS ott-events-dev-topic"]
  LHttp -->|POST /api/v1/ai/generate + X-Service-Token| AiCf["CloudFront -> ott-ai-dev"]

  LWs --> DDB
  LWs --> Neon
  LWs -->|ManageConnections TypingFrame| WSGW

  SNS -->|ProfileChanged, AdminChanged, BlockChanged| SqsChat["SQS -> ott-events-dev-chat"]
  SqsChat --> Neon

  Neon -->|conversations_outbox| Cron["ott-chat-outbox-dev (1m Cron)"]
  Cron -->|ConversationChanged| SNS
```

| Runtime Component | Trigger / Role | Connected Peers |
|---|---|---|
| **`ott-chat-dev`** | API GW HTTP v2 (`23` routes, JWT / `X-Service-Token`) | Neon `ott-chat-dev`, DynamoDB `ott-connections-dev`, S3 (`uploads/`, `avatars/conversations/`), CloudFront RSA signing key, SNS `ott-events-dev-topic`, `services/ai` via CloudFront. |
| **`ott-chat-ws-dev`** | API GW WebSocket (`$connect`, `$disconnect`, `$default`) | DynamoDB `ott-connections-dev`, Neon `chat.conversation_members`, API GW `@connections` callback API. |
| **`ott-events-dev-chat`** | SQS (`ott-events-dev-chat`) | Consumes `ProfileChanged`, `AdminChanged`, `BlockChanged` from `identity` and applies newest-wins upserts into `chat.users` & `chat.blocks`. |
| **`ott-chat-outbox-dev`** | EventBridge (`rate(1 minute)`) | Polls `chat.outbox` and publishes `ConversationChanged` to SNS `ott-events-dev-topic`. |

---

## 2. Connector Catalog & Contracts

### 2.1 Inbound HTTP Routes (`chatApp`, `basePath: '/api/v1'`)

Defined in [`routes.ts`](../../../services/chat/internal/adapters/inbound/http/routes.ts):

| Domain Area | Method & Path | Handler | Notes |
|---|---|---|---|
| **Conversations** | `POST /conversations`, `GET /conversations`, `PATCH /conversations/:id`, `POST /conversations/:id/owner`, `POST /conversations/:id/avatar/upload-url` | `postConversations`, `getConversations`, `patchConversation`, `postOwner`, `postConversationAvatarUploadUrl` | Direct conversations use symmetric `directKey`; group renames/ownership emit atomic system messages (`D-121`). |
| **Members** | `GET /conversations/:id/members`, `POST /conversations/:id/members`, `DELETE /conversations/:id/members/:userId` | `getMembers`, `postMembers`, `deleteMember` | Reads synchronous `chat.conversation_members` (`D-49`). |
| **Messages & Browse** | `GET /conversations/:id/messages`, `POST /conversations/:id/messages`, `PATCH /conversations/:id/messages/:messageId`, `GET /conversations/:id/messages/search`, `GET /conversations/:id/media` | `getMessages`, `postMessages`, `patchMessage`, `getMessageSearch`, `getConversationMedia` | `POST` runs Tier 1 `findTier1Term` synchronously; `PATCH` serves both user self-retraction (`FR-5.6`) and moderation `X-Service-Token` retraction (`FR-7.2`). |
| **Media Signing** | `POST /conversations/:id/media/upload-url`, `GET /conversations/:id/media/view-url` | `postMediaUploadUrl`, `getMediaViewUrl` | `view-url` accepts `key` via query param (avoids `%2F` path decoding ambiguity) after checking `mediaBelongsToConversation`. |
| **Reactions & Read** | `PUT /conversations/:id/messages/:messageId/reactions`, `DELETE .../reactions`, `PUT /conversations/:id/read` | `putReaction`, `deleteReaction`, `putReadPosition` | Upserts 1 reaction code per `(message_id, user_id)`; moves read watermark monotonically forward. |
| **Sync & Presence** | `GET /sync`, `GET /presence/:userId` | `getSync`, `getPresence` | `GET /sync?since=<seq>` spans all active memberships; `GET /presence/:userId` checks 2-minute heartbeat recency (`FR-3.4`). |
| **Admin Moderation Log** | `GET /admin/moderation` | `getAdminModeration` | Exact route overriding `identity`'s `/admin/{proxy+}`; reads `chat.messages` where `retracted_by IS NULL` with reason. |
| **Chat AI** | `POST /ai/translate`, `POST /ai/summarize` | `postAiTranslate`, `postAiSummarize` | Exact routes overriding `ai`'s `/ai/{proxy+}` (`D-143`). |

### 2.2 WebSocket Connector (`ott-chat-ws-dev`) & Frame Contract

- **`$connect`:** Validates query JWT, calls `connections.register(userId, connectionId, now)` in DynamoDB.
- **`$disconnect`:** Calls `connections.forget(connectionId)` idempotently.
- **`$default` (`$request.body.action`):**
  - `heartbeat`: updates `lastHeartbeat` TTL in DynamoDB (`recordHeartbeat`).
  - `typing`: atomically checks/updates 3s window (`tryRecordTyping`), loads `listMembers`, queries `listConnectionIdsFor`, and posts ephemeral `TypingFrame` directly via `@connections` (`D-11`).
- **Frame Contract (`@chat/contract/api/socket.ts`):** `SocketFrame = MessageFrame | ReactionFrame | ReadFrame | PresenceFrame | TypingFrame` (`PresenceFrame` unused in favor of pull `GET /presence/:userId`).

### 2.3 Async Event Publishers & Consumers (`SNS → SQS`)

- **Outbound Published Events:** `MessageSent` (on commit), `ReactionAdded`, `ReactionRemoved`, and `ConversationChanged` (via `chat.outbox` trigger + `ott-chat-outbox-dev`). `event-enricher.ts` attaches API DTOs and `memberIds` so `realtime` and `notification` never need to query `chat.*` tables (`D-129`).
- **Inbound Consumed Events (`ott-events-dev-chat`):** `ProfileChanged`, `AdminChanged`, `BlockChanged` applied newest-wins by `occurredAt` (`profile_at`, `admin_at`, `source_at`).

---

## 3. Runtime Data & Control Flows

### Flow A: Group Membership Mutation + Transactional System Event (`D-121`, `D-130`)

```mermaid
sequenceDiagram
  autonumber
  participant C as Group Owner Client
  participant ChatL as ott-chat-dev (Lambda)
  participant Neon as Neon PG (ott-chat)
  participant OutboxCron as ott-chat-outbox-dev
  participant SNS as SNS (ott-events-dev-topic)

  C->>ChatL: POST /api/v1/conversations/:id/members (userId)
  ChatL->>ChatL: requireGroupOwner (synchronous check)
  ChatL->>Neon: BEGIN TX (TransactionRunner)
  Neon->>Neon: Trigger members_set_joined_at_seq captures last_message_seq
  Neon->>Neon: INSERT conversation_members + INSERT messages (kind='system', system_event)
  ChatL->>Neon: COMMIT
  ChatL->>SNS: Best-effort publish MessageSent (for system message)
  ChatL-->>C: 201 Created

  opt Conversation Metadata Changed (create/rename)
    Neon->>Neon: Trigger conversations_outbox -> INSERT chat.outbox
    OutboxCron->>SNS: Publish ConversationChangedEvent (analytics replica)
  end
```

### Flow B: Ephemeral WebSocket Typing Relay (`D-11`, 3-Second Rate Limit)

```mermaid
sequenceDiagram
  autonumber
  participant C1 as Sender Socket
  participant WSGW as API GW WebSocket
  participant WsL as ott-chat-ws-dev
  participant DDB as DynamoDB (ott-connections-dev)
  participant Neon as Neon PG (chat.conversation_members)
  participant C2 as Peer Sockets

  C1->>WSGW: {"action":"typing","conversationId":"..."}
  WSGW->>WsL: $default invocation (connectionId)
  WsL->>DDB: ownerOf(connectionId) & tryRecordTyping(connectionId, now, 3000ms)
  alt Outside 3s cooldown & member verified
    WsL->>Neon: memberships.listMembers(conversationId)
    WsL->>DDB: listConnectionIdsFor(peerIds)
    WsL->>WSGW: PostToConnection (TypingFrame, exclude sender)
    WSGW-->>C2: Push TypingFrame
  else Inside 3s cooldown
    WsL-->>WsL: Drop silently (protects API GW bill)
  end
```

### Flow C: Chat AI Translation & Conversation Summary (`D-143`)

```mermaid
sequenceDiagram
  autonumber
  participant C as Member Client
  participant ChatL as ott-chat-dev (Lambda)
  participant Neon as Neon PG (ott-chat)
  participant AiL as ott-ai-dev (Lambda via CloudFront)

  C->>ChatL: POST /api/v1/ai/summarize (conversationId, unread or count<=200)
  ChatL->>Neon: Verify live membership & joinedAtSeq boundary (403 if pre-join)
  ChatL->>Neon: listInRange (excludes deleted, retracted, non-text kinds)
  ChatL->>ChatL: Anonymize sender names -> Speaker 1, Speaker 2...
  ChatL->>AiL: POST /api/v1/ai/generate (X-Service-Token, anonymized text, idempotencyKey)
  AiL-->>ChatL: { text, cached, model } (or 429 RATE_LIMITED)
  ChatL-->>C: Summary response
```
