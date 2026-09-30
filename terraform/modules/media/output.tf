output "bucket_name" {
  value = aws_s3_bucket.media.bucket
}

output "bucket_arn" {
  description = "For function IAM policies and the CloudFront bucket policy in modules/stack."
  value       = aws_s3_bucket.media.arn
}

output "bucket_regional_domain_name" {
  description = "Media S3 origin for the frontend distribution."
  value       = aws_s3_bucket.media.bucket_regional_domain_name
}

output "origin_access_control_id" {
  value = aws_cloudfront_origin_access_control.media.id
}

output "key_group_id" {
  description = "Passed to the /uploads/* behaviour's trusted_key_groups."
  value       = aws_cloudfront_key_group.media.id
}

output "public_key_id" {
  description = "The CloudFront key-pair id the signing code needs at runtime (T2 — chat's media adapter)."
  value       = aws_cloudfront_public_key.media_signing.id
}
