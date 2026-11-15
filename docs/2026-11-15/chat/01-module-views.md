# Chat Service · 01 · Module Views (Static Structure)

This view captures the static decomposition, dependency constraints and coupling metrics, Port-to-Adapter hierarchy, and Neon PostgreSQL + DynamoDB data structures of `services/chat` (`@chat/*`).

---

## 1. Decomposition View (`is-part-of`)

```mermaid
flowchart TD
  Svc["services/chat"]

  Svc --> Contract["contract/"]
  Svc --> Internal["internal/"]
  Svc --> Db["db/ (migrations/ & seed.sql)"]
  Svc --> Tests["tests/ (unit/ & integration/)"]

  Contract --> CApi["api/: admin, ai, avatar, conversation, conversation-browse, media, member, message, presence, socket, sync, system-event"]
  Contract --> CEv["events/: chat-event, conversation-changed, envelope, message-sent, reaction-added, reaction-removed, reaction-row"]

  Internal --> Dom["domain/ (17 files: conversation, message, membership, direct-key, media, system-event, ai-text, ...)"]
  Internal --> App["application/ (ports.ts + 33 use-case modules)"]
  Internal --> InAdapters["adapters/inbound/: http/ (routes + 11 handler modules + translate), ws/, sqs/"]
  Internal --> OutAdapters["adapters/outbound/: store/ (18 modules), connections/, events/, media/, ai/"]
  Internal --> Entry["entrypoints/: http/, ws/, sqs/, outbox/"]
```

### Complete Module Inventory (`services/chat/`)

| Layer | Files (`services/chat/...`) | Responsibility |
|---|---|---|
| **Contract** (`@chat/contract/*`) | `contract/api/{admin,ai,avatar,conversation-browse,conversation,media,member,message,presence,socket,sync,system-event}.ts`; `contract/events/{chat-event,conversation-changed,envelope,message-sent,reaction-added,reaction-removed,reaction-row}.ts` | Public REST DTOs, WebSocket `SocketFrame` union, and SNS domain events (`MessageSent`, `ReactionAdded`, `ReactionRemoved`, `ConversationChanged`). |
| **Domain** (`@chat/domain/*`) | `ai-text.ts`, `block.ts`, `conversation-kind.ts`, `conversation.ts`, `direct-key.ts`, `gallery-kind.ts`, `group-avatar-key.ts`, `group-avatar.ts`, `group-name.ts`, `media.ts`, `member-role.ts`, `membership.ts`, `message-kind.ts`, `message.ts`, `reaction-code.ts`, `search-query.ts`, `system-event.ts` | Deterministic value rules: direct conversation canonical keys, reaction code rules, group avatar/media validation, system event discriminants, speaker/language AI text formatting. |
| **Application** (`@chat/application/*`) | `ports.ts`, `open-direct-conversation.ts`, `create-group.ts`, `rename-group.ts`, `change-group-avatar.ts`, `request-group-avatar-upload.ts`, `resolve-group-avatar-key.ts`, `add-member.ts`, `remove-member.ts`, `leave-group.ts`, `transfer-ownership.ts`, `require-group-owner.ts`, `commit-group-change.ts`, `list-conversations.ts`, `list-members.ts`, `list-common-groups.ts`, `send-message.ts`, `publish-message-sent.ts`, `read-history.ts`, `head-seq.ts`, `retract-message.ts`, `set-reaction.ts`, `remove-reaction.ts`, `mark-delivered.ts`, `mark-read.ts`, `sync-since.ts`, `browse-conversation.ts`, `read-presence.ts`, `record-heartbeat.ts`, `relay-typing.ts`, `refuse-across-block.ts`, `record-directory-event.ts`, `translate-message.ts`, `summarize-conversation.ts` | 20 ports + all use cases covering messaging, group lifecycle, sync, media URL signing, presence, typing, directory sync, and chat AI orchestration. |
| **Inbound Adapters** | `http/{routes.ts,handlers.ts,types.ts}`, `http/handlers/{admin-moderation,ai,avatar,browse,media,not-implemented,presence,reactions,read-state,retraction,sync}.ts`, `http/translate/{conversations-query,dto,request}.ts`, `ws/{handlers,types}.ts`, `sqs/translate.ts` | HTTP routing (`chatApp`), WS `$connect`/`$disconnect`/`$default` dispatch, SQS directory snapshot translation. |
| **Outbound Adapters** | `store/` (`conversation-repository`, `membership-repository`, `message-repository`, `transaction-runner`, `reaction-repository`, `read-state-repository`, `sync-reader`, `conversation-browser`, `block-checker`, `common-groups-reader`, `moderation-log`, `directory-writer`, `event-enricher`, `is-admin`, `system-people`, `executor`, `rows`, `schema`), `connections/` (`connection-repository`, `connection-poster`, `errors`), `events/event-publisher.ts`, `media/` (`media-signer`, `content-disposition`), `ai/ai-http-client.ts`, `adapters/translate/message-dto.ts` | Concrete I/O adapters for Neon PG, DynamoDB, `@connections`, SNS, S3, CloudFront signing keys, and `services/ai`. |
| **Entrypoints** | `entrypoints/http/{lambda,main}.ts`, `entrypoints/ws/{lambda,main}.ts`, `entrypoints/sqs/{lambda,main}.ts`, `entrypoints/outbox/lambda.ts` | 4 AWS Lambda handlers and local Express/WS runners. |
| **Database** | `db/migrations/{20261029000000_chat_baseline,20261029100100_chat_outbox,20261029120100_chat_directory}.sql`, `db/seed.sql` | Neon PG `chat.*` tables, sequences, GIN search index, triggers, and replicated `users`/`blocks`. |

