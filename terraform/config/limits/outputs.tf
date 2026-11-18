output "edge" {
  description = "API Gateway throttling: { default, routes, websocket }, each { rate, burst } (requests per second, all callers together)"
  value       = local.edge
}

output "app" {
  description = "Per-user rules by name, { limit, windowSec } — what services receive as RATE_LIMITS"
  value       = local.app
}

output "app_json" {
  description = "`app` as the JSON a function reads from RATE_LIMITS"
  value       = jsonencode(local.app)
}
