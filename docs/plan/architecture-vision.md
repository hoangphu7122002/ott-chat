# Architecture vision — region-level HA, security, fault tolerance

Written for: the team, and §6 of the report (trade-off analysis).
**Status:** proposal · **Date:** 2026-10-29 · **Builds on:** D-129, D-130,
[`compute-migration.md`](./compute-migration.md)

Nothing here is built yet. The document gives **eight stages, each
upgrading the one before**:

| Stage | Name | What it adds |
|---|---|---|
| 0 | today | the deployed system after D-129/D-130 — the starting point |
| 0.5 | **Foundation** | safe deploys and a measured baseline: the gate every later stage passes |
| 1 | **HA** | a second region that can take over |
| 2 | **Security** | Stage 1 with the doors closed |
| 3 | **Fault tolerance** | Stage 2 that notices, recovers and proves it can |
| 4 | **Compute** | the HTTP services on ECS Fargate in a VPC, serverless edge kept |
| 5 | **Realtime** | managed pub/sub (AppSync Events) published right after commit, and an offline path (push) |
| 6 | **Operate** | an SLA derived from measured SLOs on the final architecture; optimisation driven by the numbers |

Each stage is a complete, deployable architecture. Stopping after any of
them leaves a coherent system.

---

## 0. In one page

1. **Today the system survives an AZ, not a region.** Every AWS service it uses
   is multi-AZ by default, but everything sits in `ap-southeast-1`. Supabase
   is worse still: **one Postgres instance in one AZ, with no failover** — an AZ
   outage takes sign-in down. Neither Supabase nor Neon has an outside backup.
2. **The ceiling is the data tier, not compute.** Lambda, API Gateway and SQS
   cost nothing idle, so a second region's compute is nearly free. Moving a
   Postgres database across regions is what costs money or engineering time.
3. **Stage 0.5 (Foundation):** before changing production, make changes safe
   and measurable:
   - canary deploys with automatic rollback;
   - contract checks (`oasdiff`, event `schemaVersion`);
   - a load test that records the **baseline**: delivery is 4.2 s today against
     NFR-1's 200 ms;
   - `traceId` carried through events;
   - budget and quota alarms.

   About $0. Every later stage counts as done only if it passes this gate
   without regressing the baseline.
4. **Stage 1 (HA):** Supabase is replaced, because it cannot be made highly
   available on a budget. **Cognito** (multi-AZ, 99.9 % SLA, managed
   multi-Region replication) takes Auth, and a **Neon** project takes the
   identity schema ([`cognito-migration.md`](./cognito-migration.md)). Then a
   warm standby in Sydney, failed over by Route 53 health checks. Cognito
   replicates itself; the Neon data reaches Sydney through hourly backups
   copied across regions.
   **RTO ≤ 2 h, RPO ≤ 1 h**, for about $3–5/month.
5. **Stage 2 (Security):**
   - secrets out of Lambda environments;
   - asymmetric JWT;
   - least-privilege database roles;
   - throttling;
   - one-time WebSocket tickets;
   - audit and alerting.

   About $0 extra, or about $8–14 with WAF and GuardDuty.
6. **Stage 3 (Fault tolerance):**
   - no event can be lost (the whole outbox);
   - clients recover by themselves;
   - SLOs raise alarms;
   - a monthly restore drill shows the RTO is real.

   About $1 extra.
7. **Stage 4 (Compute):** the three HTTP services in one container on ECS
   Fargate, in a two-AZ VPC. They are reached through API Gateway's **VPC Link**
   rather than an ALB, and leave through public IPs rather than a NAT Gateway.
   Everything event-driven stays on Lambda. About $20 extra, the only stage
   with a real fixed cost.
8. **Stage 5 (Realtime):** the one NFR still far off — delivery is 4.2 s
   against 200 ms. **AWS AppSync Events** replaces the API Gateway WebSocket,
   `chat-ws`, the connections table and the `realtime` fan-out. chat publishes
   to each member's `/inbox/{uid}` channel right after commit; AppSync does the
   fan-out. Members with no heartbeat get a push (FCM/APNS). Costs the same or
   less than today's WebSocket, and removes three components.
9. **Stage 6 (Operate):** an SLA, but only after 30–90 days of SLO data, and
   no higher than the product of the dependencies' SLAs. Neon Free has none,
   so it caps the composite until the database is on a plan that has one.
   - An error-budget policy decides features against reliability work.
   - Cost and performance are tuned from measurements.
10. **Rejected: active-active.** Chat's global `seq` ordering does not survive
   two writers. Aurora DSQL has no triggers. Supabase Auth cannot be
   replicated on a budget (§3.2).

---

## 1. Where we are

### 1.1 Stage 0 — the deployed system

```
┌─ CLIENTS ──────────────────────────────────────────────────────────────────────────┐
│ web (React/Vite)            macOS (SwiftUI)            Android (Capacitor)         │
└─────────┬───────────────────────────────────────────────────────────┬──────────────┘
          │ HTTPS                                                     │ WSS
          ▼                                                           │ (direct, not via CDN)
┌─ EDGE · CloudFront ──────────────────────────────┐                  │
│ /*          → S3 web (SPA)                       │                  │
│ /media/*    → S3 media (signed URL)              │                  │
│ /api/v1/*   → API GW HTTP + X-Origin-Verify      │                  │
└─────────┬────────────────────────────────────────┘                  │
          ▼                                                           ▼
┌─ COMPUTE · ap-southeast-1 Singapore — one region, multi-AZ ────────────────────────┐
│ API GW HTTP ───────► λ identity     λ chat     λ analytics                         │
│ API GW WebSocket ──► λ chat-ws ──► DynamoDB ott-connections (TTL)                  │
│ EventBridge 1/min ─► λ identity-outbox     λ chat-outbox                           │
└─────────┬──────────────────────────────────────────────────────────────────────────┘
          │ publish   inline : MessageSent, ReactionAdded/Removed (enriched)
          ▼           outbox : Profile/Admin/Block/ConversationChanged
┌─ ASYNC · SNS ott-events ─► one SQS + DLQ per consumer ─────────────────────────────┐
│ λ realtime  (fan-out to open sockets)      λ notification     λ moderation         │
│ λ analytics (rollups + copies)             λ chat (copies of users, blocks)        │
└─────────┬──────────────────────────────────────────────────────────────────────────┘
          ▼
┌─ DATA · one database per service (D-129) ──────────────────────────────────────────┐
│ ┌ Supabase Free · SG ──┐  ┌ Neon Free · SG ──────┐  ┌ Neon Free · SG ──────┐       │
│ │ identity + Auth      │  │ ott-chat             │  │ ott-analytics        │       │
│ │ identity.outbox      │  │ chat.outbox, copies  │  │ rollups, copies      │       │
│ └──────────────────────┘  └──────────────────────┘  └──────────────────────┘       │
│ S3 web · S3 media          SSM SecureString            CloudWatch alarms           │
└────────────────────────────────────────────────────────────────────────────────────┘
```

### 1.2 What already holds

| Property | Mechanism | Where |
|---|---|---|
| AZ failure | Lambda, API Gateway, SQS, SNS, DynamoDB, S3 are multi-AZ by default | AWS |
| Neon storage | replicated across AZs; the compute restarts in seconds | Neon |
| No event lost between services | SNS → SQS → DLQ per consumer, 4 deliveries, alarms | D-57 |
| No state change lost to a copy | transactional outbox written by trigger | D-130 |
| Data isolation | a database per service; no cross-schema reads | D-129 |
| Edge | CloudFront as the single front door, origin-verify header | D-99 |

