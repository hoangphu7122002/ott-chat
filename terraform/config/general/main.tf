# Shared, resource-free account configuration for the environment roots.
locals {
  aws_account_id  = "810412312423"
  aws_region      = "ap-southeast-1"
  project_name    = "ott-chat"
  resource_prefix = "ott"
}

output "aws_account_id" {
  value = local.aws_account_id
}

output "aws_region" {
  value = local.aws_region
}

output "project_name" {
  value = local.project_name
}

output "resource_prefix" {
  value = local.resource_prefix
}
