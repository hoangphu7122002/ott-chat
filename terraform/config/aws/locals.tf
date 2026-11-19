# Account and region, per environment.
#
# Both environments live in the same AWS account today (see
# docs/ops/aws-account.md), which is exactly why the value is written once here
# rather than typed into each root: the day they diverge, this is the only file
# that changes.
locals {
  account_id = "810412312423"

  # Singapore: nearest region to the users this is built for, and where the
  # Supabase projects already are.
  region = "ap-southeast-1"

  # Disaster-recovery region (docs/ops/disaster-recovery.md): a pilot light of
  # data copies, nothing running. Read by live/dev (replication) and live/dev-dr.
  dr_region = "ap-southeast-2"

  # Where `scripts/put-secrets.sh` writes and Terraform reads (AGENTS.md rule 4).
  ssm_prefix = "/ott-chat/${var.environment}"
}
