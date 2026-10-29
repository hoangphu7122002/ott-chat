---
name: deploying
description: Ship code to dev or prod — by hand today, through GitHub Actions when billing allows. Covers migrations, Lambda code, the web bundle, rollback, and how to prove a deploy worked. Use whenever anything needs to reach an environment.
---

# Deploying

Two mechanisms for the same steps. **By hand is the one that works today** —
GitHub Actions is dormant on this account (billing), so nothing downstream
catches a red branch and `make ci-full` is the only gate.

## By hand

```bash
export AWS_PROFILE=workflow-agent-810

# 1. schema first
make db-migrate-cloud        # every owner, into the database it lives in (D-129)

# 2. service code
make deploy-service SERVICE=identity
make deploy-service SERVICE=chat

# 3. the web bundle
make deploy-web

# 4. prove it
make api-dev
```

### A Terraform change to a function does nothing until the next code deploy

Found the hard way in release #7, T6. A Lambda **version is an immutable
snapshot of the configuration too**, not just the code — environment variables
included. `terraform apply` updates `$LATEST` and publishes a new version, but
it does not move the `live` alias, because `deploy-service.sh` owns that.

So:

```
terraform apply          → $LATEST gets WS_ENDPOINT, publishes v8
alias live               → still v7, which has no WS_ENDPOINT
the function keeps running the old configuration, silently
```

`aws lambda get-function-configuration --function-name F` reads `$LATEST` and
shows the new value, which is the trap: the variable is *there*, and the
running function still cannot see it. Ask the alias instead:

```bash
V=$(aws lambda get-alias --function-name F --name live --query FunctionVersion --output text)
aws lambda get-function-configuration --function-name F --qualifier "$V" \
  --query 'Environment.Variables'
```

**After any Terraform change to a function's environment, redeploy the
service.** `make deploy-service SERVICE=…` publishes a fresh version from
`$LATEST`'s configuration and moves the alias onto it. The separation that
makes Terraform and the deploy script stop fighting over the code is the same
separation that lets configuration and code drift apart.

### Order matters

Schema first. A function deployed against a database that has not caught up
fails on its first request; a database ahead of its functions is the state every
migration here is written to survive — migrations are **forward-only** (D-93),
and reverting a Lambda alias does not revert a schema.

### What each step does

`deploy-service.sh` bundles with esbuild — node22, arm64, ESM, ~120K, **no
`node_modules` shipped** (rule 8) — then uploads, **publishes a version and moves
the `live` alias**. Terraform ignores `filename` and `source_code_hash`, so the
two never fight over who owns the code.

Publishing a version is what makes rollback one call:

```bash
aws lambda update-alias --function-name ott-identity-dev --name live --function-version 3
```

`deploy-web.sh` builds, syncs to S3 and invalidates CloudFront. Hashed assets are
cached for a year; `index.html` is not, or a deploy stays invisible until
someone's cache expires. It reads Supabase values from `.env` rather than taking
arguments — the anon key is public by design, but it is still not something to
put in a shell history.

`VITE_API_BASE_URL` is deliberately unset: the app calls the relative `/api/v1`,
which CloudFront serves from the same origin (D-96).

## Through GitHub Actions

Four workflows in `.github/workflows/`, shaped like the reference project's:

| Workflow | Trigger | What it does |
|---|---|---|
| `pull-request.yml` | PR → `main` | lint, arch rules, unit + integration on a database from zero; `terraform plan` if `terraform/**` changed |
| `deploy-dev.yml` | push `main`, or by hand | migrations → changed services → web → smoke |
| `deploy-prod.yml` | tag `v*.*.*`, or by hand with a typed confirmation | everything the tag contains, no path filtering |
| `create-release.yml` | by hand | works out the next version, tags it. Pushing the tag triggers prod |

### Two things this does differently from the reference

**No GitHub secrets, at all.** AWS is OIDC via the `ott-github-ci` role;
everything sensitive is read from SSM at deploy time (rule 4). A secret with two
homes is a secret with two places to forget to rotate it.

**CI cannot apply Terraform.** See [infrastructure](../infrastructure/SKILL.md).

### Matching by component

`deploy-dev.yml` deploys only what changed, with one subtlety:

```yaml
shared: &shared
  - 'kernel/**'
  - 'platform/**'
```

`kernel` and `platform` are **bundled into every function** by esbuild, so a
change to either is a change to every service. Filtering them per-service would
deploy a function whose dependencies had moved underneath it.

Adding a service means adding a filter **and** a matrix entry — two places, on
purpose. Generating one from the other works right up until a service needs to
deploy differently.

### Variables

Owned by `terraform/bootstrap`, not by a script: `AWS_ROLE_ARN` is produced by
the same apply that creates the role, so it cannot drift. Changing one by hand is
detected as drift and put back by the next apply.

## Prod

A tag, never a branch, and a typed confirmation for a manual run. Not ceremony:
packaged apps cannot be force-updated (rule 13) and migrations are forward-only,
so a bad production deploy is not undone — it is followed by another one. A tag
makes "what is in production" something you can name.

`terraform/live/prod` does not exist yet.

## Proving a deploy

```bash
make api-dev                    # signs in and calls /me through CloudFront
```

Expect real data. Three failures look almost alike and mean different things:

| Response | Meaning |
|---|---|
| `401 missing bearer token` | the chain works; you sent no token |
| `403 forbidden` | you reached API Gateway without the origin-verify header (D-99) — go through CloudFront |
| `500 … relation … does not exist` | code is deployed and reaching the database; **migrations have not been pushed** |
| `UNAUTHORISED … ES256 … KeyObject` | the verifier picked the wrong key type. Cloud signs ES256 via JWKS, local signs HS256 with a secret |

The last one is worth remembering: a decision generalised from the local
environment — "HS256, never JWKS" — was true locally and false in the cloud, and
only deploying produced the evidence.

## Packaging, and the question it will raise at release #6

Functions here are **zips**, not container images: esbuild bundles each
entrypoint to a single `index.mjs` of 59–127 KB and `node_modules` is never
shipped. Cold start is ~450 ms, measured.

A container image would make a later move to ECS shorter — the same image runs on
both — and is **still not worth doing pre-emptively**: it costs 1–3 seconds of
cold start on every function, every day, in a chat application, for an option
that may never be exercised.

**Nothing currently planned needs a container image.** Release #6's video poster
frame is generated **client-side with `<canvas>`** (FR-5.8, D-52), and D-51
already rules out transcoding: *"ffmpeg needs >15 min and CPU — the one door
Lambda closes"*. Server-side media processing was designed out deliberately.

The trigger would be a new requirement, not one of the existing ones. See
[`docs/plan/compute-migration.md`](../../../docs/plan/compute-migration.md).

## First deploy of a new environment

1. `terraform/bootstrap` — once, by hand (two-step; see its README)
2. `scripts/put-secrets.sh <env>` — SSM, from `.env`
3. `terraform -chdir=terraform/live/<env> apply`
4. `OTT_ENV=<env> make db-migrate-cloud` then seed if it is not production
5. `make deploy-service` for each, then `make deploy-web`
6. `make api-dev`
