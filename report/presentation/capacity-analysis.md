# Capacity analysis: how many concurrent users can ott-chat dev carry?

2026-11-20 · `ott-*-dev`, ap-southeast-1. **This is an estimate, not a measurement.** No load test exists in the repo
(`tests/load` is absent, `grep k6` finds nothing; the vision's F4 k6 test was never built, `report/qa/10-factcheck.md`).
Inputs: live quotas and stage settings read with read-only AWS calls, Terraform, client code, `docs/ops/baseline.md`.
Every number marked **(A)** is an assumption I could not verify.

## 1. What the deployment really has (read 2026-11-20)

| Fact | Value | Source |
|---|---|---|
| Lambda account concurrency | **1,000**, unreserved 1,000 (no reserved concurrency on any ott function) | `service-quotas L-B99A9384`, `lambda get-account-settings` |
| Account is **shared** | 32 functions, 7 APIs (ott, bbl, bnh, ppi, momos); 7-day peak 40 concurrent, account-wide | `list-functions`, CloudWatch `ConcurrentExecutions` |
| HTTP API stage | default **100 rps / burst 200**, 12 route limits: send **20/40**, `GET /presence/friends` 50/100, create conv 2/5, friend req 3/6 ... | `apigatewayv2 get-stages` (repo: `terraform/config/limits/locals.tf`) |
| WebSocket stage `$default` | **50 rps / burst 100**, all callers together (typing + heartbeat) | same |
| Account API Gateway throttle | 10,000 rps, burst 5,000, per region, all APIs | quota L-8A5B8E43 / L-CDF5615A |
| WebSocket | 500 new conn/s (burst 500), 2 h max, 10 min idle, 128 KB message, 32 KB frame | quotas L-9ED1E49A, L-A6CCE716, L-60AC41CD, L-FD0EB744 |
| Event bus | 1 SNS topic -> 7 SQS queues -> 7 consumers, batch 10, no max concurrency | `list-event-source-mappings` |
| chat DB | Neon **Free**, compute pinned **0.25 CU** (min = max), pooled URL (PgBouncer, transaction mode) | `terraform/live/dev/neon.tf` |
| identity DB + consumer `processed_events` | Supabase **Free** (Nano), Supavisor pooler :6543 | `ssm.tf`, `docs/ops/ecs-experiment.md` |
| Pool per Lambda container | postgres.js `max: 5`, idle 15 s, connect 8 s | `platform/src/postgres/pool-options.ts` |
| App limits (D-148) | `chat.send` 300/min/user, `chat.wsFrame` 30 per 10 s per connection | `terraform/config/limits/locals.tf` |
| Client timers | heartbeat 60 s, typing <= 1 frame / 3 s, friends-online pull 60 s, people/contacts poll 20 s (visible tab only) | `usePresence.ts`, `useTyping.ts`, `useFriendsOnline`, `tanstack-query.config.ts` |
| Latency | POST /messages p50 113 ms / p95 298; send-to-frame median 626 ms (318-1,710); cold start 190-740 ms (chat 736 p50), 4-10 % of calls | `baseline.md`, `realtime-latency.md` |

Published limits: Neon 0.25 CU = **112** `max_connections` (105 usable), pooler **10,000** clients, pool = 0.9 x max_connections,
Free = **100 CU-h/project/month**, suspend after 5 min, quota out = compute suspended (SQLSTATE 53000). Supabase Nano: **60**
direct connections, **200** pooler clients; Auth: sign-in **30 / 5 min / IP**, token refresh **150 / 5 min / IP**; free project
paused after 1 week idle. SNS Publish in Singapore **1,500 msg/s**; DynamoDB on-demand new table **4,000 writes / 12,000 reads/s**,
2x previous peak instantly. Lambda scales **1,000 environments / 10 s / function**; requests/s cap = 10 x concurrency.

## 2. The path, hop by hop

```
send     : browser -> CloudFront -> HTTP API (send 20 rps) -> chat Lambda -> Neon tx (rate counter, insert, seq, outbox)
           -> relay -> SNS -> 7 SQS -> realtime Lambda -> DynamoDB Query(memberIds) -> PostToConnection -> sockets
acks     : PUT /read + PUT /delivered per received message -> chat -> Neon -> ReadAdvanced/DeliveredAdvanced -> same 7 queues
presence : heartbeat frame /60 s -> WS $default (50 rps) -> chat-ws -> DynamoDB UpdateItem ; GET /presence/friends /60 s
typing   : frame /3 s -> WS $default -> chat-ws -> 3 Neon reads (member, members, block) + DynamoDB -> posts
sync     : GET /sync on reconnect (every 2 h at most, socket max) -> chat -> Neon
```

## 3. The user model (A)

One **active** user = in a 1-1 chat, tab visible: sends **1 message / 30 s**, receives as many, types ~10 s per message
(3 typing frames), one open socket. One **idle connected** user = socket open, tab visible, not chatting.

| Per active user | Formula | Value |
|---|---|---|
| HTTP requests/s | send 1/30 + read 1/30 + delivered 1/30 + friends pull 1/60 + poll 1/60 + misc 1/60 | **0.15** |
| WS frames in/s | heartbeat 1/60 + typing 3/30 | **0.117** (idle user: 0.017) |
| Bus events/s | (MessageSent + ReadAdvanced + DeliveredAdvanced) / 30 | **0.1** -> 0.7 SQS deliveries |
| Lambda concurrency (Little: rate x mean duration, billed avg from baseline) | chat 0.134 x 0.151 + identity 0.017 x 0.204 + chat-ws 0.117 x 0.312 + 7 consumers 0.1 x 0.925 | **0.15** (idle: ~0.011) |
| Neon statements/s | send 0.033 x 6 + acks 0.067 x 2 + typing 0.1 x 3 + consumer claims 0.1 + reads 0.06 | **~0.8** (idle ~0.03) |
| Supabase writes/s | `processed_events` claims by realtime, notification, identity, moderation: 0.1 x ~2.5 | **~0.25** |

"Connected users" below assumes **20 % of them active**: per-user load = 0.2 x active + 0.8 x idle.

## 4. Limit per hop -> users

| Hop | Limit | Arithmetic | Active users | Connected (20 % active) |
|---|---|---|---|---|
| WS `$default` stage throttle | 50 rps | 50 / 0.117 ; 50 / (0.2 x 0.117 + 0.8 x 0.017) | **~430** (330-1,000 for 4..1 typing frames/msg) | ~1,350 |
| HTTP send route throttle | 20 rps | 20 / 0.033 | **600** | 3,000 |
| HTTP default throttle | 100 rps | per-route bucket (A): 100 / 0.033 ; if aggregate: 100 / 0.1 | 1,000-3,000 | 5,000+ |
| `GET /presence/friends` | 50 rps | 50 x 60 | 3,000 | 3,000 |
| Neon 0.25 CU CPU | 500-1,500 statements/s **(A)** | / 0.8 ; / (0.2 x 0.8 + 0.8 x 0.03) | **600-1,900** | 2,700-8,000 |
| Neon connections | 105 server, 10,000 clients | in-flight tx = rate x ~15 ms << 105 | not binding | not binding |
| Supabase pooler clients | 200 | warm containers 0.053 x 1.5 x 1..5 conns = 0.08-0.4 /user | **500-2,500** | 2,500+ |
| Supabase Nano CPU | 200-600 writes/s **(A)** | / 0.25 | 800-2,400 | 4,000+ |
| Lambda concurrency | 1,000 - ~40 siblings | 960 / 0.15 ; 960 / 0.039 | 6,400 | 25,000 |
| Lambda requests/s | 10 x 1,000 | 10,000 / (0.15 + 0.117 + 0.7) | 10,300 | 40,000+ |
| SNS publish | 1,500 msg/s | 1,500 / 0.1 | 15,000 | 75,000 |
| API Gateway account | 10,000 rps | / (0.15 in + 0.117 frames + ~0.23 posts out) | 20,000 | 60,000+ |
| DynamoDB on-demand | 4,000 W/s initial | / (heartbeat 0.017 + typing mark 0.1) | 34,000 | 100,000+ |
| WebSocket sockets | no count quota; 500 new/s | reconnect storm: N <= 500 x T s | any (5,000 in 10 s) | any |
| Supabase Auth (one campus NAT) | sign-in 30 / 5 min / IP | a class signing in together | **30 per 5 min per IP** | - |

Not a concurrency limit but a **calendar** one: Neon Free = 100 CU-h at 0.25 CU = **400 h awake per month** (~13 h/day).
Steady daily use plus hourly backups (~15 CU-h) suspends the chat database before month end: every send 503 (D-145 burned it once).

## 5. Three tiers

- **(a) Comfortable: <= ~300 active users (~1,000 connected).** Highest load is WS stage at 300 x 0.117 = 35 rps = 70 %
  of 50. Lambda ~45 concurrent, Neon ~240 statements/s. Latency as measured today (send p50 113 ms, delivery ~0.6 s).
  NFR-3 (200 connections) sits here with margin.
- **(b) Degrading: ~430-600 active (~1,350-3,000 connected).** Bottleneck: **API Gateway WS `$default` throttle (50 rps)**,
  then **send route throttle (20 rps)** at 600. Throttled typing and heartbeat frames are dropped (indicators stop,
  friends flip offline after 2 min); sends get 429 + `Retry-After`, the client shows "Retrying..." and resends the same
  `clientMsgId` (D-148): slower, nothing lost. Delivery itself (PostToConnection) is not on the throttled route.
- **(c) Breaks: ~1,000-2,500 active (~3,000-8,000 connected).** Bottleneck: **the free databases** — Neon fixed at
  0.25 CU saturates CPU (send p95 climbs, 8 s connect timeout -> 503) and the Supabase pooler hits 200 clients or
  Nano CPU (consumers fail -> SQS retries x5 -> DLQ, identity 503). Raising the AWS throttles alone moves the break
  here, not past it. Lambda (6,400) and every AWS-managed hop are far above.

**Headline: ~300 active users comfortably, degrading from ~430, breaking somewhere in 1,000-2,500 active
(roughly 1,000 / 1,350-3,000 / 3,000-8,000 connected at 20 % active).** First bottleneck = a config value we chose
(WS stage throttle 50 rps), not AWS. First hard bottleneck = Neon 0.25 CU / Supabase Nano.

## 6. What scales by itself, what needs a change, what it costs per month

| Item | Scales automatically? | Change | Cost / month |
|---|---|---|---|
| Lambda, SQS, SNS, DynamoDB on-demand, WS socket count, CloudFront | yes, up to the quotas above | none until ~6,000 active | pay per use (below) |
| WS `$default` 50 -> 500 rps, send 20 -> 200 rps, default 100 -> 500 | no | `terraform/config/limits` + apply | $0 |
| Typing frames: send only on start/stop (not every 3 s) | - | client change, cuts WS load ~5x | $0 |
| Lambda concurrency quota 1,000 -> 3,000 | no | Service Quotas request | $0 |
| Reserved concurrency for chat / chat-ws / realtime (shield from sibling projects) | no | Terraform | $0 (caps the others) |
| Provisioned concurrency 1 on chat HTTP (hide 736 ms cold start) | no | Terraform | ~$5-6 per env (A, price) |
| Neon Launch, autoscale 0.25-1 CU, no CU-h cap | autoscaling yes, plan no | plan + `autoscaling_limit_max_cu` | $0.106/CU-h: ~$19 always-on 0.25 CU; ~$38 with 8 h/day at 1 CU |
| Supabase: `DB_POOL_MAX=1-2` on Supabase-bound consumers | - | env var | $0 |
| Supabase Pro (+ Small compute) | no | plan | $25 (+$15) |
| RDS Proxy | n/a: only for RDS/Aurora; Neon PgBouncer and Supavisor already pool | only if moving to RDS | ~$15 t4g.micro + ~$22 proxy (A) |
| Per-user WAF rate rule (D-45) | - | WAF | ~$8-10 |

Pay-per-use grows linearly (A, list prices): per active user-hour ~540 HTTP requests, ~1,250 WS messages, ~3,500 Lambda
invocations, ~200 GB-s -> **~$0.005 per active user-hour**; 500 users x 4 h x 30 days ~ $300/month before free tier.
The 7-consumers-per-event fan-out (3 events per message) is the largest line.

## 7. Caveats

- Durations are billed averages from a quiet week (they include cold starts); under steady load they fall and batches
  of 10 amortise consumers, so Lambda numbers are pessimistic. DB throughput (Neon, Nano) is the least certain input.
- Group chats multiply posts per message (one per member connection) but not HTTP sends; D-11 caps typing fan-out.
- Only a k6 run (F4 in `docs/plan/architecture-vision.md`: 200 sockets + a send rate) can replace these numbers.

## 8. Slide-ready

| Hop | Limit | Supports (active users) |
|---|---|---|
| WS `$default` throttle | 50 rps (config) | **~430** <- first |
| Send route throttle | 20 rps (config) | 600 |
| Neon chat DB, Free 0.25 CU | CPU, 100 CU-h/month | 600-1,900 |
| Supabase Free pooler / Nano | 200 clients | 500-2,500 |
| Lambda account | 1,000 concurrent (shared) | ~6,400 |
| SNS / API GW account / DynamoDB | 1,500 msg/s / 10,000 rps / 4,000 W/s | 15,000-34,000 |

**Headline:** comfortable to ~300 active (~1,000 connected), degrading from ~430, breaks at ~1,000-2,500 active.
Estimate from Little's law (concurrency = rate x duration), not a load test.

What we would change first:
- Raise the edge throttles (WS 500 rps, send 200 rps) and send typing only on start/stop: $0, moves the limit to the DB.
- Neon Launch with autoscaling 0.25-1 CU (~$19-38/month): removes the CU-hour cliff and the 0.25 CU ceiling.
- Write the k6 test (200 -> 2,000 sockets) and replace this table with measurements.

Sources: docs.aws.amazon.com/apigateway/latest/developerguide/limits.html · .../lambda/latest/dg/lambda-concurrency.html ·
.../amazondynamodb/latest/developerguide/on-demand-capacity-mode.html · .../general/latest/gr/sns.html ·
neon.com/docs/connect/connection-pooling · neon.com/docs/introduction/plans · neon.com/pricing ·
supabase.com/docs/guides/platform/compute-and-disk · supabase.com/docs/guides/auth/rate-limits · supabase.com/pricing.
