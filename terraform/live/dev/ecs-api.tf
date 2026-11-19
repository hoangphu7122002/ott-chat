# The HTTP services on ECS Fargate - an experiment, built and SWITCHED OFF (D-164,
# docs/plan/ecs-experiment.md, docs/plan/architecture-vision.md section 10).
#
# One public-subnet VPC (AGENTS.md rule 1, amended by D-164), no NAT Gateway, no ALB, no
# interface endpoints. By default nothing runs and every route is on Lambda:
#
#   terraform apply                                           # idle: about $0.50/month
#   terraform apply -var ecs_desired_count=1                  # one task (public IPv4 + Fargate bill starts)
#   terraform apply -var ecs_desired_count=1 -var ecs_route_enabled=true   # GET /api/v1/me via the task
#   terraform apply                                           # all the way back; the Lambda never left
#
# The container is `tools/api-server`: identity, chat and analytics behind one port, each on
# its own database. The ai service stays on its Lambda.

variable "ecs_desired_count" {
  description = "Fargate tasks to run. 0 (default) = nothing runs, nothing bills."
  type        = number
  default     = 0
}

variable "ecs_route_enabled" {
  description = "true = GET /api/v1/me is served by the task through the VPC Link; false (default) = by the identity Lambda."
  type        = bool
  default     = false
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
  # no permission the functions do not (chat: events, connections, outbox wake, TURN keys;
  # identity and chat: their half of the avatar prefix).
  ecs_task_policy_sources = [
    local.extra_policy_json["chat"],
    local.extra_policy_json["identity"],
    data.aws_iam_policy_document.identity_avatars.json,
    data.aws_iam_policy_document.chat_avatars.json,
  ]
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
  route_to_ecs          = var.ecs_route_enabled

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

output "ecs_api_route_target" {
  description = "lambda or ecs: where GET /api/v1/me goes right now"
  value       = module.ecs_api.route_target
}
