# ADR-004 — Local development

**Status:** Accepted · 2026-09-21 · **Topic:** B-4 · **Decision ids:** D-83…D-88
**Decision log:** [`../decisions.md`](../decisions.md)

## Context
NFR-19 requires use-case logic to run with no AWS dependency, and §8 of the design records the
system's weakest point: four of six failure surfaces only appear in the cloud. Almost nothing
in the stack runs locally by itself — Lambda, API Gateway WebSocket, SNS, SQS, DynamoDB, S3.

The house pattern is **LocalStack**, used by `service-poc` and by `job-processing`, the latter
scoping it correctly to `SERVICES: sqs` with a small init script. `service-poc` runs only its
dependencies in Docker and the application on the host; `job-processing` containerises its app
as well.

## Decision

**Dependencies run in Docker; the application runs on the host** (D-83).

**Postgres and Auth are real, via `supabase start`** — not emulated (D-84). ⚠️ Local Supabase
issues JWTs with different keys from the hosted project, so verification configuration must
come from the environment and never be hardcoded.

**LocalStack, scoped to `sns,sqs,dynamodb,s3`**, with resources created by a small init script
rather than Terraform (D-85).

**Handlers run as a plain Node process behind an `express` + `ws` shim**, never inside emulated
Lambda (D-86).

**`PostToConnection` has no local equivalent and does not need one** (D-87): `ConnectionSender`
is a port with two adapters — API Gateway in the cloud, a direct socket write locally.

**CI and local development share the same `docker-compose`**, and integration tests run against
the **real esbuild bundle**, not `tsx` (D-88).

```
 make dev-up   supabase start + docker compose up   (dependencies only)
 make dev      the above, then the app on the host
 make ci       lint + tests — CI runs this exact command
```

## Consequences
**Positive.** A new contributor needs no AWS account. Hot reload stays at ~200 ms and the
debugger attaches directly. The local runner is a different composition root, not a parallel
implementation — a direct payoff of ADR-001.

**Negative.** Resource creation has two sources of truth — Terraform in the cloud, the init
script locally — which can drift. The post-deploy smoke test (ADR-003) is what catches it.

## Alternatives considered
| | Why rejected |
|---|---|
| Containerise the application too, as `job-processing` does | Production is **Lambda, not a container**. A local container is a second packaging path existing only for local use, which drifts from the bundle that ships and produces exactly the failures that are green locally and red in the cloud. `job-processing` is right to containerise because its production *is* a long-running container |
| In-memory fakes instead of LocalStack | The three things most needing tests are SQS-specific: at-least-once delivery (so idempotency), `batchItemFailures`, and visibility timeout → 3 retries → DLQ. A fake makes those tests pass without proving anything |
| Run handlers inside LocalStack Lambda | Slower, undebuggable, and pointless — a handler is a function taking an event |

## Course mapping
Ch1 "**Testable** · independent of frameworks · independent of the database" — this ADR is what
makes those claims true rather than aspirational.
