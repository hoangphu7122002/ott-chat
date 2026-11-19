# The outbox relays (D-130): drain a service's `<schema>.outbox` into the event
# bus. identity and chat each own one, in their own database: identity's in
# Supabase, chat's in its Neon project (D-129).
#
# When they run (D-145):
#   identity - every minute (Supabase is not metered by compute), plus an
#              asynchronous invoke from the identity HTTP function after a
#              request that may have written (D-165), so a block reaches chat
#              in seconds, not up to a minute and a half later.
#   chat     - once an hour as a safety net, plus an asynchronous invoke from
#              the chat HTTP function right after a committed conversation change
#              (`outbox_wake` below). Neon suspends compute after 5 idle minutes,
#              so a minute poll kept it awake 24/7 and spent the Free plan's 100
#              CU-hours in 17 days. A write has Neon awake anyway; polling does not.
#
# Code: scripts/deploy-service.sh <svc> dev outbox
# (services/<svc>/internal/entrypoints/outbox/lambda.ts).
#
# Cost: identity ~43,800 invocations a month, chat ~730 plus one per write, at
# 256 MB and well under a second - inside Lambda's perpetual free tier.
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

  outbox_relay_names = {
    for key, _ in local.outbox_relays :
    key => "${module.config_general.resource_prefix}-${key}-outbox-${local.environment}"
  }

  # D-145, D-165 - what an HTTP function needs to wake its own service's relay:
  # that relay's name in an env var and `lambda:InvokeFunction` on that one
  # function. The relay is deployed to its `live` alias
  # (scripts/deploy-service.sh), so both name it. chat has done this since D-145;
  # identity since D-165, because a block waited for its one-minute schedule
  # (up to ~1.5 min until chat refused the blocked person's messages).
  # Built from config rather than module outputs for the reason event-bus.tf
  # gives for the topic ARN: the policy JSON must be known at plan time.
  outbox_relay_aliases = { for key, name in local.outbox_relay_names : key => "${name}:live" }
  outbox_wake_environment = {
    for key, alias in local.outbox_relay_aliases : key => { OUTBOX_RELAY_FUNCTION_NAME = alias }
  }
}

data "aws_iam_policy_document" "outbox_wake" {
  for_each = local.outbox_relay_aliases

  statement {
    sid       = "WakeOwnOutboxRelay"
    effect    = "Allow"
    actions   = ["lambda:InvokeFunction"]
    resources = ["arn:aws:lambda:${module.config_aws.region}:${module.config_aws.account_id}:function:${each.value}"]
  }
}

module "outbox_relay" {
  source   = "../../modules/scheduled-function"
  for_each = local.outbox_relays

  name                = local.outbox_relay_names[each.key]
  description         = "Publishes ${each.key}.outbox to the event bus (D-130)."
  schedule_expression = each.value
  policy_json         = data.aws_iam_policy_document.events_publish.json

  # A relay failing three 5-minute periods in a row means copies of identity's
  # and chat's data stop updating (alerts.tf, A5).
  alarm_actions = local.alert_actions

  environment = merge(
    local.supabase_environment,
    local.events_environment,
    lookup(local.service_database_environment, each.key, {}),
  )

  tags = local.common_tags
}
