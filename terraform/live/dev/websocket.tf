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
  # The table name is per-environment, so the function is told rather than
  # told to guess — the repository reads CONNECTIONS_TABLE and falls back to the
  # unsuffixed name only so LocalStack integration tests need no wiring.
  # DATABASE_URL is chat's own database (D-129): $connect reads membership.
  environment = merge(local.supabase_environment, local.service_database_environment["chat"], local.calls_switch_environment, local.events_environment, {
    CONNECTIONS_TABLE = local.connections_table
    # E06 (D-148): the per-connection frame guard reads its rule from here.
    RATE_LIMITS = module.config_limits.app_json_by_service["chat"]
  })

  # FR-3.10, D-181: $connect / $disconnect publish PresenceChanged (EVENTS_TOPIC_ARN above).
  extra_policy_json = data.aws_iam_policy_document.events_publish.json

  # E06 (D-148): API Gateway's throttle on the socket. Every client frame lands
  # on $default, so one stage-wide setting covers typing and heartbeats.
  throttle = module.config_limits.edge.websocket

  # 512 MB: $connect verifies a JWT and reads membership, and every frame of the
  # send path passes through here. The module default (128) is for the rest.
  memory_size = 512
}

# What a service needs to announce a message over the socket: read the
# connection registry, and post to a connection on this API. Nothing wider —
# `Resource: "*"` here would let a compromised chat function reach every API
# Gateway in a shared account (rule 18, D-43 layer 6).
data "aws_iam_policy_document" "realtime" {
  statement {
    sid    = "ReadConnections"
    effect = "Allow"
    # `Scan`: FR-3.10, D-181 — the friends-online pull (chat) and the presence push (realtime) each read
    # "who is connected" once for everyone and cache it, instead of one Query per friend.
    actions = ["dynamodb:Query", "dynamodb:GetItem", "dynamodb:DeleteItem", "dynamodb:Scan"]
    resources = [
      module.chat_ws.table_arn,
      "${module.chat_ws.table_arn}/index/*",
    ]
  }

  statement {
    sid       = "PostToConnections"
    effect    = "Allow"
    actions   = ["execute-api:ManageConnections"]
    resources = ["${module.chat_ws.execution_arn}/*"]
  }
}

locals {
  # The management endpoint is the wss:// URL with an https:// scheme — that is
  # simply how API Gateway addresses it, and deriving it here means one place to
  # be wrong instead of two.
  realtime_environment = {
    WS_ENDPOINT       = replace(module.chat_ws.ws_url, "wss://", "https://")
    CONNECTIONS_TABLE = local.connections_table
  }
}
