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

# "$default" stage: no path segment in the invoke URL, auto-deployed on every
# route/integration change so `terraform apply` (or a service module's apply)
# is immediately live — there is no separate deploy step for the API itself.
resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.this.id
  name        = "$default"
  auto_deploy = true

  tags = var.tags
}
