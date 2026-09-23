# terraform/bootstrap
State bucket + GitHub OIDC CI role every other root needs. **Applied by hand,
once, by an admin identity** — never an automated Task (see
`docs/ops/aws-account.md`). Chicken-and-egg: the bucket can't back itself
until it exists.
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
