# AGENTS.md — ott-chat

Major coursework for **Software Architecture** (HK1 2026–2027, class MH_CO5185_LOP_1, graduate).
An OTT messaging system modelled on Zalo. Team of 3–4. **Report due week 11, graded week 12.**

This file is the entry point for every coding agent. `CLAUDE.md` points here, so Claude Code
reads it automatically; any other agent that supports `AGENTS.md` picks it up directly.

---

## Read before doing anything

| Doing what                         | Read                                                                                                                                 |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| **Anything**                       | this file                                                                                                                            |
| Building a feature                 | [`docs/requirements.md`](docs/requirements.md) — every feature maps to an FR id                                                      |
| Writing code                       | [`docs/ADR/`](docs/ADR/) — six records: layout · runtime · CI/CD · local dev · testing · packaging                                   |
| Understanding the system           | [`docs/architecture.md`](docs/architecture.md)                                                                                       |
| Asking _why_ a choice was made     | [`docs/decisions.md`](docs/decisions.md) — D-01…D-57, D-98                                                                           |
| **Writing any part of the report** | [`docs/course/MAPPING.md`](docs/course/MAPPING.md) — this course grades Richards & Ford + Clean Architecture, **not** cloud patterns |
| Planning                           | [`docs/roadmap.md`](docs/roadmap.md)                                                                                                 |
| **Touching AWS**                   | [`docs/ops/aws-account.md`](docs/ops/aws-account.md)                                                                                 |
| Driving work through tickets       | [`docs/ops/servant.md`](docs/ops/servant.md)                                                                                         |

---

## Two things that decide the grade

1. **The brief awards marks for "solutions taught in the course", not for the best possible
   architecture.** The course teaches **SOLID, cohesion/coupling/connascence with metrics,
   trade-off analysis, and the 8 fallacies of distributed computing** — not AWS patterns.
2. **"Release modules to the Cloud weekly" is a CI/CD requirement, not a feature.** Deployment
   must work from week 3. The GitHub Actions history and the `v1`…`v9` tags are the evidence.

## Communication style

Deductive reasoning, numbered. Avoid filler like "I see", "Let me", "I need to".

```
1. [Observation A]
2. [Observation B]
3. (1) ∧ (2) → [Implication C]
∴ [Conclusion / action]
```

---

## Stack

TypeScript + Node.js 22 on Lambda (arm64, esbuild) · React 19 + TypeScript + Tailwind, packaged
by Tauri · Supabase PostgreSQL + Auth · DynamoDB · SNS/SQS · CloudFront · API Gateway WebSocket
· Terraform · pnpm workspaces

## Layout

```
services/<name>/
├─ contract/          PUBLIC — event schemas, api types, service.json
├─ entrypoints/       one folder per deployed function
├─ internal/          PRIVATE
│   ├─ domain/          entities; standard library only
│   ├─ application/     use cases + PORT interfaces
│   └─ adapters/        inbound/ · outbound/
└─ tests/             unit/ · integration/
shared/kernel|platform · clients/web|desktop · supabase/migrations · infra · docs · tests/e2e
```

---

## How this project is developed

Work is driven through **Servant** ([`docs/ops/servant.md`](docs/ops/servant.md)): a ticket
moved into a column opens a Task, which works it in its own clone and opens a pull request.

Servant needs two things from this repo and one from the environment. **All three are in place:**

| | |
|---|---|
| `CLAUDE.md` as the working agreement | ✅ points here |
| **A deterministic gate** | ✅ `make ci` — types, eslint, formatting, the five architecture rules, unit + integration tests |
| **A git repository with a GitHub remote** | ✅ `hoangphu7122002/ott-chat`, private |

```bash
make            # what is available
make install    # dependencies + git hooks   (Node 22 — see .nvmrc)
make dev-up     # Supabase + LocalStack
make ci         # the gate a pull request must pass
make ci-full    # the whole pipeline: stack up, database from zero, every test
```

⚠️ **GitHub Actions is unavailable on this account (billing), so nothing downstream catches a red
branch.** `.github/workflows/ci.yml` is kept correct but dormant. The gates that remain are
local: **`make install` wires a `pre-push` hook** running lint and unit tests, and **`make
ci-full` is the pipeline**. Run it before merging anything.

