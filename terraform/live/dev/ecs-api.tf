# The HTTP services on ECS Fargate: the standby compute, built and SWITCHED OFF (D-164,
# docs/ops/api-compute.md, docs/plan/architecture-vision.md section 10).
#
# One public-subnet VPC (AGENTS.md rule 1, amended by D-164), no NAT Gateway, no ALB, no
# interface endpoints. Terraform's state of the world is always: zero tasks, every route on
# Lambda (idle: about $0.50/month). Which compute serves traffic is an operational switch,
# not an apply:
#
#   make api-status          # per route: lambda or ecs; tasks; image vs HEAD; cost per hour
#   make api-use-ecs         # image check, scale up, canary, then flip the routes
#   make api-use-lambda      # flip the routes back, then scale to 0
#
# `target` of every route and `desired_count` of the service are ignore_changes, so a
# plain `terraform plan` shows no drift while the switch is flipped.
#
# The container is `tools/api-server`: identity, chat and analytics behind one port, each on
# its own database. The ai service stays on its Lambda, and so do the WebSocket API and every
# SQS consumer.

variable "ecs_desired_count" {
  description = "Initial task count of a NEW service. 0 (default) = nothing runs, nothing bills. Afterwards scripts/api-compute.sh owns it (ignore_changes)."
  type        = number
  default     = 0
}

locals {
  # Everything the container reads from SSM, by the variable name the code expects. ECS
  # injects these at task start; Terraform never holds the value (unlike the Lambdas',
  # whose environment is in state).
  ecs_secrets = {
    DATABASE_URL               = data.aws_ssm_parameter.database_url.arn
    IDENTITY_DATABASE_URL      = data.aws_ssm_parameter.database_url.arn
    CHAT_DATABASE_URL          = aws_ssm_parameter.neon_database_url["chat"].arn
    ANALYTICS_DATABASE_URL     = aws_ssm_parameter.neon_database_url["analytics"].arn
    SUPABASE_URL               = data.aws_ssm_parameter.supabase_url.arn
    SUPABASE_JWT_SECRET        = data.aws_ssm_parameter.supabase_jwt_secret.arn
    SERVICE_TOKEN              = aws_ssm_parameter.service_token.arn
    ORIGIN_VERIFY_HEADER_VALUE = aws_ssm_parameter.origin_verify.arn
    # The raw PEM; the container base64-encodes it (tools/api-server `adaptMediaKey`).
    MEDIA_CF_PRIVATE_KEY = "arn:aws:ssm:${module.config_aws.region}:${module.config_aws.account_id}:parameter${module.config_aws.ssm_prefix}/media-signing-private-key"
  }

  ecs_environment = merge(
    {
      AWS_REGION                = module.config_aws.region
      OTT_ENV                   = local.environment
      ORIGIN_VERIFY_HEADER_NAME = local.origin_verify_header_name
      SUPABASE_JWT_ISSUER       = "${local.supabase_https}/auth/v1"
      AI_API_BASE_URL           = "https://${module.frontend.distribution_domain_name}"
      CONNECTIONS_TABLE         = local.connections_table
      # Small pools and a short idle timeout, so Neon can still suspend (docs/plan/ecs-experiment.md).
      API_DB_POOL_MAX      = "3"
      DB_IDLE_TIMEOUT_SEC  = "20"
      MEDIA_BUCKET         = module.media.bucket_name
      MEDIA_CDN_DOMAIN     = module.frontend.distribution_domain_name
      MEDIA_CF_KEY_PAIR_ID = module.media.public_key_id
      # identity and chat get the same pair (avatar_lambda_environment).
      AVATAR_PUBLIC_BASE_URL = "https://${module.frontend.distribution_domain_name}"
      # One variable for both services: rule names are prefixed `identity.` / `chat.`.
      RATE_LIMITS = jsonencode(merge(
        jsondecode(module.config_limits.app_json_by_service["identity"]),
        jsondecode(module.config_limits.app_json_by_service["chat"]),
      ))
    },
    local.events_environment,
    # Each service wakes its own relay; the container tells them apart by prefix (tools/api-server).
    { for key, env in local.outbox_wake_environment : "${upper(key)}_OUTBOX_RELAY_FUNCTION_NAME" => env["OUTBOX_RELAY_FUNCTION_NAME"] },
    local.calls_lambda_environment,
  )

  # What the code may call: the same documents the Lambdas hold, merged. The container has
  # no permission the functions do not (chat: events, connections, TURN keys; identity and
  # chat: their half of the avatar prefix and their own outbox relay). The relay statements
  # are rebuilt as one: both services' `outbox_wake` documents share a Sid, and a merge
  # refuses duplicates.
  ecs_task_policy_sources = [
    data.aws_iam_policy_document.realtime.json,
    data.aws_iam_policy_document.events_publish.json,
    data.aws_iam_policy_document.calls_cf_turn_ssm.json,
    data.aws_iam_policy_document.identity_avatars.json,
    data.aws_iam_policy_document.chat_avatars.json,
    data.aws_iam_policy_document.ecs_outbox_wake.json,
  ]
}

