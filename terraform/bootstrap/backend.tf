# Kept in its own file on purpose: this is the one block the two-step apply
# needs to add or remove. Step 1 (create the bucket) has nothing to point at
# yet, so this file is temporarily emptied/renamed; step 2 restores it and
# runs `terraform init -migrate-state -backend-config=backend.hcl`.
# See README.md.

terraform {
  backend "s3" {}
}
