output "organization" {
  value = local.organization
}

output "repository" {
  value = local.repository
}

output "full_name" {
  description = "owner/name, the form the OIDC trust condition wants."
  value       = "${local.organization}/${local.repository}"
}
