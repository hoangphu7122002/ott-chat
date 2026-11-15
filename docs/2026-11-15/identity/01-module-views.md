# Identity Service · 01 · Module Views (Static Structure)

This view details the static source decomposition, dependency constraints, Port-to-Adapter generalizations, and PostgreSQL schema owned by `services/identity` (`@identity/*`).

---

## 1. Decomposition View (`is-part-of`)

```mermaid
flowchart TD
  Svc["services/identity"]

  Svc --> Contract["contract/ (Public API & Events)"]
  Svc --> Internal["internal/ (Private Clean Core & Adapters)"]
  Svc --> Db["db/ (migrations/ & seed.sql)"]
  Svc --> Tests["tests/ (unit/ & integration/)"]

  Contract --> CApi["api/: admin, contact, people, profile, user-search"]
  Contract --> CEv["events/: identity-event, profile-changed, admin-changed, block-changed"]

  Internal --> Domain["domain/: profile, display-name, email, password, avatar-url, profile-avatar-key, friend-request, block, admin-account, admin-audit"]
  Internal --> App["application/: ports.ts + 16 use-case modules"]
  Internal --> Adapters["adapters/"]
  Internal --> Entry["entrypoints/: http/lambda.ts, http/main.ts, outbox/lambda.ts"]

  Adapters --> InHttp["inbound/http/: routes.ts, handlers.ts, handlers/{admin,admin-users,avatar,people}, translate/{dto,request}"]
  Adapters --> OutStore["outbound/store/: profile, friend-request, block, admin-directory, admin-account repositories + rows + schema"]
```

### Complete Module Inventory (`services/identity/`)

| Layer | Files (`services/identity/...`) | Responsibility |
|---|---|---|
| **Contract** (`@identity/contract/*`) | `contract/api/{admin,contact,people,profile,user-search}.ts`; `contract/events/{identity-event,profile-changed,admin-changed,block-changed}.ts` | Public REST DTOs and SNS event contracts (`ProfileChangedEvent`, `AdminChangedEvent`, `BlockChangedEvent`). |
| **Domain** (`@identity/domain/*`) | `profile.ts`, `display-name.ts`, `email.ts`, `password.ts`, `avatar-url.ts`, `profile-avatar-key.ts`, `friend-request.ts`, `block.ts`, `admin-account.ts`, `admin-audit.ts` | Pure entity invariants, string trimming/validation, avatar S3 key formatting, friend-request transition logic (`pending` → `accepted`/`declined`/`cancelled`). |
| **Application** (`@identity/application/*`) | `ports.ts`, `get-profile.ts`, `get-user-profile.ts`, `update-profile.ts`, `search-users.ts`, `list-contacts.ts`, `send-friend-request.ts`, `respond-to-friend-request.ts`, `view-friend-request.ts`, `list-friend-requests.ts`, `remove-friend.ts`, `block-user.ts`, `unblock-user.ts`, `list-blocks.ts`, `request-profile-avatar-upload.ts`, `resolve-profile-avatar-key.ts`, `admin-accounts.ts` | Port definitions and business orchestration without Postgres, HTTP, or AWS knowledge. |
| **Inbound Adapters** | `adapters/inbound/http/routes.ts` (`identityApp`), `handlers.ts`, `types.ts`, `handlers/{admin,admin-users,avatar,people}.ts`, `translate/{dto,request}.ts` | HTTP routing (`basePath: '/api/v1'`), UUID param validation, request parsing, DTO response mapping. |
| **Outbound Adapters** | `adapters/outbound/store/{profile-repository,friend-request-repository,block-repository,admin-directory,admin-account-repository,rows,schema}.ts` + `@platform/storage` (`createPublicObjectStoreFromConfig`) | SQL persistence against Supabase `identity.*` & `auth.users`, and S3 presigned/head/public URL operations for user avatars. |
| **Entrypoints** | `entrypoints/http/lambda.ts`, `entrypoints/http/main.ts`, `entrypoints/outbox/lambda.ts` | Composition roots wiring module-level PG pool (`max: 1`), JWKS verifier, S3 store, and outbox SNS publisher. |
| **Database** | `db/migrations/20261029130100_identity_baseline.sql`, `db/migrations/20261030170000_identity_oauth_profile_trigger.sql`, `db/seed.sql` | Baseline schema, triggers (`handle_new_user`, outbox triggers), indexes, and OAuth profile trigger updates. |