### 1.3 Failure modes, and which stage closes each

| # | Failure | Today's impact | Closed by |
|---|---|---|---|
| F1 | AZ outage | none | — |
| F2 | **Region outage** | everything down, no way back | **Stage 1** |
| F3 | **Supabase AZ outage, loss or corruption** — one instance in one AZ, no failover, no backup on Free | nobody can sign in; identity data gone | **Stage 1** (replaced by Cognito + Neon) |
| F4 | Neon project lost, or a bad `DELETE` | history gone; Neon Free restores 6 h back (≤ 1 GB) | **Stage 1** (backups) |
| F5 | Leaked Lambda configuration | DB URLs, JWT secret, CloudFront key, service token in plain env | **Stage 2** |
| F6 | Flood, brute force, token in a log | no rate limit; JWT in the WebSocket query string | **Stage 2** |
| F7 | An alarm fires | nobody is told (`alarm_actions = []`) | **Stage 2** |
| F8 | `MessageSent`/reaction publish fails | live delivery and counts miss it | **Stage 3** |
| F9 | Neon quota exhausted | that database is down until month end | **Stage 3** |
| F10 | A backup that never restores | discovered on the worst day | **Stage 3** (drill) |
| F11 | A media object deleted or overwritten | gone (no versioning) | Stage 1 (media) · Stage 3 (web) |
| F12 | **A bad deploy** | reaches 100 % of requests at once; rollback is by hand | **Stage 0.5** (canary) |
| F13 | **A breaking API or event change** | packaged apps (macOS, Android) cannot be force-updated; old consumers fail | **Stage 0.5** (contracts) |
| F14 | A surprise bill, or a quota silently hit | found on the invoice | **Stage 0.5** (budgets, quota alarm) |
| F15 | "Faster" or "more reliable" with no before/after | nothing to show | **Stage 0.5** (baseline) |

---

## 2. Targets

| Scenario | RTO | RPO | Met at |
|---|---|---|---|
| AZ outage | 0 | 0 | Stage 0 |
| **Region outage** | **≤ 2 h** (warm standby, manual go) | **≤ 1 h** | Stage 1 |
| Region outage, chat, optional | ≤ 30 min | seconds | Stage 1 + Neon logical replication |
| Accidental delete or corruption | ≤ 1 h | ≤ 1 h (≤ 6 h in place on Neon) | Stage 1 |
| Provider account loss | ≤ 1 day | ≤ 1 h | Stage 1 (backups in **our** S3, two regions) |
| An RTO that has been **proven**, not estimated | measured monthly | — | Stage 3 |

| SLO (monthly) | SLI | Target | Alerted from |
|---|---|---|---|
| API availability | non-5xx ÷ all (API Gateway) | **99.5 %** (≈ 3.6 h budget) | Stage 3 |
| API latency | API Gateway p95 | **< 500 ms** | Stage 3 |
| Live delivery | post time − `occurredAt` (realtime) | **p50 < 200 ms (NFR-1), p95 < 1 s** (4.2 s today) | Stage 3 (alarm) · met by Stage 5 |
| Event lag | `ApproximateAgeOfOldestMessage` | **< 60 s** | Stage 3 |
| Event loss | DLQ depth | **0** | Stage 2 (email) |

---

## 3. Why this path

### 3.1 The DR spectrum, priced for this system

| Strategy | Compute in region 2 | Data in region 2 | RTO | RPO | Extra / month |
|---|---|---|---|---|---|
| Backup & restore | none; Terraform applies on the day | dumps in S3 | hours | backup interval | ≈ $1 |
| Pilot light | deployed, no traffic | dumps restored on the day | 1–2 h | backup interval | ≈ $1–2 |
| **Warm standby** ✅ | deployed, health-checked, serving | dumps restored on the day; optionally a live replica | **≤ 2 h** (≤ 30 min with a replica) | **1 h** (seconds with a replica) | **≈ $3–5** (+$20–25 for a replica) |
| Active-active | both regions write | multi-writer database | ~0 | ~0 | rewrite + $100s |

With pay-per-request compute, warm standby costs almost the same as pilot
light, and it can serve immediately. Both use the same data strategy, so their
RPO is the same.

### 3.2 Why not active-active

1. **Ordering.** A message's place is a server-assigned global `seq` (AGENTS
   rule 11). Two writers would mean two sequences, with no ordering both
   agree on.
2. **Aurora DSQL**, the serverless multi-region Postgres, has **no triggers**
   and no PL/pgSQL, which the outbox needs.
   - It uses optimistic concurrency: a conflict fails at commit with `40001`.
   - A transaction may modify at most 3,000 rows, and DDL needs a transaction
     of its own.
   - A hot `seq` counter would conflict on most writes.

   Adopting it means a rewrite.
3. **Supabase Auth** cannot be served from a read replica.
   - Replicas are paid and asynchronous.
   - PITR needs Pro plus a Small compute, about $100/month.

### 3.3 Why not Neon read replicas

They are **same-region only** and share the primary's storage. They add read
capacity, not a second copy of the data. Cross-region means a **second
project** in another region, fed by logical replication or by dump and restore.

---

## 4. Stage 0.5 — Foundation: change safely, measure first

```
┌─ CHANGE · every pull request ──────────────────────────────────────────────────────┐
│ make ci-full: types · lint · arch rules · unit · integration · supply chain        │
│ ★ oasdiff against the published OpenAPI: a breaking change fails (NFR-17/20)       │
│ ★ event contract check: every event carries schemaVersion; a change bumps it       │
└─────────┬──────────────────────────────────────────────────────────────────────────┘
          ▼
┌─ DEPLOY · canary, not all at once ─────────────────────────────────────────────────┐
│ ★ Lambda alias `live`: 10 % to the new version ─► 5 min ─► 100 %                   │
│ ★ automatic rollback when the 5xx / Errors alarm fires during the canary           │
│ migrations first, forward-only (D-93) — the old code survives the new schema       │
└─────────┬──────────────────────────────────────────────────────────────────────────┘
          ▼
┌─ VERIFY · the gate every later stage must pass ────────────────────────────────────┐
│ smokes: realtime · moderation · statistics (deployed stack)                        │
│ ★ load test (k6): 200 sockets + sends ─► NFR-1 delivery p50/p95, NFR-3             │
│ ★ BASELINE recorded: delivery p50/p95 · API p95 · error rate · cost/month          │
└─────────┬──────────────────────────────────────────────────────────────────────────┘
          ▼
┌─ OBSERVE · what the stages after this are measured with ───────────────────────────┐
│ ★ traceId in every event envelope ─► one message followed across SNS/SQS           │
│ ★ SLI dashboard: availability · latency · delivery · event lag · DLQ               │
│ ★ AWS Budgets ($10 / $30 alerts) · ★ Neon CU-hour quota alarm                      │
│ ★ requirements.md: NFR-16 restated; new NFRs for RPO/RTO and privacy               │
└────────────────────────────────────────────────────────────────────────────────────┘
```

★ = new in this stage. No new runtime component: this stage changes **how
anything reaches production, and how we know it worked**. Everything after it
is a production change, and none of them can show it improved anything without
a baseline taken first.

