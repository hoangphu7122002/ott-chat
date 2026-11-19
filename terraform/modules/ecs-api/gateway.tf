# API Gateway -> VPC Link -> Cloud Map -> the task. API Gateway already terminates TLS,
# throttles and routes, so no load balancer is needed (that is the $20/month saved).
#
# The VPC Link integration below is what scripts/api-compute.sh points routes at to move
# them to the task; the Lambda integrations are never removed, so moving back is the same
# one-call flip. One canary route (`var.route_key`, GET /api/v1/me) is owned here, more
# specific than the Lambda's `ANY /api/v1/me`, so it can be flipped first on its own.

resource "aws_apigatewayv2_vpc_link" "this" {
  name               = var.name
  security_group_ids = [aws_security_group.vpc_link.id]
  subnet_ids         = aws_subnet.public[*].id

  tags = var.tags
}

resource "aws_apigatewayv2_integration" "ecs" {
  api_id             = var.http_api_id
  integration_type   = "HTTP_PROXY"
  integration_method = "ANY"
  connection_type    = "VPC_LINK"
  connection_id      = aws_apigatewayv2_vpc_link.this.id
  # The Cloud Map service, not a URL: API Gateway calls DiscoverInstances and picks a
  # healthy instance, using the SRV record's port.
  integration_uri        = aws_service_discovery_service.api.arn
  payload_format_version = "1.0" # the only one HTTP_PROXY takes
}

resource "aws_apigatewayv2_route" "switchable" {
  api_id    = var.http_api_id
  route_key = var.route_key
  target    = "integrations/${var.lambda_integration_id}"

  # Terraform creates it on Lambda and leaves it there. Which compute serves a route is
  # an operational switch, flipped in seconds by scripts/api-compute.sh with `update-route`
  # (no apply); without this, the next plan would try to flip it back.
  lifecycle {
    ignore_changes = [target]
  }
}
