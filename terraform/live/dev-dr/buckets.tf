# Sydney copies of the two Singapore buckets worth recovering (D-162): the database dumps and
# the uploaded media. The replication configuration lives in live/dev (it is a property of the
# SOURCE bucket) and needs these to exist and be versioned first: apply this root before that one.
#
# Names carry a -dr suffix: S3 names are global, so the Singapore name is taken.

module "backup_replica" {
  source = "../../modules/replica-bucket"

  bucket_name = "${module.config_general.resource_prefix}-backups-${local.environment}-${module.config_aws.account_id}-dr"
  kind        = "backup"
  tags        = local.common_tags
}

module "media_replica" {
  source = "../../modules/replica-bucket"

  bucket_name = "${module.config_general.resource_prefix}-media-${local.environment}-${module.config_aws.account_id}-dr"
  kind        = "media"
  tags        = local.common_tags
}
