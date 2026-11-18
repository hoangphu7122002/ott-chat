# FR-14, D-153 — 1-1 voice and video calls. **Plan only: written, not applied.**
# A human runs `terraform apply` by hand after reading the plan (D-70).
#
# What a call needs from infrastructure is almost nothing, which is the point of
# D-153: media is peer to peer, signalling is one more frame kind on the chat
# WebSocket that already exists, and the call log is a system message in chat's
# own database. So this file holds exactly one thing — whether the chat function
# is handed credentials for a TURN relay — and the route and the limits live where
# the other routes and limits do (`services.tf`, `config/limits`).
#
# TURN is **rented, not run**: nothing here creates an EC2 instance, an address, an
# open port, a VPC or a NAT (AGENTS rule 1), and nothing here creates an account or
# a secret. The credentials are written to SSM by a person, out of band
# (`docs/ops/calls.md`), and read back by a data source — rule 4, and the same way
# `ssm.tf` reads the Supabase secrets.
#
# `none` (the default) is a complete, working configuration: `GET /calls/ice-servers`
# answers STUN only, and calls between pairs whose NATs allow a direct path connect.
# Moving off `none` is a one-word edit here, an SSM write, a `terraform apply` and
# `make deploy-service SERVICE=chat` (env reaches the function on its next deploy).
locals {
  # "none" | "cloudflare" | "static"
  calls_turn_provider = "none"

  # THE KILL SWITCH (D-153). `true`: calls work. `false`: the chat functions refuse every `call`
  # frame on the socket and answer 404 to every `/calls/*` route, and the web client — which asks
  # `GET /calls/status` once per session — draws no call buttons. To switch calls off in an
  # emergency: set this to `false`, `terraform apply`, then redeploy BOTH chat functions so the alias
  # picks the new environment up (`docs/ops/calls.md`, "Switching calls off"):
  #   make deploy-service SERVICE=chat
  #   make deploy-service SERVICE=chat ENTRYPOINT=ws
  # Written explicitly even when `true`, so the state of the switch is in the plan, not implied by absence.
  calls_enabled = true
}

# Cloudflare Realtime TURN: a key id and an API token. The function mints a
# short-lived credential per request with them (`adapters/outbound/calls/ice-relay.ts`).
data "aws_ssm_parameter" "calls_cf_turn_key_id" {
  count = local.calls_turn_provider == "cloudflare" ? 1 : 0
  name  = "${module.config_aws.ssm_prefix}/calls-cf-turn-key-id"
}

data "aws_ssm_parameter" "calls_cf_turn_api_token" {
  count = local.calls_turn_provider == "cloudflare" ? 1 : 0
  name  = "${module.config_aws.ssm_prefix}/calls-cf-turn-api-token"
}

# A TURN server you run yourself (coturn): one static account. Not short-lived —
# prefer Cloudflare where an account exists.
data "aws_ssm_parameter" "calls_turn_urls" {
  count = local.calls_turn_provider == "static" ? 1 : 0
  name  = "${module.config_aws.ssm_prefix}/calls-turn-urls"
}

data "aws_ssm_parameter" "calls_turn_username" {
  count = local.calls_turn_provider == "static" ? 1 : 0
  name  = "${module.config_aws.ssm_prefix}/calls-turn-username"
}

data "aws_ssm_parameter" "calls_turn_credential" {
  count = local.calls_turn_provider == "static" ? 1 : 0
  name  = "${module.config_aws.ssm_prefix}/calls-turn-credential"
}

locals {
  # Empty for `none`, which is what makes "unconfigured" a state and not an error.
  # Just the switch: the socket function needs it and must NOT be handed TURN secrets.
  calls_switch_environment = { CALLS_ENABLED = tostring(local.calls_enabled) }

  # The HTTP function: the switch, plus whatever TURN credentials are configured.
  calls_lambda_environment = merge(
    local.calls_switch_environment,
    local.calls_turn_provider == "cloudflare" ? {
      CALL_CF_TURN_KEY_ID    = data.aws_ssm_parameter.calls_cf_turn_key_id[0].value
      CALL_CF_TURN_API_TOKEN = data.aws_ssm_parameter.calls_cf_turn_api_token[0].value
    } : {},
    local.calls_turn_provider == "static" ? {
      CALL_TURN_URLS       = data.aws_ssm_parameter.calls_turn_urls[0].value
      CALL_TURN_USERNAME   = data.aws_ssm_parameter.calls_turn_username[0].value
      CALL_TURN_CREDENTIAL = data.aws_ssm_parameter.calls_turn_credential[0].value
    } : {},
  )
}