**In a fresh clone — including the clone a Servant Task works in — run `make install` first**, or
the hook is not wired: `core.hooksPath` is git configuration and does not survive a clone.

---

## Hard rules — do not violate

1. **Never create a NAT Gateway, ALB, VPC, or VPC endpoint.** Nothing in a serverless
   architecture listens on a port, so a VPC has nothing to close — and because Supabase is
   outside AWS, a VPC would force a NAT Gateway at $43/month. Security is IAM + JWT, in seven
   layers (D-43).
2. **Terraform only.** No SAM, no CloudFormation, no CDK. Terraform manages **infrastructure
   only**; CI deploys function code (D-70).
3. **Never commit tfstate.** S3 backend with `use_lockfile`.
4. **Secrets live only in SSM Parameter Store.** Not in git, not in `.tfvars`, not in GitHub
   secrets. CI authenticates to AWS with OIDC (D-78).
5. **The client never talks to Supabase directly** — the one exception is the Supabase Auth
   sign-in call. Every business call goes through `/api/v1/` → Lambda. Breaking this deletes
   the service layer and with it the architecture the report is about.
6. **One shared PostgreSQL database, many schemas. A service writes ONLY its own schema**, but
   may read and join across. Cross-schema foreign keys are expected — except in `analytics.*`,
   which holds snapshots and references nothing.
7. **Use `TEXT`, never `VARCHAR(n)`.** Every table has `deleted_at`, and every query filters it.
8. **Lambda: initialise outside the handler.** DB pools, JWKS caches and SDK clients at module
   top level. **Bundle with esbuild, target node22, arm64; never ship `node_modules`.**
9. **SQS consumers must be idempotent** and must return `batchItemFailures`. The idempotency key
   is **`(event_id, handler)`**, never `event_id` alone — three consumers see the same event.
10. **Media never passes through Lambda.** Presigned POST to upload (with `content-length-range`,
    `Content-Type` and an `uploads/<userId>/` key prefix); CloudFront signed URLs to view.
11. **Never derive message order from the event bus.** The server assigns `seq` at INSERT; the
    client sorts by `seq`.
12. **Authorisation never reads eventually-consistent data.** Membership checks read the chat
    service's own tables, never a replicated copy.
13. **Every path is `/v1/`.** Packaged apps cannot be force-updated.
14. **Client types are hand-written**, and a response-shape change and its frontend type change
    go **in the same PR**. There is no code generation. Swagger UI is generated from handler
    annotations for documentation and manual testing only (D-58, D-60).
15. **Schema changes are SQL migration files in git**, in one timestamped folder
    `supabase/migrations/`. Never edit the Supabase dashboard. Tables go in a per-service
    schema, never in `public` — Supabase exposes `public` through PostgREST (D-64, D-65).
16. **Migrations are forward-only.** Recovery is a new migration; reverting a Lambda alias does
    not revert schema (D-93).
17. **Dependencies point inward.** `domain` imports only the standard library · `application`
    never imports `adapters` · `adapters` never import each other · no service touches another
    service's `internal/` · `application` never imports `shared/platform`. CI enforces all five.
18. **Prefix every resource `ott-`**, and give Terraform its own state bucket
    `ott-tfstate-810412312423`. The account is shared with older projects, so unprefixed names
    collide. See [`docs/ops/aws-account.md`](docs/ops/aws-account.md).
19. **`shared/` admits only what has no business meaning** — if a businessperson could have an
    opinion about it, it does not belong. `shared/kernel` is pure and importable by
    `application`; `shared/platform` touches the outside world and is for `adapters` only.

---

## Maintenance rules

1. A new **construction** decision → a new ADR in `docs/ADR/`. A new **system** decision → a
   `D-nn` row in `docs/decisions.md`, with the reason. Never record a decision only in code.
2. Coding a feature → cite the FR id in the commit message and the PR. This is the traceability
   evidence for the _requirement_ stage.
3. Finished a weekly release → tag it `v<n>` and update `docs/roadmap.md` §1.
4. An answer from the lecturer → record it in `docs/requirements.md` §9 **and**
   `docs/roadmap.md` §2, then bump the version in `docs/requirements.md` §10.
