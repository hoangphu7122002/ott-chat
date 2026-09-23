# Supabase connection details, read back out of SSM.
#
# Written out of band by `scripts/put-secrets.sh` — Terraform does not generate
# these and must not carry them in a variable, because a variable's value has to
# come from somewhere and every "somewhere" is either git or a CI log (AGENTS
# rule 4). A `data` source is read-only: Terraform can hand the value to a
# Lambda without ever being the thing that knows it first.
#
# ⚠️ The value does land in Terraform state, which is why the state bucket is
# private, versioned and encrypted. Moving to a runtime SSM read inside the
# handler would remove even that; it is a code change, and the note is here so
# the trade-off is a decision rather than an oversight.

data "aws_ssm_parameter" "database_url" {
  name = "/ott-chat/dev/database-url"
}

data "aws_ssm_parameter" "supabase_url" {
  name = "/ott-chat/dev/supabase-url"
}

data "aws_ssm_parameter" "supabase_jwt_secret" {
  name = "/ott-chat/dev/supabase-jwt-secret"
}

locals {
  # Every service needs the same four. `SUPABASE_JWT_ISSUER` is derived rather
  # than stored: it is always the project URL plus /auth/v1, and a second copy
  # is a second thing to get out of step.
  service_environment = {
    DATABASE_URL        = data.aws_ssm_parameter.database_url.value
    SUPABASE_URL        = data.aws_ssm_parameter.supabase_url.value
    SUPABASE_JWT_ISSUER = "${data.aws_ssm_parameter.supabase_url.value}/auth/v1"
    SUPABASE_JWT_SECRET = data.aws_ssm_parameter.supabase_jwt_secret.value
  }
}
