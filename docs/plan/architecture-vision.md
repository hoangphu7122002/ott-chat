# Architecture vision — region-level HA, security, fault tolerance

Written for: the team, and §6 of the report (trade-off analysis).
**Status:** proposal · **Date:** 2026-10-29 · **Builds on:** D-129, D-130,
[`compute-migration.md`](./compute-migration.md)

Nothing here is built yet. The document gives **four architectures, each
upgrading the one before**:

| Stage | Name | What it adds |
|---|---|---|
| 0 | today | the deployed system after D-129/D-130 |
| 1 | **HA** | a second region that can take over |
| 2 | **Security** | Stage 1 with the doors closed |
| 3 | **Fault tolerance** | Stage 2 that notices, recovers and proves it can |

Each stage is a complete, deployable architecture. Stopping after any of
them leaves a coherent system.

---

## 0. In one page

1. **Today the system survives an AZ, not a region.** Every AWS service it uses
   is multi-AZ by default, but everything sits in `ap-southeast-1`. Supabase
   and both Neon projects are single-region, and none has an outside backup.
2. **The ceiling is the data tier, not compute.** Lambda, API Gateway and SQS
   cost nothing idle, so a second region's compute is nearly free. Moving a
   Postgres database across regions is what costs money or engineering time.
3. **Stage 1 (HA):** a warm standby in Sydney, failed over by Route 53 health
   checks. The data reaches it through hourly backups copied across regions.
   **RTO ≤ 2 h, RPO ≤ 1 h**, for about $3–5/month.
4. **Stage 2 (Security):**
   - secrets out of Lambda environments;
   - asymmetric JWT;
   - least-privilege database roles;
   - throttling;
   - one-time WebSocket tickets;
   - audit and alerting.

   About $0 extra, or about $8–14 with WAF and GuardDuty.
5. **Stage 3 (Fault tolerance):**
   - no event can be lost (the whole outbox);
   - clients recover by themselves;
   - SLOs raise alarms;
   - a monthly restore drill shows the RTO is real.

   About $1 extra.
6. **Rejected: active-active.** Chat's global `seq` ordering does not survive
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
| F3 | **Supabase project lost or corrupted** | nobody can sign in; identity data gone | **Stage 1** (backups) |
| F4 | Neon project lost, or a bad `DELETE` | history gone; Neon Free restores 6 h back (≤ 1 GB) | **Stage 1** (backups) |
| F5 | Leaked Lambda configuration | DB URLs, JWT secret, CloudFront key, service token in plain env | **Stage 2** |
| F6 | Flood, brute force, token in a log | no rate limit; JWT in the WebSocket query string | **Stage 2** |
| F7 | An alarm fires | nobody is told (`alarm_actions = []`) | **Stage 2** |
| F8 | `MessageSent`/reaction publish fails | live delivery and counts miss it | **Stage 3** |
| F9 | Neon quota exhausted · Supabase paused | that database is down until month end, or until a manual restore | **Stage 3** |
| F10 | A backup that never restores | discovered on the worst day | **Stage 3** (drill) |
| F11 | A media object deleted or overwritten | gone (no versioning) | Stage 1 (media) · Stage 3 (web) |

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
| Live delivery | post time − `occurredAt` (realtime) | **p95 < 3 s** (4.2 s today) | Stage 3 |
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

## 4. Stage 1 — HA: a region that can take over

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
┌─ DATA · primary ─────────────────────┐      ┌─ ★ DATA · standby (restore) ─────────┐
│ Supabase SG · identity + Auth        │──1h─►│ Supabase Sydney (Free, kept awake)   │
│ Neon ott-chat SG                     │──1h─►│ Neon ott-chat Sydney (empty, Free)   │
│ Neon ott-analytics SG                │─24h─►│ Neon ott-analytics Sydney (empty)    │
│ optional: chat logical replication   │─────►│ Neon ott-chat replica (Launch plan)  │
└──────────────────────────────────────┘      └──────────────────────────────────────┘
     dumps travel through the S3 backups (CRR); restored into the standby on the day
