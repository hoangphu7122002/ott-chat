# Architecture vision — region-level HA, realtime, security, fault tolerance

Written for: the team, and §6 of the report (trade-off analysis).
**Status:** proposal · Stage 6 (§10) is **being built as a dev experiment, switched off by default** (D-164, 2026-11-19; [`ecs-experiment.md`](./ecs-experiment.md)) · **Date:** 2026-10-30 · **Builds on:** D-129, D-130,
[`compute-migration.md`](./compute-migration.md)

Nothing here is built yet. The aim is a **better architecture, not a bigger
one**: every stage removes a named failure mode or closes a measured gap, and
anything that only adds parts is cut (§3.4). The stages, each upgrading the one
before:

| Stage | Name | What it adds |
|---|---|---|
| 0 | today | the deployed system after D-129/D-130 — the starting point |
| 0.5 | **Foundation** | verified deploys and a measured baseline: the gate every later stage passes |
| 1 | **HA** | Supabase replaced by Cognito + Neon; a second region that can take over |
| 2 | **Realtime** | managed pub/sub (AppSync Events) published right after commit — NFR-1 met |
| 3 | **Security** | the same system with the doors closed |
| 4 | **Fault tolerance** | it notices, recovers, and proves it can |
| 5 | **Operate** | SLOs, an error-budget policy, and capacity triggers decided by the numbers |
| 6 | **Compute** *(a target, not a step)* | the HTTP services on ECS Fargate in a VPC — **built only when Stage 5's measurements trigger it** |

Each stage is a complete, deployable architecture. Stopping after any of
them leaves a coherent system. Stages 0.5–5 cost **≈ $4–6/month** in total.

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
   - every deploy runs the smokes and rolls itself back when they fail;
   - contract checks (`oasdiff`, event `schemaVersion`);
   - a load test that records the **baseline**: delivery is 4.2 s today against
     NFR-1's 200 ms;
   - X-Ray tracing across the event path;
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
5. **Stage 2 (Realtime):** the one NFR far off — delivery is 4.2 s against
   200 ms. **AWS AppSync Events** replaces the API Gateway WebSocket,
   `chat-ws`, the connections table and the `realtime` fan-out. chat publishes
   to each member's `/inbox/{uid}` channel right after commit; AppSync does the
   fan-out. It comes **before** security and fault tolerance so that neither
   hardens a WebSocket stack about to be deleted. About $0 net.
6. **Stage 3 (Security):**
   - secrets out of Lambda environments;
   - asymmetric JWT (Cognito's);
   - least-privilege database roles;
   - throttling;
   - audit and alerting.

   About $0 extra, or about $8–14 with WAF and GuardDuty.
7. **Stage 4 (Fault tolerance):**
   - no event can be lost (the whole outbox);
   - clients recover by themselves;
   - a few alarms that matter, not many that cry wolf;
   - a monthly restore drill shows the RTO is real.

   About $1 extra.
8. **Stage 5 (Operate):** SLOs from 30–90 days of data, an error-budget
   policy, and **capacity triggers written down in advance**. No SLA yet:
   Neon Free publishes none, and the product's SLA cannot exceed its
   dependencies' (§9).
9. **Stage 6 (Compute), a target after measurement:** the three HTTP services
   in one container on ECS Fargate, in a two-AZ VPC, reached through API
   Gateway's **VPC Link** (no ALB) and leaving through public IPs (no NAT
   Gateway). About $20/month — **five times everything before it** — and it
   does not raise the HA ceiling. So it is designed now and built only when a
   Stage 5 trigger fires: cold starts measurably breaking the API p95, Lambda
   costing more than a Fargate pair, or connections exhausting Neon.
10. **Rejected: active-active.** Chat's global `seq` ordering does not survive
   two writers. Aurora DSQL has no triggers. Supabase Auth cannot be
   replicated on a budget (§3.2). **Cut as over-engineering:** §3.4.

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
| F5 | Leaked Lambda configuration | DB URLs, JWT secret, CloudFront key, service token in plain env | **Stage 3** |
| F6 | Flood, brute force, token in a log | no rate limit; JWT in the WebSocket query string | **Stage 3** (throttling) · Stage 2 (no token in a URL) |
| F7 | An alarm fires | ~~nobody is told~~ built 2026-11-19: the critical alarms e-mail the team through SNS `ott-alerts-dev` (D-160) | **built** (S5, e-mail half) |
| F8 | `MessageSent`/reaction publish fails | live delivery and counts miss it | **Stage 4** |
| F9 | Neon quota exhausted | that database is down until month end | **Stage 0.5** (alarm) · Stage 4 (early warning) |
| F10 | A backup that never restores | discovered on the worst day | **Stage 4** (drill) |
| F11 | A media object deleted or overwritten | gone (no versioning) | Stage 1 (media) · Stage 4 (web) |
| F12 | **A bad deploy** | reaches every request; rollback is by hand | **Stage 0.5** (smokes + automatic rollback) |
| F13 | **A breaking API or event change** | packaged apps (macOS, Android) cannot be force-updated; old consumers fail | **Stage 0.5** (contracts) |
| F14 | A surprise bill, or a quota silently hit | found on the invoice | **Stage 0.5** (budgets, quota alarm) |
| F15 | "Faster" or "more reliable" with no before/after | nothing to show | **Stage 0.5** (baseline) |
| F16 | **Live delivery 4.2 s** against NFR-1's 200 ms | messages feel late; four hops, two of them queues, one a cold start | **Stage 2** |

