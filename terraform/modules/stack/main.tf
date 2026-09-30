locals {
  name       = "${var.resource_prefix}-chat-${var.environment}"
  ssm_prefix = "/ott-chat/${var.environment}"
  tags = {
    Project     = var.project_name
    Environment = var.environment
  }

  http_routes = {
    identity = [
      "ANY /api/v1/me", "ANY /api/v1/me/{proxy+}",
      "ANY /api/v1/users", "ANY /api/v1/users/{proxy+}",
      "ANY /api/v1/contacts", "ANY /api/v1/contacts/{proxy+}",
      "ANY /api/v1/friend-requests", "ANY /api/v1/friend-requests/{proxy+}",
      "ANY /api/v1/friends/{proxy+}",
      "ANY /api/v1/blocks", "ANY /api/v1/blocks/{proxy+}",
    ]
    chat = [
      "ANY /api/v1/conversations", "ANY /api/v1/conversations/{proxy+}",
      "ANY /api/v1/presence/{proxy+}", "ANY /api/v1/sync",
    ]
    analytics = ["ANY /api/v1/analytics/{proxy+}"]
  }

  database_environment = {
    DATABASE_URL        = data.aws_ssm_parameter.database_url.value
    SUPABASE_URL        = data.aws_ssm_parameter.supabase_url.value
    SUPABASE_JWT_ISSUER = "${data.aws_ssm_parameter.supabase_url.value}/auth/v1"
    SUPABASE_JWT_SECRET = data.aws_ssm_parameter.supabase_jwt_secret.value
  }

  socket_environment = {
    CONNECTIONS_TABLE = module.websocket.table_name
    WS_ENDPOINT       = replace(module.websocket.ws_url, "wss://", "https://")
  }

  edge_environment = {
    ORIGIN_VERIFY_HEADER_NAME  = "X-Ott-Origin-Verify"
    ORIGIN_VERIFY_HEADER_VALUE = data.aws_ssm_parameter.origin_verify.value
  }

  media_environment = {
    MEDIA_BUCKET             = module.media.bucket_name
    MEDIA_CDN_DOMAIN         = module.frontend.distribution_domain_name
    MEDIA_CF_KEY_PAIR_ID     = module.media.public_key_id
    MEDIA_CF_PRIVATE_KEY_B64 = base64encode(data.aws_ssm_parameter.media_private_key.value)
    AVATAR_PUBLIC_BASE_URL   = "https://${module.frontend.distribution_domain_name}"
  }
}

data "aws_ssm_parameter" "database_url" {
  name = "${local.ssm_prefix}/database-url"
}

data "aws_ssm_parameter" "supabase_url" {
  name = "${local.ssm_prefix}/supabase-url"
}

data "aws_ssm_parameter" "supabase_jwt_secret" {
  name = "${local.ssm_prefix}/supabase-jwt-secret"
}

data "aws_ssm_parameter" "origin_verify" {
  name = "${local.ssm_prefix}/origin-verify-header"
}

data "aws_ssm_parameter" "service_token" {
  name = "${local.ssm_prefix}/service-token"
}

data "aws_ssm_parameter" "media_public_key" {
  name = "${local.ssm_prefix}/media-signing-public-key"
}

data "aws_ssm_parameter" "media_private_key" {
  name = "${local.ssm_prefix}/media-signing-private-key"
}

module "http_api" {
  source = "../http-api"
  name   = local.name
  tags   = local.tags
}

module "media" {
  source                 = "../media"
  name                   = "${var.resource_prefix}-media-${var.environment}"
  bucket_name            = "${var.resource_prefix}-media-${var.environment}-${var.aws_account_id}"
  signing_public_key_pem = data.aws_ssm_parameter.media_public_key.value
  tags                   = local.tags
}

module "frontend" {
  source                     = "../frontend"
  name                       = local.name
  bucket_name                = "${var.resource_prefix}-chat-web-${var.environment}-${var.aws_account_id}"
  api_domain_name            = module.http_api.domain_name
  origin_secret_header_name  = local.edge_environment.ORIGIN_VERIFY_HEADER_NAME
  origin_secret_header_value = local.edge_environment.ORIGIN_VERIFY_HEADER_VALUE
  media_origin = {
    bucket_regional_domain_name = module.media.bucket_regional_domain_name
    origin_access_control_id    = module.media.origin_access_control_id
    key_group_id                = module.media.key_group_id
  }
  tags = local.tags
}

