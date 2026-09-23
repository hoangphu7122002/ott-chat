---
name: testing
description: Decide which kind of test answers the question you have, and how to run each — backend, frontend, end-to-end, the local stack by hand, and the deployed stack. Use when unsure where a test belongs or whether something is actually proven.
---

# Testing — which level answers what

Five levels. Each answers a question the one below it cannot, and a test in the
wrong level is how a suite becomes slow and stops catching anything.

| Level | Command | Answers | Needs | Detail |
|---|---|---|---|---|
| Backend unit | `make test-unit` | does this rule hold | nothing | [testing-backend](../testing-backend/SKILL.md) |
| Backend integration | `make test-integration` | does this adapter really do that to Postgres | `make dev-up` | [testing-backend](../testing-backend/SKILL.md) |
| Frontend | `pnpm --filter @ott/web test` | does the client's own logic hold | nothing | [testing-frontend](../testing-frontend/SKILL.md) |
| End to end | `make test-e2e` | does the whole flow work in a browser | `make dev` | [testing-frontend](../testing-frontend/SKILL.md) |
| Real — deployed | `make api-dev` | does it work where it will actually run | AWS access | below |

`make ci` runs the backend two. `make ci-full` adds a database built from zero.

## Testing the real thing

Two kinds, and they catch different classes of problem.

### The local stack, by hand

```bash
make dev
ANON=$(supabase status -o json | python3 -c "import json,sys;print(json.load(sys.stdin)['ANON_KEY'])")
T=$(curl -s -X POST "http://127.0.0.1:54321/auth/v1/token?grant_type=password" \
  -H "apikey: $ANON" -H "Content-Type: application/json" \
  -d '{"email":"an@example.com","password":"correct-horse-8"}' \
  | python3 -c "import json,sys;print(json.load(sys.stdin)['access_token'])")

curl -s -H "Authorization: Bearer $T" http://127.0.0.1:3000/api/v1/me
```

> **A route that passes unit tests and has never been called over HTTP has not
> been tested.**

Two of this project's worst bugs were invisible to a green suite: every route
returning 500 because a seam was guessed behind an `as` cast, and the web app
rendering a blank page.

### The deployed stack

```bash
export AWS_PROFILE=workflow-agent-810
make api-dev                    # signs in and calls /me through CloudFront
make api-dev PATH=/contacts
```

Always through **CloudFront** — that is the system's address (D-98), and it adds
the origin-verify header for you (D-99).

**This level finds a class nothing else can: assumptions that differ between
environments.** Local Supabase signs HS256 with a shared secret; the hosted
project signs ES256 and publishes JWKS. A decision generalised from local — "use
HS256, never JWKS" — was true locally, false in the cloud, and only deploying
produced the evidence.

Four responses that look alike and mean different things:

| Response | Meaning |
|---|---|
| `401 missing bearer token` | the chain works; you sent no token |
| `403 forbidden` | you reached API Gateway without the origin-verify header — go through CloudFront |
| `500 … relation … does not exist` | code is deployed and reaching the database; migrations have not been pushed |
| `UNAUTHORISED … ES256 … KeyObject` | the verifier picked the wrong key type for this environment |

To call API Gateway directly, when debugging whether CloudFront is the problem:

```bash
K=$(aws ssm get-parameter --name /ott-chat/dev/origin-verify-header \
     --with-decryption --query Parameter.Value --output text)
curl -H "Authorization: Bearer $T" -H "X-Ott-Origin-Verify: $K" \
  https://<api-id>.execute-api.ap-southeast-1.amazonaws.com/api/v1/me
```

Two headers, and only here. Everywhere else it is one.

## The check that is not a test

```bash
make lint-arch-verify
```

Writes a deliberately illegal file for each architecture rule and asserts the
rule rejects it. **Run it after any change to module resolution** — a path alias,
`tsconfig`, `.dependency-cruiser.cjs`, an eslint `ignores`, a vitest `include`,
or deleting a file that `scripts/` refers to.

A rule that matches nothing passes exactly like a rule that holds. That has
happened twice here.

## What "proven" means

| Claim | What proves it |
|---|---|
| this rule holds | a test that fails when the rule is removed |
| this adapter is idempotent | an integration test that calls it twice |
| this endpoint works | an HTTP call against `make dev` |
| this deploys | a call against the deployed URL |
| the architecture rules enforce | `make lint-arch-verify` |
| nothing broke | `make ci-full` — read to the end, **including the exit code** |

That last one is a mistake made twice here: reading test counts out of `make ci`
output and pushing on without checking whether it exited zero.