---

## 2. Targets

| Scenario | RTO | RPO | Met at |
|---|---|---|---|
| AZ outage | 0 | 0 | Stage 0 |
| **Region outage** | **≤ 2 h** (warm standby, manual go) | **≤ 1 h** | Stage 1 |
| Region outage, chat, optional | ≤ 30 min | seconds | Stage 1 + Neon logical replication |
| Accidental delete or corruption | ≤ 1 h | ≤ 1 h (≤ 6 h in place on Neon) | Stage 1 |
| Provider account loss | ≤ 1 day | ≤ 1 h | Stage 1 (backups in **our** S3, two regions) |
| An RTO that has been **proven**, not estimated | measured monthly | — | Stage 4 |

| SLO (monthly) | SLI | Target | Alerted from |
|---|---|---|---|
| API availability | non-5xx ÷ all (API Gateway) | **99.5 %** (≈ 3.6 h budget) | Stage 4 |
| API latency | API Gateway p95 | **< 500 ms** | Stage 4 |
| Live delivery | post time − `occurredAt` (realtime) | **p50 < 200 ms (NFR-1), p95 < 1 s** (4.2 s today) | met by Stage 2 · alarmed in Stage 4 |
| Event lag | `ApproximateAgeOfOldestMessage` | **< 60 s** | Stage 4 |
| Event loss | DLQ depth | **0** | Stage 3 (email) |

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

### 3.4 What was cut, and why

An earlier draft of this vision had more in it. These were removed because
they added parts without closing a failure mode or a measured gap at this
scale (≈ 10–200 users):

| Cut | Why | Instead |
|---|---|---|
| **ECS Fargate as a step** | ≈ $20/month, five times everything else; does not raise the HA ceiling; its main gain (no cold start on HTTP) is unmeasured | **Stage 6, a target** built when a Stage 5 trigger fires |
| **Canary at 10 % traffic** | with a handful of users, 10 % of requests is zero; the alarm that should roll it back never sees a failure | smokes against the new version, then automatic rollback of the alias (Stage 0.5) |
| **WebSocket hardening and failover**: one-time tickets, latency tuning of the Lambda fan-out, a custom `ws.` domain per region | Stage 2 deletes that stack; the work would be thrown away | Realtime moved before Security and Fault tolerance |
| **SnapStart for consumers** | after Stage 2 no consumer is on a path a user waits for; it also forces container-image packaging | — |
| **SNS → EventBridge with archive/replay** | a bus migration for a replay the outbox tables and `cutover-* copy` already give | open question 6 |
| **Push notifications (FCM/APNS)** | a product feature, not an architecture property; adds device tokens, a Lambda and $99/year | product backlog |
| **Multi-window burn-rate alarms** | at this traffic a 1-hour window holds a few dozen requests; one failure crosses 14.4× | single-threshold alarms on availability, p95, DLQ and lag (Stage 4) |
| **Backups to Glacier IR** | MB-scale dumps; Glacier IR bills a 90-day minimum | S3 Standard, Object Lock 30 days, CRR |
| **A scheduled Lambda for the restore drill** | a monthly task run by a person needs no infrastructure | `make dr-drill` |
| **A published SLA** | no customers to promise to, and Neon Free publishes no SLA to build on | SLOs; an SLA is a capacity trigger (Stage 5) |

---

## 4. Stage 0.5 — Foundation: change safely, measure first

