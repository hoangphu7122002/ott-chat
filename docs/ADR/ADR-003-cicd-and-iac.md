# ADR-003 — CI/CD and Infrastructure as Code

**Status:** Accepted · 2026-09-21 · **Topic:** B-3 · **Decision ids:** D-70…D-82, D-93
**Decision log:** [`../decisions.md`](../decisions.md)

## Context
The brief makes weekly cloud releases a binding requirement (C-4), and NFR-12 requires each
service to deploy independently. Three reference codebases were read: `servant` (trunk-based,
tag-driven deploy), `service-poc` (change detection with `dorny/paths-filter`; dev on merge,
prod on manual dispatch) and `GMCO` (Lambda + Supabase — the closest match to our stack).

## Decision

**Terraform manages infrastructure only; CI deploys function code directly** (D-70). A code
change becomes `update-function-code` in ~20 seconds rather than a `terraform apply` touching
the state of all nine functions in 2–4 minutes. Rollback is a **Lambda alias** repointed at the
previous version, in seconds.

**Terraform layout: one `.tf` file per component in `live/{dev,prod}/`, each calling a shared
module** (D-76) — exactly what GMCO does. Roughly ten lines per service instead of sixty, no
duplication between environments, and no shared file for four people to collide in.

**Two environments**, `dev` and `prod` (D-71). ⚠️ `prod` is idle most of the term and Supabase
free projects pause after seven days, so the keep-alive ping must cover **both** projects.

**Trunk-based development. Merge to `main` → deploy `dev`. Tag `v1`…`v9` → deploy `prod`**
(D-72). The nine tags map one-to-one onto the nine weekly releases, so **the Git tag history is
the evidence for C-4** — it generates itself rather than being assembled for the report.

**Deploy only what is affected, computed from the workspace dependency graph, not path globs**
(D-73). `pnpm --filter "...[<base>]"` walks the graph, so editing `shared/kernel` correctly
marks all six services affected. A path filter would see `shared/` change, see
`services/chat/` unchanged, skip `chat`, and leave it running old code against a new contract —
failing silently. The comparison base differs by target: `dev` against the previous commit,
**`prod` against the tag of the last prod deploy** (D-74).

**Post-deploy smoke test exercises UC-01 end to end** (D-80) — sign in, send a message over
WebSocket, read it back over HTTP, assert `seq`. On `prod` a failure **auto-reverts the alias**;
on `dev` it only reports, because `dev` is where things are supposed to break (D-81).

**Secrets are injected at deploy time as environment variables, read from SSM by CI** (D-79).
Reading SSM at cold start would add 30–50 ms to a cold start already raised to ~150 ms by
ADR-002 — a ~25% increase on the hot path.

**CI authenticates with OIDC, never long-lived access keys** (D-78).

**Migrations are forward-only; recovery is a new migration** (D-93). Rollback reverts code, not
schema. Expand/contract was considered and rejected as disproportionate. It is safe because CI
rebuilds the database from zero on every PR, `schema_migrations` carries a checksum, and prod
deploys only on a tag.

## Consequences
**Positive.** ~20-second deploys; NFR-12 is true rather than nominal; the release evidence is a
by-product of the process.

**Negative.** Terraform is no longer the source of truth for which code version is running —
answered by versions and aliases. Two environments double the setup. **Reverting the alias is
not a complete recovery after a migration has run** — this belongs in the runbook.

## Alternatives considered
| | Why rejected |
|---|---|
| Terraform deploys code too | every code change becomes an apply across all nine functions |
| One environment plus alias freezing | rejected by the team in favour of a real `prod` |
| Manifest-driven Terraform (`for_each` over `service.json`) | none of the three reference projects does it; `for_each` with nested `dynamic` blocks is hard to debug; the merge-conflict problem it solved is already solved by one file per component |
| A branch per environment | long-lived branches drift and must be merged back |

## What the reference projects got wrong — do not copy
| | |
|---|---|
| **GMCO** | `terraform.tfstate` and `secrets.auto.tfvars` are **tracked in git**, and no `backend "s3"` is declared. State holds secrets in clear text, so these are one failure, not two — exactly what hard rules #3 and #4 exist to prevent |
| **servant** | long-lived AWS access keys in GitHub secrets instead of OIDC |
| **GMCO** | three separate repositories, which makes affected-deploy across the stack impossible |

## Course mapping
Ch1 §1.5 the intersection of architecture with **DevOps** · Ch4 §4.2 **contract maintenance and
versioning** (the lecturer's exercise) · Ch1 architecture decisions as hard rules.

---

## Appendix — the unified pipeline

### A.1 Three pipelines

```
① PULL REQUEST                                              ~6–8 min
   ├─ lint · typecheck · dependency-cruiser (the 5 rules, §16.4)   1'
   ├─ test:unit                    usecases + fakes               10"   no Docker
   ├─ supabase start + localstack  + migrations FROM ZERO          2'   ← D-64 catches ordering
   ├─ test:integration             real Postgres + SQS            30"
   └─ test:e2e                     full Playwright suite, local     3'
   red anywhere → cannot merge

② MERGE TO main                                             ~3–4 min
   ├─ detect affected              (pnpm graph, D-73)
   ├─ terraform apply              only if terraform/ changed
   ├─ migrations                   only if changed — ALWAYS before code
   ├─ deploy code                  matrix, affected services only
   ├─ deploy web
   └─ playwright --grep @smoke     against dev → report only

③ TAG v1…v9                                                 ~4 min
   └─ as ②, against prod, compared with the previous prod tag
      smoke red → auto-revert the live alias (D-81)
```

`concurrency: { group, cancel-in-progress: false }` on the deploy workflows, taken from
`servant`, so two merges close together never deploy over each other.

### A.2 Two test layers, two different jobs

```
 ①   local stack    → catches LOGIC errors          (nothing is deployed yet)
 ②③  the cloud      → catches WIRING errors          IAM · routing · WebSocket · FilterPolicy
```

One Playwright suite. The difference is `--grep @smoke` and `--base-url`.

### A.3 Migrations are forward-only (D-93)

**Rollback reverts code, not schema.** The `live` alias points back at the previous function
version in seconds, but a migration that already ran has already run.

The chosen strategy is **roll-forward**: when a migration causes a problem, the fix is
migration N+1, not a down-migration. Expand/contract — designing every change so the previous
code still works — was considered and rejected as overhead disproportionate to a nine-week
project. Roll-forward is safe here because of three things already decided:

| | |
|---|---|
| CI rebuilds the database **from zero on every PR** (D-64) | a broken migration is caught before merge, and never reaches prod |
| `schema_migrations` carries a **checksum** (D-64) | an applied migration cannot be edited, so the history is always truthful |
| Prod deploys **only on a tag** (D-72), and weeks 11–12 are frozen | the exposure window is narrow and chosen |

> ⚠️ **Runbook line:** if the smoke test fails *after* a migration has run, reverting the alias
> is **not** a complete recovery. Write the corrective migration.

---
