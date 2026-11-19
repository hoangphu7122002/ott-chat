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

output "chat_ws_url" {
  description = "wss:// address the web client (T5) connects to."
  value       = module.chat_ws.ws_url
}

output "connections_table_name" {
  description = "What T1's adapter and T2's handler read CONNECTIONS_TABLE_NAME as, spelled out for a human checking the console."
  value       = module.chat_ws.table_name
}

output "events_topic_arn" {
  description = "R5 T1's adapter reads this as EVENTS_TOPIC_ARN (event-bus.tf); spelled out here for a human checking the console."
  value       = module.event_bus.topic_arn
}

output "events_dlq_arns" {
  description = "One per consumer — where a message lands after 3 failed deliveries (NFR-15)."
  value       = module.event_bus.dlq_arns
}

output "media_bucket_name" {
  description = "Release #6 — where T3's presigned POST uploads land, and what scripts/deploy tooling would target for a lifecycle rule (D-54, not yet built)."
  value       = module.media.bucket_name
}

output "media_cloudfront_key_pair_id" {
  description = "The CloudFront key-pair id spelled out for a human checking the console against MEDIA_CF_KEY_PAIR_ID (chat's Lambda environment, media.tf)."
  value       = module.media.public_key_id
}

output "backup_bucket_name" {
  description = "Where the daily database dumps land (D-151). `make db-restore-drill` reads it."
  value       = module.backup.bucket_name
}

output "admin_cloudfront_domain_name" {
  description = "Release #13 (D-125) — the admin console's public URL, https:// + this value"
  value       = module.admin_frontend.distribution_domain_name
}

output "admin_bucket_name" {
  description = "Where `make deploy-admin` syncs the built admin app."
  value       = module.admin_frontend.bucket_name
}

output "admin_distribution_id" {
  description = "Needed to invalidate the admin cache after a sync."
  value       = module.admin_frontend.distribution_id
}

output "alerts_topic_arn" {
  description = "SNS topic the critical alarms publish to (alerts.tf). Subscribe an e-mail with aws sns subscribe."
  value       = aws_sns_topic.alerts.arn
}