```

★ = new in this stage.

CloudFront stays the one front door. Its web origin is an **origin group**,
S3 Singapore → S3 Sydney, which covers GET only and so suits the SPA.
`/api/v1/*` points at `api.chat.phufamily.com`, so it follows the DNS
failover.

**Standby region: Sydney (`ap-southeast-2`).** Neon, Supabase and every AWS
service used here are available there. Keeping the *whole* standby in one
region avoids cross-region calls after a failover. A US standby works the same
way: choose `us-east-1` for everything.

### 4.1 Compute and edge — nearly free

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

### 4.2 Data — the actual decision

| Database | Stage 1 baseline | Optional upgrade |
|---|---|---|
| **Supabase** (identity + Auth) | hourly `pg_dump` of `auth.users`, `auth.identities`, `identity.*` → S3 → restored into a **standby Free project in Sydney**; the restore job also keeps the standby from pausing | Supabase Pro + PITR ≈ $100/month (rejected) |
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

**The JWT question.** Each Supabase project signs its own tokens.
- Services accept an **issuer list** (primary + standby). `verifyAccessToken`
  is already a port.
- Users signed in before a failover must sign in again. Their password works,
  because `auth.users` carries the hash.
- Stage 2 moves the signing to asymmetric keys, so services need no secret
  for either project.

### 4.3 Failover runbook (target ≤ 2 h)

1. Declare the incident. Freeze writes in Singapore if it is still reachable:
   set chat's writers to concurrency 0, as `cutover-chat.sh pause` does.
2. Restore the latest dumps into the Sydney Supabase and Neon projects with
   `scripts/dr-restore.sh`, built from the cut-over scripts.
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

**Done when:** a dump exists in Sydney less than an hour old; Route 53 fails
over when the canary's alarm is forced; Sydney serves the three smokes after
a restore.

---

## 5. Stage 2 — Security: the same system, doors closed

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
| S2 | **Asymmetric JWT (JWKS)**; services hold no signing secret | a leaked `SUPABASE_JWT_SECRET` forging any user | $0 |
| S3 | **Least-privilege DB roles**: `*_app` with DML on its own schema; `*_owner` only for migrations; one role per service on Supabase too | one compromised function reaching all data | $0 |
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

## 6. Stage 3 — Fault tolerance: notice, recover, prove it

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
| T6 | **Early warnings**: Neon quota at 80 CU-h; backup freshness (newest dump > 2 h); Supabase pause risk | F9 seen before it bites | $0 |
| T7 | S3 web versioning; noncurrent versions expire after 30 days | F11 for the SPA | cents |

**Done when:**
- killing the SNS publish in a test leaves every event delivered within a
  minute;
- the drill has passed twice in a row;
- each SLO alarm has fired once on purpose and reached an inbox.

---

## 7. Compute: ECS and VPC stays a separate, optional decision

The ECS/VPC design in the earlier analysis remains the cheapest highly
available shape for containers:
- API Gateway HTTP API → **VPC Link + Cloud Map**, no ALB;
- two AZs, ARM, one Fargate task plus one Fargate Spot task;
- public IPv4 or `fck-nat`, no NAT Gateway;
- S3 and DynamoDB gateway endpoints;
- cost: **≈ $20/month** for one combined container, **≈ $60/month** for three
  services.

**It raises no ceiling in §2.** The data tier sets the ceiling. It also adds a
second deployment model (compute-migration.md §C). Adopt it under its own
decision, only if the brief rewards containers.

---

## 8. Cost by stage

Estimates in Singapore. Items marked ≈ were not verified against current
pricing pages; confirm them when building.

| Item | Stage 0 | + Stage 1 | + Stage 2 | + Stage 3 |
|---|---|---|---|---|
| Today's stack | ≈ $0.50 | | | |
| Route 53 hosted zone + 2 health checks | | ≈ $1.50–3 | | |
| Canary, backup and standby Lambdas; standby stack idle | | ≈ $0 | | |
| S3 backups, versioning, CRR (MB scale) | | < $1 | | |
| Neon standby (Free) · Supabase standby (Free) | | $0 | | |
| SSM/KMS (AWS-managed keys), CloudTrail management events | | | $0 | |
| CloudWatch alarms beyond the free 10, custom metrics | | | | ≈ $1 |
| **Cumulative / month** | **≈ $0.50** | **≈ $3–5** | **≈ $3–5** | **≈ $4–6** |
| *Optional:* Neon Launch for chat replication · WAF · GuardDuty · ECS | | ≈ $19–25 | ≈ $9–14 | ≈ $20 (ECS) |

---

## 9. Decisions this would record

- **D-131:** warm standby in `ap-southeast-2`; manual failover of the data
  tier; RPO 1 h and RTO 2 h as targets. *(Stage 1)*
- **D-132:** backups owned by the project in S3 (Object Lock, CRR), not only
  the providers' windows. *(Stage 1)*
- **D-133:** asymmetric JWT and an issuer list across Supabase projects;
  secrets read from SSM at cold start. *(Stage 2)*
- **D-134:** all of chat's events go through the outbox; the relay is a safety
  net, not the delivery path. *(Stage 3)*
- **D-135:** active-active rejected, for the reasons in §3.2.

---

## 10. Open questions

1. Does the Supabase account still have a free slot? Free allows **2 active
   projects across all orgs**, and the family-shop projects may use one. A
   paused project does not count.
2. What is the cheapest correct way to move `auth.users` and `auth.identities`
   into the standby: a scheduled dump of those two tables, or Supabase's
   migration tooling? Does the standby need its own Site URL and redirect
   settings?
3. Measure Neon logical replication's actual CU-hours at this load before
   paying for Launch.
4. Re-check Aurora DSQL in 2027: foreign keys and sequences were added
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
- ≈ AWS WAF pricing: https://aws.amazon.com/waf/pricing
- ECS without an ALB:
  https://aws.amazon.com/blogs/architecture/field-notes-integrating-http-apis-with-aws-cloud-map-and-amazon-ecs-services
- fck-nat: https://github.com/AndrewGuenther/fck-nat
