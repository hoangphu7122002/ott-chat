# Architecture vision — region-level HA, security, durability

Written for: the team, and §6 of the report (trade-off analysis).
**Status:** proposal · **Date:** 2026-10-29 · **Builds on:** D-129, D-130,
[`compute-migration.md`](./compute-migration.md)

Nothing here is built yet. This is where the architecture goes next, what each
step costs, and what it buys, measured from what is deployed today.

---

## 0. In one page

1. **Today the system survives an AZ, not a region.** Every AWS service it uses
   is multi-AZ by default, but everything is in `ap-southeast-1`. Supabase and
   the two Neon projects are single-region with no standby.
2. **The ceiling is the data tier, not compute.** Lambda, API Gateway and SQS
   cost nothing idle, so a second region's compute is nearly free. Moving a
   Postgres database across regions is what costs money or engineering time.
3. **Durability is a bigger gap than availability.** There is no backup outside
   the providers. Neon Free restores only 6 hours back. Supabase Free has no
   point-in-time restore. S3 has no versioning.
4. **Target:** a **warm standby** in a second region, failed over by Route 53
   health checks. The data reaches it by **hourly backups to S3, copied across
   regions**. Security is hardened in the same pass.
5. **Cost:** about **$3–6/month** for the baseline. About **$30–60/month** with
   the optional steps (Neon replication for chat, WAF, ECS). Today the system
   costs about $0.50/month.
6. **Rejected:** active-active. Chat's global `seq` ordering does not survive two
   writers. The only serverless active-active Postgres (Aurora DSQL) has no
   triggers, which the outbox needs. Supabase Auth cannot be replicated on a
   budget.

---

## 1. Where we are

### 1.1 The deployed system (after D-129/D-130)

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
| AZ failure | Lambda, API Gateway, SQS, SNS, DynamoDB and S3 are multi-AZ by default | AWS |
| Neon storage | replicated across AZs (Safekeepers/Pageserver); the compute restarts in seconds | Neon |
| No event lost between services | SNS → SQS → DLQ per consumer, 4 deliveries, alarms | D-57 |
| No state change lost to a copy | transactional outbox written by trigger | D-130 |
| Data isolation | a database per service; no cross-schema reads | D-129 |
| Edge | CloudFront as the single front door, origin-verify header | D-99 |

### 1.3 Single points of failure, and what each costs when it fails

| # | Failure | Today's impact | Today's RTO / RPO |
|---|---|---|---|
| F1 | AZ outage in Singapore | none | 0 / 0 |
| F2 | **Region outage** in Singapore | everything down | **unbounded** (no second region) |
| F3 | **Supabase project lost or corrupted** | nobody can sign in; identity data gone | **unbounded / total** (no backup on Free) |
| F4 | Neon project lost, or a bad `DELETE` | chat or analytics history gone | 6 h restore window, capped at 1 GB of history |
| F5 | Neon CU-hour quota exhausted | that service's DB suspended until month end | until month end |
| F6 | Supabase paused (7 days idle) | sign-in down | manual restore |
| F7 | Media object deleted or overwritten | file gone (no versioning) | total |
| F8 | `MessageSent`/reaction publish fails | live delivery and counts miss it; `/sync` recovers the message | event lost |
| F9 | Leaked Lambda config | DB URLs, JWT secret, CloudFront key, service token all in plain env | — |
| F10 | Alarm fires | nobody is told (`alarm_actions = []`) | — |

**F2 to F7 are durability and availability failures.** F8 to F10 are security
and operations gaps that make the others worse.

---

## 2. Targets

Written as NFRs, so each step below can be checked against them.

| Scenario | RTO target | RPO target | Budget path |
|---|---|---|---|
| AZ outage | 0 | 0 | already met |
| **Region outage** | **≤ 2 h** (warm standby, manual go) | **≤ 1 h** (hourly backups) | §4 |
| Region outage, chat only, optional | ≤ 30 min | seconds | Neon logical replication, §4.3 |
| Accidental delete or corruption | ≤ 1 h | ≤ 1 h (≤ 6 h in-place on Neon) | backups + Neon restore window |
| Provider account loss | ≤ 1 day | ≤ 1 h | backups held in **our** S3, in two regions |

