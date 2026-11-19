# S3 cross-region replication to Sydney (D-162, docs/ops/disaster-recovery.md): the database dumps
# and the uploaded media are copied, one way, into the replica buckets of terraform/live/dev-dr.
#
#   order   apply live/dev-dr FIRST: the destination must exist and be versioned.
#   what    every NEW object (a rule with an empty filter). Objects that exist before the rule do
#           not replicate by themselves: copy them once with `aws s3 sync` (disaster-recovery.md).
#   backups delete markers are NOT replicated: the 14-day expiry in Singapore must not erase the
#           copy early; Sydney expires on its own lifecycle.
#   media   delete markers ARE replicated: the account-deletion consumer (D-147) deletes media
#           and the erasure has to reach the copy too.
#   cost    one role (free); per-GB replication and transfer on a few MB a month, well under $0.01.
#           No replication time control, no metrics, no KMS: those cost money.
#
# Additive only: this file touches no existing resource. The source buckets' versioning is already on.

locals {
  # Names, not remote state: the destination buckets are in another root and another region, and a
  # name is all replication needs. They are fixed by live/dev-dr/buckets.tf (the -dr suffix).
  backup_replica_bucket_arn = "arn:aws:s3:::${module.config_general.resource_prefix}-backups-${local.environment}-${module.config_aws.account_id}-dr"
  media_replica_bucket_arn  = "arn:aws:s3:::${module.config_general.resource_prefix}-media-${local.environment}-${module.config_aws.account_id}-dr"
}

data "aws_iam_policy_document" "s3_replication_assume" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["s3.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "s3_replication" {
  name               = "${module.config_general.resource_prefix}-s3-replication-${local.environment}"
  assume_role_policy = data.aws_iam_policy_document.s3_replication_assume.json
}

# Exactly what S3 replication documents, scoped to the two source and the two destination buckets.
data "aws_iam_policy_document" "s3_replication" {
  statement {
    sid     = "ReadReplicationConfig"
    actions = ["s3:GetReplicationConfiguration", "s3:ListBucket"]
    resources = [
      module.backup.bucket_arn,
      module.media.bucket_arn,
    ]
  }

  statement {
    sid = "ReadSourceVersions"
    actions = [
      "s3:GetObjectVersionForReplication",
      "s3:GetObjectVersionAcl",
      "s3:GetObjectVersionTagging",
    ]
    resources = [
      "${module.backup.bucket_arn}/*",
      "${module.media.bucket_arn}/*",
    ]
  }

  statement {
    sid     = "WriteReplicas"
    actions = ["s3:ReplicateObject", "s3:ReplicateDelete", "s3:ReplicateTags"]
    resources = [
      "${local.backup_replica_bucket_arn}/*",
      "${local.media_replica_bucket_arn}/*",
    ]
  }
}

resource "aws_iam_role_policy" "s3_replication" {
  name   = "replicate-to-dr"
  role   = aws_iam_role.s3_replication.id
  policy = data.aws_iam_policy_document.s3_replication.json
}

resource "aws_s3_bucket_replication_configuration" "backup" {
  bucket = module.backup.bucket_name
  role   = aws_iam_role.s3_replication.arn

  rule {
    id       = "to-sydney"
    status   = "Enabled"
    priority = 0

    filter {}

    delete_marker_replication {
      status = "Disabled"
    }

    destination {
      bucket        = local.backup_replica_bucket_arn
      storage_class = "STANDARD"
    }
  }

  depends_on = [aws_iam_role_policy.s3_replication]
}

resource "aws_s3_bucket_replication_configuration" "media" {
  bucket = module.media.bucket_name
  role   = aws_iam_role.s3_replication.arn

  rule {
    id       = "to-sydney"
    status   = "Enabled"
    priority = 0

    filter {}

    delete_marker_replication {
      status = "Enabled"
    }

    destination {
      bucket        = local.media_replica_bucket_arn
      storage_class = "STANDARD"
    }
  }

  depends_on = [aws_iam_role_policy.s3_replication]
}
