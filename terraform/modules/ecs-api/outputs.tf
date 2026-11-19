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

output "ecs_integration_id" {
  description = "The VPC Link integration (Cloud Map -> the task). scripts/api-compute.sh points routes at it."
  value       = aws_apigatewayv2_integration.ecs.id
}

output "cloud_map_namespace" {
  value = aws_service_discovery_private_dns_namespace.this.name
}

output "cloud_map_service" {
  value = aws_service_discovery_service.api.name
}
