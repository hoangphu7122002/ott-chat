# Realtime Service · 02 · Component-and-Connector Views (Runtime)

This view details the runtime execution of `ott-events-dev-realtime`, its SQS/DynamoDB/`@connections` connectors, consumed event shapes, and WebSocket push flows.

---

## 1. Runtime Topology & Active Components

```mermaid
flowchart LR
  SNS["SNS ott-events-dev-topic (raw delivery)"] -->|MessageSent, ReactionAdded, ReactionRemoved| SQS["SQS ott-events-dev-realtime"]
  SQS -->|Exhausted 3 retries| DLQ["SQS DLQ + CW Alarm"]
  SQS -->|Batch trigger| Lambda["ott-events-dev-realtime (Lambda)"]

  Lambda -->|Claim eventId, 'realtime'| Supa["Supabase PG (public.processed_events)"]
  Lambda -->|Query userId-index / Delete stale| DDB["DynamoDB (ott-connections-dev)"]
  Lambda -->|PostToConnection MessageFrame / ReactionFrame| WSGW["API GW WebSocket @connections"]
  WSGW -->|WSS Push| Devices["Recipient Open Sockets"]
```

---

## 2. Connector Catalog & Contracts

### 2.1 Inbound SQS Connector
- **Queue:** `ott-events-dev-realtime` subscribed to SNS `ott-events-dev-topic` (`raw_message_delivery = true`).
- **Accepted Domain Events (`translate.ts`):**
  - `MessageSentEvent` → `handleMessageSent` → `announceMessage` → posts `MessageFrame`
  - `ReactionAddedEvent` / `ReactionRemovedEvent` → `handleReactionChanged` → `announceReaction` → posts `ReactionFrame`
- **Batch Error Handling:** Returns SQS `batchItemFailures` per record so healthy records in a batch are not retried when one record hits a transient downstream fault.

### 2.2 Outbound Push & Store Connectors
- **`ConnectionPoster` (`ApiGatewayManagementApiClient`):** Sends JSON-serialized `SocketFrame` (`MessageFrame` or `ReactionFrame` defined in `services/chat/contract/api/socket.ts`) to `connectionId`.
- **`ConnectionRepository` (`DynamoDBDocumentClient`):** Batches user lookups over `userId-index` and deletes vanished sockets (`410 Gone`) via idempotent `forget(connectionId)`.
- **`EventStore` (Supabase PG):** Claims `(eventId, 'realtime')` in `public.processed_events`.

---

## 3. Runtime Data & Control Flows

### Flow A: `MessageSent` Multi-Device WebSocket Fan-Out with `410 Gone` Self-Healing

```mermaid
sequenceDiagram
  autonumber
  participant SQS as SQS (ott-events-dev-realtime)
  participant Real as ott-events-dev-realtime
  participant Supa as Supabase PG (public.processed_events)
  participant DDB as DynamoDB (ott-connections-dev)
  participant WS as API GW @connections
  participant Dev as Recipient Devices

  SQS->>Real: Deliver batch (MessageSentEvent with memberIds & dto)
  Real->>Supa: INSERT (eventId, 'realtime') ON CONFLICT DO NOTHING
  alt Claimed (first time)
    Real->>DDB: Query GSI userId-index for memberIds
    DDB-->>Real: Active Connection[] across phones/desktops
    loop For each connectionId
      Real->>WS: PostToConnection (MessageFrame)
      alt Socket Open (200 OK)
        WS-->>Dev: Deliver MessageFrame over WSS
      else Socket Vanished (410 Gone)
        WS-->>Real: 410 Gone
        Real->>DDB: DeleteItem(connectionId) via connections.forget()
      end
    end
  else Duplicate Delivery
    Supa-->>Real: 'duplicate' -> Skip cleanly
  end
  Real-->>SQS: Commit / batchItemFailures (if any)
```

### Flow B: `ReactionAdded` / `ReactionRemoved` Live UI Update

```mermaid
sequenceDiagram
  autonumber
  participant SQS as SQS (ott-events-dev-realtime)
  participant Real as ott-events-dev-realtime
  participant Supa as Supabase PG (public.processed_events)
  participant DDB as DynamoDB (ott-connections-dev)
  participant WS as API GW @connections

  SQS->>Real: Deliver ReactionAddedEvent / ReactionRemovedEvent
  Real->>Supa: Claim (eventId, 'realtime')
  Real->>DDB: listForUsers(memberIds)
  Real->>Real: Group reactions payload into ReactionFrame
  Real->>WS: PostToConnection (ReactionFrame to all open sockets)
```
