output "account_id" {
  value = local.account_id
}

output "region" {
  value = local.region
}

output "ssm_prefix" {
  value = local.ssm_prefix
}

output "tfstate_bucket" {
  description = "One bucket for every root; each root picks its own key."
  value       = "ott-tfstate-${local.account_id}"
}