```
┌─ CHANGE · every pull request ──────────────────────────────────────────────────────┐
│ make ci-full: types · lint · arch rules · unit · integration · supply chain        │
│ ★ oasdiff against the published OpenAPI: a breaking change fails (NFR-17/20)       │
│ ★ event contract check: every event carries schemaVersion; a change bumps it       │
└─────────┬──────────────────────────────────────────────────────────────────────────┘
          ▼
┌─ DEPLOY · verified, rolled back on its own ────────────────────────────────────────┐
│ migrations first, forward-only (D-93) — the old code survives the new schema       │
│ new version ─► ★ smokes against the deployed stack ─► alias `live` moves           │
│ ★ smokes fail, or the Errors alarm fires within 10 min ─► alias moves back         │
└─────────┬──────────────────────────────────────────────────────────────────────────┘
          ▼
┌─ VERIFY · the gate every later stage must pass ────────────────────────────────────┐
│ smokes: realtime · moderation · statistics                                         │
│ ★ load test (k6): 200 sockets + sends ─► NFR-1 delivery p50/p95, NFR-3             │
│ ★ BASELINE recorded: delivery p50/p95 · API p95 · error rate · cost/month          │
└─────────┬──────────────────────────────────────────────────────────────────────────┘
          ▼
┌─ OBSERVE · what the stages after this are measured with ───────────────────────────┐
│ ★ X-Ray active tracing: one message followed across SNS ─► SQS ─► λ                │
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
| F1 | **Verified deploys**: `deploy-service.sh` publishes the new version, runs the smokes against it, then moves the `live` alias; it moves the alias back when the smokes fail or the function's Errors alarm fires within 10 minutes. (A 10 % canary was cut: at this traffic it sees no requests, §3.4) | a bad deploy is undone in minutes without a person | $0 |
| F2 | **API contract**: OpenAPI generated from the route tables and published per release; `oasdiff` fails a PR that breaks it (NFR-17/20, D-28 un-deferred) | a packaged app that cannot be force-updated keeps working | $0 |
| F3 | **Event contract**: `schemaVersion` on every event envelope; consumers ignore a version they do not know instead of failing; a contract test per producer | events can evolve (Stage 1 changes identity's, Stage 4 chat's) without breaking a consumer | $0 |
| F4 | **Load test** (k6 script in `tests/load`): 200 sockets + a send rate, against dev | NFR-1 and NFR-3 measured, not asserted | $0 (run from a laptop) |
| F5 | **Baseline record** in `docs/ops/baseline.md`: delivery p50/p95, API p95, error rate, cost per month, with the date and commit | the yardstick every stage's done-when compares with | $0 |
| F6 | **X-Ray across the event path** (NFR-14): active tracing on every function, and the X-Ray SDK on publishers. SNS→Lambda and SQS→Lambda link traces natively, so a message is followed from send to socket without hand-carried ids; `traceId` stays in the envelope only for logs | one message followed end to end | ≈ $0 (100,000 traces/month free) |
| F7 | **AWS Budgets** ($10 and $30 alerts) and the **Neon CU-hour quota** alarm, by email | no surprise bill; no database suspended unnoticed | $0 (two budgets are free) |
| F8 | **requirements.md updated**: NFR-16 restated as the costs in §11; new NFRs for RPO/RTO (§2) and privacy (data export, retention) | the requirements say what the architecture now promises | $0 |

**Done when:**
- a deliberately broken Lambda version is rolled back on its own;
- a PR that removes a response field fails `oasdiff`;
- a consumer given `schemaVersion: 99` acknowledges it and does not fail;
- `docs/ops/baseline.md` holds the first load-test numbers;
- a test alarm reaches an inbox.

**The gate it gives Stages 1–6.** A stage is done only when, on top of its own
done-when:
- the smokes pass;
- the load test does **not regress** the baseline (Stage 2 must improve
  NFR-1);
- every deploy went through the verified path.

---

## 5. Stage 1 — HA: a region that can take over

```
┌─ CLIENTS ──────────────────────────────────────────────────────────────────────────┐
│ web · macOS · Android  ─►  ★ api.chat.phufamily.com · /config.json (CloudFront)    │
└─────────────────────────────────────────┬──────────────────────────────────────────┘
                                          ▼
┌─ ★ DNS · Route 53 failover records ────────────────────────────────────────────────┐
│ health check ◄─ CloudWatch alarm ◄─ canary λ (sign in + send, every minute)        │
│ PRIMARY ◄──────────────────────────────────────────────────────────► SECONDARY     │
└─────────┬────────────────────────────────────────────────────────────────┬─────────┘
          ▼                                                                ▼
┌─ ACTIVE · ap-southeast-1 ────────────┐      ┌─ ★ STANDBY · ap-southeast-2 Sydney ──┐
│ ★ custom domain (HTTP API), ACM      │      │ same Terraform, same code            │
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
     WebSocket: no custom domain, no failover work — Stage 2 replaces it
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

1. **A custom domain** for the HTTP API in both regions, each with an ACM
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
4. **WebSocket: no failover work here.** Stage 2 replaces it with AppSync
   Events, which gets its own custom domain. Until then the standby's
   WebSocket URL is served in `/config.json`, and clients catch up with
   `/sync?since=<seq>` after reconnecting. The connections table is not
   replicated: it holds rebuildable TTL'd state.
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

> **Built early, in part — [D-151](../decisions.md), [`backup-restore.md`](../ops/backup-restore.md).** A daily Node
> `COPY` dump of all three databases to a versioned S3 bucket, a freshness alarm and a restore drill: RPO ≤ 24 h, no
> Object Lock, no CRR, `make db-restore-drill` instead of `make dr-drill`. The hourly cadence, Object Lock and the
> Sydney copy below are still to do; the runbook lists the steps and their cost.
>
> **Region DR as decided, [D-162](../decisions.md), [`disaster-recovery.md`](../ops/disaster-recovery.md).** Backups stay
> **daily** (RPO ≤ 24 h, not the hourly cadence above), no Neon logical replication, no Supabase sync: a pilot light
> with no Lambda running, and empty Neon and Supabase projects in Sydney restored from the replicated dump.

Backups go to an S3 bucket with **versioning**, **Object Lock (governance, 30
days)**, noncurrent versions expiring after 30 days, and **CRR to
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

## 6. Stage 2 — Realtime: delivered in milliseconds

