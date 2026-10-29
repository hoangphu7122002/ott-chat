# The outbox relays (D-130): once a minute, drain a service's `<schema>.outbox`
# into the event bus. identity and chat each own one; both still live in the
# Supabase database, so both read `supabase_environment`'s DATABASE_URL.
#
# Code: scripts/deploy-service.sh <svc> dev outbox
# (services/<svc>/internal/entrypoints/outbox/lambda.ts).
#
# Cost: 2 × ~43,800 invocations a month at 256 MB and well under a second —
# inside Lambda's perpetual free tier, like everything else here.
locals {
  outbox_relays = toset(["identity", "chat"])
}

module "outbox_relay" {
  source   = "../../modules/scheduled-function"
  for_each = local.outbox_relays

  name                = "${module.config_general.resource_prefix}-${each.key}-outbox-${local.environment}"
  description         = "Publishes ${each.key}.outbox to the event bus (D-130)."
  schedule_expression = "rate(1 minute)"
  policy_json         = data.aws_iam_policy_document.events_publish.json

  environment = merge(local.supabase_environment, local.events_environment)

  tags = local.common_tags
}
