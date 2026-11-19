# API Gateway -> VPC Link -> Cloud Map -> the task. API Gateway already terminates TLS,
# throttles and routes, so no load balancer is needed (that is the $20/month saved).
#
# ONE route (`var.route_key`, GET /api/v1/me by default) is owned here. It is more
# specific than the Lambda's `ANY /api/v1/me`, so it wins; its target is a variable:
#
#   route_to_ecs = false   -> the identity Lambda integration (today's behaviour, the default)
#   route_to_ecs = true    -> the VPC Link integration below
#
# The Lambda integration is never removed, so switching back is one variable and one apply.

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
  target    = "integrations/${var.route_to_ecs ? aws_apigatewayv2_integration.ecs.id : var.lambda_integration_id}"
}
