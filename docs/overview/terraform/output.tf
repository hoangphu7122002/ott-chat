output "cloudfront_domain_name" {
  value = module.frontend.distribution_domain_name
}

output "http_api_endpoint" {
  value = module.http_api.api_endpoint
}

output "web_bucket_name" {
  value = module.frontend.bucket_name
}

output "web_distribution_id" {
  value = module.frontend.distribution_id
}

output "chat_ws_url" {
  value = module.websocket.ws_url
}

output "connections_table_name" {
  value = module.websocket.table_name
}

output "events_topic_arn" {
  value = module.event_bus.topic_arn
}

output "events_dlq_arns" {
  value = module.event_bus.dlq_arns
}

output "media_bucket_name" {
  value = module.media.bucket_name
}

output "media_cloudfront_key_pair_id" {
  value = module.media.public_key_id
}
