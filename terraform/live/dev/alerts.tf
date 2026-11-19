# Who hears an alarm (availability audit 2026-11, A5).
#
# One SNS topic, and only the alarms that need a human now publish to it:
#
#   pages       Lambda throttles (account-wide), HTTP API 5xx, WebSocket errors,
#               a message in any DLQ, a stale backup, a failing outbox relay
#   pages none  each function's Errors alarm (one error is retried, and it is
#               what deploy-service.sh watches to roll back), the slow-backup
#               alarm, keepalive
#
# Before this file every alarm existed and none had an action: on 2026-11-18 the
# HTTP API answered 218 5xx in one hour and nobody was told.
#
# Subscriptions are not in Terraform on purpose. An e-mail address is personal
# data (it would sit in git, the state and the plan printed by CI), and an e-mail
# subscription only becomes active when its owner clicks the confirmation link
# anyway. Subscribe by hand, once per person:
#
#   aws sns subscribe --topic-arn "$(terraform output -raw alerts_topic_arn)" \
#     --protocol email --notification-endpoint you@example.com
#
# Cost: SNS e-mail is free up to 1,000 a month. The three new alarms are $0.10 a
# month each beyond CloudWatch's ten free alarms (four metrics, about $0.40);
# wiring the existing alarms to the topic costs nothing.

resource "aws_sns_topic" "alerts" {
  name = "${module.config_general.resource_prefix}-alerts-${local.environment}"
  # No KMS key: CloudWatch cannot publish to a topic encrypted with the
  # AWS-managed aws/sns key, and an alarm notification holds no secret.
  tags = local.common_tags
}

data "aws_iam_policy_document" "alerts" {
  statement {
    sid       = "CloudWatchAlarmsPublish"
    effect    = "Allow"
    actions   = ["sns:Publish"]
    resources = [aws_sns_topic.alerts.arn]

    principals {
      type        = "Service"
      identifiers = ["cloudwatch.amazonaws.com"]
    }

    # Only this account's alarms. The account is shared with other projects.
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [module.config_aws.account_id]
    }
  }

  # budget.tf: the monthly cost budget tells the same people. Budgets cannot
  # publish to a topic that does not name it here.
  statement {
    sid       = "BudgetsPublish"
    effect    = "Allow"
    actions   = ["sns:Publish"]
    resources = [aws_sns_topic.alerts.arn]

    principals {
      type        = "Service"
      identifiers = ["budgets.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [module.config_aws.account_id]
    }
  }
}

resource "aws_sns_topic_policy" "alerts" {
  arn    = aws_sns_topic.alerts.arn
  policy = data.aws_iam_policy_document.alerts.json
}

locals {
  alert_actions = [aws_sns_topic.alerts.arn]
}

# Any throttle at a 1,000 concurrency limit is abnormal, and a throttled HTTP or
# WebSocket invoke is a 5xx for a user. The metric is account-wide, so it also
# counts the other projects in this account; they share the limit, so their
# throttling is ours to know about too.
resource "aws_cloudwatch_metric_alarm" "lambda_throttles" {
  alarm_name          = "${local.name_prefix}-lambda-throttles"
  alarm_description   = "Lambda throttled at least once in 5 minutes (account-wide concurrency). Users get 5xx. Audit 2026-11, A2/A5."
  namespace           = "AWS/Lambda"
  metric_name         = "Throttles"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  threshold           = 1
  treat_missing_data  = "notBreaching"

  alarm_actions = local.alert_actions
  ok_actions    = local.alert_actions

  tags = local.common_tags
}

# Five, not one: a single 5xx is often one cold or slow call; five in five
# minutes is users seeing errors.
resource "aws_cloudwatch_metric_alarm" "http_api_5xx" {
  alarm_name          = "${local.name_prefix}-http-api-5xx"
  alarm_description   = "The HTTP API answered at least 5 5xx in 5 minutes. Check throttles, then the chat/identity/analytics/ai logs."
  namespace           = "AWS/ApiGateway"
  metric_name         = "5xx"
  dimensions          = { ApiId = module.http_api.api_id, Stage = "$default" }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  threshold           = 5
  treat_missing_data  = "notBreaching"

  alarm_actions = local.alert_actions
  ok_actions    = local.alert_actions

  tags = local.common_tags
}

# Integration errors (the chat-ws function failed) and execution errors (API
# Gateway itself) together: either means sockets are not being served.
resource "aws_cloudwatch_metric_alarm" "websocket_errors" {
  alarm_name          = "${local.name_prefix}-websocket-errors"
  alarm_description   = "The WebSocket API had at least 5 integration or execution errors in 5 minutes: live delivery is failing."
  evaluation_periods  = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  threshold           = 5
  treat_missing_data  = "notBreaching"

  metric_query {
    id          = "errors"
    expression  = "integration + execution"
    label       = "WebSocket errors"
    return_data = true
  }

  metric_query {
    id = "integration"
    metric {
      namespace   = "AWS/ApiGateway"
      metric_name = "IntegrationError"
      dimensions  = { ApiId = module.chat_ws.api_id, Stage = local.environment }
      stat        = "Sum"
      period      = 300
    }
  }

  metric_query {
    id = "execution"
    metric {
      namespace   = "AWS/ApiGateway"
      metric_name = "ExecutionError"
      dimensions  = { ApiId = module.chat_ws.api_id, Stage = local.environment }
      stat        = "Sum"
      period      = 300
    }
  }

  alarm_actions = local.alert_actions
  ok_actions    = local.alert_actions

  tags = local.common_tags
}