---

## 2. Layered & Dependency View (`depends-on` & Constraints)

```mermaid
flowchart LR
  Entry["entrypoints/{http,ws,sqs,outbox}"]
  In["adapters/inbound/{http,ws,sqs}"]
  Out["adapters/outbound/{store,connections,events,media,ai}"]
  Plat["@ott/platform"]
  ModContract["@moderation/contract/policy"]
  IdContract["@identity/contract/events"]
  App["internal/application"]
  Dom["internal/domain"]
  Kern["@ott/kernel"]

  Entry --> In
  Entry --> Out
  Entry --> App
  Entry --> Plat
  Entry -. "injects Tier 1 findTier1Term" .-> ModContract
  In --> App
  In --> Plat
  Out --> App
  Out --> Dom
  Out --> Plat
  App --> Dom
  App --> Kern
  App --> IdContract
  Dom --> Kern
```

- **Static Rules:** `.dependency-cruiser.cjs` forbids `../..`, cycles, sibling adapter imports, `application` → `adapters`, `application` → `@ott/platform`, and `@aws-sdk` outside `adapters/outbound/` & `entrypoints/`. Crucially, `chat` never imports `services/moderation/internal/*` or `services/ai/internal/*`: Tier 1 moderation is injected at `entrypoints/http/lambda.ts` via `@moderation/contract/policy.js`, and AI text calls traverse `AiTextPort` → `ai-http-client.ts`.
- **Recorded Instability Metrics (`docs/reference/architecture-audit-2026-10.md`):**
  - 99 modules in `services/chat/internal`
  - `services/chat/internal/domain`: **`I = 11%`**
  - `services/chat/internal/application`: **`I = 69%`** (`Ce = 108`)
  - `services/chat/internal/adapters`: **`I = 89%`** (`Ce = 198`)
  - `services/chat/internal/entrypoints`: **`I = 100%`**

---

## 3. Generalization View (`is-a` — 20 Ports & Concrete Adapters)

```mermaid
classDiagram
  class TransactionRunner {
    <<interface>>
    +run(work)
  }
  class ContentPolicy {
    <<interface>>
    +check(text)
  }
  class AiTextPort {
    <<interface>>
    +generate(feature, prompt, userId, idempotencyKey, opts)
  }
  class MediaUrlSigner {
    <<interface>>
    +uploadUrl(callerId, contentType, maxBytes, filename)
    +viewUrl(key)
    +verify(callerId, key)
  }
  class EventPublisher {
    <<interface>>
    +publish(event)
  }
  class ConnectionRepository {
    <<interface>>
    +register(userId, connectionId, now)
    +forget(connectionId)
    +recordHeartbeat(connectionId, now)
    +lastHeartbeatFor(userId)
    +listConnectionIdsFor(userIds)
    +ownerOf(connectionId)
    +tryRecordTyping(connectionId, now, minIntervalMs)
  }

  TransactionRunner <|.. PgTransactionRunner : "outbound/store/transaction-runner.ts"
  ContentPolicy <|.. Tier1PolicyAdapter : "entrypoints/http -> @moderation/contract/policy"
  AiTextPort <|.. AiHttpClient : "outbound/ai/ai-http-client.ts"
  MediaUrlSigner <|.. S3CloudFrontMediaSigner : "outbound/media/media-signer.ts"
  EventPublisher <|.. SnsEventPublisher : "outbound/events/event-publisher.ts"
  ConnectionRepository <|.. DynamoConnectionRepo : "outbound/connections/connection-repository.ts"
```

### Full Port-to-Adapter Table (`services/chat/internal/application/ports.ts`)

