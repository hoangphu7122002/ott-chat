# terraform/bootstrap
State bucket + GitHub OIDC CI role every other root needs. **Applied by hand,
once, by an admin identity** — never an automated Task (see
`docs/ops/aws-account.md`). Chicken-and-egg: the bucket can't back itself
until it exists.
## What it owns

The state bucket, the GitHub OIDC provider and CI role — and the repository's
**Actions variables**, because `AWS_ROLE_ARN` is produced by this root. A script
writing it somewhere else is a second source of truth, and the failure is the
quiet one: the role is recreated, the ARN changes, and nothing tells whoever has
to re-run the script.

That needs a GitHub token, and not a stored one — this root is applied by hand by
an admin, so it borrows that person's `gh` session for the length of one apply:

```bash
GITHUB_TOKEN=$(gh auth token) AWS_PROFILE=workflow-agent-810 terraform apply
```

Variables only, never secrets. A region and a role ARN are not sensitive, and
this pipeline has no GitHub secrets at all — everything sensitive lives in SSM
and is read at deploy time (AGENTS.md rule 4).

## Step 1 — create the bucket, with local state
`backend.tf` declares `backend "s3" {}`; move it aside first:
```bash
cd terraform/bootstrap && mv backend.tf /tmp/backend.tf.bak
terraform init && terraform plan && terraform apply
```
## Step 2 — migrate state into the bucket just created
```bash
mv /tmp/backend.tf.bak backend.tf
terraform init -migrate-state -backend-config=backend.hcl   # copy state? yes
```
Delete local `terraform.tfstate`; the bucket holds it now, locked via
`use_lockfile` (S3 native locking). Later roots reuse this bucket with their
own `key`.
