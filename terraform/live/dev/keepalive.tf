# Supabase Free pauses a project after ~7 days idle. Once a day EventBridge
# invokes a tiny Lambda that runs `select 1` against each target's database.
# No VPC, no NAT: Supabase is reached over the public internet. Cost: $0.
#
# Dev-only instantiation on purpose. Prod's database-url parameter is added to
# this keepalive_targets list later, NOT a second module call.
# Code: scripts/deploy-keepalive.sh (Terraform ships only a placeholder).
module "keepalive" {
  source = "../../modules/keepalive"

  name       = "${module.config_general.resource_prefix}-keepalive-${local.environment}"
  account_id = module.config_aws.account_id
  region     = module.config_aws.region
  tags       = local.common_tags

  keepalive_targets = ["/ott-chat/dev/database-url"]
}
