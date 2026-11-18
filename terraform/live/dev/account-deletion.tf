# Account deletion saga (E14, #74, D-147) — plan only; nothing here has been applied.
#
# The saga needs no new queue or topic: every consumer already receives every
# event on the bus (event-bus.tf), so `AccountDeleted` reaches chat, analytics
# and notification through the queues they have. What it needs is
#
#   - two new consumers, each with its own queue and DLQ (event-bus.tf):
#       `identity`  records each service's report, and removes the sign-in last
#       `media`     removes a deleted account's objects from the media bucket
#   - every erasing consumer able to publish its report back to the topic
#       (`events_publish`, event-bus.tf), and told the topic's ARN
#   - chat's consumer able to forget the account's open WebSocket connections
#   - media's consumer able to list and delete objects under two prefixes only
#
# One role per function (D-43 layer 6): each grant below is attached to one
# consumer's role and no other. A consumer that cannot publish would erase and
# then fail every record, so `EVENTS_TOPIC_ARN` is required by each entrypoint
# and an environment without it fails at cold start, not silently.

# chat's consumer forgets the connections (`listConnectionIdsFor` queries the
# `userId-index`, `forget` deletes by key). Narrower than `realtime`'s policy:
# no GetItem, and nothing to post to a socket.
data "aws_iam_policy_document" "account_deletion_chat" {
  statement {
    sid       = "ForgetConnectionsOfADeletedAccount"
    effect    = "Allow"
    actions   = ["dynamodb:Query", "dynamodb:DeleteItem"]
    resources = [module.chat_ws.table_arn, "${module.chat_ws.table_arn}/index/userId-index"]
  }
}

# media's consumer: list the two prefixes a person's objects live under, and
# delete from them. `avatars/conversations/` (a group's picture) and every
# other prefix are not named, so they cannot be touched by this role.
data "aws_iam_policy_document" "account_deletion_media" {
  statement {
    sid       = "ListUserPrefixes"
    effect    = "Allow"
    actions   = ["s3:ListBucket"]
    resources = [module.media.bucket_arn]

    condition {
      test     = "StringLike"
      variable = "s3:prefix"
      values   = ["uploads/*", "avatars/users/*"]
    }
  }

  statement {
    sid       = "DeleteUserObjects"
    effect    = "Allow"
    actions   = ["s3:DeleteObject"]
    resources = ["${module.media.bucket_arn}/uploads/*", "${module.media.bucket_arn}/avatars/users/*"]
  }
}

data "aws_iam_policy_document" "account_deletion_chat_consumer" {
  source_policy_documents = [
    data.aws_iam_policy_document.events_publish.json,
    data.aws_iam_policy_document.account_deletion_chat.json,
  ]
}

data "aws_iam_policy_document" "account_deletion_media_consumer" {
  source_policy_documents = [
    data.aws_iam_policy_document.events_publish.json,
    data.aws_iam_policy_document.account_deletion_media.json,
  ]
}
