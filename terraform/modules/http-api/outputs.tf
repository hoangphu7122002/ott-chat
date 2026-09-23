output "api_id" {
  description = "id of the HTTP API — service modules pass this to add their own route"
  value       = aws_apigatewayv2_api.this.id
}

output "execution_arn" {
  description = "execution ARN — service modules scope their aws_lambda_permission to this"
  value       = aws_apigatewayv2_api.this.execution_arn
}

output "api_endpoint" {
  description = "the API's own default endpoint, e.g. https://{id}.execute-api.{region}.amazonaws.com"
  value       = aws_apigatewayv2_api.this.api_endpoint
}

output "domain_name" {
  description = "api_endpoint with the scheme stripped — what a CloudFront custom origin's domain_name needs"
  value       = trimprefix(aws_apigatewayv2_api.this.api_endpoint, "https://")
}
