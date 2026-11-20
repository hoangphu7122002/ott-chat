# The event bus (R5 T5, docs/plan/release-5-events.md): one SNS topic —
# chat's only address — fanning out to one SQS queue per consumer, each
# backed by its own DLQ. Adding a fourth consumer becomes a map entry, not an
# edit to chat: the coupling this release moves from compile time to
# configuration.
#
# Terraform provisions the infrastructure; it does not deploy code (D-70).
# Every consumer's Lambda ships with a placeholder zip, same as
# `modules/service` — CI's `update-function-code` owns the real code and the
# `live` alias from the first deploy onward.

# --- the topic: chat's only address --------------------------------------

resource "aws_sns_topic" "this" {
  name = "${var.name}-topic"

  # Encrypted at rest with the AWS-managed key (free). Safe HERE only because
  # every publisher is a Lambda with an IAM role and every subscriber is an SQS
  # queue with SSE-SQS (hardening item D, docs/ops/hardening.md). It would NOT be
  # safe on a topic that CloudWatch alarms, EventBridge or S3 publish to: they
  # cannot use the AWS-managed key, which is why the alerts topic has none.
  # Rollback: set this to "" and apply.
  kms_master_key_id = "alias/aws/sns"

  tags = var.tags
}

# --- one queue + one DLQ per consumer, never shared (D-43 layer 6) -------

resource "aws_sqs_queue" "dlq" {
  for_each = var.consumers

  name                      = "${var.name}-${each.key}-dlq"
  message_retention_seconds = var.dlq_message_retention_seconds
  sqs_managed_sse_enabled   = true

  tags = var.tags
}

# A DLQ only accepts redrives from the one queue it backs — the default
# would accept a redrive from anything, which is a permission granted
# because it was convenient rather than because it was needed.
resource "aws_sqs_queue_redrive_allow_policy" "dlq" {
  for_each = var.consumers

  queue_url = aws_sqs_queue.dlq[each.key].id
  redrive_allow_policy = jsonencode({
    redrivePermission = "byQueue"
    sourceQueueArns   = [aws_sqs_queue.queue[each.key].arn]
  })
}

resource "aws_sqs_queue" "queue" {
  for_each = var.consumers

  name = "${var.name}-${each.key}"

  # AWS's own recommendation for a batch consumer: long enough that a
  # message is not re-delivered to a second worker while the first is still
  # inside its Lambda timeout.
  visibility_timeout_seconds = coalesce(
    each.value.visibility_timeout_seconds,
    max(30, coalesce(each.value.timeout, var.timeout) * 6)
  )

  sqs_managed_sse_enabled = true

  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.dlq[each.key].arn
    maxReceiveCount     = var.max_receive_count
  })

  tags = var.tags
}

# Only the topic above may publish into a consumer's queue — not "any SNS
# topic in the account", which is what an unconditional Service principal
# would allow in a shared account (AGENTS.md rule 18).
data "aws_iam_policy_document" "queue_policy" {
  for_each = var.consumers

  statement {
    sid    = "AllowPublishFromEventBusTopic"
    effect = "Allow"

    principals {
      type        = "Service"
      identifiers = ["sns.amazonaws.com"]
    }

    actions   = ["sqs:SendMessage"]
    resources = [aws_sqs_queue.queue[each.key].arn]

    condition {
      test     = "ArnEquals"
      variable = "aws:SourceArn"
      values   = [aws_sns_topic.this.arn]
    }
  }
}

resource "aws_sqs_queue_policy" "this" {
  for_each = var.consumers

  queue_url = aws_sqs_queue.queue[each.key].id
  policy    = data.aws_iam_policy_document.queue_policy[each.key].json
}

resource "aws_sns_topic_subscription" "this" {
  for_each = var.consumers

  topic_arn = aws_sns_topic.this.arn
  protocol  = "sqs"
  endpoint  = aws_sqs_queue.queue[each.key].arn

  # Without this a consumer receives the SNS envelope (Message is a string
  # containing the real JSON, needing a second parse); raw delivery hands it
  # the event body T0 defines, directly.
  raw_message_delivery = true

  # Null = no filter, which is how every consumer has always subscribed. The policy matches on
  # the message attribute `type` that every publisher sets (event-publisher.ts, the two outbox
  # relays, platform's topic publisher).
  filter_policy       = each.value.filter_policy
  filter_policy_scope = each.value.filter_policy == null ? null : "MessageAttributes"

  depends_on = [aws_sqs_queue_policy.this]
}

# --- one CloudWatch alarm per DLQ (NFR-15) --------------------------------
#
# "An alarm nobody set is a DLQ nobody reads, which is the same as no DLQ
# with more moving parts." The alarm exists regardless of whether anything
# is wired to `dlq_alarm_actions` — see that variable's description.

resource "aws_cloudwatch_metric_alarm" "dlq_depth" {
  for_each = var.consumers

  alarm_name          = "${var.name}-${each.key}-dlq-depth"
  alarm_description   = "A message reached ${each.key}'s DLQ — it failed ${var.max_receive_count} deliveries and needs a human (NFR-15)."
  namespace           = "AWS/SQS"
  metric_name         = "ApproximateNumberOfMessagesVisible"
  dimensions          = { QueueName = aws_sqs_queue.dlq[each.key].name }
  statistic           = "Maximum"
  period              = 300
  evaluation_periods  = 1
  comparison_operator = "GreaterThanThreshold"
  threshold           = var.dlq_alarm_threshold
  treat_missing_data  = "notBreaching"

  alarm_actions = var.dlq_alarm_actions
  ok_actions    = var.dlq_alarm_actions

  tags = var.tags
}

