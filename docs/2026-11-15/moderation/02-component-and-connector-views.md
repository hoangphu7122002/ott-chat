# Moderation Service · 02 · Component-and-Connector Views (Runtime)

This view details the active runtime execution of `ott-events-dev-moderation`, its SNS/SQS subscription, its `X-Service-Token` HTTP connector to `chat`, and the two-tier moderation flows.

---

## 1. Runtime Topology & Active Components

```mermaid
flowchart LR
  subgraph Inline["Inline Tier 1 (Inside Chat Lambda)"]
    ChatHttp["ott-chat-dev"] -->|In-process call| T1["findTier1Term (contract/policy.ts)"]
  end

  subgraph Async["Async Tier 2 (Moderation Lambda)"]
    SNS["SNS ott-events-dev-topic"] -->|MessageSent (non-system)| SQS["SQS ott-events-dev-moderation"]
    SQS -->|Failure x3| DLQ["SQS DLQ + CW Alarm"]
    SQS --> ModL["ott-events-dev-moderation"]
    ModL -->|hasProcessed / markProcessed| Supa["Supabase PG (public.processed_events)"]
    ModL -->|PATCH /api/v1/conversations/:id/messages/:messageId + X-Service-Token| CF["CloudFront -> ott-chat-dev"]
  end
```

---

## 2. Connector Catalog & Contracts

### 2.1 Synchronous In-Process Connector (`contract/policy.ts`)
- **Caller:** `services/chat` `sendMessage` use case via `ContentPolicy` port (`D-116`).
- **Contract:** Deterministic synchronous string scan over `TIER_1_BANNED_TERMS`; never performs network/DB I/O and never fails.

### 2.2 Inbound SQS Connector (`ott-events-dev-moderation`)
- **Queue:** `ott-events-dev-moderation` subscribed to `ott-events-dev-topic` (`raw_message_delivery = true`).
- **Filter Rule:** Skips `system` messages (`kind === 'system'`) and scans `MessageSentEvent` bodies with both `findTier1Term` (safety net for pre-policy messages, DLQ replays, or unconfigured envs) and `findTier2Term`.
- **Reliability:** Reports SQS `batchItemFailures`; 3 consecutive batch failures move the message to DLQ (`D-57`).

### 2.3 Outbound HTTP Retraction Connector (`createHttpRetractionClient`)
- **Target:** `PATCH <CHAT_API_BASE_URL>/api/v1/conversations/:id/messages/:messageId` (routed via CloudFront to `ott-chat-dev`).
- **Auth (`D-115`):** Sends shared `X-Service-Token` header read from SSM; `chat` recognizes moderation's service authority without requiring a synthetic user account in `auth.users`.
- **Idempotency:** Retracting an already-retracted message returns success in `chat` while keeping the original retraction reason intact, making "act, then mark" safe under duplicate SQS deliveries.

---

## 3. Runtime Data & Control Flows

### Flow A: Tier 1 Synchronous Rejection vs. Tier 2 Async "Act, Then Mark" Retraction

```mermaid
sequenceDiagram
  autonumber
  participant Sender as Sender Client
  participant ChatL as ott-chat-dev (Lambda)
  participant SNS as SNS / SQS moderation
  participant ModL as ott-events-dev-moderation
  participant Supa as Supabase PG (public.processed_events)

  alt Text contains Tier 1 term ('idiot', 'scam', 'stupid')
    Sender->>ChatL: POST /api/v1/conversations/:id/messages
    ChatL->>ChatL: ContentPolicy.check() -> matched term
    ChatL-->>Sender: 400 / Rejected before Neon INSERT
  else Passes Tier 1, contains Tier 2 term ('fraud', 'rubbish')
    Sender->>ChatL: POST /api/v1/conversations/:id/messages
    ChatL->>SNS: Publish MessageSent (after Neon commit)
    ChatL-->>Sender: 201 Created

    SNS->>ModL: Deliver MessageSentEvent
    ModL->>Supa: hasProcessed(eventId, handler) -> false
    ModL->>ModL: findTier1Term || findTier2Term -> matched term
    ModL->>ChatL: PATCH /conversations/:id/messages/:messageId (X-Service-Token, reason)
    ChatL-->>ModL: 200 OK (sets retracted_at, bumps changed_seq)
    ModL->>Supa: markProcessed(eventId, handler) ("act, then mark")
    Note over Sender,ChatL: Clients reconcile retraction on GET /api/v1/sync
  end
```