```
┌─ CLIENTS · web · macOS · Android ──────────────────────────────────────────────────┐
│ subscribe  wss ─► ★ AppSync Events  /inbox/{uid}   (Cognito access token)          │
│ catch up after any gap: GET /sync?since=<last seq>  (unchanged, FR-9)              │
│ heartbeat every 60 s over HTTP ─► presence (below)                                 │
└─────────┬──────────────────────────────────────────────────────────────────────────┘
          ▲ delivered (managed fan-out)
┌─ ★ AppSync Events API · namespace `inbox` · ★ events.chat.phufamily.com ───────────┐
│ onSubscribe: the channel uid must equal the token uid ─► else rejected             │
│ onPublish: passes through · WAF-capable · CloudWatch metrics and logs              │
└────────────────────────────────────────────────────────────────────────────────────┘
          ▲ ★ HTTP publish (IAM), batched, right after commit — the fast path
┌─ λ chat (as today) ────────────────────────┐    ┌─ presence · DynamoDB (TTL) ──────┐
│ commit the message                         │    │ lastHeartbeat per user, 60 s TTL │
│ ─► publish to every member inbox           │    │ who is online, shown in the UI   │
│ ─► typing / read receipts the same way     │    │ (D-10, pull presence, kept)      │
│     (typing: 1 per 3 s, groups < 10, D-11) │    │                                  │
└─────────┬──────────────────────────────────┘    └──────────────────────────────────┘
          │ SNS MessageSent (unchanged) ─► notification · analytics · moderation
          ▼
┌─ REMOVED ──────────────────────────────────────────────────────────────────────────┐
│ API GW WebSocket · λ chat-ws · DynamoDB ott-connections · λ realtime fan-out       │
│ the per-connection PostToConnection loop · the JWT in the WebSocket URL            │
└────────────────────────────────────────────────────────────────────────────────────┘
```

★ = new in this stage.

**Why a stage of its own, and why this early.** Delivery is the one NFR far
off: **4.2 s
measured against NFR-1's 200 ms**. The path today is chat → SNS → SQS →
`realtime` Lambda (cold) → look up connections in DynamoDB → one
`PostToConnection` per socket. Every hop is a queue or a cold start, and the
fan-out is our own code. It comes straight after Stage 1 because it needs
Cognito, and because Security and Fault tolerance would otherwise harden a
WebSocket stack that this stage deletes.

**AWS AppSync Events** (GA 03/2025) is managed WebSocket pub/sub.
- AWS runs the connections and the broadcast. Clients subscribe to channels
  grouped in namespaces.
- **Cognito is a built-in auth mode**: it fits the Stage 1 move. The token
  travels in the connection header, never in a URL.
- An `onSubscribe` handler can reject a subscription. Each user subscribes only
  to their own `/inbox/{uid}`, checked against the token's `uid` claim, with no
  database lookup.
- A backend publishes over HTTP (IAM), in batches.
- Logs, metrics and WAF are built in.

| Choice | Instead of | Why |
|---|---|---|
| **One inbox channel per user**, published by chat | one channel per conversation | authorising a conversation channel needs a membership lookup on every subscribe; an inbox needs only the token. Multi-device works: each device subscribes to the same inbox |
| **Publish right after commit**, from the chat Lambda that wrote the message | SNS → SQS → Lambda | no queue and no consumer cold start on the user-visible path: the publisher is the request already running. A missed publish is caught by the client's `/sync` today and by the outbox from Stage 4 (T1) |
| **Typing and read receipts** through the same inbox publish | separate WebSocket routes | one delivery mechanism. D-11's limits stay: 1 typing event per 3 s, none in groups of 10 or more |
| **Presence kept as pull** (HTTP heartbeat → DynamoDB TTL, D-10) | AppSync connection state | AppSync does not expose who is connected |

**Cost.**
- AppSync Events: **$1 per million operations** (each publish, each delivered
  message, subscribe and connect; metered in 5 KB increments), and **$0.08 per
  million connection-minutes**.
- API Gateway WebSocket charges ≈ $1 per million messages and ≈ $0.25 per
  million connection-minutes.
- At 200 users online 8 h a day (≈ 2.9 M connection-minutes), that is ≈ $0.23
  against ≈ $0.72. **About the same or less**, and the DynamoDB connections
  table and two Lambdas go away.
- Push notifications for offline members are a product feature, not part of
  this stage (§3.4).

### 6.1 Building it

