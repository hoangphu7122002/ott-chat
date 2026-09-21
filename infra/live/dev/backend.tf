# S3 backend, no DynamoDB lock table — S3 native locking via use_lockfile
# (see infra/bootstrap/state.tf). `terraform init -backend-config=backend.hcl`.
terraform {
  backend "s3" {}
}