| SLO (monthly) | SLI | Target |
|---|---|---|
| API availability | non-5xx ÷ all, API Gateway metrics | **99.5 %** (≈ 3.6 h error budget) |
| API latency | API Gateway p95 | **< 500 ms** |
| Live delivery | post time − `occurredAt`, custom metric in realtime | **p95 < 3 s** (measured 4.2 s today) |
| Event lag | `ApproximateAgeOfOldestMessage` | **< 60 s** |
| Event loss | DLQ depth | **0** |

---

## 3. The options, and why this one

### 3.1 The DR spectrum, priced for this system

| Strategy | Compute in region 2 | Data in region 2 | RTO | RPO | Extra cost / month |
|---|---|---|---|---|---|
| Backup & restore | none; Terraform applies on the day | dumps in S3 | hours | backup interval | ≈ $1 |
| Pilot light | deployed, no traffic | dumps restored on the day | 1–2 h | backup interval | ≈ $1–2 |
| **Warm standby** ✅ | deployed, health-checked, serving | dumps restored on the day; optionally a live replica | **≤ 2 h** (≤ 30 min with a replica) | **1 h** (seconds with a replica) | **≈ $3–6** (+$20–25 for a replica) |
| Active-active | both regions serve writes | multi-writer database | ~0 | ~0 | rewrite + $100s |

With pay-per-request compute, the gap between pilot light and warm standby is
almost free. Warm standby has the lower RTO because it can serve immediately.
Both use the same data strategy, so their RPO is the same.

### 3.2 Why not active-active

1. **Ordering.** A message's place in a conversation is a server-assigned
   global `seq` (AGENTS rule 11). Two regions writing means two sequences, and
   no ordering that both sides agree on.
2. **Aurora DSQL**, the serverless multi-region Postgres, has **no triggers**
   and no PL/pgSQL, which the outbox (D-130) needs. It uses optimistic
   concurrency: commits fail with `40001` and must be retried. A transaction
   modifies at most 3,000 rows, and DDL needs a transaction of its own. A hot
   `seq` counter would conflict on most writes. Adopting it means a rewrite.
3. **Supabase Auth** cannot be served from a read replica. Replicas are a paid
   feature and asynchronous. PITR needs Pro plus a Small compute (about
   $100/month).

### 3.3 Why not Neon read replicas

Read replicas are **same-region only**, and they share storage with the
primary. They add read capacity; they are not a second copy of the data.
Cross-region means a **second project** in another region, fed by logical
replication or by dump and restore.

---

## 4. Target architecture

### 4.1 Shape

```
┌─ CLIENTS ──────────────────────────────────────────────────────────────────────────┐
│ web · macOS · Android  ─►  api.chat.phufamily.com  ·  ws.chat.phufamily.com        │
└─────────────────────────────────────────┬──────────────────────────────────────────┘
                                          ▼
┌─ DNS · Route 53 failover records ──────────────────────────────────────────────────┐
│ health check ◄─ CloudWatch alarm ◄─ canary λ (sign in + send, every minute)        │
│ PRIMARY ◄──────────────────────────────────────────────────────────► SECONDARY     │
└─────────┬────────────────────────────────────────────────────────────────┬─────────┘
          ▼                                                                ▼
┌─ ACTIVE · ap-southeast-1 ────────────┐      ┌─ STANDBY · ap-southeast-2 Sydney ────┐
│ HTTP API + WS API, custom domain     │      │ same Terraform, same code            │
│ λ services · SNS/SQS/DLQ · DynamoDB  │      │ deployed + health-checked, idle ≈ $0 │
│ outbox relays ON  (ACTIVE_REGION)    │      │ outbox relays OFF                    │
│ λ backup: hourly pg_dump ─► S3       │      │                                      │
│ S3 media                             │─CRR─►│ S3 media replica                     │
│ S3 backups (versioned, Object Lock)  │─CRR─►│ S3 backups replica (Object Lock)     │
└──────────────────────────────────────┘      └──────────────────────────────────────┘

┌─ DATA · primary ─────────────────────┐      ┌─ DATA · standby (restore) ───────────┐
│ Supabase SG · identity + Auth        │──1h─►│ Supabase Sydney (Free, kept awake)   │
│ Neon ott-chat SG                     │──1h─►│ Neon ott-chat Sydney (empty, Free)   │
│ Neon ott-analytics SG                │─24h─►│ Neon ott-analytics Sydney (empty)    │
│ optional: chat logical replication   │─────►│ Neon ott-chat replica (Launch plan)  │
└──────────────────────────────────────┘      └──────────────────────────────────────┘
     dumps go via S3 backups (CRR above); restored into the standby on the day
```

