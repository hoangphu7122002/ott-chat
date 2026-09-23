# identity — profile, search, contacts (FR-1).
#
# Route keys are the service's top-level nouns, not its individual routes: its
# route table in `routes.ts` is the one definition of what it serves, and
# repeating each route here would be a second one free to drift. Adding a route
# under a noun already listed needs no change here; adding a noun does, and that
# is a boundary change worth seeing in a diff.
module "identity" {
  source = "../../modules/service"

  name = "identity-dev"

  route_keys = [
    "ANY /api/v1/me",
    "ANY /api/v1/users",
    "ANY /api/v1/contacts",
    "ANY /api/v1/contacts/{proxy+}",
  ]

  http_api_id            = module.http_api.api_id
  http_api_execution_arn = module.http_api.execution_arn

  # Secrets are read from SSM at cold start, never passed as plaintext here
  # (AGENTS rule 4) — a `.tfvars` or a Terraform variable would put them in
  # state, which is a file in S3 that outlives the decision to rotate them.
  environment = merge(local.service_environment, {
    ORIGIN_VERIFY_HEADER_NAME  = local.origin_verify_header_name
    ORIGIN_VERIFY_HEADER_VALUE = random_password.origin_verify.result
  })
}
