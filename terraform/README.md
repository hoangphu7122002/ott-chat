# terraform/

Laid out like `service-poc/terraform`, which the team already reads.

```
terraform/
├─ bootstrap/     the state bucket and the GitHub OIDC role. Applied by hand,
│                 once, by an admin — it cannot be backed by the bucket it
│                 creates. See bootstrap/README.md.
├─ config/        values, not resources. Modules that create nothing and return
│   ├─ general/     what the project is called and what its resources start with
│   └─ aws/         account, region, and the SSM prefix, per environment
├─ modules/       what this project builds: service · http-api · frontend
└─ live/
    └─ dev/       the environment. One root, one state key.
```

## Why a config layer

In a shared AWS account the failure mode is an unprefixed or wrong-region
resource (AGENTS.md rule 18), and a literal typed into fifteen files is fifteen
chances to get one wrong. `config/` gives each of those one answer, and `live/`
reads it.

`config/` modules have no `resource` blocks. If one grows a resource it has
stopped being configuration.

## Why services are a map

`live/dev/services.tf` declares every Lambda in one `for_each`, because what
differs between them is two things — what they are called and which paths they
own. Everything else is identical, and written once per service it would be one
chance per service to drift.

**Route keys are a service's top-level nouns, never its individual routes.** The
route table in its own `routes.ts` is the one definition of what it serves.
Adding a route under a noun already listed needs no change here; adding a noun
does, and that is a boundary change worth seeing in a diff.

## Running it

```bash
export AWS_PROFILE=workflow-agent-810     # docs/ops/aws-account.md
terraform -chdir=terraform/live/dev init -backend-config=backend.hcl
terraform -chdir=terraform/live/dev plan
```

Terraform manages **infrastructure only** (D-70). Function code is shipped by
`scripts/deploy-service.sh`, and the module ignores `filename` and
`source_code_hash` so the two never fight over who owns it.
