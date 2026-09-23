# .github/workflows

⚠️ **Dormant.** GitHub Actions is unavailable on this account (billing). These
files are kept correct because the day billing is sorted they are the pipeline,
unchanged. Until then the gate is local — `make ci-full`, plus the `pre-push`
hook that `make install` wires — and **nothing downstream catches a red branch**.

| Workflow | Trigger | What it does |
|---|---|---|
| `pull-request.yml` | PR → `main` | `make lint`, `make lint-arch-verify`, unit + integration against a database built from zero. `terraform plan` when `terraform/**` changed |
| `deploy-dev.yml` | push `main`, or by hand | migrations → changed services → web → smoke |
| `deploy-prod.yml` | tag `v*.*.*`, or by hand with a typed confirmation | everything the tag contains, no path filtering |
| `create-release.yml` | by hand | works out the next version, tags it, writes notes. Pushing the tag is what triggers prod |

## Two things this does differently from the reference it was modelled on

**No GitHub secrets, at all.** AWS access is OIDC — the `ott-github-ci` role,
already provisioned by `terraform/bootstrap`. Everything sensitive lives in SSM
and is read at deploy time (AGENTS.md rule 4). The reference project keeps
static AWS keys and Supabase credentials in GitHub secrets; that is a second
place for a secret to live and a second place to forget to rotate it.

**CI cannot apply Terraform.** The role has permission to ship code — a Lambda
zip, a web bundle, an invalidation — and nothing else. Creating or destroying
infrastructure stays a human action with an admin identity, because a bad apply
costs the environment and a bad code deploy costs one alias, rolled back in one
call. That is D-70 expressed as permissions rather than as a convention, and a
convention is a thing people follow until a Friday.

## Matching by component

`deploy-dev.yml` deploys what changed. The subtlety worth knowing:

```yaml
shared: &shared
  - 'kernel/**'
  - 'platform/**'
```

`kernel` and `platform` are **bundled into every function** by esbuild, so a
change to either is a change to every service. Filtering them per-service would
deploy a function whose dependencies had moved underneath it.

Adding a service means adding a filter *and* a matrix entry. That is two places,
on purpose: the alternative is generating the matrix from the filter output,
which works right up until someone needs one service to deploy differently.

## Variables

Owned by `terraform/bootstrap`, not by a script — `AWS_ROLE_ARN` is produced by
the same apply that creates the role, so it cannot drift from it:

| | |
|---|---|
| `AWS_REGION` | `ap-southeast-1` |
| `AWS_ROLE_ARN` | the `ott-github-ci` role |
| `DEV_ENVIRONMENT` / `PROD_ENVIRONMENT` | `dev` / `prod` |

Variables, not secrets — a region and a role ARN are not sensitive, and putting
them in `secrets` only makes the logs unreadable.

Changing one by hand is detected: `terraform plan` in `bootstrap` shows it as
drift and the next apply puts it back.