# --- one Lambda + one role per consumer, scoped to its own queue only ----

data "archive_file" "placeholder" {
  for_each = var.consumers

  type        = "zip"
  output_path = "${path.module}/.build/${each.key}.zip"

  source {
    filename = "index.mjs"
    content  = <<-EOT
      // Placeholder deployed by Terraform so the function exists for the
      // event source mapping to trigger. Real code is deployed by CI via
      // update-function-code (ADR-003, D-70) — this file never ships.
      export const handler = async () => ({ batchItemFailures: [] });
    EOT
  }
}

resource "aws_cloudwatch_log_group" "this" {
  for_each = var.consumers

  name              = "/aws/lambda/${var.name}-${each.key}"
  retention_in_days = coalesce(each.value.log_retention_days, var.log_retention_days)

  tags = var.tags
}

data "aws_iam_policy_document" "assume" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "this" {
  for_each = var.consumers

  name               = "${var.name}-${each.key}-lambda"
  assume_role_policy = data.aws_iam_policy_document.assume.json

  tags = var.tags
}

data "aws_iam_policy_document" "logs" {
  for_each = var.consumers

  statement {
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.this[each.key].arn}:*"]
  }
}

resource "aws_iam_role_policy" "logs" {
  for_each = var.consumers

  name   = "logs"
  role   = aws_iam_role.this[each.key].id
  policy = data.aws_iam_policy_document.logs[each.key].json
}

# Own queue only — never every queue, and never `Resource: "*"` (rule 4 of
# "adding a kind of resource this project has never used", AGENTS.md rule 18).
data "aws_iam_policy_document" "queue_consume" {
  for_each = var.consumers

  statement {
    actions = [
      "sqs:ReceiveMessage",
      "sqs:DeleteMessage",
      "sqs:GetQueueAttributes",
    ]
    resources = [aws_sqs_queue.queue[each.key].arn]
  }
}

resource "aws_iam_role_policy" "queue_consume" {
  for_each = var.consumers

  name   = "queue-consume"
  role   = aws_iam_role.this[each.key].id
  policy = data.aws_iam_policy_document.queue_consume[each.key].json
}

resource "aws_iam_role_policy" "extra" {
  for_each = { for key, consumer in var.consumers : key => consumer if consumer.extra_policy_json != null }

  name   = "extra"
  role   = aws_iam_role.this[each.key].id
  policy = each.value.extra_policy_json
}

resource "aws_lambda_function" "this" {
  for_each = var.consumers

  function_name = "${var.name}-${each.key}"
  role          = aws_iam_role.this[each.key].arn

  handler       = "index.handler"
  runtime       = "nodejs22.x"
  architectures = ["arm64"]

  memory_size = coalesce(each.value.memory_size, var.memory_size)
  timeout     = coalesce(each.value.timeout, var.timeout)

  filename         = data.archive_file.placeholder[each.key].output_path
  source_code_hash = data.archive_file.placeholder[each.key].output_base64sha256
  publish          = true

  environment {
    variables = each.value.environment
  }

  depends_on = [aws_cloudwatch_log_group.this, aws_iam_role_policy.logs]

  tags = var.tags

  lifecycle {
    # CI owns the deployed code from the first `update-function-code` onward.
    ignore_changes = [filename, source_code_hash]
  }
}

resource "aws_lambda_alias" "live" {
  for_each = var.consumers

  name             = "live"
  function_name    = aws_lambda_function.this[each.key].function_name
  function_version = aws_lambda_function.this[each.key].version

  lifecycle {
    # CI repoints this at a new version on every deploy; Terraform must not
    # fight it back to the placeholder's version 1.
    ignore_changes = [function_version]
  }
}

# Errors alarm per consumer, watched by scripts/deploy-service.sh after it moves
# `live`. Same shape and "<function>-errors" name as modules/service. A consumer
# that reports a bad record through batchItemFailures has not thrown, so this
# counts only invocations that failed as a whole — the ones a bad deploy causes.
resource "aws_cloudwatch_metric_alarm" "errors" {
  for_each = var.consumers

  alarm_name          = "${aws_lambda_function.this[each.key].function_name}-errors"
  alarm_description   = "${aws_lambda_function.this[each.key].function_name} threw at least once in a minute. deploy-service.sh rolls the live alias back on this during its watch."
  comparison_operator = "GreaterThanOrEqualToThreshold"
  evaluation_periods  = 1
  metric_name         = "Errors"
  namespace           = "AWS/Lambda"
  period              = 60
  statistic           = "Sum"
  threshold           = 1
  treat_missing_data  = "notBreaching"

  dimensions = {
    FunctionName = aws_lambda_function.this[each.key].function_name
  }

  alarm_actions = var.alarm_actions
  ok_actions    = var.alarm_actions

  tags = var.tags
}

resource "aws_lambda_event_source_mapping" "this" {
  for_each = var.consumers

  event_source_arn = aws_sqs_queue.queue[each.key].arn
  function_name    = aws_lambda_alias.live[each.key].arn
  batch_size       = coalesce(each.value.batch_size, var.batch_size)

  # Rule 9: a consumer must return batchItemFailures rather than fail the
  # whole batch — one poisoned record must not re-deliver the nine that
  # already succeeded.
  function_response_types = ["ReportBatchItemFailures"]
}
