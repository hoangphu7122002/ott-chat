output "dr_region" {
  value = module.config_aws.dr_region
}

output "backup_replica_bucket_name" {
  value = module.backup_replica.bucket_name
}

output "backup_replica_bucket_arn" {
  value = module.backup_replica.bucket_arn
}

output "media_replica_bucket_name" {
  value = module.media_replica.bucket_name
}

output "media_replica_bucket_arn" {
  value = module.media_replica.bucket_arn
}
