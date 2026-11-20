# Daily restore of the newest dump into the Sydney standby databases (D-162,
# docs/ops/disaster-recovery.md). Runs once a day, an hour after the backup (19:00 UTC) so the dump
# has been replicated to Sydney. Code: scripts/deploy-restore.sh → tools/backup/src/restore-handler.ts.
# No alarm (the account is past CloudWatch's free ten): the run logs one RestoreResult line per database.
#
# Plan only — a human applies (D-70).
locals {
  dr_restore_targets = [
    {
      name   = "supabase"
      param  = "${module.config_aws.ssm_prefix}/dr/supabase-sydney-db-url"
      owners = ["platform", "identity"]
    },
    {
      name   = "chat"
      param  = aws_ssm_parameter.neon_dr_database_url_direct["chat"].name
      owners = ["chat"]
    },
    {
      name   = "analytics"
      param  = aws_ssm_parameter.neon_dr_database_url_direct["analytics"].name
      owners = ["analytics"]
    },
    {
      name   = "notification"
      param  = aws_ssm_parameter.neon_dr_database_url_direct["notification"].name
      owners = ["notification"]
    },
    {
      name   = "ai"
      param  = aws_ssm_parameter.neon_dr_database_url_direct["ai"].name
      owners = ["ai"]
    },
  ]
}

module "dr_restore" {
  source = "../../modules/dr-restore"

  name       = "${module.config_general.resource_prefix}-dr-restore-${local.environment}"
  account_id = module.config_aws.account_id
  region     = module.config_aws.region

  replica_bucket_name = trimprefix(local.backup_replica_bucket_arn, "arn:aws:s3:::")
  replica_bucket_arn  = local.backup_replica_bucket_arn
  replica_region      = module.config_aws.dr_region

  targets             = local.dr_restore_targets
  ssm_parameter_names = [for t in local.dr_restore_targets : t.param]

  # 20:00 UTC: an hour after the backup, long enough for S3 replication of a few MB.
  schedule_expression = "cron(0 20 * * ? *)"

  tags = local.common_tags
}