---

## 2. Layered & Dependency View (`depends-on` & Constraints)

```mermaid
flowchart LR
  Entry["entrypoints/{http,outbox}"]
  Inbound["adapters/inbound/http"]
  Outbound["adapters/outbound/store"]
  Plat["@ott/platform/{http,postgres,storage,logger,config}"]
  App["internal/application"]
  Dom["internal/domain"]
  Kern["@ott/kernel"]
  Cont["identity/contract"]

  Entry --> Inbound
  Entry --> Outbound
  Entry --> App
  Entry --> Plat
  Inbound --> App
  Inbound --> Plat
  Inbound --> Cont
  Outbound --> App
  Outbound --> Dom
  Outbound --> Plat
  App --> Dom
  App --> Kern
  App --> Cont
  Dom --> Kern
```

- **Enforced Constraints (`.dependency-cruiser.cjs`):** Zero cycles (`no-circular`), no `../..` imports (must use `@identity/*`, `@kernel/*`, `@platform/*`), `domain` touches `@ott/kernel` + stdlib only, `application` never touches `adapters` or `@platform/*`, `adapters/inbound/http` and `adapters/outbound/store` never cross-import, and no external service imports `@identity/internal/*`.
- **Recorded Instability Metrics (`docs/reference/architecture-audit-2026-10.md`):**
  - `services/identity/internal/domain`: **`I = 14%`**
  - `services/identity/internal/application`: **`I = 63%`**
  - `services/identity/internal/adapters`: **`I = 92%`**
  - `services/identity/internal/entrypoints`: **`I = 100%`**

---

## 3. Generalization View (`is-a` — Ports & Adapters)

```mermaid
classDiagram
  class ProfileRepository {
    <<interface>>
    +findById(id)
    +findByEmailOrName(query, limit)
    +findByIds(ids)
    +updateDisplayName(id, name)
    +updateAvatar(id, avatar)
  }
  class FriendRequestRepository {
    <<interface>>
    +findById(id)
    +findLiveBetween(a, b)
    +create(id, fromUserId, toUserId, now)
    +respond(id, status, now)
    +endBetween(a, b, now)
    +listPending(userId, direction)
    +listFriends(userId)
  }
  class BlockRepository {
    <<interface>>
    +block(blockerId, blockedId, now)
    +unblock(blockerId, blockedId, now)
    +has(blockerId, blockedId)
    +existsBetween(a, b)
    +list(blockerId)
  }
  class AdminAccountRepository {
    <<interface>>
    +list(q, limit, cursor)
    +find(userId)
    +lock(actorId, targetId, reason)
    +unlock(actorId, targetId)
  }
  class AvatarStorage {
    <<interface>>
    +presignUpload(key, contentType, maxBytes, expiresSeconds)
    +head(key)
    +publicUrl(key)
  }

  ProfileRepository <|.. PgProfileRepository : "adapters/outbound/store/profile-repository.ts"
  FriendRequestRepository <|.. PgFriendRequestRepository : "adapters/outbound/store/friend-request-repository.ts"
  BlockRepository <|.. PgBlockRepository : "adapters/outbound/store/block-repository.ts"
  AdminAccountRepository <|.. PgAdminAccountRepository : "adapters/outbound/store/admin-account-repository.ts"
  AvatarStorage <|.. PublicObjectStore : "@ott/platform/storage createPublicObjectStoreFromConfig"
```

Plus `AdminDirectory` (`isAdmin(userId)`) implemented by [`admin-directory.ts`](../../../services/identity/internal/adapters/outbound/store/admin-directory.ts).

