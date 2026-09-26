# Releases #1 and #2 — what was built, reconstructed

⚠️ **This is a record, not a plan.**

Releases #3, #4 and #5 each have a plan written *before* the work, and the
tickets were cut from it. Releases #1 and #2 were not planned that way — the
tickets were written one at a time, and the infrastructure was applied by hand
days after the code that needed it existed.

This file exists so `docs/plan/` does not start at #3 and so the report has the
full sequence. It is **reconstructed from the tags, the tickets and the code**,
and it says what happened rather than what was intended. Where the two differ,
the difference is recorded — that is the useful part.

---

## Release #1 — a live public URL  ·  `v1.0.0`

**Roadmap weeks 2–3.** The brief grades "release modules to the Cloud weekly" as
a CI/CD requirement, not a feature (NFR-13), so the first release is a URL that
answers — nothing about chat.

### Tickets

| | |
|---|---|
| **#4** | `infra/bootstrap` — tfstate bucket and the GitHub OIDC role |
| **#7** | `infra` — the service module, http-api, frontend, `live/dev` |

### What landed

```
CloudFront ──┬── S3 (web bundle)
             └── API Gateway HTTP API ── λ hello
                                            │
                              SSM ── origin-verify secret
```

- `terraform/bootstrap`: the state bucket, the GitHub OIDC provider, and the
  `ott-github-ci` role. **Applied by hand, once, by an admin** — it cannot be
  backed by the bucket it creates, so it is a two-step apply
- `terraform/modules/{service,http-api,frontend}` and `terraform/live/dev`
- `https://d1b74qyjybwwtc.cloudfront.net/api/v1/hello` → `200`

> **`hello` was deleted on 26 Sep 2026** and that URL now answers `404`. It was
> kept after release #1 as a dependency-free way to tell "the edge is broken"
> from "a service is broken", which is a real thing to want — but it had no
> `services/hello/` tree, so the only code it ever ran was the service module's
> placeholder zip, which answered `{"service":"hello-dev","placeholder":true}`.
> A probe that nothing can deploy to is not a probe. Left in this record
> because it is a record: it did land, and it did prove the module worked.

No NAT, no ALB, no VPC (AGENTS rule 1). Everything prefixed `ott-` because the
account is shared with older projects (rule 18).

### What the record shows that a plan would have hidden

**The Terraform was written in week 2–3 and applied on 23 September** — days
later, during release #3's work. Until that afternoon, releases #1 and #2 existed
as code that had never run in the cloud: the state bucket did not exist, and the
account held no `ott-` resource at all.

The tag is dated at the commit where the URL first answered, not at the commit
where the Terraform was written. **That is the honest date**, and the gap between
them is the finding: infrastructure that has never been applied is not
infrastructure, and nothing in the process noticed for three days.

A second thing surfaced during that apply: `terraform/live/dev/secrets.tf` had
never been committed. `.gitignore` carries `secrets.*`, which silently swallowed
a file merely *named* `secrets.tf` — `git add` reported nothing wrong, the commit
message claimed the file was created, and the repository on GitHub could not plan
that root at all. Only one laptop worked. Rediscovered from first principles by a
later ticket and rebuilt as `ssm.tf`.

---

## Release #2 — identity in the cloud  ·  `v2.0.0`

**Roadmap week 4.** Who a user is, and who they know.

### Tickets

| | |
|---|---|
| **#1** | `shared/platform` — logging, config, JWT verification |
| **#2** | `identity` — domain and application layers |
| **#3** | `clients/web` — React skeleton with sign-in |
| **#5** | `identity` — Postgres adapter and integration tests |
| **#6** | `identity` — HTTP entrypoint and local dev server |
| **#8** | fix — JWT verification must use HS256, not JWKS |

### What landed

```
GET  /api/v1/me            profile
PATCH /api/v1/me           display name
GET  /api/v1/users?q=      search by email or name (FR-1.5)
GET  /api/v1/contacts      contact list
POST /api/v1/contacts      add — idempotent, revives a soft-deleted edge
DELETE /api/v1/contacts/:id
```

- `identity/internal/{domain,application,adapters,entrypoints}`, the hexagonal
  shape every service has followed since
- `kernel` (pure) and `platform` (touches the outside world), and the rule that
  `application` may import the first and never the second
- Supabase Auth wired: the browser signs in directly — the **one** exception to
  "the client never talks to Supabase" (AGENTS rule 5)
- `tools/dev-server`, which turned out to matter far more than it looked: it is
  the only proof that the services run without AWS, and it is now what keeps the
  ECS option open ([`compute-migration.md`](compute-migration.md))

### The two failures worth keeping

**Ticket #8 exists because ticket #1's specification was wrong.** The spec said
*"verify the JWT with JWKS"*. Local Supabase signs **HS256** with a shared
secret, and its `jwks.json` returns `{"keys":[]}` — so the agent built exactly
what was asked and it could not work. The spec was wrong; the agent was faithful.
Recorded as **F-2** in [`../ops/servant-findings.md`](../ops/servant-findings.md).

And the conclusion T8 then reached — *"HS256, never JWKS"* — was **itself a rule
generalised from one environment**. The hosted project signs **ES256** and
publishes a populated JWKS, which only surfaced when the service was first called
in the cloud during release #3. The verifier now reads the algorithm from the
token's own header rather than guessing from configuration.

**Every route returned 500 the first time anyone made an HTTP call.** Ticket #6
needed ticket #5's repositories while #5 was still in flight, guessed a
no-argument constructor, and hid the mismatch behind a cast:

```ts
const repos = (await import('…')) as { createProfileRepository: () => ProfileRepository };
```

The cast told TypeScript to stop checking. Every test on both sides passed.
Recorded as **F-1**, and it is the origin of the rule every later release is
built around: **land the seam first, alone, and merge it before anything builds
on it.**

---

## What changed in how work was done, after these two

Releases #1 and #2 produced the three findings that shaped everything since:

| | Became |
|---|---|
| A guessed seam, hidden by a cast (**F-1**) | Every later release starts with a T0 that runs alone and must be *merged*, not merely started |
| A faithful implementation of a wrong spec (**F-2**) | Specs now say which skills to read, and a later ticket checked its own premise and refused it (**F-13**) |
| Infrastructure written but never applied | Releases #3–#5 all end with a deploy and a call against the deployed URL before the tag is cut |

The plans for #3 onward exist because these two releases showed what goes wrong
without one. That is the reason to keep this file honest about being a
reconstruction: **the absence of a plan here is itself the finding.**
