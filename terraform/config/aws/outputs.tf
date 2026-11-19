output "account_id" {
  value = local.account_id
}

output "region" {
  value = local.region
}

output "dr_region" {
  description = "Disaster-recovery region (Sydney). Pilot light: data copies only."
  value       = local.dr_region
}

output "ssm_prefix" {
  value = local.ssm_prefix
}

output "tfstate_bucket" {
  description = "One bucket for every root; each root picks its own key."
  value       = "ott-tfstate-${local.account_id}"
}

output "tfstate_dr_bucket" {
  description = "State bucket of live/dev-dr, in the DR region (a regional outage must not take the state with it)."
  value       = "ott-tfstate-dr-${local.account_id}"
}
