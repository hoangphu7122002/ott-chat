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
#
# FR-8.6, D-191 — Web Push (VAPID) for the iPhone PWA and for desktop/Android browsers, the second
# provider beside FCM. Also **plan only**. It adds to the same consumer:
#   - `VAPID_SUBJECT` in its environment (~30 bytes; the contact push services see, an https URL of
#     this site). The VAPID pair itself is found through the existing `FCM_SSM_PREFIX` pointer — one
#     prefix, so the 4 KB environment budget grows by one short string and nothing else;
#   - two more read grants, one resource each:
#       ssm:GetParameter  on  <prefix>/vapid-public    (String; public by design, the web build embeds it)
#       ssm:GetParameter  on  <prefix>/vapid-private   (SecureString; the signing key)
# Nothing here creates or reads a key (rule 4, and the private key must never reach tfstate): a person
# runs `scripts/gen-vapid.sh` and stores its output with `aws ssm put-parameter`
# (`docs/ops/web-push.md`). Unconfigured is a working state here too: no parameters, no web push, and
# every message is acknowledged as before. Rotating the pair silences every existing subscription
# (browsers are tied to the public key they subscribed with), so people turn it on again.
locals {
  fcm_service_account_parameter = "${module.config_aws.ssm_prefix}/fcm-service-account-json"
  vapid_public_parameter        = "${module.config_aws.ssm_prefix}/vapid-public"
  vapid_private_parameter       = "${module.config_aws.ssm_prefix}/vapid-private"

  notification_push_environment = {
    FCM_SSM_PREFIX    = module.config_aws.ssm_prefix
    CONNECTIONS_TABLE = local.connections_table
    # RFC 8292 `sub`: a mailto: or https: contact. Apple's push service rejects a token without one.
    VAPID_SUBJECT = "https://${local.chat_host}"
  }
}

data "aws_iam_policy_document" "notification_push" {
  statement {
    sid       = "ReadFcmServiceAccount"
    effect    = "Allow"
    actions   = ["ssm:GetParameter"]
    resources = ["arn:aws:ssm:${module.config_aws.region}:${module.config_aws.account_id}:parameter${local.fcm_service_account_parameter}"]
  }

  # D-191 — the VAPID pair, read at run time (cached) by the Web Push sender. Two parameters, named.
  statement {
    sid     = "ReadVapidKeys"
    effect  = "Allow"
    actions = ["ssm:GetParameter"]
    resources = [
      "arn:aws:ssm:${module.config_aws.region}:${module.config_aws.account_id}:parameter${local.vapid_public_parameter}",
      "arn:aws:ssm:${module.config_aws.region}:${module.config_aws.account_id}:parameter${local.vapid_private_parameter}",
    ]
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
