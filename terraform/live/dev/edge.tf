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

# Content-Security-Policy-Report-Only for both SPAs. Report-only: a violation
# is logged to the browser console and nothing is blocked, so a wrong entry here
# costs a console line, not an outage. Enforce only after a clean pass through
# sign-in, a message, an upload, a media view and a call (docs/ops/hardening.md).
#
# Each source, and where it comes from:
#   - Supabase https + wss: the sign-in call (rule 5's one exception). The URL
#     is the SSM value the Lambdas already read; it ships in the bundle anyway.
#   - execute-api https + wss: the HTTP API and the chat WebSocket API. A
#     wildcard in this region, not the two ids: the WebSocket module depends on
#     the chat function, which depends on this distribution, so naming the id
#     here is a dependency cycle.
#   - *.cloudfront.net: signed media and avatar URLs are built on the
#     distribution's cloudfront.net name (MEDIA_CDN_DOMAIN), not the alias, so
#     they are cross-origin from chat.phufamily.com. Same cycle, same wildcard.
#   - the media bucket, https: the presigned POST goes straight to S3.
# `'sha256-...'` allows the one inline script in index.html (theme before first
# paint, both SPAs); editing that script changes the hash.
locals {
  supabase_https = nonsensitive(data.aws_ssm_parameter.supabase_url.value)
  supabase_wss   = replace(local.supabase_https, "https://", "wss://")
  api_wildcard   = "*.execute-api.${module.config_aws.region}.amazonaws.com"

  csp_report_only = join("; ", [
    "default-src 'self'",
    "script-src 'self' 'sha256-edywsjvuNVdSY6wGRaBy0PFXaGTRaJfFKi8eZ7+W5Cs='",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://*.cloudfront.net",
    "media-src 'self' blob: https://*.cloudfront.net",
    "font-src 'self' data:",
    join(" ", [
      "connect-src 'self'",
      local.supabase_https,
      local.supabase_wss,
      "https://${local.api_wildcard}",
      "wss://${local.api_wildcard}",
      "https://*.cloudfront.net",
      "https://${local.media_bucket_name}.s3.${module.config_aws.region}.amazonaws.com",
    ]),
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'self'",
  ])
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

  content_security_policy_report_only = local.csp_report_only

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

  content_security_policy_report_only = local.csp_report_only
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
