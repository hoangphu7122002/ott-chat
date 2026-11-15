# Identity Service (`services/identity`) Architecture Documentation

The **identity** service owns user identity projections, display profiles, mutual friendships via friend requests, user blocking, administrative privilege checks, user account lock/unlock auditing, and profile avatar upload presigning within **ott-chat**.

This service suite complements the [system-wide architecture index](../README.md) with service-level **Module**, **Component-and-Connector**, and **Allocation** views.

---

## 1. Purpose, Audiences, and Prescriptive vs. Descriptive State

| Document | Primary View | Intended Audience | Core Question Answered |
|---|---|---|---|
| [README.md](./README.md) | Service Overview | Engineers, reviewers, onboarding contributors | What boundary does `identity` enforce, which design decisions govern it, and how do its modules map to runtime and cloud? |
| [01-module-views.md](./01-module-views.md) | Module Views | Backend developers, reviewers | How is `services/identity` organized statically, which ports decouple its domain, and what Supabase schema objects does it own? |
| [02-component-and-connector-views.md](./02-component-and-connector-views.md) | C&C Views | API consumers, systems engineers, QA | Which HTTP endpoints, outbox triggers, events, and runtime data flows execute inside `identity`? |
| [03-allocation-views.md](./03-allocation-views.md) | Allocation Views | DevOps engineers, release owners | Which Lambdas deploy `identity`, how are its zips and migrations packaged, and who owns its backlog? |

### Prescriptive Specification vs. Descriptive Reality

| Aspect | Prescriptive Rule | Current Descriptive State |
|---|---|---|
| **Auth Boundary** | Clients call Supabase Auth solely for sign-in; all profile, social graph, and admin actions traverse `identity` HTTP routes (`D-37`). | Enforced via `@platform/http` JWT verification across `/api/v1/{me,users,contacts,friend-requests,friends,blocks,admin}/*`. |
| **Account-Profile Atomicity** | No Supabase Auth user may exist without a profile (`D-36`). | Trigger `on_auth_user_created` on `auth.users` invokes `identity.handle_new_user()` in the signup transaction. |
| **Mutual Friendship Model** | Legacy one-way contacts are retired in favor of mutual `friend_requests` + `blocks` (`D-120`). | `/api/v1/contacts` remains exposed for compatibility (`listContacts`), querying accepted mutual friendships rather than legacy `identity.contacts`. |
| **Cross-DB Directory Sync** | Other services never query `identity.*` directly across databases post-`D-129`; updates emit via transactional `identity.outbox` (`D-130`). | Postgres triggers write `ProfileChanged`, `AdminChanged`, and `BlockChanged` to `identity.outbox`; `ott-identity-outbox-dev` publishes every 1 minute (~1m eventual consistency). |
| **Layered Dependency Direction** | `domain` pure (`kernel` only); `application` never imports `adapters` or `@platform/*`. | Enforced via [`.dependency-cruiser.cjs`](../../../.dependency-cruiser.cjs) (`domain` `I = 14%`, `application` `I = 63%`, `adapters` `I = 92%`, `entrypoints` `I = 100%`). |

---

## 2. Architectural vs. Non-Architectural Boundary

| Architectural Boundary | Non-Architectural Implementation Detail |
|---|---|
| Signup transaction coupling between `auth.users` and `identity.profiles` (`D-36`) | Fallback `split_part(email, '@', 1)` display-name formatting inside `handle_new_user()` |
| Partial unique index enforcing at most one live request per unordered user pair (`friend_requests_live_pair_idx`) | Pagination cursor serialization format inside `identity.admin_audit` queries |
| Outbox trigger payload contract (`ProfileChanged`, `AdminChanged`, `BlockChanged` under `contract/events/`) | Local SQL row-mapping functions in `adapters/outbound/store/rows.ts` |
| Direct-to-S3 avatar upload (`presignUpload` + `head`) preserving Zero-Lambda Media Rule (`D-122`, `D-53`) | Specific allowed MIME extensions (`webp`, `jpg`, `png`) inside domain value objects |

---

## 3. Quality Targets & Key Decisions

| Requirement / ID | Target / Decision Summary | Mechanism in `services/identity` |
|---|---|---|
| **FR-1.1 – FR-1.9** | Account profiles, search, display-name updates, friendships, blocks | Domain value objects (`display-name.ts`, `avatar-url.ts`, `friend-request.ts`, `block.ts`) and 21 `/api/v1` endpoints. |
| **D-120** | Mutual friendship replaces one-way contacts; symmetrical blocking | One live pair uniqueness constraint; accepting a reciprocal pending request auto-accepts; blocking clears friendships & pending requests. |
| **D-125 / D-126** | Admin dashboard directory & audited user banning | `identity.admins` directory lookup + atomic `lock()`/`unlock()` updating `auth.users.banned_until` alongside `identity.admin_audit`. |
| **D-122 / D-53** | Profile avatar uploads bypass Lambda and verify via `HeadObject` | `requestProfileAvatarUpload` presigns S3 POST (`avatars/users/<userId>/<uuid>`); `resolveProfileAvatarKey` verifies existence before storing URL. |
| **D-130** | Transactional outbox for directory events | AFTER INSERT/UPDATE triggers write JSONB snapshots to `identity.outbox`; `ott-identity-outbox-dev` relays to SNS. |
| **D-104 / D-105 / NFR-10** | Zero FKs, zero CHECK constraints, `TEXT` columns, universal `deleted_at` | Application layer validates pair state transitions and soft-delete semantics cleanly. |

---

## 4. Cross-View Mapping Matrix

| Module (`01`) | Runtime Component (`02`) | Owned Datastore / External (`01`/`02`) | Cloud & Team Allocation (`03`) |
|---|---|---|---|
| `contract/api/*`, `internal/domain/*`, `internal/application/*`, `internal/adapters/{inbound/http,outbound/store}`, `internal/entrypoints/http/` | `ott-identity-dev` (HTTP Lambda), `tools/dev-server` (local Express) | Supabase PG (`auth.users` trigger & lock, `identity.*` tables), S3 `avatars/users/` | Lambda `128 MB` / `10s` (`arm64`, `nodejs22.x`, `live` alias); ZIP `identity-http`; **BE-1** |
| `contract/events/*`, `internal/entrypoints/outbox/` | `ott-identity-outbox-dev` (Scheduled Lambda) | Reads `identity.outbox` on Supabase PG; publishes to SNS `ott-events-dev-topic` | EventBridge `rate(1 minute)`, Lambda `256 MB` / `60s`; ZIP `identity-outbox`; **BE-1** |

---

## Navigation

- **Up:** [System Architecture Overview](../README.md)
- **Next:** [01-module-views.md](./01-module-views.md) — Static structure, Clean Architecture layers, ports, and `identity` SQL schema.
- [02-component-and-connector-views.md](./02-component-and-connector-views.md) — HTTP route map, outbox triggers, and runtime sequence flows.
- [03-allocation-views.md](./03-allocation-views.md) — Lambda/Supabase/S3 deployment, packaging, and team ownership.
