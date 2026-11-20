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
| **Doing a task for the first time** | [`.claude/skills/`](.claude/skills/) — getting started · endpoint · service · database · frontend · infra · deploy · testing · parallel work · troubleshooting |
| Naming anything                    | [`GLOSSARY.md`](GLOSSARY.md) — the ubiquitous language; if code contradicts it, the code is wrong                                    |
| Touching the database              | [`docs/reference/data-model.md`](docs/reference/data-model.md) — who owns what, and the two surprises                                |
| Asking "should we build X?"        | [`docs/reference/feature-gaps.md`](docs/reference/feature-gaps.md) — what a Zalo-class messenger has that this does not, and what it would cost |
| Building a feature                 | [`docs/requirements.md`](docs/requirements.md) — every feature maps to an FR id                                                      |
| Writing code                       | [`docs/ADR/`](docs/ADR/) — seven records: layout · runtime · CI/CD · local dev · testing · packaging · frontend                                   |
| Understanding the system           | [`docs/architecture.md`](docs/architecture.md)                                                                                       |
| Asking _why_ a choice was made     | [`docs/decisions.md`](docs/decisions.md) — D-01…D-57, D-98…D-174, D-178…D-182, D-184, D-185                                                                           |
| **Writing any part of the report** | [`docs/course/MAPPING.md`](docs/course/MAPPING.md) — this course grades Richards & Ford + Clean Architecture, **not** cloud patterns |
| Planning                           | [`docs/roadmap.md`](docs/roadmap.md)                                                                                                 |
| **Adding or upgrading a dependency** | [`docs/design/supply-chain.md`](docs/design/supply-chain.md) — build scripts are allow-listed, new versions wait a day, `make supply-chain` |
| **Touching AWS**                   | [`docs/ops/aws-account.md`](docs/ops/aws-account.md)                                                                                 |
| Backups, or restoring a database   | [`docs/ops/backup-restore.md`](docs/ops/backup-restore.md) — what is dumped, the drill, the real restore, RPO                         |
| Moving a service's data to its own database | [`docs/ops/neon-service-cutover.md`](docs/ops/neon-service-cutover.md) — the order, `scripts/copy-service-data.sh`, roll-back (D-184) |
| Publishing the Android APK        | [`docs/ops/android-apk-download.md`](docs/ops/android-apk-download.md) — release key, `make mobile-publish-apk`, web deploys do not reach installed apps |
| Driving work through tickets       | the **servant** skill, and [`docs/ops/servant.md`](docs/ops/servant.md)                                                              |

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
├─ contract/          PUBLIC — event schemas, api types. The only thing another service may read.
├─ internal/          PRIVATE
│   ├─ domain/          entities; standard library only
│   ├─ application/     use cases + PORT interfaces
│   ├─ adapters/        inbound/http/ · outbound/store/
│   └─ entrypoints/     one folder per deployed function
└─ tests/             unit/ · integration/
kernel/              pure; no I/O. Importable by domain and application.
platform/            touches the outside world; adapters only.  src/http/ · src/postgres/
clients/web · tools/dev-server · services/*/db/migrations · terraform · docs · scripts (.sh only) · tests/e2e
```

Every import uses an `@` alias declared in `tsconfig.base.json`. **Never `../..`** — eslint
rejects it, and an import dependency-cruiser cannot resolve silently removes that edge from the
architecture graph.

---

## Working as an agent in this repo

`.claude/` is committed, so every agent in this repo starts with the same tools:

| | |
| --- | --- |
| `/check` | the gates, in the order that catches the most with the least waiting |
| `/glossary` | check a change against the ubiquitous language, while renaming is still cheap |
| `/decision` | record a decision in the file that owns it, in the shape that file already uses |
| `arch-reviewer` | reviews what `make ci` **cannot** see: checks that stopped checking, casts across seams, behaviour changed under a refactor's name |
| `glossary-keeper` | reads a diff for business nouns used against their definition, or missing one |

`settings.json` pre-approves the read-only and local commands, and asks before anything that
leaves this machine — `git push`, `gh pr create`, `make db-migrate-cloud`, `terraform apply`, `aws`.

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
make lint-arch-verify   # proves the architecture rules still REJECT violations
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
   may read and join across. *Since D-129 and D-184 that is true of identity alone:* chat,
   analytics, notification and ai each have a Neon database of their own, read nothing else, and
   keep event-fed copies of whatever they need (D-130; notification and ai need none). **There are no foreign keys anywhere** (D-104) — an id column names
   what it refers to in a comment. Integrity is the code that writes the row; soft deletes are
   what keep a reference resolvable. A join needs no key, so cross-schema reads are unaffected.
7. **Use `TEXT`, never `VARCHAR(n)`.** Every table has `deleted_at`, and every query filters it.
   **No `CHECK` constraints** (D-105): a value list or a cross-column invariant is a business
   rule, and belongs in `internal/domain/`. Primary keys and uniques stay — the code depends on
   those rather than repeating them.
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
14. **API types are defined once, in the owning service's `contract/api/`, and imported by the
    client** — not generated, and not written twice (D-68, superseding D-58). One language across
    the repo is what makes this possible; a shape change then fails to compile on both sides
    instead of drifting. Swagger UI is generated from handler annotations for documentation and
    manual testing only (D-60). **Not yet implemented: `contract/` is still empty.**
15. **Schema changes are SQL migration files in git, beside the code that owns the schema**:
    `services/<svc>/db/migrations/` (`platform/db/migrations/` for the shared ledger), named
    `<timestamp>_<owner>_<what>.sql`, applied by `scripts/service-migrate.sh` (D-129). Never edit a
    database dashboard. Tables go in the owner's schema, never in `public` — Supabase exposes
    `public` through PostgREST (D-64, D-65).
16. **Migrations are forward-only.** Recovery is a new migration; reverting a Lambda alias does
    not revert schema (D-93).
17. **Dependencies point inward.** `domain` imports only the standard library · `application`
    never imports `adapters` · `adapters` never import each other · no service touches another
    service's `internal/` · `application` never imports `shared/platform`. CI enforces all five.
18. **Prefix every resource `ott-`**, and give Terraform its own state bucket
    `ott-tfstate-810412312423`. The account is shared with older projects, so unprefixed names
    collide. See [`docs/ops/aws-account.md`](docs/ops/aws-account.md).
19. **`kernel/` and `platform/` admit only what has no business meaning** — if a businessperson
    could have an opinion about it, it does not belong. `kernel` is pure and importable by
    `application`; `platform` touches the outside world and is for `adapters` only. Anything
    every service's HTTP layer would otherwise copy — the router, the status map, the bearer-token
    reader — belongs in `@ott/platform/http`, not in a service.
20. **AI guardrails and spend limits.** Every call to an external AI provider must pass through
    atomic quota reservation with bounded retry, exponential backoff, and ceiling `maxRetryWaitMs`.
    Moderation is free; all paid generative features require explicit user consent under the current
    privacy notice version. Raw prompts and message content must never be stored in AI cache or logs;
    secrets and tokens must be redacted using two-pass redaction before error propagation (D-142).

---

## Maintenance rules

1. A new **construction** decision → a new ADR in `docs/ADR/`. A new **system** decision → a
   `D-nn` row in `docs/decisions.md`, with the reason. Never record a decision only in code.
2. Coding a feature → cite the FR id in the commit message and the PR. This is the traceability
   evidence for the _requirement_ stage.
3. Finished a weekly release → tag it `v<n>` and update `docs/roadmap.md` §1.
4. An answer from the lecturer → record it in `docs/requirements.md` §9 **and**
   `docs/roadmap.md` §2, then bump the version in `docs/requirements.md` §10.