| # | Step | Done when |
|---|---|---|
| R1 | Terraform: Event API (Cognito + IAM auth), namespace `inbox` with the `onSubscribe` rule, a custom domain (`events.chat.phufamily.com`) for failover | subscribing to another user's inbox is rejected |
| R2 | `ConnectionPoster` port gets an **AppSync publisher** adapter in chat; publish after commit to every member's inbox, batched. **Dual-run**: the old fan-out still runs | both paths deliver; the load test shows the new one's latency |
| R3 | Clients subscribe to their inbox over the AppSync protocol (web and Android: a small WebSocket client or Amplify's `events`; macOS: `URLSessionWebSocketTask` behind the existing port). Behind a remote config flag | each client receives over AppSync with the flag on |
| R4 | Typing and read receipts move to the inbox publish; heartbeat to HTTP | the old WebSocket routes see no traffic |
| R5 | Remove the API Gateway WebSocket, `chat-ws`, `ott-connections`, the `realtime` service, and `smoke-realtime.sh`'s old path | NFR-1 met in the load test: **p50 < 200 ms**, p95 < 1 s |

**Pitfalls to check while building:**
- batch publish limits and the Event API quotas;
- how a client resubscribes after a region failover (custom domain plus
  reconnect);
- message size billing in 5 KB increments (a `MessageDto` with media metadata
  must stay under 5 KB);
- a cold chat Lambda adds its start to the sender's request, not to delivery;
  watch the API p95 (a Stage 6 trigger).

---

## 7. Stage 3 — Security: the same system, doors closed

```
┌─ CLIENTS ──────────────────────────────────────────────────────────────────────────┐
│ web · macOS · Android        ★ Android tokens in the Keystore, not Preferences     │
│ HTTPS ─► CloudFront          WSS ─► AppSync (Cognito token, never in a URL)        │
└─────────┬──────────────────────────────────────────────────────────────────────────┘
          ▼
┌─ EDGE · CloudFront ────────────────────────────────────────────────────────────────┐
│ ★ AWS WAF (optional): rate rule + managed set                                      │
│ origin-verify header, only CloudFront has it                                       │
└─────────┬──────────────────────────────────────────────────────────────────────────┘
          ▼
┌─ COMPUTE · both regions (same Terraform) ──────────────────────────────────────────┐
│ ★ API GW throttling per route  +  per-user limit (DynamoDB, TTL)                   │
│ ★ JWT verified with Cognito JWKS (RS256): no signing secret in any Lambda          │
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
| S2 | **Asymmetric JWT (JWKS)**, done by construction once Cognito signs (RS256, Stage 1); remove the last `SUPABASE_JWT_SECRET` and the HS256 path | a leaked shared secret forging any user | $0 |
| S3 | **Least-privilege DB roles**: `*_app` with DML on its own schema; `*_owner` only for migrations; one role per service on `ott-identity` too | one compromised function reaching all data | $0 |
| S4 | **API Gateway throttling** per route, plus a per-user limit in DynamoDB (D-44, never built) | F6 — spam, brute force, a runaway bill | $0 |
| S5 | **Alerting and audit**: one SNS topic with email wired to every alarm; CloudTrail management events to an Object-Locked bucket. *The alerting half is built (2026-11-19, D-160): one topic, wired to the critical alarms only; CloudTrail is not.* | F7 | $0 |
| S6 | Android tokens in the Keystore (Capacitor secure storage) instead of Preferences | token theft from a rooted or backed-up device | $0 |
| S7 | Neon Free has no IP allow-list (Scale only): long random passwords, `sslmode=require`, a rotation runbook | — | $0 |
| S8 | *Optional:* AWS WAF in front of CloudFront (rate rule + managed common rules) | L7 floods, common exploits | ≈ $8–10 |
| S9 | *Optional:* GuardDuty after its 30-day trial | anomalous API use | ≈ $1–4 |

**No VPC for the Lambda tier** (D-42 stands):
- Nothing listens on a port.
- The databases are SaaS reached over TLS either way; PrivateLink to Neon is
  Business/Enterprise only.
- A NAT gateway costs ≈ $43/month per AZ in Singapore and buys no protection
  here.

The model is **zero trust**: every hop is authenticated (JWT, IAM, origin
header, service token, TLS), rather than trusted for being inside a network.

**Done when:**
- no secret value appears in any `aws lambda get-function-configuration`;
- a forged HS256 token is refused;
- `chat_app` cannot write `analytics.*`;
- an alarm reaches an inbox.

---

## 8. Stage 4 — Fault tolerance: notice, recover, prove it

```
┌─ WRITE PATH · chat ────────────────────────────────────────────────────────────────┐
│ λ chat ── one transaction ──► chat.messages + ★ chat.outbox (MessageSent, …)       │
│ after commit: publish to AppSync + SNS at once, mark the row (fast path)           │
└─────────┬──────────────────────────────────────────────────────────────────────────┘
          ▼ ★ λ chat-outbox, every minute: republishes rows the fast path missed
┌─ BUS · SNS ─► SQS + DLQ per consumer ──────────────────────────────────────────────┐
│ idempotent consumers: (event_id, handler) claims · newest-wins snapshots           │
│ retries ×4 with visibility timeout, then DLQ · redrive after a fix (D-57)          │
└─────────┬─────────────────────────────────────────────────┬────────────────────────┘
          ▼                                                 ▼
┌─ CLIENT RECOVERY ────────────────────────┐    ┌─ ★ ALARMS (few, not noisy) ────────┐
│ subscription dropped (network,           │    │ canary λ 1/min ─► availability     │
│ app in background, region failover)      │    │ API p95 · delivery p95             │
│ ─► resubscribe with backoff              │    │ DLQ > 0 · oldest age > 60 s        │
│ ─► ★ GET /sync?since=<last seq>          │    │ outbox backlog > 5 min             │
│ ★ checked on web, macOS, Android         │    │ ─► email + Route 53 health check   │
└──────────────────────────────────────────┘    └────────────────────────────────────┘
┌─ ★ DATA SAFETY ────────────────────────────────────────────────────────────────────┐
│ S3 web versioned · old versions expire after 30 d · backups Object Lock (30 d)     │
│ monthly restore drill (make dr-drill): newest dump ─► scratch Neon branch          │
│    ─► neon-check + smokes ─► the measured RTO is written down                      │
│ Neon quota alarm at 80 CU-h · backup freshness alarm (newest dump > 2 h)           │
└────────────────────────────────────────────────────────────────────────────────────┘
```

★ = new in this stage.

| # | Change | Gives | Cost |
|---|---|---|---|
| T1 | **`MessageSent` and reaction events through `chat.outbox`**, in the send's own transaction. The use case still publishes at once after commit (AppSync and SNS), for latency. The once-a-minute relay republishes only rows that publish missed | F8: no event lost, and live delivery stays in milliseconds, not a minute | $0 |
| T2 | **Client recovery** checked on all three clients: resubscribe with backoff after a network drop, the app returning from background, or a failover, then `/sync?since=<last seq>` | no message missed across a drop | $0 |
| T3 | **A few alarms that matter**: availability from the canary, API p95, delivery p95, DLQ > 0, oldest message > 60 s, outbox backlog. Single thresholds; burn-rate windows were cut (§3.4). They feed the Stage 3 email and the Stage 1 health check | §2's SLOs watched, not hoped for | ≈ $0–1 |
| T4 | **Monthly restore drill** (`make dr-drill`, run by a person): restore the newest dump into a scratch Neon branch, run `neon-check` and the smokes, and record the time. A failed drill pages like an outage | F10: the RPO/RTO in §2 are measured | $0 |
| T5 | **Early warnings**: Neon quota at 80 CU-h; backup freshness (newest dump > 2 h); Cognito replication health | F9 seen before it bites | $0 |
| T6 | S3 web versioning; noncurrent versions expire after 30 days | F11 for the SPA | cents |

**Done when:**
- killing the SNS publish in a test leaves every event delivered within a
  minute;
- the drill has passed twice in a row;
- each alarm has fired once on purpose and reached an inbox.

---

## 9. Stage 5 — Operate: decided by the numbers

```
┌─ MEASURE · 30–90 days of SLIs from Stage 0.5 and Stage 4 ──────────────────────────┐
│ monthly availability · p95 latency · delivery p95 · error-budget burn · $/MAU      │
└─────────┬──────────────────────────────────────────────────────────────────────────┘
          ▼
┌─ ★ ERROR-BUDGET POLICY ────────────────────────────────────────────────────────────┐
│ budget left  ─► ship features          budget spent ─► reliability work only       │
│ each incident ─► blameless review ─► a fix, a test or an alarm                     │
└─────────┬──────────────────────────────────────────────────────────────────────────┘
          ▼
┌─ ★ OPTIMISE · with the numbers, not before them ───────────────────────────────────┐
│ cost: Lambda memory · Neon CU · idle windows · $ per MAU                           │
│ performance: the slowest spans in X-Ray · cold paths · DB query plans              │
└─────────┬──────────────────────────────────────────────────────────────────────────┘
          ▼
┌─ ★ CAPACITY TRIGGERS · written down now, acted on when an alarm says so ───────────┐
│ API p95 > 500 ms from cold starts, or λ cost > a Fargate pair ─► Stage 6           │
│ Neon CU-h > 70 % or query p95 rising ─► a paid Neon plan                           │
│ an external promise needed ─► SLA = measured SLO − buffer, on a DB with an SLA     │
└────────────────────────────────────────────────────────────────────────────────────┘
```

★ = new in this stage.

**SLOs, not an SLA.** The SLIs are measured from Stage 0.5 and alarmed from
Stage 4; this stage turns them into monthly SLOs (99.5 % ≈ 3.6 h of budget)
and lets the numbers decide what is built next. An **SLA** is not offered: an
SLA cannot exceed the product of the serial dependencies' SLAs (API Gateway,
Lambda, Cognito, SNS/SQS multiply to ≈ 99.7 %), and Neon Free publishes none,
so there is nothing honest to promise over it. It becomes a trigger below,
answered by a database plan with an SLA (open question 4).

| # | Change | Gives | Cost |
|---|---|---|---|
| O1 | Monthly SLO report from the Stage 4 metrics: availability, latency, delivery, error-budget burn, $ per MAU | the evidence every trigger below reads | $0 |
| O2 | **Error-budget policy**: budget left → features; budget spent → reliability only until it recovers; a blameless review after each incident | reliability is decided by data, not argument | $0 |
| O3 | **Optimisation** from the report and X-Ray (F6): Lambda memory, Neon CU, the slowest spans, query plans | NFR-1/2 held as load grows | — |
| O4 | **Capacity triggers**, written down now, each with an alarm: | scaling decisions made before they are urgent, and not before they are needed | — |

| Trigger (measured over a month) | Action |
|---|---|
| API p95 > 500 ms, and X-Ray shows cold starts are the cause | **Stage 6** (ECS), or provisioned concurrency on the hot routes if that is cheaper |
| Lambda + API Gateway cost > a Fargate pair (≈ $20) | **Stage 6** |
| Neon connections exhausted under Lambda concurrency | **Stage 6** (a real pool), or the Neon pooler's limits raised |
| Neon CU-hours > 70 % of the quota, or query p95 rising | a paid Neon plan |
| a user or the course needs an external promise | an **SLA** = measured SLO − buffer, only over a database plan that publishes one |
| deploys of identity, chat and analytics collide | split deploy pipelines (already separate on Lambda) |

**Done when:**
- three monthly SLO reports exist;
- the error-budget policy has been applied at least once;
- each trigger has an alarm, and `requirements.md` states the SLOs and why
  no SLA is offered yet.

---

## 10. Stage 6 — Compute: a target after measurement

```
┌─ CLIENTS ──────────────────────────────────────────────────────────────────────────┐
│ web · macOS · Android        realtime: AppSync Events (Stage 2, unchanged)         │
└─────────┬──────────────────────────────────────────────────────────────────────────┘
          │ HTTPS
          ▼
┌─ EDGE · CloudFront ────────────────────────────────────────────────────────────────┐
│ /api/v1/* ─► api.chat.phufamily.com                                                │
└─────────┬──────────────────────────────────────────────────────────────────────────┘
          ▼
┌─ API Gateway HTTP · custom domain ─────────────────────────────────────────────────┐
│ per route: ★ VPC Link (default)  ·  λ (fallback, one switch)                       │
│ throttling · it is the load balancer                                               │
└─────────┬──────────────────────────────────────────────────────────────────────────┘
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
│ λ consumers · λ outbox relays · λ backup · λ canary · SNS/SQS/DLQ · AppSync        │
│ λ identity / chat / analytics stay deployed: the fallback, and the standby region  │
└────────────────────────────────────────────────────────────────────────────────────┘
┌─ DATA ─────────────────────────────────────────────────────────────────────────────┐
│ Cognito · Neon identity · Neon chat · Neon analytics                               │
└────────────────────────────────────────────────────────────────────────────────────┘
```

★ = new in this stage.

**Built only when a Stage 5 trigger fires** (§9, O4). Until then the HTTP
services stay on Lambda, which scales to zero and is already multi-AZ. The
design is written down now so that, when the numbers call for it, the move is
a known change and not a project. If the course itself requires a containerised
deployment, this is the design to build, at the cost in §11.

**What it gives, and what it does not.**
- No cold start on any HTTP request, and a long-lived process with a real
  connection pool.
- Two AZs serve every HTTP request, as Lambda already does.
- It does **not** raise the HA ceiling: the data tier sets it (§2).
- It is the only stage with a real fixed cost: ≈ $20/month against ≈ $5 for
  everything before it.

### 10.1 The choices, and what each saves

| Choice | Instead of | Saves / month | Why it is safe here |
|---|---|---|---|
| **API Gateway HTTP API → VPC Link → Cloud Map** | an ALB | ≈ $20 | API Gateway already terminates TLS, throttles and routes; the VPC Link is free. Cloud Map tracks the healthy tasks |
| **Public subnets + task public IP**, inbound locked to the VPC Link's SG | NAT Gateway (≈ $43 per AZ) | ≈ $43–86 | the tasks only call out (Neon, Cognito, SNS, AppSync) over TLS; nothing can reach them except the VPC Link |
| **Gateway endpoints** for S3 and DynamoDB | interface endpoints (≈ $7–9 each per AZ) | ≈ $30 | gateway endpoints are free |
| **One container** with identity + chat + analytics | three ECS services | ≈ $40 | the same three `HttpApp`s `tools/dev-server` already mounts in one process; each keeps its own database and contract |
| **1 FARGATE + 1 FARGATE_SPOT, ARM, 0.25 vCPU / 0.5 GB** | 2 × on-demand x86 | ≈ 35 % of compute | the on-demand task (`base 1`) survives a Spot reclaim; Spot gives 2 minutes' notice and the task drains on `SIGTERM` |
| **Lambda kept** for consumers, relays, backup, canary | moving them into ECS | the whole point | they are event-shaped and scale to zero; a container would only add a poll loop |

**Rollback and standby.**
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

### 10.2 Building it

| # | Step | Done when |
|---|---|---|
| E1 | **The server:** `tools/api-server/main.ts` (not `services/`: it imports three services' entrypoints, which rule 4 forbids inside `services/`), built from `tools/dev-server`'s mounts without the dev-only parts (LocalStack fallbacks, the in-process relay); `/healthz`; graceful `SIGTERM`; each service on its own `DATABASE_URL` (`IDENTITY_`, `CHAT_`, `ANALYTICS_`). A pool of a few connections through each Neon pooler, `prepare: false` kept | the same e2e suite passes against it locally |
| E2 | **The image:** a multi-stage Dockerfile, `node:22-alpine`, `linux/arm64`, esbuild bundle, non-root user, read-only root FS; pushed to ECR with a lifecycle rule (keep 10) | the image is under 100 MB and starts in under 2 s |
| E3 | **Terraform `modules/ecs-api`:** VPC, 2 public subnets, IGW, SGs, gateway endpoints, ECS cluster with capacity providers (`FARGATE` base 1, `FARGATE_SPOT` weight 1), task definition with **secrets from SSM** (the agent injects them; Stage 2's S1 for free), service of 2 spread across AZs, deployment circuit breaker with rollback, Cloud Map SRV registration, VPC Link, target tracking on CPU 60 % (2–4 tasks) | `terraform plan` shows only new resources; both tasks are healthy in different AZs |
| E4 | **Route by route:** switch one route (`GET /api/v1/me`) to the VPC Link, run the smokes, then the rest of identity, chat and analytics | the three smokes pass with every HTTP route on ECS; switching a route back works |
| E5 | **Deploy:** `scripts/deploy-api-image.sh` (buildx arm64 → ECR → new task definition → wait for a stable service), added to the deploy matrix | a code change reaches both tasks with no failed request in the canary |
| E6 | **Chaos check:** stop the Spot task, then the whole AZ a task | API availability holds; the canary sees no 5xx; ECS replaces the task |

**Experiment status (D-164, 2026-11-19):** E1-E4 are built on dev, one route, and measured
([`ecs-experiment.md`](./ecs-experiment.md)); the service is switched off (`desired_count = 0`) and the route is
back on Lambda. E5 (deploy script) and E6 (chaos) are not built, and the two-task
service across two AZs with CPU autoscaling is replaced by a single Spot task: the question was
latency and idle cost, not availability.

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

---

## 11. Cost by stage

Estimates in Singapore. Items marked ≈ were not verified against current
pricing pages; confirm them when building.

| Item | 0 | + 0.5 | + 1 | + 2 | + 3 | + 4 | + 5 | + 6 *(if triggered)* |
|---|---|---|---|---|---|---|---|---|
| Today's stack | ≈ $0.50 | | | | | | | |
| AWS Budgets (2 free) · verified deploys · k6 from a laptop · X-Ray (100,000 traces free) · SLI dashboard (3 free) | | ≈ $0 | | | | | | |
| Route 53 hosted zone + 2 health checks | | | ≈ $1.50–3 | | | | | |
| Canary, backup and standby Lambdas; standby stack idle | | | ≈ $0 | | | | | |
| S3 backups, versioning, CRR (MB scale) | | | < $1 | | | | | |
| Cognito Essentials (≤ 10,000 MAU free) + multi-Region replication ($0.0045/MAU) | | | ≈ $0.05 (10 users) – $4.50 (1,000) | | | | | |
| Neon `ott-identity` + Neon standby projects (Free) · Supabase removed | | | $0 | | | | | |
| AppSync Events ($1/M ops, $0.08/M connection-min) − API GW WebSocket, `chat-ws`, `realtime`, connections table | | | | ≈ ±$0 (≈ $0.23 vs ≈ $0.72 at 200 users) | | | | |
| SSM/KMS (AWS-managed keys), CloudTrail management events | | | | | $0 | | | |
| CloudWatch alarms beyond the free 10 | | | | | | ≈ $0–1 | | |
| SLO reports, error-budget policy, triggers | | | | | | | $0 | |
| Fargate ARM: 1 on-demand + 1 Spot (0.25 vCPU / 0.5 GB) | | | | | | | | ≈ $12 |
| Public IPv4 × 2 ($0.005/h each) · Cloud Map · ECR · logs | | | | | | | | ≈ $8 |
| **Cumulative / month** | **≈ $0.50** | **≈ $0.50** | **≈ $3–5** | **≈ $3–5** | **≈ $3–5** | **≈ $4–6** | **≈ $4–6** | **≈ $24–26** |
| *Optional:* Neon Launch for chat replication · WAF · GuardDuty · scale-to-zero at night | | | ≈ $19–25 | | ≈ $9–14 | | | −≈ $8 (dev only) |

---

## 12. Decisions this would record

- **D-131:** warm standby in `ap-southeast-2`; manual failover of the data
  tier; RPO 1 h and RTO 2 h as targets. *(Stage 1)*
- **D-132:** backups owned by the project in S3 (Object Lock, CRR), not only
  the providers' windows. *(Stage 1)*
- **D-133:** Supabase replaced by Cognito (Auth) and Neon (identity), because
  it offers no affordable AZ- or region-level HA; Cognito multi-Region
  replication for the standby. *(Stage 1)*
- **D-139:** AppSync Events replaces the API Gateway WebSocket, `chat-ws`,
  the connections table and the `realtime` fan-out; one inbox channel per user,
  published by chat right after commit. Built before Security and Fault
  tolerance so neither hardens the stack it removes. *(Stage 2)*
- **D-134:** all of chat's events go through the outbox; the relay is a safety
  net, not the delivery path. *(Stage 4)*
- **D-135:** active-active rejected, for the reasons in §3.2.
- **D-136:** compute moves to ECS Fargate (VPC Link, no ALB, no NAT, one
  container) **only when a measured trigger fires** (§9, O4); until then the
  HTTP services stay on Lambda. *(Stage 6)*
- **D-137:** a Stage 0.5 foundation — verified deploys with automatic
  rollback, API and event contracts, a recorded baseline — is the gate for
  every architecture change after it. *(Stage 0.5)*
- **D-138:** no SLA is offered over a dependency without one; SLOs and
  capacity triggers instead. *(Stage 5)*
- **D-140:** cut as over-engineering at this scale: a 10 % canary, WebSocket
  hardening before its replacement, SnapStart for consumers, an EventBridge
  migration for replay, push notifications, burn-rate alarms, Glacier for MB
  backups (§3.4).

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
   whether an SLA can be offered at all (Stage 5, O4).
5. AppSync Events: batch publish limits and quotas; resubscribe after a
   region failover; a Swift client for macOS without Amplify.
6. Replay: if a new consumer or a DR restore ever needs history the outbox
   no longer holds, revisit EventBridge with an archive (cut in §3.4).
7. Re-check Aurora DSQL in 2027: foreign keys and sequences were added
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
- X-Ray service integrations (SNS/SQS trace linking): https://docs.aws.amazon.com/xray/latest/devguide/xray-services.html
- Chat system design reference: https://handbook-hld.pages.dev/curriculum/case-studies/chat-system/
