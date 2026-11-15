# Identity Service · 02 · Component-and-Connector Views (Runtime)

This view captures the active runtime components of `services/identity`, its HTTP and SNS/Outbox connectors, and key request/synchronization flows.

---

## 1. Runtime Topology & Active Components

```mermaid
flowchart LR
  Clients["Web / Admin / Apple / Android Clients"] -->|Sign-in only| GoTrue["Supabase Auth (auth.users)"]
  Clients -->|HTTPS /api/v1/*| CF["CloudFront + HTTP API GW"]
  CF -->|"GET/PATCH/POST /me*, /users*, /contacts*, /friend-requests*, /friends*, /blocks*, /admin/{me,users*}"| LId["ott-identity-dev (Lambda)"]

  LId -->|SQL TLS| SupaPG["Supabase PG (identity.*, auth.users)"]
  LId -->|Presign / HeadObject| S3["S3 (ott-media-dev: avatars/users/*)"]
  Clients -->|Presigned POST| S3

  SupaPG -->|Triggers insert| OutboxTbl["identity.outbox"]
  Cron["ott-identity-outbox-dev (1m Cron Lambda)"] -->|Poll unpublished| OutboxTbl
  Cron -->|Publish ProfileChanged, AdminChanged, BlockChanged| SNS["SNS ott-events-dev-topic"]
  SNS -->|Fan-out| ChatAn["SQS chat & analytics consumers"]
```

| Runtime Component | Protocol / Trigger | State / Downstream Peers |
|---|---|---|
| **`ott-identity-dev`** | API Gateway v2 HTTP (`/api/v1/*`, JWT verified by `@platform/http`) | Reads/writes Supabase PG (`identity.*`, `auth.users.banned_until` for lock/unlock); interacts with S3 for user avatar uploads. |
| **`ott-identity-outbox-dev`** | EventBridge schedule (`rate(1 minute)`) | Polls `identity.outbox WHERE published_at IS NULL`, publishes `ProfileChanged`, `AdminChanged`, `BlockChanged` to SNS `ott-events-dev-topic`, and stamps `published_at`. |

---

## 2. Connector Catalog & Contracts

### 2.1 Inbound HTTP Route Surface (`basePath: '/api/v1'`)

Declared in [`routes.ts`](../../../services/identity/internal/adapters/inbound/http/routes.ts) and verified at cold start by `assertRoutesAreUnambiguous` + `requireUuidParams`:

| Capability Group | Method & Path | Handler | Access & Key Contract |
|---|---|---|---|
| **Self Profile & Avatar** | `GET /me`, `PATCH /me` | `getMe`, `patchMe` | Authenticated JWT caller; validates trimmed display name (1–50 chars). |
| | `POST /me/avatar/upload-url` | `postMeAvatarUploadUrl` | Returns S3 presigned POST (`avatars/users/<userId>/<uuid>.{webp,jpg,png}`), then `PATCH /me` validates via `head()` (`D-53`, `D-122`). |
| **Directory & Contacts** | `GET /users`, `GET /users/:id` | `getUsers`, `getUser` | Accent/case-insensitive search (`lower(display_name)`, `lower(email)`) and peer lookup. |
| | `GET /contacts`, `POST /contacts`, `DELETE /contacts/:id` | `getContacts`, `postContacts`, `deleteContact` | Compatibility `/contacts` routes returning mutual friends (`D-120`). |
| **Friend Requests** | `POST /friend-requests`, `GET /friend-requests` | `postFriendRequest`, `getFriendRequests` | `incoming`/`outgoing` filter; sending when peer already asked auto-accepts; blocked pairs return `403`. |
| | `POST /friend-requests/:id/{accept,decline,cancel}` | `postAcceptFriendRequest`, `postDeclineFriendRequest`, `postCancelFriendRequest` | Atomic single transition from `pending`; self-requests rejected. |
| | `DELETE /friends/:userId` | `deleteFriend` | Mutual unfriend (`endBetween`). |
| **Blocks** | `GET /blocks`, `PUT /blocks/:userId`, `DELETE /blocks/:userId` | `getBlocks`, `putBlock`, `deleteBlock` | Blocking clears any mutual friendship/pending request in the same workflow (`D-120`). |
| **Admin Accounts** | `GET /admin/me`, `GET /admin/users` | `getAdminMe`, `getAdminUsers` | Verifies caller exists in live `identity.admins`; lists keyset-paged accounts (`q`, `limit`, `cursor`). |
| | `POST /admin/users/:userId/{lock,unlock}` | `postAdminLock`, `postAdminUnlock` | Transactionally updates `auth.users.banned_until` and records row in `identity.admin_audit` (`D-126`). |

### 2.2 Outbound Event Bus Contracts (`identity.outbox` → SNS)

| Event Type | Contract File | Trigger Source | Consuming Queues |
|---|---|---|---|
| `ProfileChanged` | `@identity/contract/events/profile-changed.ts` | `profiles_outbox` trigger on `identity.profiles` | `chat`, `analytics` |
| `AdminChanged` | `@identity/contract/events/admin-changed.ts` | `admins_outbox` trigger on `identity.admins` | `chat`, `analytics` |
| `BlockChanged` | `@identity/contract/events/block-changed.ts` | `blocks_outbox` trigger on `identity.blocks` | `chat` |

---

## 3. Runtime Data & Control Flows

### Flow A: Account Signup & Transactional Outbox Sync (`D-36`, `D-130`)

```mermaid
sequenceDiagram
  autonumber
  participant C as Client App
  participant Auth as Supabase Auth (GoTrue)
  participant Supa as Supabase PG (auth & identity)
  participant Cron as ott-identity-outbox-dev
  participant SNS as SNS (ott-events-dev-topic)

  C->>Auth: Sign up (email, password, display_name)
  Auth->>Supa: INSERT auth.users
  Supa->>Supa: Trigger on_auth_user_created -> INSERT identity.profiles
  Supa->>Supa: Trigger profiles_outbox -> INSERT identity.outbox (published_at=NULL)
  Auth-->>C: Session JWT

  loop Every 1 minute (EventBridge)
    Cron->>Supa: SELECT unpublished rows FROM identity.outbox ORDER BY occurred_at
    Cron->>SNS: Publish ProfileChangedEvent
    Cron->>Supa: UPDATE identity.outbox SET published_at = NOW()
  end
```

### Flow B: Mutual Block Enforcement & Cross-DB Propagation (`D-120`)

```mermaid
sequenceDiagram
  autonumber
  participant C as Client App
  participant IdL as ott-identity-dev
  participant Supa as Supabase PG (identity.*)
  participant Cron as ott-identity-outbox-dev
  participant SNS as SNS -> SQS chat

  C->>IdL: PUT /api/v1/blocks/:userId (JWT)
  IdL->>Supa: End live friend_request between caller and :userId
  IdL->>Supa: Upsert identity.blocks (deleted_at = NULL)
  Supa->>Supa: Trigger blocks_outbox -> INSERT BlockChanged into identity.outbox
  IdL-->>C: 204 No Content

  Cron->>Supa: Poll unpublished BlockChanged row
  Cron->>SNS: Publish BlockChangedEvent
  SNS-->>ChatSqs: Replicate into Neon chat.blocks (~1m lag)
```
