# S3 + CloudFront, three behaviours, no custom domain (D-98).
module "frontend" {
  source = "../../modules/frontend"

  name        = "ott-chat-dev"
  bucket_name = "ott-chat-web-dev-${var.aws_account_id}"

  api_domain_name            = module.http_api.domain_name
  origin_secret_header_name  = local.origin_verify_header_name
  origin_secret_header_value = random_password.origin_verify.result
}
