# Notification Service · 02 · Component-and-Connector Views (Runtime)

This view describes the runtime SQS worker `ott-events-dev-notification`, its event/database connectors, and the concurrent-safe coalescing flow.

---

## 1. Runtime Topology & Active Components

```mermaid
flowchart LR
  SNS["SNS ott-events-dev-topic"] -->|MessageSent, ReactionAdded| SQS["SQS ott-events-dev-notification"]
  SQS -->|Exhausted 3 retries| DLQ["SQS DLQ + CW Alarm"]
  SQS -->|Batch trigger| Lambda["ott-events-dev-notification (Lambda)"]
  Lambda -->|Claim (event_id, 'notification')| Proc["Supabase PG public.processed_events"]
  Lambda -->|Advisory Lock + Insert/Coalesce| Notif["Supabase PG notification.notifications"]
```

---

## 2. Connector Catalog & Contracts

### 2.1 Inbound SQS Connector
- **Queue:** `ott-events-dev-notification` subscribed to `ott-events-dev-topic` (`raw_message_delivery = true`).
- **Consumed Events:**
  - `MessageSentEvent`: creates one `'message'` notification per active recipient (skipping the sender).
  - `ReactionAddedEvent`: upserts a `'reaction'` notification for the message author (skipping self-reactions), coalescing bursts within `COALESCE_WINDOW_MS`.
- **Reliability:** Reports partial `batchItemFailures`; duplicate deliveries hit `public.processed_events` (`HANDLER_NAME = 'notification'`).

### 2.2 Outbound PostgreSQL Connector
- **Atomic Reaction Merge (`upsertReactionNotification`):** Because SQS may invoke two Lambdas concurrently for rapid reactions on the same message, the adapter acquires a transaction-scoped advisory lock on `(recipientId, messageId)`, queries any live row matching `notifications_reaction_open_unique`, checks `withinCoalesceWindow(lastUpdatedAt, now, windowMs)`, and either increments `coalesce_count` in place or starts a new reaction notification row (`ports.ts`).

---

## 3. Runtime Data & Control Flows

### Flow A: `MessageSent` Notification Creation

```mermaid
sequenceDiagram
  autonumber
  participant SQS as SQS (ott-events-dev-notification)
  participant Notif as ott-events-dev-notification
  participant Supa as Supabase PG (public + notification)

  SQS->>Notif: Deliver MessageSentEvent
  Notif->>Supa: INSERT INTO public.processed_events (eventId, 'notification')
  alt Claimed
    Notif->>Notif: Filter recipients = memberIds excluding senderId
    Notif->>Supa: Batch INSERT notification.notifications (type='message')
  else Duplicate
    Supa-->>Notif: 'duplicate' -> Skip
  end
  Notif-->>SQS: Ack / batchItemFailures
```

### Flow B: `ReactionAdded` Concurrent Coalescing (`FR-8.2`)

```mermaid
sequenceDiagram
  autonumber
  participant SQS as SQS (ott-events-dev-notification)
  participant Notif as ott-events-dev-notification
  participant Supa as Supabase PG (notification.notifications)

  SQS->>Notif: Deliver ReactionAddedEvent (reactor != author)
  Notif->>Supa: Claim (eventId, 'notification')
  Notif->>Supa: BEGIN TX + pg_advisory_xact_lock(recipientId, messageId)
  Notif->>Supa: SELECT open reaction row (deleted_at IS NULL, type='reaction')
  alt Open row exists & withinCoalesceWindow(updated_at, now, 5m)
    Notif->>Supa: UPDATE coalesce_count = coalesce_count + 1, reaction, actor_id, updated_at
  else Outside window or none open
    Notif->>Supa: Insert / replace reaction notification row (coalesce_count = 1)
  end
  Notif->>Supa: COMMIT TX
```
