output "api_id" {
  value = aws_apigatewayv2_api.this.id
}

output "execution_arn" {
  description = "execution ARN — scope any other IAM statement that needs execute-api:ManageConnections on this API to this"
  value       = aws_apigatewayv2_api.this.execution_arn
}

output "ws_url" {
  description = "wss:// URL a client connects to, e.g. wss://{id}.execute-api.{region}.amazonaws.com/{stage}"
  value       = aws_apigatewayv2_stage.this.invoke_url
}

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

output "table_name" {
  value = aws_dynamodb_table.connections.name
}

output "table_arn" {
  value = aws_dynamodb_table.connections.arn
}

output "log_group_name" {
  value = aws_cloudwatch_log_group.this.name
}
