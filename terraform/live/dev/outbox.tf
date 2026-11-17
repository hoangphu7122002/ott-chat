# The outbox relays (D-130): once a minute, drain a service's `<schema>.outbox`
# into the event bus. identity and chat each own one, in their own database:
# identity's in Supabase, chat's in its Neon project (D-129).
#
# Code: scripts/deploy-service.sh <svc> dev outbox
# (services/<svc>/internal/entrypoints/outbox/lambda.ts).
#
# Cost: 2 × ~43,800 invocations a month at 256 MB and well under a second —
# inside Lambda's perpetual free tier, like everything else here.
locals {
  # Poll interval per relay. chat's outbox lives in its Neon project, and Neon
  # only suspends compute after 5 idle minutes: a poll every minute kept it
  # awake 24/7 and burned the Free plan's 100 CU-hours in 17 days (Nov 2026).
  # Hourly is a safety net; chat invokes the relay itself right after a write
  # (when Neon is awake anyway). identity's outbox is in Supabase, which is not
  # metered by compute, so it keeps the one-minute poll.
  outbox_relays = {
    identity = "rate(1 minute)"
    chat     = "rate(60 minutes)"
  }
}

module "outbox_relay" {
  source   = "../../modules/scheduled-function"
  for_each = local.outbox_relays

  name                = "${module.config_general.resource_prefix}-${each.key}-outbox-${local.environment}"
  description         = "Publishes ${each.key}.outbox to the event bus (D-130)."
  schedule_expression = each.value
  policy_json         = data.aws_iam_policy_document.events_publish.json

  environment = merge(
    local.supabase_environment,
    local.events_environment,
    lookup(local.service_database_environment, each.key, {}),
  )

  tags = local.common_tags
}
