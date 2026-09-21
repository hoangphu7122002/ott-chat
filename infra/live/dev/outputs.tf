output "cloudfront_domain_name" {
  description = "The live public URL (D-98) — https:// + this value"
  value       = module.frontend.distribution_domain_name
}

output "http_api_endpoint" {
  value = module.http_api.api_endpoint
}
