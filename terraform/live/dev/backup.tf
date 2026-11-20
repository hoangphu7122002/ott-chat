# Scheduled logical backups of the five databases (D-151, vision Stage 1 "backups in OUR S3").
# Supabase Free has no backups at all and Neon Free restores only 6 hours back, in place — so the
# only copy that survives a lost project or account is the one this writes.
#
#   what      identity + public + the two sign-in tables of `auth` (Supabase), and chat,
#             analytics, notification, ai (one Neon project each, D-184) — data only; the
#             schema is the migrations in the repo (D-129), applied first by the restore
#   when      once a day, 19:00 UTC = 02:00 in Ho Chi Minh: off-peak, and one connection per
#             Neon project a day keeps it awake for seconds, ~1 CU-hour a month of 100 (D-145)
#   where     S3, versioned, encrypted, private; ~14 daily + 8 weekly (modules/backup)
#   alarm     no successful backup in 26 h, per database (modules/backup); the function's own
#             Errors alarm (modules/scheduled-function) is the second signal
#   code      scripts/deploy-backup.sh → tools/backup (Terraform ships only a placeholder)
#   drill     make db-restore-drill — docs/ops/backup-restore.md
#
# Secrets: the function is handed SSM parameter NAMES and reads the connection strings itself
# at run time (rule 4) — unlike the service functions, nothing secret is in its environment.
#
# Cost: Lambda ~30 invocations/month inside the perpetual free tier; S3 a few MB x ~22 copies,
# well under $0.01/month. **Plan only — a human applies (D-70).**
locals {
  backup_targets = [
    {
      name = "supabase"
      # The pooler URL; the function swaps 6543 for the session port itself.
      param = "${module.config_aws.ssm_prefix}/database-url"
      # `auth` is Supabase's: only the two tables that are the sign-in are ours.
      # notification and ai left it for their own Neon projects (D-184): their frozen
      # schemas here are not backed up, the live copies below are.
      include = ["public", "identity", "auth.users", "auth.identities"]
    },
    {
      name    = "chat"
      param   = aws_ssm_parameter.neon_database_url_direct["chat"].name
      include = ["public", "chat"]
    },
    {
      name    = "analytics"
      param   = aws_ssm_parameter.neon_database_url_direct["analytics"].name
      include = ["public", "analytics"]
    },
    {
      name    = "notification"
      param   = aws_ssm_parameter.neon_database_url_direct["notification"].name
      include = ["public", "notification"]
    },
    {
      name    = "ai"
      param   = aws_ssm_parameter.neon_database_url_direct["ai"].name
      include = ["public", "ai"]
    },
  ]

  backup_name = "${module.config_general.resource_prefix}-backup-${local.environment}"
}

module "backup" {
  source = "../../modules/backup"

  name        = local.backup_name
  bucket_name = "${module.config_general.resource_prefix}-backups-${local.environment}-${module.config_aws.account_id}"
  account_id  = module.config_aws.account_id
  region      = module.config_aws.region

  targets             = [for t in local.backup_targets : t.name]
  ssm_parameter_names = [for t in local.backup_targets : t.param]

  # A stale backup pages (alerts.tf, A5): the recovery point is slipping. The
  # slow-backup alarm is informational and pages nobody.
  stale_alarm_actions = local.alert_actions
  alarm_actions       = []

  tags = local.common_tags
}

module "backup_function" {
  source = "../../modules/scheduled-function"

  name                = local.backup_name
  description         = "Dumps identity (Supabase), chat, analytics, notification and ai (Neon) to S3 (D-151)."
  schedule_expression = "cron(0 19 * * ? *)"
  policy_json         = module.backup.policy_json

  # 1 GB: a table is gzipped in memory before it is written. 900 s is Lambda's maximum.
  memory_size = 1024
  timeout     = 900

  environment = {
    BACKUP_BUCKET  = module.backup.bucket_name
    BACKUP_TARGETS = jsonencode(local.backup_targets)
  }

  tags = local.common_tags
}
