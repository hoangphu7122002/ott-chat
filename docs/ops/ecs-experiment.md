# ECS Fargate experiment (Stage 6) — tried, not adopted

**Date:** 2026-11-19 · **Decision:** D-164 · **Design:** [`architecture-vision.md`](../plan/architecture-vision.md) §10 ·
**Code:** branch `experiment/ecs-fargate-api` (never merged into `main`)

**Verdict: not adopted.** Warm latency is equal, the only gain is no cold start, and a pre-warm
already covers that. Left on, it costs about $6-10/month; Lambda costs $0 idle. AGENTS rule 1
(no NAT Gateway, ALB, VPC or VPC endpoint) stays as written. Everything the experiment created
on dev was removed afterwards (36 resources, one `terraform apply`); a plain `terraform plan`
on `main` shows no changes.

## What was built

The three HTTP services (identity, chat, analytics) as **one container** (`tools/api-server`,
`node:http`, the same `handleRequest` the Lambdas call, each service on its own database) on
ECS Fargate **Spot**, ARM64, 0.25 vCPU / 0.5 GB, in one VPC with two **public** subnets, an
internet gateway and S3/DynamoDB gateway endpoints. No NAT Gateway, no ALB, no interface
endpoints. API Gateway reached the task through a VPC Link and a Cloud Map SRV service. The
service ran with `desired_count = 0` except while measuring; one route (`GET /api/v1/me`) was
switched to it, the Lambda integration never removed. The image was 59 MB compressed in ECR.

## Measurements

`GET /api/v1/me` with a valid token, straight at API Gateway's `execute-api` URL (so CloudFront
adds no noise), from a laptop. The network floor (API Gateway answering 404, no integration)
was about 30 ms.

| | n | p50 | p95 | How |
|---|---|---|---|---|
| Lambda **cold** | 35 | about 1.83 s | about 1.88 s | a 40-request concurrent burst, a new TLS connection per request; 35 of them were cold starts (log lines with `Init Duration`, init about 510 ms, first handler about 1.07 s). **Inflated** by the new connections and by 35 containers each opening their own database connection |
| Lambda **warm** | 50 | 61 ms | 78 ms | sequential, one keep-alive connection, after 5 warm-up calls |
| **ECS** warm | 50 | 43 ms | 88 ms | the same method; the identity Lambda received 0 invocations during the run |

The 18 ms in p50 is real but small, and p95 is the same within noise. The existing smoke
(`scripts/smoke-identity.sh`, through CloudFront) passed with the route on ECS. An ECS cold
start was not measured as a request: a task takes about 35 s to become `RUNNING` (about 3 s of
that is the image pull) and the process listens about 1 s after that.

## Structural difference

- **ECS:** one process, one event loop, many concurrent requests multiplexed over **one shared
  pool** (3 connections per service here). Concurrency costs nothing extra: no new process, no new
  database connection, no cold start.
- **Lambda:** one request per container. Concurrency means more containers, and each one pays its
  own init (about 0.5 s) and opens its own database connection. That is where the 1.8 s cold figure
  comes from, and why a burst is the worst case for Lambda and a non-event for ECS.
- It does not matter for steady traffic: after warm-up the two answer in the same time, because
  the database round trip dominates.

## Prices (ap-southeast-1, from the AWS Price List API, 2026-11-19)

| Item | Price |
|---|---|
| Fargate ARM vCPU | $0.04045 per vCPU-hour |
| Fargate ARM memory | $0.00442 per GB-hour |
| Fargate Spot | up to 70 % below on demand (a market rate, not in the Price List API) |
| Public IPv4, in use | $0.005 per hour |

One 0.25 vCPU / 0.5 GB task: on demand $0.0123/h ($9.0/month) + IPv4 $0.005/h ($3.65/month) =
$0.0173/h, **$12.6/month**; on Spot about $0.0037/h + IPv4 = about $0.0087/h, **$6.3/month**. A
second task doubles it. Idle (task count 0): about **$0.50/month**, all of it the Cloud Map private
hosted zone; ECR storage was cents. No NAT Gateway ($43/month per AZ), no ALB ($20/month).

## Findings worth keeping

- **A public IPv4 is required, not optional.** The Supabase pooler endpoint
  (`aws-0-...pooler.supabase.com:6543`) is IPv4-only, and with no NAT Gateway the only way out of
  the VPC is the task's own public address. That is the $3.65/month line.
- **Postgres needs its own egress rule.** The vision's "outbound 443" is not enough: Neon is on
  5432 and the Supabase pooler on 6543.
- **One container, two services, one environment variable name.** Identity and chat both read
  `OUTBOX_RELAY_FUNCTION_NAME` for their own relay, so the container needed a per-service prefix
  (`IDENTITY_…`, `CHAT_…`) and each service its own copy of the environment. The Lambdas get this
  for free from one environment each.
- **Wiring had to be shared, not copied.** `createChatDeps`, `createIdentityDeps` and
  `createAnalyticsDeps` were extracted from the three `lambda.ts` files so the Lambda and the
  container build the same dependencies. Without that, a second host copies the wiring and drifts.
- **Terraform and drift.** A targeted plan on one resource pulled in an unrelated Lambda update
  (another agent's applied change), which is why the experiment's resources were created with
  `-target` and removed from a branch where the module did not exist.

## Neon scale-to-zero

The question: do three small pools (max 3, idle timeout 20 s, `DB_IDLE_TIMEOUT_SEC` capped at 30)
let a Neon free compute suspend after its five idle minutes? **Inconclusive, and not because of the
pools.** Over about 30 minutes after the last request (16:41 UTC) both computes (`ott-chat-dev`,
`ott-analytics-dev`) stayed `active`. Their `last_active` kept advancing together at about five
minute intervals (16:36, 16:41, 16:47, 16:52, 16:57, 17:05 UTC), **including after the task was
removed at 16:55**, so something else (other work on the shared account) kept touching both. The
api-server itself opens nothing at start (`/healthz` never queries) and closes an idle connection
after 20 s; a clean test needs a quiet account. If this is ever redone, run it with nothing else
using the dev databases and read `current_state` from the Neon API.

## How to redo it

```bash
git fetch origin experiment/ecs-fargate-api
git worktree add ../ott-ecs experiment/ecs-fargate-api
cd ../ott-ecs
```

The branch holds `tools/api-server/` (server, Dockerfile, test), `terraform/modules/ecs-api/`,
`terraform/live/dev/ecs-api.tf`, `scripts/build-api-image.sh` and the `createXDeps` extraction.
It needs the rule 1 amendment that was reverted (one public-subnet VPC, no NAT/ALB/interface
endpoints): ask for it again, and restore it as D-164 did. It is branched from a `main` older than
this record, so rebase it first.

Then, with `AWS_PROFILE=workflow-agent-810` and `terraform -chdir=terraform/live/dev apply`
(`-lock-timeout=240s`; use `-target` for the module if another agent's change is unapplied):
`./scripts/build-api-image.sh`, `-var ecs_desired_count=1`, `-var ecs_route_enabled=true`, and the
same two variables back to their defaults to return to Lambda. Remove it again by deleting the
module and `ecs-api.tf` and applying, after emptying the ECR repository.
