output "bucket_name" {
  value = aws_s3_bucket.web.bucket
}

output "distribution_id" {
  value = aws_cloudfront_distribution.this.id
}

output "distribution_arn" {
  value = aws_cloudfront_distribution.this.arn
}

output "distribution_domain_name" {
  description = "The public URL (D-98) — no custom domain, this cloudfront.net name is the address"
  value       = aws_cloudfront_distribution.this.domain_name
}

output "hosted_zone_id" {
  description = "CloudFront's Route53 alias zone, for A/AAAA alias records."
  value       = aws_cloudfront_distribution.this.hosted_zone_id
}
