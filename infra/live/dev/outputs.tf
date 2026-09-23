output "cloudfront_domain_name" {
  description = "The live public URL (D-98) — https:// + this value"
  value       = module.frontend.distribution_domain_name
}

output "http_api_endpoint" {
  value = module.http_api.api_endpoint
}

output "web_bucket_name" {
  description = "Where `make deploy-web` syncs the built frontend."
  value       = module.frontend.bucket_name
}

output "web_distribution_id" {
  description = "Needed to invalidate the cache after a sync — an upload nobody can see is not a deploy."
  value       = module.frontend.distribution_id
}
