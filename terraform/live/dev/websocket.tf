# R4 T4 — realtime infra (D-110…D-112, docs/decisions.md). Plan only: the role
# this root's CI identity assumes cannot apply Terraform (D-70); a human runs
# `terraform apply` by hand after reading the plan.
#
# Names built here, from config/, rather than typed as literals — the prefix
# is "ott-" (rule 18) and comes from module.config_general.resource_prefix,
# same as every other root-level name in this file.
locals {
  chat_ws_name      = "${module.config_general.resource_prefix}-chat-ws-${local.environment}"
  connections_table = "${module.config_general.resource_prefix}-connections-${local.environment}"
}

module "chat_ws" {
  source = "../../modules/websocket-api"

  name       = local.chat_ws_name
  table_name = local.connections_table
  stage_name = local.environment

  # chat-ws authorises on $connect with the same verifyAccessToken the HTTP
  # side uses (plan T2) — it needs Supabase's JWT issuer/secret, not the
  # CloudFront origin-verify header: a WebSocket client connects to this API
  # directly, never through CloudFront, so there is no origin header to check.
  environment = local.supabase_environment
}