CloudFront stays the one front door. Its web origin is an **origin group**,
S3 Singapore → S3 Sydney, which covers GET only, so it suits the SPA. `/api/v1/*`
points at `api.chat.phufamily.com`, so it follows the DNS failover.

**Standby region: Sydney (`ap-southeast-2`).** Neon, Supabase and every AWS
service used here are available there. It is closer than the US for the people
who use this app. Keeping the *whole* standby in one region avoids
cross-region calls after a failover. If you prefer the US for Supabase, the
design does not change: choose `us-east-1` for everything.

### 4.2 Compute and edge: nearly free

1. **Custom domains** for both APIs in both regions: `api.chat.phufamily.com`
   (HTTP) and `ws.chat.phufamily.com` (WebSocket), each with an ACM certificate
   in its region. Clients then keep one address through a failover.
2. **Route 53 failover records** driven by **health checks on CloudWatch
   alarms**. The alarms are fed by a canary: a scheduled Lambda that signs in
   and sends to a probe conversation. *Evaluate Target Health* alone only fails
   over when the API Gateway service itself is down, not when our app is
   broken.
3. **Fail over with data-plane actions** (health checks, or ARC routing
   controls). Do not use a Lambda that edits Route 53 records: that is a
   control-plane call, and Route 53's control plane runs only in `us-east-1`.
   - Going live is a deliberate act, because the data has to be restored first
     (§4.4). The data tier stays manual on purpose: an automatic failover onto
     an empty database is worse than no failover.
4. **WebSocket:** a region loss drops every socket. Clients reconnect to
   `ws.…`, authenticate again on `$connect`, and catch up with
   `/sync?since=<seq>`. **The connections table is not replicated.** It holds
   only TTL'd, rebuildable state, so a Global Table would cost money and buy
   nothing.
5. **The outbox relays run only in the active region.** An `ACTIVE_REGION`
   SSM parameter gates them, so two relays never drain the same database.

### 4.3 Data: the actual decision

| Database | Baseline (in budget) | Optional upgrade |
|---|---|---|
| **Supabase** (identity + Auth) | hourly `pg_dump` of `auth.users`, `auth.identities` and `identity.*` → S3 → restored into a **standby Free project in Sydney**. The restore job also keeps the standby from pausing | Supabase Pro + PITR ≈ $100/month (rejected) |
| **Neon chat** | hourly dump → S3 (+CRR). An empty Free project waits in Sydney | **Neon-to-Neon logical replication** to Sydney: RPO seconds, RTO ≈ 30 min |
| **Neon analytics** | daily dump (rollups can be rebuilt; copies are reseeded from events) | — |

**Pitfalls of the optional logical replication** (from Neon's documentation):
- The source compute **never scales to zero** while a subscriber is connected.
  That is about 180 CU-hours a month at 0.25 CU, which exceeds Free, so it
  needs the Launch plan: about 182 h × $0.106 ≈ **$19/month** plus storage.
- `wal_level=logical` cannot be turned off again.
- The subscriber needs a direct connection, not the pooled one.
- **DDL and sequences are not replicated.** Run migrations on both sides
  (`service-migrate.sh` already targets a database by name). Advance `seq`
  before promoting the standby (§4.5).

**Supabase standby: the JWT question.** Each project signs its own tokens.
- Move every service to **asymmetric keys (JWKS)**.
- Have services accept an **issuer list**: the primary and the standby project.
  `verifyAccessToken` is already a port.
- Users signed in before the failover must sign in again. Their password still
  works, because `auth.users` carries the hash.

### 4.4 Failover runbook (target: ≤ 2 h)

1. Declare the incident. **Freeze writes in Singapore** if it is still
   reachable: set chat's writer concurrency to 0 (as `cutover-chat.sh pause`
   does).
2. Restore the latest dumps into the Sydney Supabase and Neon projects:
   `scripts/dr-restore.sh`, built from the cut-over scripts.
3. **Advance `seq`:** `setval(..., restored_max + 1_000_000)`, so no message
   written after the backup can collide with a later one.
4. Set the `ACTIVE_REGION` SSM parameter to `ap-southeast-2`. This switches on
   the Sydney outbox relays.
5. Fail Route 53 over, either by flipping the routing control or by letting the
   health check fail. Clients reconnect.
