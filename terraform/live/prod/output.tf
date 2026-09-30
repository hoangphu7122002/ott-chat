output "cloudfront_domain_name" {
  value = module.stack.cloudfront_domain_name
}

output "http_api_endpoint" {
  value = module.stack.http_api_endpoint
}

output "web_bucket_name" {
  value = module.stack.web_bucket_name
}

output "web_distribution_id" {
  value = module.stack.web_distribution_id
}

output "chat_ws_url" {
  value = module.stack.chat_ws_url
}

output "connections_table_name" {
  value = module.stack.connections_table_name
}

output "events_topic_arn" {
  value = module.stack.events_topic_arn
}

output "events_dlq_arns" {
  value = module.stack.events_dlq_arns
}

output "media_bucket_name" {
  value = module.stack.media_bucket_name
}

output "media_cloudfront_key_pair_id" {
  value = module.stack.media_cloudfront_key_pair_id
}