---

## 4. Global Data Structures & Schema Ownership (`identity` on Supabase PG)

```mermaid
erDiagram
  AUTH_USERS {
    uuid id PK
    text email
    timestamptz banned_until
  }
  IDENTITY_PROFILES {
    uuid id PK
    text email
    text display_name
    text avatar_url
    timestamptz created_at
    timestamptz updated_at
    timestamptz deleted_at
  }
  IDENTITY_FRIEND_REQUESTS {
    uuid id PK
    uuid from_user_id
    uuid to_user_id
    text status
    timestamptz created_at
    timestamptz responded_at
    timestamptz deleted_at
  }
  IDENTITY_BLOCKS {
    uuid blocker_id PK
    uuid blocked_id PK
    timestamptz created_at
    timestamptz deleted_at
  }
  IDENTITY_ADMINS {
    uuid user_id PK
    text email
    timestamptz created_at
    timestamptz deleted_at
  }
  IDENTITY_ADMIN_AUDIT {
    uuid id PK
    uuid actor_id
    text action
    uuid target_id
    text reason
    timestamptz created_at
  }
  IDENTITY_ACCOUNT_DELETIONS {
    uuid user_id PK
    uuid requested_by
    text reason
    text status
    timestamptz requested_at
    timestamptz completed_at
  }
  IDENTITY_OUTBOX {
    uuid event_id PK
    text type
    jsonb payload
    timestamptz occurred_at
    timestamptz published_at
  }

  AUTH_USERS ||..|| IDENTITY_PROFILES : "on_auth_user_created trigger"
  IDENTITY_PROFILES ||..o{ IDENTITY_FRIEND_REQUESTS : "from_user_id / to_user_id"
  IDENTITY_PROFILES ||..o{ IDENTITY_BLOCKS : "blocker_id / blocked_id"
  IDENTITY_PROFILES ||..o{ IDENTITY_ADMINS : "user_id"
  IDENTITY_PROFILES ||..o{ IDENTITY_ADMIN_AUDIT : "actor_id / target_id"
  IDENTITY_PROFILES ||..o| IDENTITY_ACCOUNT_DELETIONS : "user_id"
  IDENTITY_PROFILES ||..o{ IDENTITY_OUTBOX : "profiles_outbox trigger"
  IDENTITY_BLOCKS ||..o{ IDENTITY_OUTBOX : "blocks_outbox trigger"
  IDENTITY_ADMINS ||..o{ IDENTITY_OUTBOX : "admins_outbox trigger"
```

### Schema Constraints, Indexes & Triggers

- **Zero FKs (`D-104`) and zero `CHECK` constraints (`D-105`)**; every live query filters `deleted_at IS NULL` (`NFR-10`).
- **Key Unique Indexes:**
  - `friend_requests_live_pair_idx`: `UNIQUE (LEAST(from_user_id, to_user_id), GREATEST(from_user_id, to_user_id)) WHERE deleted_at IS NULL AND status IN ('pending', 'accepted')` — prevents duplicate concurrent friend requests between a pair (`D-120`).
  - `profiles_display_name_idx`, `profiles_email_idx` (`lower(...) WHERE deleted_at IS NULL`); `outbox_unpublished` (`WHERE published_at IS NULL`).
- **Database Triggers:**
  - `on_auth_user_created` (`auth.users` → `identity.handle_new_user()`): atomically creates `identity.profiles` on signup (`D-36`).
  - `profiles_touch_updated_at` (`identity.touch_updated_at()`): maintains `updated_at`.
  - `profiles_outbox`, `blocks_outbox`, `admins_outbox`: suppress no-op updates (`IS NOT DISTINCT FROM`), then insert JSON snapshots into `identity.outbox` (`D-130`).
- **Legacy Table:** `identity.contacts` (`PRIMARY KEY (owner_id, contact_id)`) remains in baseline migrations pre-`D-120` and is no longer queried by active `friend_requests` flows.
