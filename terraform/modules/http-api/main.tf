# One API Gateway HTTP API for the whole system (D-99). Every service's own module
# adds its own integration + route here — this module only owns the API and the
# stage, so nine services can each own their route without colliding on one file.
#
# No VPC link, no ALB, no NAT — a HTTP API talks straight to Lambda (AGENTS.md rule 1).

resource "aws_apigatewayv2_api" "this" {
  name          = var.name
  protocol_type = "HTTP"

  # D-127: CORS for the native shells only. API Gateway answers the preflight
  # itself, before any Lambda (so the origin-verify check never sees it), and
  # adds the allow headers to real responses whose Origin is on the list.
  dynamic "cors_configuration" {
    for_each = length(var.cors_allow_origins) > 0 ? [1] : []
    content {
      allow_origins     = var.cors_allow_origins
      allow_methods     = ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]
      allow_headers     = ["authorization", "content-type", "x-requested-with"]
      max_age           = 600
      allow_credentials = false
    }
  }

  tags = var.tags
}

# Access logs: one JSON line per request, for "which route, how slow, which
# integration error" when a 5xx is reported. `/aws/vendedlogs/` is the prefix
# API Gateway's log delivery is built for: it does not grow the account's
# CloudWatch Logs resource policy (5,120 characters, shared by every service
# that delivers logs), which a `/aws/apigateway/...` name would.
#
# A fixed set of fields, none of them a secret, and nothing that can carry one:
# no request headers (so no `Authorization`), no query string or path (so no
# `?token=`), no body and no authorizer fields. It is excluded by what the
# format names, not by filtering afterwards.
resource "aws_cloudwatch_log_group" "access" {
  name              = "/aws/vendedlogs/apigw/${var.name}"
  retention_in_days = var.access_log_retention_days

  tags = var.tags
}

# "$default" stage: no path segment in the invoke URL, auto-deployed on every
# route/integration change so `terraform apply` (or a service module's apply)
# is immediately live — there is no separate deploy step for the API itself.
resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.this.id
  name        = "$default"
  auto_deploy = true

  access_log_settings {
    destination_arn = aws_cloudwatch_log_group.access.arn
    format = jsonencode({
      requestId               = "$context.requestId"
      ip                      = "$context.identity.sourceIp"
      requestTime             = "$context.requestTime"
      httpMethod              = "$context.httpMethod"
      routeKey                = "$context.routeKey"
      status                  = "$context.status"
      responseLatency         = "$context.responseLatency"
      integrationErrorMessage = "$context.integrationErrorMessage"
    })
  }

  # E06 (D-148): API Gateway's own throttle, the edge half of rate limiting —
  # $0, and nothing to run. A token bucket: `throttling_rate_limit` requests per
  # second sustained, `throttling_burst_limit` held in reserve. Over it, API
  # Gateway answers 429 itself and the Lambda is never invoked (nothing billed).
  #
  # What it is NOT: per user. The bucket is shared by every caller of a route, so
  # it bounds a flood's cost and Lambda concurrency, not one person's behaviour —
  # that is the per-user limiter in each service (D-148). Values come from
  # `config/limits`, never typed here.
  default_route_settings {
    throttling_rate_limit  = var.default_throttle.rate
    throttling_burst_limit = var.default_throttle.burst
  }

  # Tighter limits on the routes that cost something or reach another person. A
  # setting is keyed on a route key that must exist as a route, or API Gateway
  # refuses the stage — so the precondition below names the keys the services
  # actually declared (`routed_keys`), which also orders this stage after them.
  dynamic "route_settings" {
    for_each = var.route_throttles
    content {
      route_key              = route_settings.key
      throttling_rate_limit  = route_settings.value.rate
      throttling_burst_limit = route_settings.value.burst
    }
  }

  lifecycle {
    precondition {
      condition     = alltrue([for key in keys(var.route_throttles) : contains(var.routed_keys, key)])
      error_message = "route_throttles names a route key no service declares: ${join(", ", [for key in keys(var.route_throttles) : key if !contains(var.routed_keys, key)])}. Add it to that service's route_keys in services.tf."
    }
  }

  tags = var.tags
}
