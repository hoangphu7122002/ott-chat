output "ecr_repository_url" {
  description = "Where scripts/build-api-image.sh pushes the image"
  value       = aws_ecr_repository.this.repository_url
}

output "cluster_name" {
  value = aws_ecs_cluster.this.name
}

output "service_name" {
  value = aws_ecs_service.this.name
}

output "log_group_name" {
  value = aws_cloudwatch_log_group.this.name
}

output "vpc_id" {
  value = aws_vpc.this.id
}

output "route_key" {
  description = "The route this module switches"
  value       = aws_apigatewayv2_route.switchable.route_key
}

output "route_target" {
  description = "lambda or ecs: where the switchable route goes right now"
  value       = var.route_to_ecs ? "ecs" : "lambda"
}
