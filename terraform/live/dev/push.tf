# FR-8.5, D-189 — phone notifications for the sideloaded Android app, through Firebase Cloud
# Messaging. **Plan only: written, not applied.** A human runs `terraform apply` by hand after
# reading the plan (D-70), then `make deploy-service SERVICE=notification` for BOTH entrypoints
# (`sqs` and `http`): a Terraform change to a function's environment or role reaches the running
# `live` alias only with the next deploy.
#
# What this adds, and nothing else:
#   - `FCM_SSM_PREFIX` and `CONNECTIONS_TABLE` in the notification consumer's environment (two
#     pointers, ~70 bytes; no secret and no RATE_LIMITS);
#   - to that consumer's role, two read grants, each scoped to one resource:
#       ssm:GetParameter  on  <prefix>/fcm-service-account-json   (the Firebase key)
#       dynamodb:Query    on  the connections table's userId-index (is the recipient online?)
#   - the HTTP side (`POST/DELETE /devices`) is in services.tf, the throttle in config/limits.
#
# No VPC, NAT, ALB or endpoint (AGENTS rule 1): FCM and Google's token endpoint are reached over the
# public internet, as the TURN and AI calls are. Nothing here creates a Firebase project, a
# credential or a secret — rule 4: the service-account key is written to SSM by a person, out of
# band (`docs/ops/android-push-firebase.md`). Terraform never reads its value, so it is not in state.
#
# Unconfigured is a working state: with no parameter behind the pointer the sender is a no-op and
# every message is acknowledged as before, so this can be applied before the Firebase project exists.
locals {
  fcm_service_account_parameter = "${module.config_aws.ssm_prefix}/fcm-service-account-json"

  notification_push_environment = {
    FCM_SSM_PREFIX    = module.config_aws.ssm_prefix
    CONNECTIONS_TABLE = local.connections_table
  }
}

data "aws_iam_policy_document" "notification_push" {
  statement {
    sid       = "ReadFcmServiceAccount"
    effect    = "Allow"
    actions   = ["ssm:GetParameter"]
    resources = ["arn:aws:ssm:${module.config_aws.region}:${module.config_aws.account_id}:parameter${local.fcm_service_account_parameter}"]
  }

  # Read-only, and only the index it needs: notification may ask "does this person have a live
  # connection" and may not write, delete or scan the registry (that is chat-ws's and realtime's).
  statement {
    sid       = "ReadConnectionsByUser"
    effect    = "Allow"
    actions   = ["dynamodb:Query"]
    resources = ["${module.chat_ws.table_arn}/index/userId-index"]
  }
}

# The consumer already publishes the account-deletion report (events_publish); one role, one
# policy document (D-43 layer 6), the two merged.
data "aws_iam_policy_document" "notification_consumer" {
  source_policy_documents = [
    data.aws_iam_policy_document.events_publish.json,
    data.aws_iam_policy_document.notification_push.json,
  ]
}
