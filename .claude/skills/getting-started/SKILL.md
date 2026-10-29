---
name: getting-started
description: Get ott-chat running on a new machine and understand where things live. Use when onboarding, when a fresh clone will not start, or before touching any part of the system for the first time.
---

# Getting started

Read this before the first command. It is short because the setup is short — what
takes time is the four ways it silently half-works.

## The four commands

```bash
nvm use                # .nvmrc → Node 22. Not optional.
make install           # dependencies + wires the git hooks
make dev-up            # Supabase + LocalStack in Docker
make env-local         # writes .env and clients/web/.env.local from the running stack
make ci-full           # the whole pipeline. Green before you write a line.
```

Then `make dev` — API on `:3000`, web on `:5173`, Supabase Studio on `:54323`.

## Why each of those exists

| Step | Skipping it looks like |
|---|---|
| `nvm use` | corepack fails with a **signing-key** error that never mentions Node |
| `make install` | no `pre-push` hook. `core.hooksPath` is git *configuration* and does not survive a clone — including a Servant Task's clone |
| `make env-local` | the API throws on five variables at once; the web app is a blank page with the reason only in a browser console |
| `make ci-full` | you cannot tell your breakage from breakage you inherited |

`.env` and `clients/web/.env.local` are gitignored, correctly — they are
per-machine. That is exactly why **no clone ever has them**, and why
`make env-local` exists: every value it writes is a question asked of the running
stack, not a secret copied from somewhere.

## The three commands you will actually type

| | |
|---|---|
| `make ci` | the gate a PR must pass — types, lint, formatting, architecture rules, unit + integration |
| `make ci-full` | `ci` plus stack up and database from zero. **Before merging.** |
| `make lint-arch-verify` | proves the architecture rules still *reject* violations |

> **`make ci` being green means nothing until `make lint-arch-verify` passes.**

That is not caution. The five architecture rules have silently stopped enforcing
**twice** — once because `node_modules` was excluded from the dependency graph,
once because `@` aliases could not be resolved. A green lint on rules that match
nothing looks exactly like a green lint on rules that hold. See
[troubleshooting](../troubleshooting/SKILL.md).

## Where things live

```
kernel/          pure. No I/O, no environment. Importable by domain and application.
platform/        touches the outside world. Adapters only — never application.
  src/http/        the HTTP kit every service shares: router, responder, auth, validate
  src/postgres/    the Drizzle client and the pool
services/<name>/
  contract/        PUBLIC. The only part another service or the client may import.
  internal/        PRIVATE.
    domain/          entities and value objects; standard library only
    application/     use cases + the PORT interfaces they need
    adapters/
      inbound/http/    routes, handlers, DTO and request translation
      outbound/store/  repositories (Drizzle), row mappers, generated schema
    entrypoints/http/  main.ts (testable factory) + lambda.ts (what AWS invokes)
  tests/           unit/ (no I/O) · integration/ (real database)
clients/web      tools/dev-server      services/*/db/migrations      terraform/      docs/
```

Dependencies point **inward**, and CI enforces five edges of it (AGENTS.md rule 17).

## Before writing any code

Read `GLOSSARY.md`. It is the ubiquitous language, and it holds the authority:
**when the code contradicts a definition there, the code is wrong.** A feature
starts by checking whether its nouns are already defined, and adding them if not.

## Local accounts

`an@example.com` · `binh@example.com` · `chi@example.com` — password
`correct-horse-8`. Created by `services/identity/db/seed.sql` (chat's demo conversations by
`services/chat/db/seed.sql`), which `make db-reset` runs after the migrations.

## Where to go next

| Doing | Skill |
|---|---|
| Adding an endpoint to a service | [add-endpoint](../add-endpoint/SKILL.md) |
| Creating a service | [add-service](../add-service/SKILL.md) |
| Changing the database | [change-database](../change-database/SKILL.md) |
| Anything in `clients/web` | [frontend](../frontend/SKILL.md) |
| Terraform | [infrastructure](../infrastructure/SKILL.md) |
| Shipping to dev or prod | [deploying](../deploying/SKILL.md) |
| Writing or running tests | [testing](../testing/SKILL.md) |
| Working alongside other people or agents | [parallel-work](../parallel-work/SKILL.md) |
| Something broke strangely | [troubleshooting](../troubleshooting/SKILL.md) |
