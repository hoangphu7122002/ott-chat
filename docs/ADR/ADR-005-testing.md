# ADR-005 — Testing strategy

**Status:** Accepted · 2026-09-21 · **Topic:** B-5 · **Decision ids:** D-89…D-92
**Decision log:** [`../decisions.md`](../decisions.md)

## Context
The brief grades *test* as one of five mandatory stages. Serverless makes this genuinely hard:
four of six failure surfaces — IAM permissions, CloudFront path routing, SNS filter policies,
WebSocket wiring — are green locally and only fail in the cloud.

Evidence from the reference projects is mixed. `service-poc` keeps a **separate test tree
inside each module** (`src/test/kotlin/`, an `integration/` subpackage, hand-written `InMemory*`
fakes). **`GMCO` has no backend tests at all** — its layering is clean, but `find` returns zero
test files. Given that the brief grades this stage, GMCO is the cautionary data point, not the
model.

## Decision

**One Playwright suite, two targets** (D-89). On a pull request it runs in full against the
local stack; after a deploy, the `@smoke`-tagged subset runs against `dev`/`prod`. The
post-deploy smoke test **is** Playwright — `--grep @smoke` and `--base-url` are the whole
mechanism — not a second tool.

**Tests live in `services/<name>/tests/{unit,integration}/`; Playwright lives in `tests/e2e/`
at the repository root** (D-91). Three things at once: tests belong to the service that owns
them; they sit **outside `internal/`**, so the five architecture lint rules need **no exemption
for test files**; and each layer runs separately by directory.

**Integration tests isolate by creating their own data with random ids** — no truncation, no
transaction rollback (D-90). Truncation forbids parallel runs and disturbs `seq`, which is a
global `BIGSERIAL`, so ordering tests would vary between runs. Transaction rollback collides
with the transactions production code itself opens. **The discipline this requires: no test may
count whole tables** — every query filters by an id the test created. This matters most for
`analytics`, whose tables accumulate.

**No coverage percentage. The rule is per layer: every use case in `application/` has a test**
(D-92). A threshold pushes people to test getters and thin adapters to move a number.

```
  make test-unit         use cases + fakes         ~2s, no Docker
  make test-integration  real Postgres + LocalStack (needs make dev-up)
  make test-e2e          Playwright, full suite
```

## What each layer can and cannot catch
| Layer | Catches | Cannot catch |
|---|---|---|
| unit (`application`) | business rules, authorisation, `seq` ordering, idempotency | anything external |
| integration (`adapters`) | SQL, schema drift, at-least-once delivery, `batchItemFailures`, DLQ after three retries | IAM, routing, real WebSocket |
| e2e local | the user-visible flow end to end | IAM, CloudFront paths, filter policies, API Gateway WS |
| **e2e `@smoke` on the deployed environment** | **exactly those four** | — |

The last row is the entire answer to the weak *test* stage. Without it, four of six failure
surfaces ship untested.

## Consequences
**Positive.** One tool, one suite, two roles. The lint rules stay exemption-free.

**Negative.** The PR pipeline grows from ~2 to ~6–8 minutes — mitigated by the official
Playwright image and by running e2e only for affected packages, always in full on `main`.
`@smoke` writes real rows into `prod`, confined to one fixed test account and conversation that
the demo seed script clears.

## Alternatives considered
| | Why rejected |
|---|---|
| Playwright local only | the four cloud-only surfaces stay untested, and a second smoke tool is needed |
| Playwright against deployed `dev` only | cannot run before merge — nothing is deployed yet |
| Truncate between tests | no parallelism, and `seq` behaviour becomes run-dependent |
| Transaction rollback per test | collides with the production transaction in the send path |
| Tests colocated beside source | a component test inside `application/` imports `adapters`, so lint rule 2 would need an exemption — weakening a rule that is itself graded evidence |

## Course mapping
Ch1 "**Testable**" as an architecture characteristic · Ch4 §4.2 **distributed logging** and the
limits of testing distributed systems · Ch1 L.O.4 — the table above explains *why* each layer
exists rather than listing tools.
