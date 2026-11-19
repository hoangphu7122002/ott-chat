# Scheduled logical backups of the three databases (D-151): a private, versioned S3 bucket,
# the lifecycle that keeps ~14 daily and 8 weekly dumps, the IAM the backup function needs,
# and alarms per database for "no backup in 26 hours" and "the dump is outgrowing the Lambda".
#
# The function itself is modules/scheduled-function (live/dev/backup.tf); code is
# tools/backup, shipped by scripts/deploy-backup.sh. No VPC, no NAT (rule 1): the databases
# are reached over the public internet with TLS, as keepalive and the services already do.
#
# Layout and retention rules are in tools/backup/src/naming.ts:
#   daily/<target>/<stamp>/…    every run   → expire after var.daily_retention_days
#   weekly/<target>/<stamp>/…   Sunday runs → expire after var.weekly_retention_days
# The function writes and never deletes: expiry is S3's job, so a bug in the function (or a
# leaked role) cannot erase history faster than the lifecycle would.

locals {
  ssm_parameter_arns = [for p in var.ssm_parameter_names : "arn:aws:ssm:${var.region}:${var.account_id}:parameter${p}"]

  # IAM matches kms:Decrypt against the KEY arn, never the alias arn (same as modules/keepalive).
  ssm_kms_key_arn = data.aws_kms_alias.ssm.target_key_arn
}

data "aws_kms_alias" "ssm" {
  name = "alias/aws/ssm"
}

resource "aws_s3_bucket" "backup" {
  bucket = var.bucket_name
  tags   = var.tags

  # The bucket is the point of the whole module. `terraform destroy` has to be a deliberate,
  # two-step act (remove this line, then destroy), never a side effect of a refactor.
  lifecycle {
    prevent_destroy = true
  }
}

# Never public, no exceptions — all four flags (same as modules/media).
resource "aws_s3_bucket_public_access_block" "backup" {
  bucket = aws_s3_bucket.backup.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "backup" {
  bucket = aws_s3_bucket.backup.id

  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "backup" {
  bucket = aws_s3_bucket.backup.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

# A re-run or an overwrite keeps the old object as a noncurrent version for a while.
resource "aws_s3_bucket_versioning" "backup" {
  bucket = aws_s3_bucket.backup.id

  versioning_configuration {
    status = "Enabled"
  }
}

data "aws_iam_policy_document" "bucket" {
  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.backup.arn, "${aws_s3_bucket.backup.arn}/*"]

    principals {
      type        = "*"
      identifiers = ["*"]
    }

    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "backup" {
  bucket = aws_s3_bucket.backup.id
  policy = data.aws_iam_policy_document.bucket.json

  depends_on = [aws_s3_bucket_public_access_block.backup]
}

# With versioning, `expiration` only adds a delete marker; the noncurrent rule is what frees the
# bytes, and the last rule removes the markers that are left standing alone.
resource "aws_s3_bucket_lifecycle_configuration" "backup" {
  bucket = aws_s3_bucket.backup.id

  rule {
    id     = "daily"
    status = "Enabled"

    filter {
      prefix = "daily/"
    }

    expiration {
      days = var.daily_retention_days
    }

    noncurrent_version_expiration {
      noncurrent_days = var.noncurrent_retention_days
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }

  rule {
    id     = "weekly"
    status = "Enabled"

    filter {
      prefix = "weekly/"
    }

    expiration {
      days = var.weekly_retention_days
    }

    noncurrent_version_expiration {
      noncurrent_days = var.noncurrent_retention_days
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }

  rule {
    id     = "delete-markers"
    status = "Enabled"

    filter {}

    expiration {
      expired_object_delete_marker = true
    }
  }

  depends_on = [aws_s3_bucket_versioning.backup]
}

# Exactly what the function needs, scoped to this bucket and these parameters. No s3:Delete*,
# no s3:List* (the function never lists; it names every key itself), no wildcard ARN.
data "aws_iam_policy_document" "writer" {
  statement {
    sid       = "WriteDumps"
    actions   = ["s3:PutObject"]
    resources = ["${aws_s3_bucket.backup.arn}/daily/*", "${aws_s3_bucket.backup.arn}/weekly/*"]
  }

  # The Sunday weekly is a server-side copy of the daily just written.
  statement {
    sid       = "ReadDailyToCopyIt"
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.backup.arn}/daily/*"]
  }

  statement {
    sid       = "ReadConnectionStrings"
    actions   = ["ssm:GetParameters"]
    resources = local.ssm_parameter_arns
  }

  statement {
    sid       = "DecryptThroughSsmOnly"
    actions   = ["kms:Decrypt"]
    resources = [local.ssm_kms_key_arn]

    condition {
      test     = "StringEquals"
      variable = "kms:ViaService"
      values   = ["ssm.${var.region}.amazonaws.com"]
    }
  }
}

# "No backup" is the failure nothing else reports: a function that never ran emits no Errors.
# The function writes one EMF line per target per run (BackupSuccess = 1 or 0); this alarm is
# in ALARM when the sum over the last `stale_after_hours` hourly buckets is below 1 — a failed
# run, a skipped schedule, a deleted rule and a function that never started all look the same.
# Missing data counts as breaching, so a target that has never been backed up alarms too.
resource "aws_cloudwatch_metric_alarm" "fresh" {
  for_each = toset(var.targets)

  alarm_name          = "${var.name}-${each.key}-stale"
  alarm_description   = "No successful ${each.key} backup in ${var.stale_after_hours} hours (RPO 24 h). docs/ops/backup-restore.md"
  comparison_operator = "LessThanThreshold"
  evaluation_periods  = var.stale_after_hours
  datapoints_to_alarm = var.stale_after_hours
  metric_name         = "BackupSuccess"
  namespace           = "Ott/Backup"
  period              = 3600
  statistic           = "Sum"
  threshold           = 1
  treat_missing_data  = "breaching"

  dimensions = {
    Target = each.key
  }

  alarm_actions = var.stale_alarm_actions
  ok_actions    = var.stale_alarm_actions
  tags          = var.tags
}

# The databases growing past what a 15-minute Lambda dumps shows up here weeks before it fails.
resource "aws_cloudwatch_metric_alarm" "slow" {
  for_each = toset(var.targets)

  alarm_name          = "${var.name}-${each.key}-slow"
  alarm_description   = "The ${each.key} backup took over ${var.duration_alarm_ms / 1000} s of the 900 s Lambda limit: time to move to a container with pg_dump (docs/ops/backup-restore.md)."
  comparison_operator = "GreaterThanOrEqualToThreshold"
  evaluation_periods  = 1
  datapoints_to_alarm = 1
  metric_name         = "BackupDurationMs"
  namespace           = "Ott/Backup"
  period              = 86400
  statistic           = "Maximum"
  threshold           = var.duration_alarm_ms
  treat_missing_data  = "notBreaching"

  dimensions = {
    Target = each.key
  }

  alarm_actions = var.alarm_actions
  tags          = var.tags
}
