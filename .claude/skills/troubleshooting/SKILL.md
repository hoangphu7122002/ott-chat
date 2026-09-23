---
name: troubleshooting
description: Diagnose a failure by its symptom. Every entry is something that actually broke here, grouped by how it failed — and four of the five classes fail green. Use when something behaves strangely, or after changing any configuration.
---

Every entry is real. They are grouped by how they fail, because the expensive ones all fail the
same way: **green**.

---

## Class 1 — checks that silently stop checking

The most expensive category in this repo. A rule that matches nothing looks exactly like a rule
that holds.

### The architecture rules have switched themselves off twice

**Once:** `.dependency-cruiser.cjs` had `options.exclude` dropping `node_modules` from the graph.
Rule 1 is "`domain` may import only the standard library" — every edge it was meant to catch goes
*to a third-party package*, and those edges no longer existed. The rule could never fire.

**Again:** after moving every import to `@` aliases, dependency-cruiser could not resolve them. An
unresolvable import is not an error — it is an absent edge. **All five rules** went blind at once,
and lint stayed green.

The fix both times was in configuration, not in the rules:

```js
exclude: { path: '(^|/)(dist|tests)/' },     // node_modules must stay IN the graph
tsConfig: { fileName: 'tsconfig.base.json' }, // so the @aliases resolve
```

**The defence**: `scripts/verify-arch-rules.sh` writes a deliberately illegal file for each rule
and asserts the rule rejects it. `make lint-arch-verify`.

> **Green lint proves nothing until `make lint-arch-verify` passes.**

That script has itself gone stale once: the rule 3 probe imported a file that a refactor deleted,
so the probe stopped firing. **If you delete a file, grep for it in `scripts/`.**

### `set -o pipefail` + `pnpm --silent` reported false failures

The verification script piped `pnpm lint:arch` into `grep`. With `pipefail`, the *expected*
non-zero exit of a linter that correctly found a violation propagated and was read as "the probe
failed". Capture first, test second:

```bash
local out
out=$(pnpm lint:arch 2>&1 || true)
if printf '%s' "$out" | grep -q "rule-$3-"; then
```

### A cast that silenced a broken seam

```ts
const repos = (await import('…')) as { createProfileRepository: () => ProfileRepository };
```

The repositories take the database as an argument. The cast said otherwise, TypeScript believed
it, every test passed, and every route returned 500 on the first real HTTP call. See
[`working-in-parallel.md`](../parallel-work/SKILL.md) rule 2.

---

## Class 2 — works on a laptop, breaks in the cloud

### `prepare: false` is mandatory

```ts
export const sql = postgres(url, { prepare: false, max: 1 });
```

Supabase's Supavisor pooler in **transaction mode** (port 6543) multiplexes connections, so a
prepared statement is not there on the next query. A direct connection on port 5432 — which is
what a laptop uses — has no pooler and works fine either way. Omit this and everything is green
locally and broken in production.

### Lambda: initialise outside the handler

Pools, JWKS caches and SDK clients at module top level (AGENTS rule 8). Inside the handler, each
invocation opens a new pool and the database runs out of connections under exactly the load you
wrote the system for.

---

## Class 3 — the error message names the wrong thing

| Symptom                                                        | Actual cause                                                        |
| -------------------------------------------------------------- | ------------------------------------------------------------------- |
| corepack fails with a **signing-key** error                     | Node 20. Use 22 — `nvm use` reads `.nvmrc`                          |
| `vitest projects` is not a function                              | `projects` is vitest 3+; this repo is on 2.1.9. Hence two config files, `vitest.unit.config.ts` and `vitest.integration.config.ts` |
| Seeded accounts cannot sign in, message mentions nothing useful  | GoTrue token columns were `NULL` (must be `''`), or `email_confirmed_at` was unset |
| `jsonb` column rejects a perfectly good object                   | `postgres.js` will not encode a bare object — `JSON.stringify(...)`. `sql.json()` does not help |
| `grant … on schema auth` appears to succeed, changes nothing     | `auth` is owned by `supabase_admin`. It was unnecessary — the FK to `auth.users` works without it |
| Supabase stack will not come up, `analytics` container unhealthy | Logflare. `[analytics]` is disabled in `config.toml`                |
| `make test:unit` — "No rule to make target"                      | A colon is not legal in a make target name. The targets are `test-unit`, `test-integration`, `test-e2e` |
| 95 errors in the editor, none on the command line                | Files belonging to no TS project, or a VS Code TS version that is not the repo's. `.vscode/settings.json` pins `typescript.tsdk`; **reload the window** after changing it |
| A blank white page at `localhost:5173`                           | A throw during the first render. Most often `readConfig` refusing to start without a `VITE_*` variable — `clients/web/.env.local` is gitignored, so a fresh clone has none. `main.tsx` now renders the failure instead of leaving the page white |
| Every API call from the web app 404s, and Vite logs nothing wrong | No dev proxy. D-96 has the web build call the relative `/api/v1` — same origin, no CORS — which CloudFront makes true in production and nothing makes true on a laptop, where the API is a separate process on :3000. `vite.config.ts` proxies `/api` |
| `make dev` starts, but only the web app                          | `pnpm -r` skips the root package, and the dev-server's script lives there. Needs `--include-workspace-root` |
| `.env` edited, nothing changed                                   | `tsx watch` watches source, not `.env`. Restart `make dev` |

---

## Class 4 — tooling that reformats what it should not

Prettier reformatted 900 lines of hand-written documentation on first run. `docs` and `*.md` are
in `.prettierignore` for that reason. `adapters/outbound/store/schema.ts` is eslint-ignored
because it is **generated** by `drizzle-kit pull` — a generated file must never fail lint over
formatting.

---

## Class 5 — process

- **Two versions of the same dependency installed.** `drizzle-orm` was present twice at different
  versions. pnpm workspaces do not prevent this; only pinning the same range in every
  `package.json` does.
- **Reporting a result without verifying it.** `gh pr merge` was rejected and reported as
  "merged ✓". Read the command's output before repeating what you think it did.
- **`git init` in a directory that already had history.** Look before you run a command that
  creates state.
- **Glob that follows `node_modules` symlinks.** It nearly overwrote a test file. Scope globs.

---

## The pattern

Four of the five classes above fail **green**. Which is why the habit that matters is not "run the
tests" — it is:

> After changing configuration, prove the checks still reject what they are supposed to reject.

`make lint-arch-verify` is that proof for the architecture rules. Everything else is still on you.
