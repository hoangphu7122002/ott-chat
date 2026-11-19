# State lives in Sydney, in its own bucket: a Singapore outage must not take the state of the
# stack that recovers from it. The bucket is created by hand, once (docs/ops/disaster-recovery.md,
# "Bootstrap"). `terraform init -backend-config=backend.hcl`.
terraform {
  backend "s3" {}
}