data "aws_iam_policy_document" "ecs_outbox_wake" {
  statement {
    sid     = "WakeOutboxRelays"
    effect  = "Allow"
    actions = ["lambda:InvokeFunction"]
    resources = [
      for alias in values(local.outbox_relay_aliases) :
      "arn:aws:lambda:${module.config_aws.region}:${module.config_aws.account_id}:function:${alias}"
    ]
  }
}

data "aws_iam_policy_document" "ecs_task" {
  source_policy_documents = local.ecs_task_policy_sources
}

module "ecs_api" {
  source = "../../modules/ecs-api"

  name = "${module.config_general.resource_prefix}-api-${local.environment}"

  desired_count = var.ecs_desired_count
  use_spot      = true

  environment      = local.ecs_environment
  secrets          = local.ecs_secrets
  task_policy_json = data.aws_iam_policy_document.ecs_task.json

  http_api_id           = module.http_api.api_id
  lambda_integration_id = module.service["identity"].integration_id
  route_key             = "GET /api/v1/me"

  tags = local.common_tags
}

output "ecs_api_ecr_repository_url" {
  description = "Where scripts/build-api-image.sh pushes the image"
  value       = module.ecs_api.ecr_repository_url
}

output "ecs_api_cluster_name" {
  value = module.ecs_api.cluster_name
}

output "ecs_api_service_name" {
  value = module.ecs_api.service_name
}

locals {
  # The services whose routes tools/api-server mounts, and so the only ones api-compute.sh
  # may flip to the task. Keep in step with tools/api-server/main.ts: a unit test
  # (tools/api-server/tests/unit/parity.test.ts) fails when this list, the mounts and
  # services.tf disagree, so a new service or route cannot silently miss the ECS side.
  ecs_served_services = ["identity", "chat", "analytics"]
}

# Everything scripts/api-compute.sh needs, in one place: the routes by service, the Lambda
# integration each one returns to, the VPC Link integration they flip to, and the names of
# the cluster, service, Cloud Map entry and image repository.
output "api_compute" {
  description = "Read by scripts/api-compute.sh"
  value = {
    api_id             = module.http_api.api_id
    ecs_integration_id = module.ecs_api.ecs_integration_id
    cluster            = module.ecs_api.cluster_name
    service            = module.ecs_api.service_name
    repository_url     = module.ecs_api.ecr_repository_url
    namespace          = module.ecs_api.cloud_map_namespace
    discovery_service  = module.ecs_api.cloud_map_service
    public_url         = "https://${local.chat_host}"
    canary_route       = module.ecs_api.route_key
    services = {
      for name, svc in module.service : name => {
        ecs                   = contains(local.ecs_served_services, name)
        lambda_integration_id = svc.integration_id
        # The canary route is identity's, and returns to identity's Lambda.
        route_keys = name == "identity" ? concat(svc.route_keys, [module.ecs_api.route_key]) : svc.route_keys
      }
    }
  }
}