module "websocket" {
  source      = "../websocket-api"
  name        = "${var.resource_prefix}-chat-ws-${var.environment}"
  table_name  = "${var.resource_prefix}-connections-${var.environment}"
  stage_name  = var.environment
  environment = local.database_environment
  tags        = local.tags
}

data "aws_iam_policy_document" "chat_extra" {
  statement {
    actions   = ["sns:Publish"]
    resources = [module.event_bus.topic_arn]
  }
  statement {
    actions   = ["dynamodb:Query", "dynamodb:GetItem", "dynamodb:DeleteItem"]
    resources = [module.websocket.table_arn, "${module.websocket.table_arn}/index/*"]
  }
  statement {
    actions   = ["execute-api:ManageConnections"]
    resources = ["${module.websocket.execution_arn}/*/POST/@connections/*"]
  }
  statement {
    actions   = ["s3:PutObject", "s3:GetObject"]
    resources = ["${module.media.bucket_arn}/uploads/*", "${module.media.bucket_arn}/avatars/conversations/*"]
  }
}

data "aws_iam_policy_document" "identity_extra" {
  statement {
    actions   = ["s3:PutObject", "s3:GetObject"]
    resources = ["${module.media.bucket_arn}/avatars/users/*"]
  }
}

module "service" {
  for_each = local.http_routes
  source   = "../service"

  name                   = "${each.key}-${var.environment}"
  route_keys             = each.value
  http_api_id            = module.http_api.api_id
  http_api_execution_arn = module.http_api.execution_arn
  attach_extra_policy    = contains(["chat", "identity"], each.key)
  extra_policy_json = lookup({
    chat     = data.aws_iam_policy_document.chat_extra.json
    identity = data.aws_iam_policy_document.identity_extra.json
  }, each.key, null)
  environment = merge(
    local.database_environment,
    local.edge_environment,
    each.key == "chat" ? merge(local.socket_environment, local.media_environment, {
      EVENTS_TOPIC_ARN = module.event_bus.topic_arn
      SERVICE_TOKEN    = data.aws_ssm_parameter.service_token.value
    }) : {},
    each.key == "identity" ? {
      MEDIA_BUCKET           = module.media.bucket_name
      AVATAR_PUBLIC_BASE_URL = "https://${module.frontend.distribution_domain_name}"
    } : {},
  )
  tags = local.tags
}

data "aws_iam_policy_document" "realtime_extra" {
  statement {
    actions   = ["dynamodb:Query", "dynamodb:GetItem", "dynamodb:DeleteItem"]
    resources = [module.websocket.table_arn, "${module.websocket.table_arn}/index/*"]
  }
  statement {
    actions   = ["execute-api:ManageConnections"]
    resources = ["${module.websocket.execution_arn}/*/POST/@connections/*"]
  }
}

module "event_bus" {
  source = "../event-bus"
  name   = "${var.resource_prefix}-events-${var.environment}"
  consumers = {
    notification = { environment = local.database_environment }
    analytics    = { environment = local.database_environment }
    moderation = {
      environment = merge(local.database_environment, {
        CHAT_API_BASE_URL = "https://${module.frontend.distribution_domain_name}"
        SERVICE_TOKEN     = data.aws_ssm_parameter.service_token.value
      })
    }
    realtime = {
      environment         = merge(local.database_environment, local.socket_environment)
      attach_extra_policy = true
      extra_policy_json   = data.aws_iam_policy_document.realtime_extra.json
    }
  }
  tags = local.tags
}

# Both modules must exist before the distribution ARN and final site URL are known.
data "aws_iam_policy_document" "media_read" {
  statement {
    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }
    actions   = ["s3:GetObject"]
    resources = ["${module.media.bucket_arn}/uploads/*", "${module.media.bucket_arn}/avatars/*"]
    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [module.frontend.distribution_arn]
    }
  }
}

resource "aws_s3_bucket_policy" "media" {
  bucket = module.media.bucket_name
  policy = data.aws_iam_policy_document.media_read.json
}

resource "aws_s3_bucket_cors_configuration" "media" {
  bucket = module.media.bucket_name
  cors_rule {
    allowed_methods = ["POST"]
    allowed_origins = ["https://${module.frontend.distribution_domain_name}", "tauri://localhost", "http://tauri.localhost"]
    allowed_headers = ["content-type"]
    expose_headers  = ["ETag"]
    max_age_seconds = 3600
  }
}

resource "aws_ssm_parameter" "public_url" {
  name  = "${local.ssm_prefix}/public-url"
  type  = "String"
  value = "https://${module.frontend.distribution_domain_name}"
}
