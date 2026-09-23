# The edge: one HTTP API every service attaches a route to, and the CloudFront
# distribution that is the only public way in (D-98, D-99).

# One HTTP API for the whole system (D-99). Each service file below adds its
# own route to it — this file only stands the API itself up.
module "http_api" {
  source = "../../modules/http-api"

  name = "ott-chat-dev"
}

# S3 + CloudFront, three behaviours, no custom domain (D-98).
module "frontend" {
  source = "../../modules/frontend"

  name        = "ott-chat-dev"
  bucket_name = "${module.config_general.stack_name}-web-${local.environment}-${module.config_aws.account_id}"

  api_domain_name            = module.http_api.domain_name
  origin_secret_header_name  = local.origin_verify_header_name
  origin_secret_header_value = random_password.origin_verify.result
}
