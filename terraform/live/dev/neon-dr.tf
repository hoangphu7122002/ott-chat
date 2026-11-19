# Disaster-recovery copies of the Neon service databases, in Sydney.
#
# Empty targets for the daily dump-and-restore (docs/ops/disaster-recovery.md):
# no logical replication, so nothing keeps the compute awake. Free-plan scale to
# zero (5 idle minutes) stays on; the compute wakes only while a restore runs.
# Nothing reads these URLs until a failover.

locals {
  neon_dr_region = "aws-ap-southeast-2"
}

resource "neon_project" "dr" {
  for_each = local.neon_services

  name       = "ott-${each.key}-${local.environment}-dr"
  org_id     = local.neon_org_id
  region_id  = local.neon_dr_region
  pg_version = 17

  history_retention_seconds = 21600

  # Same database and role names as the Singapore project, so a restore needs
  # no renaming and the drizzle schemas stay valid.
  branch {
    name          = "main"
    database_name = each.key
    role_name     = "${each.key}_owner"
  }

  primary_compute {
    autoscaling_limit_min_cu = 0.25
    autoscaling_limit_max_cu = 0.25
  }

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_ssm_parameter" "neon_dr_database_url_direct" {
  for_each = local.neon_services

  name  = "${module.config_aws.ssm_prefix}/dr/neon-${each.key}-database-url-direct"
  type  = "SecureString"
  value = neon_project.dr[each.key].connection_uri
}
