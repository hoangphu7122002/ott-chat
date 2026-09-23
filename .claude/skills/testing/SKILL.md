---
name: testing
description: What to test where, and how to run each kind — unit, integration, end-to-end, the local stack by hand, and the deployed stack. Use before writing a test, when a test is in the wrong layer, or when deciding whether something is proven.
---

# Testing

Five levels. Each answers a question the one below it cannot, and putting a test
in the wrong level is how a suite becomes slow and stops catching anything.

| Level | Command | Answers | Needs |
|---|---|---|---|
| Unit | `make test-unit` | does this rule hold | nothing |
| Integration | `make test-integration` | does this adapter really do that to Postgres | `make dev-up` |
| End to end | `make test-e2e` | does the whole flow work in a browser | `make dev` |
| Local by hand | `curl` / the UI | does this actually behave that way | `make dev` |
| Deployed | `make api-dev` | does it work where it will run | AWS access |

`make ci` runs the first two. `make ci-full` adds a database built from zero.

## Unit — the rules

`services/*/tests/unit/`, `kernel/tests/`, `platform/tests/`. **No database, no
HTTP, no network.** Fast enough to run on save.

Test the domain and the use case. These are the tests that prove the *feature*
works; everything below is plumbing around them.

```ts
// against a fake from tests/unit/fakes.ts — not a database
const result = await addContact({ contacts: fake, clock: fixedClock }, input);
expect(result.ok).toBe(false);
```

Cover the refusals, not just the happy path: a member trying to rename a group,
an owner leaving without transferring ownership, a removed member reading
history. **A rule with no test that fails when the rule is deleted is not tested.**

Time comes from an injected `Clock`, never `new Date()` — otherwise the test
needs a real clock and starts failing at midnight.

## Integration — the adapters

`services/*/tests/integration/`, against the real local database.

**This layer got much more important.** D-104 removed every foreign key and
D-105 removed every CHECK constraint, so the database now accepts a
`conversation_id` that names nothing and a `kind` of `'grup'`. Integration tests
are the **only** place a bad write is caught. Write them as if they are, because
they are.

Always test the contract the port's docstring claims:

```ts
// send twice with the same clientMsgId → the same seq, one row (FR-3.8)
const first = await messages.send(c, sender, 'text', 'hi', clientMsgId, now);
const again = await messages.send(c, sender, 'text', 'hi', clientMsgId, now);
expect(again.value.seq).toBe(first.value.seq);
```

An idempotency claim with no test is a comment.

## End to end — the flow

`tests/e2e/`, Playwright, against `make dev` with mocks off. One suite, and it
covers the path a user actually takes: sign in → create a group → add a member →
send → the member reads it.

Not a place for edge cases. Every case you can push down to a unit test, push
down — an e2e suite that tries to be exhaustive becomes the suite nobody waits for.

## By hand, locally

```bash
make dev
# then, in another shell:
ANON=$(supabase status -o json | python3 -c "import json,sys;print(json.load(sys.stdin)['ANON_KEY'])")
T=$(curl -s -X POST "http://127.0.0.1:54321/auth/v1/token?grant_type=password" \
  -H "apikey: $ANON" -H "Content-Type: application/json" \
  -d '{"email":"an@example.com","password":"correct-horse-8"}' \
  | python3 -c "import json,sys;print(json.load(sys.stdin)['access_token'])")

curl -s -H "Authorization: Bearer $T" http://127.0.0.1:3000/api/v1/me
```

**A route that passes unit tests and has never been called over HTTP has not
been tested.** Two of this project's worst bugs — every route returning 500, and
the web app rendering a blank page — were invisible to a green test suite.

For the UI, the highest-value manual test is the one no unit test reaches:
DevTools → Network → **Offline** → send a message → back online. The message must
go `sending` → `sent` and **must not appear twice**. That is `merge()` in
`clients/web/src/modules/chat/model/` doing its job (FR-3.8).

## Against the deployed stack

```bash
export AWS_PROFILE=workflow-agent-810
make api-dev                 # prints the URL, signs in, calls /me
make api-dev PATH=/contacts
```

Always through **CloudFront** — that is the system's address (D-98), and it adds
the origin-verify header for you (D-99). The `execute-api` hostname answers `403`
without that header, which is the point.

To call API Gateway directly — debugging whether CloudFront is the problem:

```bash
K=$(aws ssm get-parameter --name /ott-chat/dev/origin-verify-header \
     --with-decryption --query Parameter.Value --output text)
curl -H "Authorization: Bearer $T" -H "X-Ott-Origin-Verify: $K" \
  https://<api-id>.execute-api.ap-southeast-1.amazonaws.com/api/v1/me
```

Two headers, and only here. Everywhere else it is one.

## The test that is not a test

```bash
make lint-arch-verify
```

It writes a deliberately illegal file for each architecture rule and asserts the
rule rejects it. **Run it after any change to module resolution** — a path alias,
`tsconfig`, `.dependency-cruiser.cjs`, an eslint `ignores`, a vitest `include`,
or deleting a file `scripts/` refers to.

A rule that matches nothing passes exactly like a rule that holds. That has
happened twice here.

## What "proven" means

| Claim | What proves it |
|---|---|
| this rule holds | a unit test that fails when the rule is removed |
| this adapter is idempotent | an integration test that calls it twice |
| this endpoint works | an HTTP call against `make dev` |
| this deploys | a call against the deployed URL |
| the architecture rules enforce | `make lint-arch-verify` |
| nothing broke | `make ci-full`, read to the end — **including the exit code** |

That last one is a real mistake made twice in this repo: reading test counts out
of `make ci` output and pushing on without reading whether it exited zero.