6. Run the smokes against Sydney: `smoke-realtime.sh`, `smoke-statistics.sh`,
   `smoke-moderation.sh`, with `--region`.
7. **Failback** is the same procedure in reverse, at a planned time.

The procedure is rehearsed **once a month in a drill** (§6). Recovery that has
never been rehearsed is not counted toward the RTO.

### 4.5 Correctness after an asynchronous failover

| Risk | Handling |
|---|---|
| Duplicate `seq` | the +1,000,000 jump (step 3); clients order by `seq`, so a gap is harmless |
| Events replayed in Sydney | every consumer is idempotent: `(event_id, handler)` or newest-wins snapshots (D-56, D-130) |
| Copies behind the restored source | reseed the copies from the restored source (`cutover-*.sh copy` already does this) |
| Messages after the last backup | lost (RPO = 1 h). Documented, and the reason for the optional replica |

---

## 5. Security: same pass, almost no cost

Ordered by risk removed per hour of work.

| # | Change | Removes | Cost |
|---|---|---|---|
| S1 | Secrets out of Lambda env: SSM SecureString read at cold start, through the Parameters & Secrets extension or the SDK. Env vars hold only names | F9: DB URLs, the CloudFront private key and the service token, readable by anyone with `lambda:GetFunctionConfiguration` | $0 |
| S2 | **Asymmetric JWT (JWKS)** from Supabase; services hold no signing secret | a leaked `SUPABASE_JWT_SECRET` forging any user | $0 |
| S3 | **Least-privilege DB roles**: `*_app` with DML on its own schema only. Migrations run as `*_owner`. One role per service on Supabase too | one compromised function reaching all data | $0 |
| S4 | **API Gateway throttling** per stage/route, plus a per-user limit in DynamoDB (D-44, never built) | spam, brute force, a runaway bill | $0 |
| S5 | **WebSocket one-time ticket** (`POST /ws-ticket`, 30 s, single use) instead of the JWT in the query string; close sockets when the token expires | tokens in access logs; a socket outliving a ban | $0 |
| S6 | **Alerting**: an SNS topic with email, wired to every alarm. CloudTrail management events | F10 | $0 |
| S7 | Neon Free has no IP allow-list (Scale plan only): long random passwords, `sslmode=require`, rotate on staff change | — | $0 |
| S8 | *Optional:* AWS WAF in front of CloudFront, rate rule plus managed common rules | L7 floods, common exploits | ≈ $8–10 |
| S9 | *Optional:* GuardDuty, after the 30-day trial | anomalous API use | ≈ $1–4 |

**No VPC for the Lambda tier**, as D-42 already states.
- Nothing listens on a port.
- The databases are SaaS reached over TLS on the internet either way; PrivateLink
  to Neon or Supabase is Business/Enterprise only.
- A NAT gateway costs about $43/month per AZ in Singapore (≈ $0.059/h), which
  buys no protection here.

The control model is **zero trust**: every hop is authenticated (JWT, IAM,
origin header, service token, TLS).

---

## 6. Durability

| # | Change | Gives | Cost |
|---|---|---|---|
| D1 | **Hourly backup Lambda**: `pg_dump -Fc` of Supabase (auth + identity) and Neon chat; daily for analytics. To S3 with **versioning**, **Object Lock (governance, 30 days)** and lifecycle to Glacier IR after 7 days | RPO ≤ 1 h for F3/F4; ransomware-proof copies | cents: dumps are MB |
| D2 | **S3 Cross-Region Replication**: backups and media to Sydney | survives F2 and the loss of a bucket | ≈ $0.02/GB transferred |
| D3 | **Versioning on media and web** buckets, noncurrent versions expire after 30 days | F7 | cents |
| D4 | **`MessageSent` and reaction events through the outbox** (finishes D-130) | F8: no event lost on a publish failure | $0 |
| D5 | **Monthly restore drill**: restore the newest dump into a throwaway Neon branch and a scratch database, run `make neon-check` and the integration suite against it, and record the time | proof the RPO/RTO are real | $0 |
| D6 | **Neon quota alarm** at 80 CU-h: a scheduled read of the Neon API | F5 seen before it bites | $0 |

The Lambda's limits suit this data size. Fifteen minutes and up to 10 GB of
`/tmp` cover databases in the MB range. Stream `pg_dump` straight to S3 rather
than through `/tmp`. Revisit at about 1 GB.

---

