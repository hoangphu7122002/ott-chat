# Release #1 (docs/roadmap.md): "one hello Lambda -> a live public URL". The
# first caller of infra/modules/service, proving the module end to end before
# a real service (identity, chat-http, ...) gets its own file here.
module "hello" {
  source = "../../modules/service"

  name      = "hello-dev"
  route_keys = ["ANY /api/v1/hello"]

  http_api_id            = module.http_api.api_id
  http_api_execution_arn = module.http_api.execution_arn

  environment = {
    ORIGIN_VERIFY_HEADER_NAME  = local.origin_verify_header_name
    ORIGIN_VERIFY_HEADER_VALUE = random_password.origin_verify.result
  }
}
