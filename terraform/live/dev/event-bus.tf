# R5 T5 — the event bus (docs/plan/release-5-events.md). Plan only: the role
# this root's CI identity assumes cannot apply Terraform (D-70); a human runs
# `terraform apply` by hand after reading the plan.
#
# One SNS topic — chat's only address — fanning out to one SQS queue (and one
# DLQ) per consumer. Adding a fourth consumer is a new key in `consumers`
# below; chat does not change, which is the point of the release.
#
# No VPC anywhere here (rule 1) — SNS, SQS and Lambda are all reachable over
# the public internet with IAM, same as every other function in this root.
locals {
  event_bus_name = "${module.config_general.resource_prefix}-events-${local.environment}"

  # Built from config rather than read off `module.event_bus.topic_arn`.
  # SNS ARNs are deterministic from account, region and name, and chat's
  # policy (below) needs one that is known at plan time even on a from-empty
  # apply, when the real topic does not exist yet. Referencing the resource
  # attribute directly makes it "(known after apply)", which then makes the
  # policy JSON unknown, which then makes modules/service's
  # `count = extra_policy_json == null ? 0 : 1` unresolvable at plan time
  # ("Invalid count argument") — this is exactly that failure, worked around.
  event_bus_topic_arn = "arn:aws:sns:${module.config_aws.region}:${module.config_aws.account_id}:${local.event_bus_name}-topic"

  # FR-3.10, D-181 — `PresenceChanged` is the most frequent event on the bus (every first
  # connection and last disconnect) and only `realtime` acts on it. Every other consumer skips it
  # at the subscription, so it never invokes them. `$or` keeps a message with no `type`
  # attribute flowing, so a future publisher that forgets the attribute is not silently dropped.
  # `realtime` has no filter: it must see every event type it handles.
  skip_presence_filter = jsonencode({
    "$or" = [
      { type = [{ "anything-but" = ["PresenceChanged"] }] },
      { type = [{ "exists" = false }] },
    ]
  })
}

module "event_bus" {
  source = "../../modules/event-bus"

  name = local.event_bus_name

  # A message in a DLQ has used every retry and needs a human (alerts.tf, A5).
  # The consumers' Errors alarms stay quiet: SQS retries one failure.
  dlq_alarm_actions = local.alert_actions

  consumers = {
    # FR-8.1 unread badge, FR-8.2 reaction notifications (T2).
    #
    # D-147: also erases what is addressed to a deleted account, and reports
    # the step — hence the topic's ARN and the right to publish to it.
    #
    # Its own database since D-184 (neon.tf): `service_database_environment` is merged after
    # `supabase_environment`, so its DATABASE_URL wins.
    notification = {
      filter_policy = local.skip_presence_filter
      #
      # FR-8.5, D-189 — also sends phone notifications. Two pointers, no secrets (the environment is
      # capped at 4 KB): `FCM_SSM_PREFIX` (the function reads `<prefix>/fcm-service-account-json` at
      # run time, and sends nothing while it is absent) and `CONNECTIONS_TABLE` (whom to skip: a
      # person with a socket open). push.tf grants exactly those two reads.
      environment = merge(
        local.supabase_environment,
        local.service_database_environment["notification"],
        local.events_environment,
        local.notification_push_environment,
      )
      extra_policy_json = data.aws_iam_policy_document.notification_consumer.json
    }
    # FR-6 analytics intake — rolls into analytics.daily_* (T3).
    # chat keeps copies of identity's users and blocks (D-129), and (D-147)
    # erases a deleted account's chat data: it reports the step, posts the
    # "left" lines of the groups, and forgets the account's connections.
    chat = {
      filter_policy = local.skip_presence_filter
      environment = merge(
        local.supabase_environment,
        local.service_database_environment["chat"],
        local.events_environment,
        { CONNECTIONS_TABLE = local.connections_table },
      )
      extra_policy_json = data.aws_iam_policy_document.account_deletion_chat_consumer.json
      # 512 MB: the send-message path's consumers (this and `realtime`) are the
      # only ones raised above the module default of 128.
      memory_size = 512
    }
    # Its own database since D-129 (neon.tf). D-147: pseudonymises a deleted
    # account's activity and reports the step.
    analytics = {
      filter_policy = local.skip_presence_filter
      environment = merge(
        local.supabase_environment,
        local.service_database_environment["analytics"],
        local.events_environment,
      )
      extra_policy_json = data.aws_iam_policy_document.events_publish.json
    }
    # D-147 — the account-deletion saga's orchestrator. Hears each service's
    # report (`AccountDeletionStepReported`) and, when the last one is in,
    # removes the sign-in. Writes identity's own tables and `auth.users`, so it
    # gets what identity's HTTP function gets: the Supabase database.
    identity = {
      filter_policy = local.skip_presence_filter
      environment   = local.supabase_environment
    }
    # D-147 — removes a deleted account's objects (`uploads/<id>/`,
    # `avatars/users/<id>/`) from the media bucket and reports the step.
    media = {
      filter_policy = local.skip_presence_filter
      environment = merge(
        local.events_environment,
        { MEDIA_BUCKET = module.media.bucket_name },
      )
      extra_policy_json = data.aws_iam_policy_document.account_deletion_media_consumer.json
    }
    # FR-7.1/7.2 — scans and retracts via chat's own use case (T4).
    #
    # ⚠️ This entry carried only `supabase_environment` for a whole release,
    # and `entrypoints/sqs/lambda.ts` throws at module load without
    # `CHAT_API_BASE_URL`. So every invocation failed before it ran a line,
    # every message exhausted its four deliveries, and the sole evidence was a
    # DLQ nobody read — 31 invocations, 0 successes, 7 messages parked.
    # Moderation has never scanned anything. Ticket #32.
    #
    # `CHAT_API_BASE_URL` is CloudFront, not chat's API Gateway: chat rejects
    # anything that did not come through the edge (D-99), and CloudFront adds
    # that header itself, so moderation needs one secret instead of two.
    moderation = {
      filter_policy = local.skip_presence_filter
      environment = merge(local.supabase_environment, {
        CHAT_API_BASE_URL = "https://${module.frontend.distribution_domain_name}"
        SERVICE_TOKEN     = aws_ssm_parameter.service_token.value
      })
      # The retract call to chat times out at 10 s (F11); the Lambda must outlive it
      # or it is killed before the timeout surfaces and the record is retried.
      timeout = 30
    }
    # Fan-out's new home (T7) — chat-ws's $connect/$disconnect stays chat's,
    # this consumer only reads the same connections table to deliver.
    # `data.aws_iam_policy_document.realtime` (websocket.tf) already
    # describes exactly the DynamoDB + execute-api access it needs — the
    # same policy `chat`'s HTTP function was granted (unused) for this,
    # reused here rather than duplicated.
    realtime = {
      environment       = merge(local.supabase_environment, local.realtime_environment)
      extra_policy_json = data.aws_iam_policy_document.realtime.json
      memory_size       = 512
      # FR-3.10, D-181: a PresenceChanged "offline" waits out an 8 s debounce inside the invocation, so
      # the default 10 s is too tight. The queue's visibility timeout follows (6 x timeout = 180 s).
      timeout = 30
    }
  }

