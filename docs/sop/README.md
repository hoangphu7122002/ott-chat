# SOPs — how work gets done in this repo

One file per recurring task. Each answers "I need to do X, what exactly do I touch, in what
order, and how do I know it worked."

These are **not** the rules. The rules are in [`AGENTS.md`](../../AGENTS.md) — the 19 hard rules
and the maintenance rules. An SOP tells you *how* to follow them without rediscovering the order
the hard way.

| I need to…                                    | Read                                                     |
| --------------------------------------------- | -------------------------------------------------------- |
| Get the repo running on a new machine         | [First day](#first-day) below                            |
| Add an endpoint to an existing service        | [`adding-an-endpoint.md`](adding-an-endpoint.md)         |
| Create a new service                          | [`adding-a-service.md`](adding-a-service.md)             |
| Change the database                           | [`adding-a-migration.md`](adding-a-migration.md)         |
| Work on the same repo as 2–3 other people     | [`working-in-parallel.md`](working-in-parallel.md)       |
| Write anything in `clients/web`               | [`../ADR/ADR-007-frontend-architecture.md`](../ADR/ADR-007-frontend-architecture.md) |
| Understand why something broke in a weird way | [`pitfalls.md`](pitfalls.md)                             |
| Know which service owns which table           | [`../reference/data-model.md`](../reference/data-model.md) |

---

## First day

Node **22** is not optional — the repo's toolchain fails on Node 20 with a corepack signing-key
error that does not say "wrong Node version".

```bash
nvm use                # reads .nvmrc → 22
make install           # dependencies + wires the git hooks
make dev-up            # Supabase + LocalStack in Docker
make env-local         # writes .env and clients/web/.env.local from the running stack
make ci-full           # the whole pipeline; must be green before you write a line
```

`make ci-full` takes about a minute and resets the local database from zero. If it is red on a
fresh clone, stop and fix that first — you cannot tell your breakage from pre-existing breakage
otherwise.

`make env-local` is required in every clone too, and for the same reason it is easy to miss:
`.env` and `clients/web/.env.local` are gitignored — correctly, they are per-machine — so a clone
never has them. Without them the API throws on five variables at once and the web app renders a
blank page with the reason only in a browser console. Every value it writes comes from
`supabase status`; nothing is a secret, and an existing file is left alone.

`make install` is required **in every clone**, including a Servant Task's clone. It sets
`core.hooksPath`, which is git *configuration* and does not survive a clone. Skip it and the
`pre-push` hook is simply not there.

Then:

```bash
make dev               # dev-server on :3000, all services on one Express app
```

## The three commands you will actually type

| Command                 | What it is                                                       |
| ----------------------- | ---------------------------------------------------------------- |
| `make ci`               | The gate a PR must pass: types, eslint, formatting, arch rules, unit + integration |
| `make ci-full`          | `ci` plus: stack up, database from zero. **Run before merging.**   |
| `make lint-arch-verify` | Proves the architecture rules still *reject* violations            |

**`make ci` being green means nothing until `make lint-arch-verify` passes.** This is not
paranoia — the five architecture rules have silently stopped enforcing twice in this repo's
short history (see [`pitfalls.md`](pitfalls.md)). A green lint on rules that match nothing looks
exactly like a green lint on rules that hold.

## Where things live

```
kernel/          pure; no I/O, no environment. Importable by domain and application.
platform/        touches the outside world. Adapters only — never application.
  src/http/        the HTTP kit every service shares: router, responder, auth, validate
  src/postgres/    the Drizzle client and the pool
services/<name>/
  contract/        PUBLIC. Other services may read this and nothing else.
  internal/        PRIVATE.
    domain/          entities and value objects; standard library only
    application/     use cases + the PORT interfaces they need
    adapters/
      inbound/http/    routes, handlers, DTO and request translation
      outbound/store/  repositories (Drizzle), row mappers, schema
    entrypoints/http/  the Lambda handler
  tests/           unit/ (no I/O) · integration/ (real database)
clients/web      tools/dev-server      supabase/migrations      terraform/      docs/
```

The dependency rule points **inward**, and CI enforces five edges of it. See
[`AGENTS.md`](../../AGENTS.md) rule 17.

## Before you write any code

Read [`GLOSSARY.md`](../../GLOSSARY.md). It is the ubiquitous language — when the code
contradicts a definition there, **the code is wrong**. A feature starts by checking whether its
nouns are already in the glossary, and adding them if they are not.
