# The edge: one HTTP API every service attaches a route to, and the CloudFront
# distribution that is the only public way in (D-98, D-99).

# One HTTP API for the whole system (D-99). Each service file below adds its
# own route to it — this file only stands the API itself up.
module "http_api" {
  source = "../../modules/http-api"

  name = "ott-chat-dev"

  # D-127: the Capacitor shells (Android, iOS) and nothing else.
  cors_allow_origins = ["https://localhost"]

  # E06 (D-148): stage-wide throttle, and tighter ones on send message, create
  # group, friend request and the upload-URL routes. All from config/limits.
  # `routed_keys` is what the services actually attached, so a throttle for a
  # route nobody declared fails at plan, and the stage waits for the routes.
  default_throttle = module.config_limits.edge.default
  route_throttles  = module.config_limits.edge.routes
  routed_keys      = toset(flatten([for service in module.service : service.route_keys]))
}

# S3 + CloudFront, three behaviours, no custom domain (D-98).
module "frontend" {
  source = "../../modules/frontend"

  name        = "ott-chat-dev"
  bucket_name = "${module.config_general.stack_name}-web-${local.environment}-${module.config_aws.account_id}"

  # chat.phufamily.com (domain.tf). cloudfront.net keeps working.
  aliases             = [local.chat_host]
  acm_certificate_arn = aws_acm_certificate_validation.chat.certificate_arn

  api_domain_name            = module.http_api.domain_name
  origin_secret_header_name  = local.origin_verify_header_name
  origin_secret_header_value = random_password.origin_verify.result

  # Release #6, D-50, D-117 — adds the /media/* behaviour to this same
  # distribution (see modules/frontend's media_origin variable for why a
  # bucket built in a different module has to be wired in this way). Declared
  # in media.tf, in this ticket's own file scope.
  media_origin = {
    bucket_regional_domain_name = module.media.bucket_regional_domain_name
    origin_access_control_id    = module.media.origin_access_control_id
    key_group_id                = module.media.key_group_id
  }
}

# Release #13, D-125 — the admin SPA: its own bucket and distribution, same
# HTTP API, same origin-verify secret, so /api/v1/* stays same-origin (no CORS).
# No media_origin: the admin has no /media/* or /avatars/* behaviour.
module "admin_frontend" {
  source = "../../modules/frontend"

  name        = "ott-admin-dev"
  bucket_name = "${module.config_general.stack_name}-admin-${local.environment}-${module.config_aws.account_id}"

  aliases             = [local.admin_host]
  acm_certificate_arn = aws_acm_certificate_validation.admin.certificate_arn

  api_domain_name            = module.http_api.domain_name
  origin_secret_header_name  = local.origin_verify_header_name
  origin_secret_header_value = random_password.origin_verify.result
}

# The public address, published where anything that needs it can ask.
#
# A smoke test, a deploy script and a Swagger spec all need to know where this
# stack answers. Hardcoding it in three places means three chances to be wrong
# the day a distribution is replaced — and a distribution id is not something
# anyone would think to grep for.
resource "aws_ssm_parameter" "public_url" {
  name = "${module.config_aws.ssm_prefix}/public-url"
  type = "String"
  # The custom domain (domain.tf), not the cloudfront.net name: what people type.
  value = "https://${local.chat_host}"
}