  tags = local.common_tags
}

# What chat (the only publisher) needs to reach the topic — nothing wider,
# and nothing about any consumer's queue: chat does not know who is
# listening (that is the whole design, see the plan doc's opening section).
data "aws_iam_policy_document" "events_publish" {
  statement {
    sid       = "PublishToEventBusTopic"
    effect    = "Allow"
    actions   = ["sns:Publish"]
    resources = [local.event_bus_topic_arn]
  }
}

data "aws_iam_policy_document" "ai_ssm" {
  statement {
    sid       = "ReadAiSsmParameters"
    effect    = "Allow"
    actions   = ["ssm:GetParameter"]
    resources = ["arn:aws:ssm:${module.config_aws.region}:${module.config_aws.account_id}:parameter/ott-chat/${local.environment}/ai-*"]
  }
}

locals {
  # EVENTS_TOPIC_ARN is how T1's adapter finds the topic — an env var, same
  # as every other cross-module value in this root (e.g. realtime_environment
  # in websocket.tf), never a literal ARN typed into service code.
  events_environment = {
    EVENTS_TOPIC_ARN = local.event_bus_topic_arn
  }

  # A service can opt into `realtime`, `publishes_events`, `reads_ai_ssm`, `serves_calls`,
  # or any combination (services.tf). Combining them here — rather than
  # ternaries fighting over one field — keeps "one role per function" (D-43
  # layer 6) true even for the one service that needs more than one thing.
  #
  # Keyed on `local.services` alone (known at plan time), never on the
  # policy JSON itself: `events_publish.json` embeds the new topic's ARN,
  # which is unknown until apply, and a `for_each` key set cannot depend on
  # an unknown value ("Invalid for_each argument" — this failed exactly that
  # way before the key set was made static).
  services_with_extra_policy = { for key, svc in local.services : key => true if svc.realtime || svc.publishes_events || svc.reads_ai_ssm || try(svc.wakes_outbox_relay, false) || (try(svc.serves_calls, false) && local.calls_turn_provider == "cloudflare") }
}

data "aws_iam_policy_document" "combined_extra" {
  for_each = local.services_with_extra_policy

  source_policy_documents = compact([
    local.services[each.key].realtime ? data.aws_iam_policy_document.realtime.json : "",
    local.services[each.key].publishes_events ? data.aws_iam_policy_document.events_publish.json : "",
    local.services[each.key].reads_ai_ssm ? data.aws_iam_policy_document.ai_ssm.json : "",
    try(local.services[each.key].wakes_outbox_relay, false) ? data.aws_iam_policy_document.outbox_wake[each.key].json : "",
    # FR-14.3, D-153: the function that mints TURN credentials reads them from SSM (calls.tf).
    try(local.services[each.key].serves_calls, false) && local.calls_turn_provider == "cloudflare" ? data.aws_iam_policy_document.calls_cf_turn_ssm.json : "",
  ])
}

locals {
  extra_policy_json = { for key, doc in data.aws_iam_policy_document.combined_extra : key => doc.json }
}