## 7. Compute: ECS and VPC stays optional

The ECS/VPC design in the earlier analysis remains valid if the course wants
containers. It is the cheapest highly available shape found:
- API Gateway HTTP API → **VPC Link + Cloud Map** instead of an ALB;
- two AZs, ARM, one Fargate task plus one Fargate Spot task;
- public IPv4 or `fck-nat` instead of a NAT Gateway;
- S3 and DynamoDB gateway endpoints;
- cost: **≈ $20/month** for one combined container, **≈ $60/month** for three
  services.

**It does not raise the HA ceiling.** The data tier sets that. It is also one
more deployment model to run (compute-migration.md §C). Adopt it as its own
decision only if the brief rewards containers. It is not needed for any target
in §2.

---

## 8. Observability: SLOs that page someone

- Seven CloudWatch alarms, inside the free tier of 10 plus about $0.10 each:
  - API 5xx ratio: **multi-window burn rate**, 1 h at 14.4× and 6 h at 6×;
  - API p95 latency;
  - live-delivery p95;
  - SQS oldest-message age;
  - DLQ depth;
  - outbox backlog (unpublished rows older than 5 min);
  - backup freshness (newest dump older than 2 h).
- Each alarm emails the SNS topic (S6).
- The canary (§4.2) feeds the same alarm Route 53 health-checks.
- One CloudWatch dashboard (free up to 3).

---

## 9. Cost summary

Estimates in Singapore. Prices marked ≈ were not verified against current AWS
or vendor pages; confirm them at implementation time.

| Item | Baseline | With options |
|---|---|---|
| Today (Lambda, API GW, SNS/SQS, DynamoDB, S3, CloudFront) | ≈ $0.50 | ≈ $0.50 |
| Route 53: hosted zone + 2 health checks | ≈ $1.50–3 | ≈ $1.50–3 |
| Canary Lambda, backup Lambda, standby stack idle | ≈ $0 | ≈ $0 |
| S3 backups, versioning, CRR (MB-scale) | < $1 | < $1 |
| CloudWatch alarms beyond the free 10, custom metrics | ≈ $1 | ≈ $1–2 |
| Neon standby projects (empty, Free) · Supabase standby (Free) | $0 | $0 |
| Neon Launch for chat replication | — | ≈ $19–25 |
| WAF | — | ≈ $8–10 |
| GuardDuty | — | ≈ $1–4 |
| ECS/VPC (one combined service) | — | ≈ $20 |
| **Total / month** | **≈ $3–6** | **≈ $50–65** |

---

## 10. Roadmap

Each phase is mergeable and deployable on its own, and each has a check that
proves it.

| Phase | Contents | Done when |
|---|---|---|
| **P1 Durability** | D1–D4, D6, S6 | a dump older than 1 h trips the alarm; a dump exists in Sydney; `MessageSent` comes from `chat.outbox` |
| **P2 Security** | S1–S5, S7 | no secret value in any `aws lambda get-function-configuration`; a forged HS256 token is refused; `chat_app` cannot write `analytics.*` |
| **P3 Standby region** | Terraform `live/dr` in Sydney, custom domains, Route 53 failover, canary, standby DB projects, `dr-restore.sh`, issuer list | **a full drill passes**: Singapore frozen, Sydney restored, the three smokes green, measured RTO ≤ 2 h |
| **P4 Options** | Neon replication for chat; WAF; ECS, if chosen | as each one's own decision record |

---

## 11. Decisions this would record

- **D-131:** warm standby in `ap-southeast-2`; manual failover of the data tier;
  RPO 1 h and RTO 2 h as targets.
- **D-132:** backups owned by the project in S3 (Object Lock, CRR), not only
  the providers' restore windows.
- **D-133:** asymmetric JWT, and an issuer list across Supabase projects.
- **D-134:** active-active rejected; the reasons in §3.2.

---

## 12. Open questions

1. Does the Supabase account still have a free project slot? Free allows **2
   active projects across all orgs**, and the family-shop projects may already
   use one. A paused project does not count.
2. What is the cheapest correct way to move `auth.users` and `auth.identities`
   into the standby: a scheduled dump of those two tables, or Supabase's
   migration tooling? Does the standby need its own Site URL and redirect
   settings?
3. Neon logical replication: measure the actual CU-hours at this load before
   paying for Launch.
4. Re-check Aurora DSQL in 2027. Foreign keys and sequences were added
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
