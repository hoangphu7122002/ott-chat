# Restores what the "11 files down to 7" refactor's commit message promised
# ("secret.tf + supabase.tf merged into secrets.tf") but never actually
# committed — `local.origin_verify_header_name`, `random_password.origin_verify`
# and the Supabase environment map were left undeclared, so `terraform plan`
# has not run clean on this root since.
#
# Named `ssm.tf`, not `secrets.tf`: `.gitignore` has `secrets.*` (rule 4 — no
# secret *values* in git), and that glob also silently swallows a file merely
# *named* secrets.tf even though this one holds no secret material, only
# `data "aws_ssm_parameter"` reads and a `random_password` resource. That is
# almost certainly what ate the original file — `git add .` after the refactor
# reported nothing wrong, because from git's side there was nothing to add.
#
# Fixed here, in file scope for this ticket (terraform/live/dev/**), because
# "plan runs clean" is this ticket's own done-criterion and nothing after this
# file can be verified without it.

# The shared secret header (D-99): random_password -> SSM -> both a CloudFront
# origin custom header and a Lambda environment variable, so a request
# arriving at API Gateway without it can be rejected on the handler's first
# line. Rotating it means changing both places at once — a mismatch is a 403
# on the whole HTTP API, by design.
resource "random_password" "origin_verify" {
  length  = 32
  special = false
}

# Secrets only in SSM (rule 4) — this is the source of truth; the CloudFront
# header and every service's environment variable read the same value out of
# `random_password.origin_verify`, never out of a committed file.
resource "aws_ssm_parameter" "origin_verify" {
  name  = "${module.config_aws.ssm_prefix}/origin-verify-header"
  type  = "SecureString"
  value = random_password.origin_verify.result
}

locals {
  origin_verify_header_name = "X-Ott-Origin-Verify"
}

# Supabase connection details, read back out of SSM. Written out of band by
# `scripts/put-secrets.sh` — Terraform does not generate these and must not
# carry them in a variable, because a variable's value has to come from
# somewhere and every "somewhere" is either git or a CI log (rule 4). A `data`
# source is read-only: Terraform can hand the value to a Lambda without ever
# being the thing that knows it first.
#
# ⚠️ The value does land in Terraform state, which is why the state bucket is
# private, versioned and encrypted.
data "aws_ssm_parameter" "database_url" {
  name = "${module.config_aws.ssm_prefix}/database-url"
}

data "aws_ssm_parameter" "supabase_url" {
  name = "${module.config_aws.ssm_prefix}/supabase-url"
}

data "aws_ssm_parameter" "supabase_jwt_secret" {
  name = "${module.config_aws.ssm_prefix}/supabase-jwt-secret"
}

locals {
  # Every Supabase-backed function needs the same four. `SUPABASE_JWT_ISSUER`
  # is derived rather than stored: it is always the project URL plus
  # /auth/v1, and a second copy is a second thing to get out of step.
  supabase_environment = {
    DATABASE_URL        = data.aws_ssm_parameter.database_url.value
    SUPABASE_URL        = data.aws_ssm_parameter.supabase_url.value
    SUPABASE_JWT_ISSUER = "${data.aws_ssm_parameter.supabase_url.value}/auth/v1"
    SUPABASE_JWT_SECRET = data.aws_ssm_parameter.supabase_jwt_secret.value
  }
}
