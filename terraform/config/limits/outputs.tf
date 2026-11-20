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

# One RATE_LIMITS per service: only the rules named "<service>.*". A function
# reads only its own service's rules (kernel `resolveRateRules` walks its
# defaults and ignores every other name), so the rest is dead weight in an
# environment AWS caps at 4 KB — ott-chat-dev went over it on 2026-11-19 when
# an identity rule was added.
output "app_json_by_service" {
  description = "{ <service> = RATE_LIMITS JSON holding only that service's rules }"
  value = {
    for service in distinct([for name in keys(local.app) : split(".", name)[0]]) :
    service => jsonencode({ for name, rule in local.app : name => [rule.limit, rule.windowSec] if startswith(name, "${service}.") })
  }
}
