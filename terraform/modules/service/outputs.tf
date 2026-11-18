output "function_name" {
  value = aws_lambda_function.this.function_name
}

output "function_arn" {
  value = aws_lambda_function.this.arn
}

output "alias_arn" {
  description = "invoke this, not the bare function ARN — it is what CI repoints on deploy"
  value       = aws_lambda_alias.live.arn
}

output "role_arn" {
  value = aws_iam_role.this.arn
}

output "log_group_name" {
  value = aws_cloudwatch_log_group.this.name
}

output "route_keys" {
  description = "the route keys that exist on the API — read from the routes themselves, so whatever consumes this waits for them (the stage's throttles, E06)"
  value       = [for route in aws_apigatewayv2_route.this : route.route_key]
}