| # | Change | Gives | Cost |
|---|---|---|---|
| F1 | **Canary deploys**: `deploy-service.sh` shifts the `live` alias 10 % → 100 % over 5 minutes (CodeDeploy for Lambda, or the alias's routing config), rolling back on the function's 5xx/Errors alarm | a bad deploy reaches 10 % of requests for minutes, not everyone | $0 |
| F2 | **API contract**: OpenAPI generated from the route tables and published per release; `oasdiff` fails a PR that breaks it (NFR-17/20, D-28 un-deferred) | a packaged app that cannot be force-updated keeps working | $0 |
| F3 | **Event contract**: `schemaVersion` on every event envelope; consumers ignore a version they do not know instead of failing; a contract test per producer | events can evolve (Stage 1 changes identity's, Stage 3 chat's) without breaking a consumer | $0 |
| F4 | **Load test** (k6 script in `tests/load`): 200 sockets + a send rate, against dev | NFR-1 and NFR-3 measured, not asserted | $0 (run from a laptop) |
| F5 | **Baseline record** in `docs/ops/baseline.md`: delivery p50/p95, API p95, error rate, cost per month, with the date and commit | the yardstick every stage's done-when compares with | $0 |
| F6 | **X-Ray across the event path** (NFR-14): active tracing on every function, and the X-Ray SDK on publishers. SNS→Lambda and SQS→Lambda link traces natively, so a message is followed from send to socket without hand-carried ids; `traceId` stays in the envelope only for logs | one message followed end to end | ≈ $0 (100,000 traces/month free) |
| F7 | **AWS Budgets** ($10 and $30 alerts) and the **Neon CU-hour quota** alarm, by email | no surprise bill; no database suspended unnoticed | $0 (two budgets are free) |
| F8 | **requirements.md updated**: NFR-16 restated as the costs in §11; new NFRs for RPO/RTO (§2) and privacy (data export, retention) | the requirements say what the architecture now promises | $0 |

**Done when:**
- a deliberately broken Lambda version is rolled back by the canary on its own;
- a PR that removes a response field fails `oasdiff`;
- a consumer given `schemaVersion: 99` acknowledges it and does not fail;
- `docs/ops/baseline.md` holds the first load-test numbers;
- a test alarm reaches an inbox.

**The gate it gives Stages 1–6.** A stage is done only when, on top of its own
done-when:
- the smokes pass;
- the load test does **not regress** the baseline (Stages 4 and 5 must improve
  NFR-1);
- every deploy went through the canary.

---

## 5. Stage 1 — HA: a region that can take over

```
┌─ CLIENTS ──────────────────────────────────────────────────────────────────────────┐
│ web · macOS · Android  ─►  ★ api.chat.phufamily.com · ★ ws.chat.phufamily.com      │
└─────────────────────────────────────────┬──────────────────────────────────────────┘
                                          ▼
┌─ ★ DNS · Route 53 failover records ────────────────────────────────────────────────┐
│ health check ◄─ CloudWatch alarm ◄─ canary λ (sign in + send, every minute)        │
│ PRIMARY ◄──────────────────────────────────────────────────────────► SECONDARY     │
└─────────┬────────────────────────────────────────────────────────────────┬─────────┘
          ▼                                                                ▼
┌─ ACTIVE · ap-southeast-1 ────────────┐      ┌─ ★ STANDBY · ap-southeast-2 Sydney ──┐
│ ★ custom domains (HTTP + WS), ACM    │      │ same Terraform, same code            │
│ λ services · SNS/SQS/DLQ · DynamoDB  │      │ deployed + health-checked, idle ≈ $0 │
│ outbox relays ON (★ ACTIVE_REGION)   │      │ outbox relays OFF                    │
│ ★ λ backup: hourly pg_dump ─► S3     │      │                                      │
│ S3 media (★ versioned: CRR needs it) │─CRR─►│ S3 media replica                     │
│ ★ S3 backups (versioned, Obj. Lock)  │─CRR─►│ S3 backups replica (Object Lock)     │
└──────────────────────────────────────┘      └──────────────────────────────────────┘
┌─ DATA · primary ─────────────────────┐      ┌─ ★ DATA · standby ───────────────────┐
│ ★ Cognito user pool SG (Essentials)  │─sync►│ Cognito replica pool Sydney          │
│ ★ Neon ott-identity SG               │──1h─►│ Neon ott-identity Sydney (empty)     │
│ Neon ott-chat SG                     │──1h─►│ Neon ott-chat Sydney (empty, Free)   │
│ Neon ott-analytics SG                │─24h─►│ Neon ott-analytics Sydney (empty)    │
│ optional: chat logical replication   │─────►│ Neon ott-chat replica (Launch plan)  │
└──────────────────────────────────────┘      └──────────────────────────────────────┘
     Cognito: managed multi-Region replication, credentials included (Essentials add-on)
     Neon: dumps travel through the S3 backups (CRR) and are restored into the standby
```

★ = new in this stage.

CloudFront stays the one front door. Its web origin is an **origin group**,
S3 Singapore → S3 Sydney, which covers GET only and so suits the SPA.
`/api/v1/*` points at `api.chat.phufamily.com`, so it follows the DNS
failover.

**Standby region: Sydney (`ap-southeast-2`).** Neon, Cognito multi-Region
replication and every AWS service used here are available there. Keeping the *whole* standby in one
region avoids cross-region calls after a failover. A US standby works the same
way: choose `us-east-1` for everything.

### 5.1 Compute and edge — nearly free

1. **Custom domains** for both APIs in both regions, each with an ACM
   certificate in its region. Clients keep one address through a failover.
2. **Route 53 failover records** use health checks on **CloudWatch alarms fed
   by a canary**: a Lambda that signs in and sends to a probe conversation.
   *Evaluate Target Health* alone only fails over when API Gateway itself is
   down, not when our app is broken.
3. **Fail over with data-plane actions**: health checks or ARC routing
   controls. A Lambda that edits Route 53 records is a control-plane call, and
   that control plane lives only in `us-east-1`. The data tier is switched by a
   person on purpose: an automatic failover onto an empty database is worse
   than none.
4. **WebSocket:** a region loss drops every socket. Clients reconnect to `ws.…`,
   authenticate again on `$connect`, and catch up with `/sync?since=<seq>`.
   **The connections table is not replicated.** It holds rebuildable TTL'd
   state, so a Global Table would cost money and buy nothing.
5. **Outbox relays run only in the active region**, gated by an
   `ACTIVE_REGION` SSM parameter. Two relays never drain the same database.

### 5.2 Data — the actual decision

| Database | Stage 1 baseline | Optional upgrade |
|---|---|---|
| **Auth → Cognito** (replaces Supabase Auth) | **Cognito multi-Region replication** to a standby pool in Sydney: credentials, configuration and federation, near real time (Essentials add-on, $0.0045/MAU) | — |
| **identity → Neon `ott-identity`** (replaces Supabase Postgres) | hourly dump → S3 (CRR); an empty Free project waits in Sydney | logical replication, as for chat |
| ~~Supabase~~ | **dropped from Stage 1**: one instance in one AZ, no failover. Its only HA is Multigres (private alpha, no SLA, paid plans) or Enterprise. Replicas are paid, asynchronous, never promoted automatically, and Auth cannot use them | — |
| **Neon chat** | hourly dump → S3 (CRR); an empty Free project waits in Sydney | **Neon-to-Neon logical replication**: RPO seconds, RTO ≈ 30 min |
| **Neon analytics** | daily dump; rollups can be rebuilt and copies reseeded from events | — |

Backups go to an S3 bucket with **versioning**, **Object Lock (governance, 30
days)**, a lifecycle rule moving them to Glacier IR after 7 days, and **CRR to
Sydney**. CRR needs versioning on both buckets, which is why media is also
versioned in this stage.
- A Lambda's limits (15 min, up to 10 GB of `/tmp`) suit MB-scale databases.
- Stream `pg_dump` straight to S3, not through `/tmp`.
- Revisit at about 1 GB.

**Pitfalls of the optional logical replication** (Neon's docs):
- The source compute **never scales to zero** while a subscriber is connected.
  That is about 180 CU-hours a month at 0.25 CU, beyond Free, so it needs the
  Launch plan: ≈ 182 h × $0.106 ≈ **$19/month** plus storage.
- `wal_level=logical` cannot be reverted.
- The subscriber needs a direct connection.
- **DDL and sequences are not replicated.** Run migrations on both sides, and
  advance `seq` before promoting.

**Identity through a failover.**
- Cognito signs with RS256 and publishes its JWKS. `verifyAccessToken` accepts
  a **list of issuers**, so it also trusts the replica pool if its issuer
  differs. Whether it does is cognito-migration.md, open question 1.
- Users keep their passwords, because the replication carries credentials.
- Our user ids survive in the `uid` claim (cognito-migration.md §3).
- Clients read their auth settings (region, pool id, client id) from
  `/config.json` behind CloudFront, so a failover changes one file.

### 5.3 Failover runbook (target ≤ 2 h)

1. Declare the incident. Freeze writes in Singapore if it is still reachable:
   set chat's writers to concurrency 0, as `cutover-chat.sh pause` does.
2. Restore the latest dumps into the Sydney Neon projects (identity, chat,
   analytics) with `scripts/dr-restore.sh`, built from the cut-over scripts.
   Switch auth to the Cognito replica pool: `/config.json`, plus the issuer if
   it differs.
3. **Advance `seq`:** `setval(..., restored_max + 1_000_000)`, so no message
   written after the backup can collide with a later one.
4. Set `ACTIVE_REGION` to `ap-southeast-2`. The Sydney outbox relays start.
5. Fail Route 53 over: flip the routing control, or let the health check fail.
   Clients reconnect.
6. Run the smokes against Sydney: `smoke-realtime.sh`, `smoke-statistics.sh`,
   `smoke-moderation.sh`.
7. **Failback** is the same procedure in reverse, at a planned time.

| Risk after an asynchronous failover | Handling |
|---|---|
| Duplicate `seq` | the +1,000,000 jump; clients order by `seq`, so a gap is harmless |
| Events replayed in Sydney | idempotent consumers: `(event_id, handler)` or newest-wins snapshots (D-56, D-130) |
| Copies behind the restored source | reseed them from the restored source, as `cutover-*.sh copy` already does |
| Messages after the last backup | lost (RPO = 1 h) — the reason for the optional replica |

**Done when:**
- Supabase is gone: cognito-migration.md C1–C7, with every user signing in
  through Cognito with their old password;
- the Cognito replica pool in Sydney signs an existing user in;
- a Neon dump exists in Sydney less than an hour old;
- Route 53 fails over when the canary's alarm is forced;
- Sydney serves the three smokes after a restore.

---

## 6. Stage 2 — Security: the same system, doors closed

```
┌─ CLIENTS ──────────────────────────────────────────────────────────────────────────┐
│ web · macOS · Android        ★ Android tokens in the Keystore, not Preferences     │
└─────────┬───────────────────────────────────────────────────────────┬──────────────┘
          │ HTTPS                                                     │ WSS ?ticket=<one-time> ★
          ▼                                                           │
┌─ EDGE · CloudFront ──────────────────────────────┐                  │
│ ★ AWS WAF (optional): rate rule + managed set    │                  │
│ origin-verify header, only CloudFront has it     │                  │
└─────────┬────────────────────────────────────────┘                  │
          ▼                                                           ▼
┌─ COMPUTE · both regions (same Terraform) ──────────────────────────────────────────┐
│ ★ API GW throttling per route  +  per-user limit (DynamoDB, TTL)                   │
│ ★ POST /ws-ticket ─► 30 s single-use ticket ─► $connect checks and burns it        │
│ ★ JWT verified with JWKS (asymmetric): no signing secret in any Lambda             │
│ ★ env holds SSM names only; values read at cold start, KMS-decrypted               │
│ one IAM role per function, least privilege (D-43)                                  │
└─────────┬──────────────────────────────────────────────────────────────────────────┘
          ▼
┌─ DATA ─────────────────────────────────────────────────────────────────────────────┐
│ ★ least-privilege roles: chat_app · analytics_app · identity_app · …               │
│   DML on its own schema only; *_owner runs migrations and nothing else             │
│ TLS everywhere (sslmode=require) · long random passwords · rotation runbook        │
└────────────────────────────────────────────────────────────────────────────────────┘
┌─ ★ AUDIT & ALERTS ─────────────────────────────────────────────────────────────────┐
│ CloudTrail management events ─► S3 (Object Lock)                                   │
│ every alarm ─► SNS topic ─► email            GuardDuty (optional, after trial)     │
└────────────────────────────────────────────────────────────────────────────────────┘
```

★ = new in this stage. Everything applies to **both regions**, because it
lives in the same Terraform.

| # | Change | Removes | Cost |
|---|---|---|---|
| S1 | Secrets out of Lambda env: SSM SecureString read at cold start, through the Parameters & Secrets extension or the SDK; env holds only names | F5 — DB URLs, the CloudFront private key and the service token, readable with `lambda:GetFunctionConfiguration` and visible in tfstate | $0 |
| S2 | **Asymmetric JWT (JWKS)**, done by construction once Cognito signs (RS256); remove the last `SUPABASE_JWT_SECRET` | a leaked shared secret forging any user | $0 |
| S3 | **Least-privilege DB roles**: `*_app` with DML on its own schema; `*_owner` only for migrations; one role per service on `ott-identity` too | one compromised function reaching all data | $0 |
| S4 | **API Gateway throttling** per route, plus a per-user limit in DynamoDB (D-44, never built) | F6 — spam, brute force, a runaway bill | $0 |
| S5 | **WebSocket one-time ticket** (`POST /ws-ticket`, 30 s, single use) instead of the JWT in the query string; close sockets when the token expires | F6 — tokens in access logs; a socket outliving a ban | $0 |
| S6 | **Alerting and audit**: one SNS topic with email wired to every alarm; CloudTrail management events to an Object-Locked bucket | F7 | $0 |
| S7 | Android tokens in the Keystore (Capacitor secure storage) instead of Preferences | token theft from a rooted or backed-up device | $0 |
| S8 | Neon Free has no IP allow-list (Scale only): long random passwords, `sslmode=require`, a rotation runbook | — | $0 |
| S9 | *Optional:* AWS WAF in front of CloudFront (rate rule + managed common rules) | L7 floods, common exploits | ≈ $8–10 |
| S10 | *Optional:* GuardDuty after its 30-day trial | anomalous API use | ≈ $1–4 |

**No VPC for the Lambda tier** (D-42 stands):
- Nothing listens on a port.
- The databases are SaaS reached over TLS either way; PrivateLink to Neon or
  Supabase is Business/Enterprise only.
- A NAT gateway costs ≈ $43/month per AZ in Singapore and buys no protection
  here.

The model is **zero trust**: every hop is authenticated (JWT, IAM, origin
header, service token, TLS), rather than trusted for being inside a network.

**Done when:**
- no secret value appears in any `aws lambda get-function-configuration`;
- a forged HS256 token is refused;
- `chat_app` cannot write `analytics.*`;
- a `?token=` URL no longer opens a socket;
- an alarm reaches an inbox.

---

## 7. Stage 3 — Fault tolerance: notice, recover, prove it

```
┌─ WRITE PATH · chat ────────────────────────────────────────────────────────────────┐
│ λ chat ── one transaction ──► chat.messages + ★ chat.outbox (MessageSent, …)       │
│ after commit: publish at once and mark the row (fast path, as today)               │
└─────────┬──────────────────────────────────────────────────────────────────────────┘
          ▼ ★ λ chat-outbox, every minute: republishes rows the fast path missed
┌─ BUS · SNS ─► SQS + DLQ per consumer ──────────────────────────────────────────────┐
│ idempotent consumers: (event_id, handler) claims · newest-wins snapshots           │
│ retries ×4 with visibility timeout, then DLQ · redrive after a fix (D-57)          │
└─────────┬─────────────────────────────────────────────────┬────────────────────────┘
          ▼                                                 ▼
┌─ CLIENT RECOVERY ────────────────────────┐    ┌─ ★ SLO LOOP ───────────────────────┐
│ socket dropped (10 min idle, 2 h,        │    │ canary λ 1/min ─► metrics          │
│ region failover)                         │    │ burn-rate alarms 1 h×14.4, 6 h×6   │
│ ─► reconnect with backoff                │    │ DLQ > 0 · oldest age > 60 s        │
│ ─► ★ GET /sync?since=<last seq>          │    │ outbox backlog > 5 min             │
│ ★ checked on web, macOS, Android         │    │ ─► email + Route 53 health check   │
└──────────────────────────────────────────┘    └────────────────────────────────────┘
┌─ ★ DATA SAFETY ────────────────────────────────────────────────────────────────────┐
│ S3 web versioned · old versions expire after 30 d · backups Object Lock (30 d)     │
│ monthly restore drill λ: newest dump ─► scratch Neon branch ─► neon-check + smokes │
│    ─► records the measured RTO; a drill that fails pages like an outage            │
│ Neon quota alarm at 80 CU-h · backup freshness alarm (newest dump > 2 h)           │
└────────────────────────────────────────────────────────────────────────────────────┘
```

★ = new in this stage.

| # | Change | Gives | Cost |
|---|---|---|---|
| T1 | **`MessageSent` and reaction events through `chat.outbox`**, in the send's own transaction. The use case still publishes at once after commit, for latency. The once-a-minute relay republishes only rows that publish missed | F8: no event lost, and live delivery stays at seconds, not a minute | $0 |
| T2 | **Client recovery** checked on all three clients: reconnect with backoff after API Gateway's 10-minute idle and 2-hour limits, or a failover, then `/sync?since=<last seq>` | no message missed across a drop | $0 |
| T3 | **SLO loop**: canary metrics; multi-window burn-rate alarms (1 h at 14.4×, 6 h at 6×); DLQ, SQS age and outbox-backlog alarms. They feed the Stage 2 email and the Stage 1 health check | §2's SLOs watched, not hoped for | ≈ $1 (alarms beyond the free 10) |
| T4 | **Realtime latency**: SQS batching window 0, more memory for realtime, and the fast path of T1 | p95 delivery < 3 s (4.2 s today) | $0 |
| T5 | **Monthly restore drill** (a scheduled Lambda): restore the newest dump into a scratch Neon branch, run `neon-check` and the smokes, and record the time. A failed drill pages like an outage | F10: the RPO/RTO in §2 are measured | $0 |
| T6 | **Early warnings**: Neon quota at 80 CU-h; backup freshness (newest dump > 2 h); Cognito replication health | F9 seen before it bites | $0 |
| T7 | S3 web versioning; noncurrent versions expire after 30 days | F11 for the SPA | cents |
| T8 | **EventBridge with an archive** in place of the SNS topic: one rule and one SQS + DLQ per consumer, as now; events kept for replay | after a DR restore, copies (`chat.users`, `analytics.*`) and a new consumer **rebuild by replay**, not by a one-off copy script | ≈ $1 per million events + archive storage (≈) |

**Done when:**
- killing the SNS publish in a test leaves every event delivered within a
  minute;
- the drill has passed twice in a row;
- each SLO alarm has fired once on purpose and reached an inbox.

---

## 8. Stage 4 — Compute: containers in a VPC, without the fixed costs

```
┌─ CLIENTS ──────────────────────────────────────────────────────────────────────────┐
│ web · macOS · Android                                                              │
└─────────┬───────────────────────────────────────────────────────────┬──────────────┘
          │ HTTPS                                                     │ WSS
          ▼                                                           │
┌─ EDGE · CloudFront ──────────────────────────────┐                  │
│ /api/v1/* ─► api.chat.phufamily.com              │                  │
└─────────┬────────────────────────────────────────┘                  │
          ▼                                                           ▼
┌─ API Gateway HTTP · custom domain ───────────────────┐  ┌─ API Gateway WebSocket ──┐
│ per route: ★ VPC Link (default)                      │  │ λ chat-ws (unchanged)    │
│            λ (fallback, one switch)                  │  │ DynamoDB connections     │
│ throttling · it is the load balancer                 │  │                          │
└─────────┬────────────────────────────────────────────┘  └──────────────────────────┘
          │ ★ VPC Link (free)
          ▼
┌─ ★ VPC 10.20.0.0/16 · ap-southeast-1 ──────────────────────────────────────────────┐
│ ★ Cloud Map  api.ott.internal  (SRV) ◄── ECS service registers each task           │
│ ┌─ public subnet · AZ a ───────────────┐  ┌─ public subnet · AZ b ───────────────┐ │
│ │ ★ task api · FARGATE (base 1)        │  │ ★ task api · FARGATE_SPOT            │ │
│ │ identity + chat + analytics          │  │ identity + chat + analytics          │ │
│ │ :8080  /healthz                      │  │ :8080  /healthz                      │ │
│ └──────────────────────────────────────┘  └──────────────────────────────────────┘ │
│ SG: inbound 8080 only from the VPC Link SG · outbound 443 via the task public IP   │
│ ★ gateway endpoints S3 + DynamoDB (free) · no NAT Gateway, no ALB                  │
└────────────────────────────────────────────────────────────────────────────────────┘
┌─ SERVERLESS · unchanged, outside the VPC ──────────────────────────────────────────┐
│ λ chat-ws · λ consumers ×5 · λ outbox relays · λ backup · λ canary · SNS/SQS/DLQ   │
│ λ identity / chat / analytics stay deployed: the fallback, and the standby region  │
└────────────────────────────────────────────────────────────────────────────────────┘
┌─ DATA ─────────────────────────────────────────────────────────────────────────────┐
│ Cognito (or Supabase until C7) · Neon identity · Neon chat · Neon analytics        │
└────────────────────────────────────────────────────────────────────────────────────┘
```

★ = new in this stage.

### 8.1 The choices, and what each saves

| Choice | Instead of | Saves / month | Why it is safe here |
|---|---|---|---|
| **API Gateway HTTP API → VPC Link → Cloud Map** | an ALB | ≈ $20 | API Gateway already terminates TLS, throttles and routes; the VPC Link is free. Cloud Map tracks the healthy tasks |
| **Public subnets + task public IP**, inbound locked to the VPC Link's SG | NAT Gateway (≈ $43 per AZ) | ≈ $43–86 | the tasks only call out (Neon, Cognito, SNS) over TLS; nothing can reach them except the VPC Link |
| **Gateway endpoints** for S3 and DynamoDB | interface endpoints (≈ $7–9 each per AZ) | ≈ $30 | gateway endpoints are free |
| **One container** with identity + chat + analytics | three ECS services | ≈ $40 | the same three `HttpApp`s `tools/dev-server` already mounts in one process; each keeps its own database and contract |
| **1 FARGATE + 1 FARGATE_SPOT, ARM, 0.25 vCPU / 0.5 GB** | 2 × on-demand x86 | ≈ 35 % of compute | the on-demand task (`base 1`) survives a Spot reclaim; Spot gives 2 minutes' notice and the task drains on `SIGTERM` |
| **Lambda kept** for WebSocket, consumers, relays, backup, canary | moving them into ECS | the whole point | they are event-shaped and scale to zero; a container would only add a poll loop |
| **SnapStart for the Lambda consumers**, packaged as container images (Node supported since 2026 for images, not zips) | provisioned concurrency | the warm-pool bill | cold starts drop to sub-second; mind the `afterRestore` hook (reopen DB connections, re-seed randomness) |

**What it gives, and what it does not.**
- Two AZs serve every HTTP request, with no cold starts. A long-lived process
  can keep a real connection pool (more than one connection).
- It does **not** raise the HA ceiling: the data tier sets it (§2).
- The Lambda functions stay deployed. API Gateway's integration is chosen **per
  route**, so rolling back a route is one switch. In the **standby region**
  (Stage 1), the same routes stay on Lambda: a warm standby with no container
  bill.

**One container, three services — the trade-off, named.**
- Deploy granularity drops: a chat change redeploys identity's code too.
- Contracts, databases, event flows and ownership stay per service. The
  architecture rules still hold; only the packaging is shared.
- Splitting it later is a Terraform change (three ECS services, three Cloud
  Map names) for about $40/month more.

### 8.2 Building it

| # | Step | Done when |
|---|---|---|
| E1 | **The server:** `services/api-server/main.ts`, built from `tools/dev-server`'s mounts without the dev-only parts (LocalStack fallbacks, the in-process relay); `/healthz`; graceful `SIGTERM`; each service on its own `DATABASE_URL` (`IDENTITY_`, `CHAT_`, `ANALYTICS_`). A pool of a few connections through each Neon pooler, `prepare: false` kept | the same e2e suite passes against it locally |
| E2 | **The image:** a multi-stage Dockerfile, `node:22-alpine`, `linux/arm64`, esbuild bundle, non-root user, read-only root FS; pushed to ECR with a lifecycle rule (keep 10) | the image is under 100 MB and starts in under 2 s |
| E3 | **Terraform `modules/ecs-api`:** VPC, 2 public subnets, IGW, SGs, gateway endpoints, ECS cluster with capacity providers (`FARGATE` base 1, `FARGATE_SPOT` weight 1), task definition with **secrets from SSM** (the agent injects them; Stage 2's S1 for free), service of 2 spread across AZs, deployment circuit breaker with rollback, Cloud Map SRV registration, VPC Link, target tracking on CPU 60 % (2–4 tasks) | `terraform plan` shows only new resources; both tasks are healthy in different AZs |
| E4 | **Route by route:** switch one route (`GET /api/v1/me`) to the VPC Link, run the smokes, then the rest of identity, chat and analytics | the three smokes pass with every HTTP route on ECS; switching a route back works |
| E5 | **Deploy:** `scripts/deploy-api-image.sh` (buildx arm64 → ECR → new task definition → wait for a stable service), added to the deploy matrix | a code change reaches both tasks with no failed request in the canary |
| E6 | **Chaos check:** stop the Spot task, then the whole AZ a task | API availability holds; the canary sees no 5xx; ECS replaces the task |

**Dev-only saving (optional):** scheduled scaling to 0 tasks outside demo hours,
with the routes switched to Lambda. This cuts the compute line by about two
thirds. It is not used on anything that claims HA.

**Pitfalls to check while building:**
- HTTP API's Cloud Map integration needs **SRV** records (port included).
- A task in a public subnet needs `assignPublicIp = ENABLED`, or it cannot
  pull from ECR.
- Spot capacity can be briefly unavailable; `base 1` on `FARGATE` covers that.
- Logs: `awslogs` at 14 days' retention. Container Insights is not free;
  leave it off.

## 9. Stage 5 — Realtime: delivered in milliseconds, online or not

```
┌─ CLIENTS · web · macOS · Android ──────────────────────────────────────────────────┐
│ subscribe  wss ─► ★ AppSync Events  /inbox/{uid}   (Cognito access token)          │
│ catch up after any gap: GET /sync?since=<last seq>  (unchanged, FR-9)              │
│ heartbeat every 60 s over HTTP ─► presence (below)                                 │
└─────────┬──────────────────────────────────────────────────────────────────────────┘
          ▲ delivered (managed fan-out)
┌─ ★ AppSync Events API · namespace `inbox` ─────────────────────────────────────────┐
│ onSubscribe: the channel uid must equal the token uid ─► else rejected             │
│ onPublish: passes through · WAF-capable · CloudWatch metrics and logs              │
└────────────────────────────────────────────────────────────────────────────────────┘
          ▲ ★ HTTP publish (IAM), batched, right after commit — the fast path
┌─ chat · ECS task (warm, Stage 4) ──────────┐    ┌─ ★ presence · DynamoDB (TTL) ────┐
│ commit message + chat.outbox               │    │ lastHeartbeat per user, 60 s TTL │
│ ─► publish to every member inbox           │    │ who is online ─► who gets a push │
│ ─► typing / read receipts the same way     │    │ (D-10, pull presence, kept)      │
│     (typing: 1 per 3 s, groups < 10, D-11) │    │                                  │
└─────────┬──────────────────────────────────┘    └──────────────────────────────────┘
          │ SNS MessageSent (unchanged) ─► notification · analytics · moderation
          ▼
┌─ ★ OFFLINE PATH ───────────────────────────────────────────────────────────────────┐
│ member with no heartbeat ─► λ push ─► FCM (Android, web) · APNS (macOS)            │
│ the outbox relay republishes anything the fast path missed (Stage 3, T1)           │
└────────────────────────────────────────────────────────────────────────────────────┘
┌─ REMOVED ──────────────────────────────────────────────────────────────────────────┐
│ API GW WebSocket · λ chat-ws · DynamoDB ott-connections · λ realtime fan-out       │
│ the per-connection PostToConnection loop                                           │
└────────────────────────────────────────────────────────────────────────────────────┘
```

★ = new in this stage.

**Why a stage of its own.** Delivery is the one NFR still far off: **4.2 s
measured against NFR-1's 200 ms**. The path today is chat → SNS → SQS →
`realtime` Lambda (cold) → look up connections in DynamoDB → one
`PostToConnection` per socket. Every hop is a queue or a cold start, and the
fan-out is our own code.

**AWS AppSync Events** (GA 03/2025) is managed WebSocket pub/sub.
- AWS runs the connections and the broadcast. Clients subscribe to channels
  grouped in namespaces.
- **Cognito is a built-in auth mode**: it fits the Stage 1 move.
- An `onSubscribe` handler can reject a subscription. Each user subscribes only
  to their own `/inbox/{uid}`, checked against the token's `uid` claim, with no
  database lookup.
- A backend publishes over HTTP (IAM), in batches.
- Logs, metrics and WAF are built in.

| Choice | Instead of | Why |
|---|---|---|
| **One inbox channel per user**, published by chat | one channel per conversation | authorising a conversation channel needs a membership lookup on every subscribe; an inbox needs only the token. Multi-device works: each device subscribes to the same inbox |
| **Publish right after commit**, from chat's warm ECS task | SNS → SQS → Lambda | no queue and no cold start on the user-visible path. The outbox (Stage 3, T1) still guarantees the event; the relay republishes what the fast path missed |
| **Typing and read receipts** through the same inbox publish | separate WebSocket routes | one delivery mechanism. D-11's limits stay: 1 typing event per 3 s, none in groups of 10 or more |
| **Presence kept as pull** (HTTP heartbeat → DynamoDB TTL, D-10) | AppSync connection state | AppSync does not expose who is connected; presence also decides who gets a push |
| **Offline path**: a member with no heartbeat in 60 s gets a push through FCM (Android, web) or APNS (macOS) | in-app only (today) | the offline half every chat reference design has (D-20's adapter shape) |

**Cost.**
- AppSync Events: **$1 per million operations** (each publish, each delivered
  message, subscribe and connect; metered in 5 KB increments), and **$0.08 per
  million connection-minutes**.
- API Gateway WebSocket charges ≈ $1 per million messages and ≈ $0.25 per
  million connection-minutes.
- At 200 users online 8 h a day (≈ 2.9 M connection-minutes), that is ≈ $0.23
  against ≈ $0.72. **About the same or less**, and the DynamoDB connections
  table and two Lambdas go away.
- FCM is free. APNS needs the Apple Developer Program ($99/year), which macOS
  distribution needs anyway.

### Building it

| # | Step | Done when |
|---|---|---|
| R1 | Terraform: Event API (Cognito + IAM auth), namespace `inbox` with the `onSubscribe` rule, a custom domain (`events.chat.phufamily.com`) for failover | subscribing to another user's inbox is rejected |
| R2 | `ConnectionPoster` port gets an **AppSync publisher** adapter in chat; publish after commit to every member's inbox, batched. **Dual-run**: the old fan-out still runs | both paths deliver; the load test shows the new one's latency |
| R3 | Clients subscribe to their inbox over the AppSync protocol (web and Android: a small WebSocket client or Amplify's `events`; macOS: `URLSessionWebSocketTask` behind the existing port). Behind a remote config flag | each client receives over AppSync with the flag on |
| R4 | Typing and read receipts move to the inbox publish; heartbeat to HTTP | the old WebSocket routes see no traffic |
| R5 | Offline path: `λ push` on MessageSent for members without a heartbeat; device tokens in identity | a backgrounded Android client gets the push within 10 s |
| R6 | Remove the API Gateway WebSocket, `chat-ws`, `ott-connections`, the `realtime` service, and `smoke-realtime.sh`'s old path | NFR-1 met in the load test: **p50 < 200 ms**, p95 < 1 s |

**Pitfalls to check while building:**
- batch publish limits and the Event API quotas;
- how a client resubscribes after a region failover (custom domain plus
  reconnect);
- message size billing in 5 KB increments (a `MessageDto` with media metadata
  must stay under 5 KB);
- APNS for a sandboxed macOS app.

---

## 10. Stage 6 — Operate: an SLA, and optimising with the numbers

```
┌─ MEASURE · 30–90 days of SLIs from Stage 0.5 and Stage 3 ──────────────────────────┐
│ monthly availability · p95 latency · delivery p95 · error-budget burn              │
└─────────┬──────────────────────────────────────────────────────────────────────────┘
          ▼
┌─ ★ COMMIT · the SLA, derived, never guessed ───────────────────────────────────────┐
│ composite = product of serial dependencies: API GW × compute × Cognito × Neon      │
│ SLA ≤ measured SLO − buffer   (e.g. SLO 99.5 % ─► SLA 99.0 %)                      │
│ a dependency with no SLA (Neon Free) caps it: nothing can be promised over it      │
└─────────┬──────────────────────────────────────────────────────────────────────────┘
          ▼
┌─ ★ ERROR-BUDGET POLICY ────────────────────────────────────────────────────────────┐
│ budget left  ─► ship features          budget spent ─► reliability work only       │
│ each incident ─► blameless review ─► a fix, a test or an alarm                     │
└─────────┬──────────────────────────────────────────────────────────────────────────┘
          ▼
┌─ ★ OPTIMISE · with the numbers, not before them ───────────────────────────────────┐
│ cost: right-size Fargate · Neon CU · Spot ratio · idle windows · $ per MAU         │
│ performance: the slowest spans in the traces · cold paths · DB query plans         │
│ capacity triggers: split the container · upgrade Neon · rethink WebSocket          │
└────────────────────────────────────────────────────────────────────────────────────┘
```

★ = new in this stage.

**SLI → SLO → SLA, in that order:**

| | What it is | Where it is set |
|---|---|---|
| SLI | a measured number: non-5xx ratio, p95 latency, delivery p95 | Stage 0.5 (measured), Stage 3 (alarmed) |
| SLO | an internal target with an error budget: 99.5 %/month ≈ 3.6 h | Stage 3 |
| **SLA** | an external promise with a consequence | **here**, from ≥ 30 days of SLO data |

**The ceiling, worked.** Serial dependencies multiply:

| Dependency | Published SLA |
|---|---|
| API Gateway | 99.95 % (≈) |
| Lambda or ECS | 99.95 % / 99.99 % (≈) |
| Cognito | 99.9 % |
| SNS · SQS | 99.9 % (≈) |
| Neon Free | **none** |
| **Product, without the database** | **≈ 99.7 %** |

With a database that publishes no SLA, **no SLA can honestly be offered**. Two
ways past it:
- Put the database on a plan that has one. Whether Neon's paid plans do, and at
  what level, is open question 4.
- Lean on Stage 1's standby. Two independent regions in parallel raise the
  composite, but only for failures that a failover covers within the RTO.

Until then, Stage 6 publishes **SLOs** (internal) and the measured history, not
an SLA.

| # | Change | Gives | Cost |
|---|---|---|---|
| O1 | Monthly SLO report from the Stage 3 metrics: availability, latency, delivery, error-budget burn | the evidence an SLA rests on | $0 |
| O2 | **Error-budget policy**: budget left → features; budget spent → reliability only until it recovers; a blameless review after each incident | reliability is decided by data, not argument | $0 |
| O3 | **SLA** = measured SLO − buffer, capped by the composite above | a promise that can be kept | $0, or the DB plan's price |
| O4 | **Cost optimisation**: right-size Fargate (from the ECS service's CPU and memory metrics; Container Insights stays off), Neon CU, the Spot ratio, idle windows; track $ per MAU | the §11 numbers become measured ones | — |
| O5 | **Performance optimisation** from traces (F6): the slowest spans, cold paths, query plans | NFR-1/2 held as load grows | — |
| O6 | **Capacity triggers**, written down in advance: split the container (deploys collide), upgrade Neon (CU-hours > 70 % or p95 query time), rethink WebSocket (API Gateway connection-minutes > a fixed fleet) | scaling decisions made before they are urgent | — |

**Done when:**
- three monthly SLO reports exist;
- the error-budget policy has been applied at least once;
- the SLA, or the reason none is offered yet, is written in `requirements.md`;
- each capacity trigger has an alarm.

---

## 11. Cost by stage

Estimates in Singapore. Items marked ≈ were not verified against current
pricing pages; confirm them when building.

| Item | 0 | + 0.5 | + 1 | + 2 | + 3 | + 4 | + 5 | + 6 |
|---|---|---|---|---|---|---|---|---|
| Today's stack | ≈ $0.50 | | | | | | | |
| AWS Budgets (2 free) · canary via alias routing / CodeDeploy · k6 from a laptop · SLI dashboard (3 free) | | ≈ $0 | | | | | | |
| Route 53 hosted zone + 2 health checks | | | ≈ $1.50–3 | | | | | |
| Canary, backup and standby Lambdas; standby stack idle | | | ≈ $0 | | | | | |
| S3 backups, versioning, CRR (MB scale) | | | < $1 | | | | | |
| Cognito Essentials (≤ 10,000 MAU free) + multi-Region replication ($0.0045/MAU) | | | ≈ $0.05 (10 users) – $4.50 (1,000) | | | | | |
| Neon `ott-identity` + Neon standby projects (Free) · Supabase removed | | | $0 | | | | | |
| SSM/KMS (AWS-managed keys), CloudTrail management events | | | | $0 | | | | |
| CloudWatch alarms beyond the free 10, custom metrics | | | | | ≈ $1 | | | |
| Fargate ARM: 1 on-demand + 1 Spot (0.25 vCPU / 0.5 GB) | | | | | | ≈ $12 | | |
| Public IPv4 × 2 ($0.005/h each) · Cloud Map · ECR · logs | | | | | | ≈ $8 | | |
| SLO reports, error-budget policy, optimisation | | | | | | | | $0 |
| **Cumulative / month** | **≈ $0.50** | **≈ $0.50** | **≈ $3–5** | **≈ $3–5** | **≈ $4–6** | **≈ $24–26** | **≈ $24–26** | **≈ $24–26** + a DB plan with an SLA, if one is published |
| *Optional:* Neon Launch for chat replication · WAF · GuardDuty · scale-to-zero at night | | | ≈ $19–25 | ≈ $9–14 | | −≈ $8 (dev only) | APNS $99/year (macOS, optional) | |

---

## 12. Decisions this would record

- **D-131:** warm standby in `ap-southeast-2`; manual failover of the data
  tier; RPO 1 h and RTO 2 h as targets. *(Stage 1)*
- **D-132:** backups owned by the project in S3 (Object Lock, CRR), not only
  the providers' windows. *(Stage 1)*
- **D-133:** Supabase replaced by Cognito (Auth) and Neon (identity), because
  it offers no affordable AZ- or region-level HA; Cognito multi-Region
  replication for the standby. *(Stage 1)* Secrets read from SSM at cold
  start. *(Stage 2)*
- **D-134:** all of chat's events go through the outbox; the relay is a safety
  net, not the delivery path. *(Stage 3)*
- **D-135:** active-active rejected, for the reasons in §3.2.
- **D-137:** a Stage 0.5 foundation — canary deploys, API and event contracts,
  a recorded baseline — is the gate for every architecture change after it.
  *(Stage 0.5)*
- **D-138:** an SLA is derived from measured SLOs and capped by the dependencies'
  composite; none is offered over a dependency without one. *(Stage 6)*
- **D-139:** AppSync Events replaces the API Gateway WebSocket, `chat-ws`,
  the connections table and the `realtime` fan-out; one inbox channel per user,
  published by chat right after commit; push for members offline. *(Stage 5)*
- **D-136:** the HTTP services run on ECS Fargate in a VPC behind API Gateway's
  VPC Link: no ALB, no NAT Gateway, one container; event-driven work stays on
  Lambda. Variance from AGENTS rule 1 and D-02/D-42, scoped to this.
  *(Stage 4)*

---

## 13. Open questions

1. Cognito multi-Region failover mechanics: does the replica pool keep the
   pool id and issuer? Does a refresh token issued in Singapore work in
   Sydney? (cognito-migration.md §8.1)
2. The `uid` claim through replication: is the pre-token-generation trigger
   replicated, or must it be deployed in Sydney too? (It is in Terraform
   either way.)
3. Measure Neon logical replication's actual CU-hours at this load before
   paying for Launch.
4. Which Neon plan publishes an uptime SLA, and at what level? That decides
   whether Stage 6 can publish an SLA at all.
5. AppSync Events: batch publish limits and quotas; resubscribe after a
   region failover; a Swift client for macOS without Amplify.
6. Re-check Aurora DSQL in 2027: foreign keys and sequences were added
   recently; triggers are what still blocks it.

---

## Sources

Verified in a deep-research pass (three-way adversarial verification) on
2026-10-29, except where marked ≈.

- API Gateway DNS failover and health checks:
  https://docs.aws.amazon.com/apigateway/latest/developerguide/dns-failover.html
- Multi-region DR for API Gateway WebSocket APIs:
  https://aws.amazon.com/blogs/architecture/multi-region-disaster-recovery-for-amazon-api-gateway-websocket-apis/
- Data-plane versus control-plane failover:
  https://aws.amazon.com/blogs/architecture/implementing-multi-region-disaster-recovery-using-event-driven-architecture/
- Pilot light and warm standby:
  https://aws.amazon.com/blogs/architecture/disaster-recovery-dr-architecture-on-aws-part-iii-pilot-light-and-warm-standby
- Neon read replicas (same region only):
  https://neon.com/docs/introduction/read-replicas
- Neon-to-Neon logical replication:
  https://neon.com/docs/guides/logical-replication-neon-to-neon
- Neon restore window: https://neon.com/docs/introduction/restore-window
- Supabase read replicas: https://supabase.com/docs/guides/platform/read-replicas
- Supabase billing: https://supabase.com/docs/guides/platform/billing-on-supabase
- Supabase backups: https://supabase.com/docs/guides/platform/backups
- Aurora DSQL unsupported features:
  https://docs.aws.amazon.com/aurora-dsql/latest/userguide/working-with-postgresql-compatibility-unsupported-features.html
- How the DSQL SQL dialect differs:
  https://aws.amazon.com/blogs/database/dsql-sql-dialect-how-amazon-aurora-dsql-differs-from-single-instance-postgresql
- ≈ Route 53 health check prices: https://stormit.cloud/blog/amazon-route-53-pricing
- ≈ NAT Gateway rate in Singapore: https://egresscost.com/aws/ap-southeast-1
- ≈ S3 replication cost:
  https://aws.amazon.com/blogs/storage/monitor-data-transfer-costs-related-to-amazon-s3-replication
- ≈ Supabase Pro and compute: https://makerkit.dev/blog/saas/supabase-pricing
- Supabase Multigres (HA, private alpha, no SLA): https://supabase.com/docs/guides/database/multigres.md
- Cognito pricing (Essentials, multi-Region replication add-on): https://aws.amazon.com/cognito/pricing/
- Cognito multi-Region replication: https://aws.amazon.com/about-aws/whats-new/2026/06/amazon-cognito-multi-region/
- Cognito 99.9 % SLA: https://aws.amazon.com/about-aws/whats-new/2019/01/amazon-cognito-announces-99-9-service-level-agreement/
- ≈ AWS WAF pricing: https://aws.amazon.com/waf/pricing
- ECS without an ALB:
  https://aws.amazon.com/blogs/architecture/field-notes-integrating-http-apis-with-aws-cloud-map-and-amazon-ecs-services
- fck-nat: https://github.com/AndrewGuenther/fck-nat
- AppSync pricing (Events): https://aws.amazon.com/appsync/pricing/
- AppSync Events overview: https://docs.aws.amazon.com/appsync/latest/eventapi/event-api-welcome.html
- AppSync Events handlers: https://docs.aws.amazon.com/appsync/latest/eventapi/channel-namespace-handlers.html
- Four ways to do serverless WebSockets: https://theburningmonk.com/2024/04/here-are-four-ways-you-can-implement-websockets-using-serverless/
- Lambda SnapStart for container images: https://aws.amazon.com/about-aws/whats-new/2026/07/aws-lambda-snapstart-container/
- X-Ray service integrations (SNS/SQS trace linking): https://docs.aws.amazon.com/xray/latest/devguide/xray-services.html
- Chat system design reference: https://handbook-hld.pages.dev/curriculum/case-studies/chat-system/