| Port / Type | Adapter Module | Target System |
|---|---|---|
| `ConversationRepository`, `MembershipRepository`, `MessageRepository`, `TransactionRunner`, `ReactionRepository`, `ReadStateRepository`, `SyncReader`, `ConversationBrowser`, `BlockChecker`, `CommonGroupsReader`, `ModerationLog`, `DirectoryWriter`, `EventEnricher` | `outbound/store/{conversation-repository,membership-repository,message-repository,transaction-runner,reaction-repository,read-state-repository,sync-reader,conversation-browser,block-checker,common-groups-reader,moderation-log,directory-writer,event-enricher}.ts` | Neon PostgreSQL (`ott-chat-dev`) |
| `ConnectionRepository`, `ConnectionPoster` | `outbound/connections/{connection-repository,connection-poster}.ts` | DynamoDB `ott-connections-dev` & API GW `@connections` |
| `EventPublisher` | `outbound/events/event-publisher.ts` | SNS `ott-events-dev-topic` |
| `MediaUrlSigner` | `outbound/media/media-signer.ts` | S3 (`createPresignedPost`, `HeadObject`) + CloudFront Key Group RSA signer |
| `AvatarStorage` | `@ott/platform/storage` (`createPublicObjectStoreFromConfig`) | S3 (`avatars/conversations/*`) |
| `ContentPolicy` | Wired in `entrypoints/http/lambda.ts` (`@moderation/contract/policy.js`) | In-process Tier 1 word check (`findTier1Term`) |
| `AiTextPort` | `outbound/ai/ai-http-client.ts` (`createAiHttpClient`) | HTTP POST `/api/v1/ai/generate` on `services/ai` |

---

## 4. Global Data Structures & Schema Ownership (`chat` on Neon + DynamoDB)

```mermaid
erDiagram
  CHAT_CONVERSATIONS {
    uuid id PK
    text kind
    text direct_key UK
    uuid owner_id
    bigint last_message_seq
    timestamptz deleted_at
  }
  CHAT_CONVERSATION_MEMBERS {
    uuid conversation_id PK
    uuid user_id PK
    text role
    bigint joined_at_seq
    bigint last_delivered_seq
    bigint last_read_seq
    timestamptz deleted_at
  }
  CHAT_MESSAGES {
    uuid id PK
    uuid conversation_id
    uuid sender_id
    text kind
    text body
    text media_key
    jsonb media_meta
    bigint seq UK
    uuid client_msg_id
    bigint changed_seq
    jsonb system_event
    timestamptz retracted_at
    timestamptz deleted_at
  }
  CHAT_REACTIONS {
    uuid message_id PK
    uuid user_id PK
    text reaction
    timestamptz updated_at
  }
  CHAT_OUTBOX {
    uuid event_id PK
    text type
    jsonb payload
    timestamptz occurred_at
    timestamptz published_at
  }
  CHAT_USERS {
    uuid id PK
    text display_name
    text avatar_url
    boolean is_admin
    timestamptz profile_at
    timestamptz admin_at
  }
  CHAT_BLOCKS {
    uuid blocker_id PK
    uuid blocked_id PK
    timestamptz deleted_at
    timestamptz source_at
  }
  DDB_CONNECTIONS {
    string connectionId PK
    string userId GSI
    number lastTypingAt
    number lastHeartbeatAt
    number expiresAt TTL
  }

  CHAT_CONVERSATIONS ||..o{ CHAT_CONVERSATION_MEMBERS : "owns"
  CHAT_CONVERSATIONS ||..o{ CHAT_MESSAGES : "assigns seq"
  CHAT_CONVERSATIONS ||..o{ CHAT_OUTBOX : "conversations_outbox trigger"
  CHAT_MESSAGES ||..o{ CHAT_REACTIONS : "reacts to"
  CHAT_USERS ||..o{ CHAT_CONVERSATION_MEMBERS : "local identity replica"
  CHAT_USERS ||..o{ DDB_CONNECTIONS : "online devices"
```

### Key Schema Details, Triggers, and Nuances

- **Sequence & Retry Mechanics:** `chat.messages.seq` is `GENERATED ALWAYS AS IDENTITY` (`UNIQUE`). `messages_client_id_unique` enforces `UNIQUE (conversation_id, client_msg_id)` (`D-08`).
- **Triggers Maintaining Ordering & Summaries:**
  - `members_set_joined_at_seq` (`BEFORE INSERT` on `chat.conversation_members`): captures `conversations.last_message_seq` when `joined_at_seq = 0`. Note that `last_message_seq` is the active summary column retained for this trigger while sibling columns (`last_message_preview`, `last_message_at`) are stale historical summary columns bypassed by per-caller queries (`listForUser`).
  - `messages_touch_summary` (`AFTER INSERT` on `chat.messages`): updates `chat.conversations.last_message_seq`.
  - `messages_bump_changed_seq` (`BEFORE UPDATE` on `chat.messages`) & `reactions_bump_message_changed_seq` (`AFTER INSERT/UPDATE/DELETE` on `chat.reactions`): advance `changed_seq` from `chat.messages_seq_seq` so `GET /v1/sync` detects retractions and reaction edits cleanly.
  - `conversations_outbox` (`AFTER INSERT/UPDATE` on `chat.conversations`): emits `ConversationChanged` to `chat.outbox` (`D-130`).
- **Full-Text Search Index:** `messages_body_search_idx` uses GIN over `to_tsvector('simple', chat.unaccent_immutable(COALESCE(body, '')))` (`D-123`) alongside `messages_sync_key_idx` on `GREATEST(seq, COALESCE(changed_seq, 0))`.
- **Intentional Replica Nuances (`D-129`):** `chat.users` omits `deleted_at` so deleted users retain display names on historical messages; `chat.blocks` enforces mutual blocks on 1-to-1 sends (~1m lag behind `identity.outbox`).
