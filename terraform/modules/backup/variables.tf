variable "name" {
  description = "Prefix for alarm names, e.g. ott-backup-dev."
  type        = string
}

variable "bucket_name" {
  description = "Globally unique, e.g. ott-backups-dev-<account id>."
  type        = string
}

variable "account_id" {
  type = string
}

variable "region" {
  type = string
}

variable "targets" {
  description = "Backup target names (the `Target` metric dimension and the S3 key segment): one freshness alarm each."
  type        = list(string)
}

variable "ssm_parameter_names" {
  description = "SSM parameters (connection strings) the backup function may read — exactly these, never a wildcard."
  type        = list(string)
}

# Mirrored in tools/backup/src/naming.ts (RETENTION_DAYS); a unit test fails if they drift.
variable "daily_retention_days" {
  description = "Daily dumps kept ~14 (one run a day)."
  type        = number
  default     = 14
}

variable "weekly_retention_days" {
  description = "Weekly dumps (the Sunday run) kept 8 weeks."
  type        = number
  default     = 56
}

variable "noncurrent_retention_days" {
  description = "How long a replaced or deleted version lingers before S3 removes it for good."
  type        = number
  default     = 7
}

# Mirrored in tools/backup/src/naming.ts (STALE_AFTER_HOURS).
variable "stale_after_hours" {
  description = "A target with no successful backup for this long alarms: one run a day plus two hours of grace."
  type        = number
  default     = 26
}

variable "duration_alarm_ms" {
  description = "Early warning that the databases outgrew the Lambda: a run longer than this (of 15 minutes allowed)."
  type        = number
  default     = 600000
}

variable "stale_alarm_actions" {
  description = "SNS topic ARNs notified when a backup is stale (no success in stale_after_hours): the recovery point is slipping. Empty: pages nobody."
  type        = list(string)
  default     = []
}

variable "alarm_actions" {
  description = "SNS topic ARNs notified by the slow-backup alarm, which is informational. Empty: pages nobody."
  type        = list(string)
  default     = []
}

variable "tags" {
  type    = map(string)
  default = {}
}
