# One Lambda, invoked once a day by EventBridge, that pings a handful of
# Supabase projects (its own dev database plus sibling projects sharing this
# AWS account) so their free-tier pause-after-7-days-idle never triggers.
#
# Terraform provisions the function; it does not ship code. The zip below is a
# placeholder so the function exists to schedule. scripts/deploy-keepalive.sh
# owns the code and the `live` alias from the first deploy on — hence
# ignore_changes, same shape as modules/service.

locals {
  ssm_parameter_arns = [for p in var.keepalive_targets : "arn:aws:ssm:${var.region}:${var.account_id}:parameter${p}"]

  # The AWS-managed key SSM SecureString uses when no CMK is given at write
  # time (put-secrets.sh does the same). Only Decrypt calls made
  # *through* SSM are allowed (kms:ViaService), never a direct kms:Decrypt.
  # IAM matches kms:Decrypt against the KEY arn, never the alias arn — resolve it.
  ssm_kms_key_arn = data.aws_kms_alias.ssm.target_key_arn
}

data "aws_kms_alias" "ssm" {
  name = "alias/aws/ssm"
}

data "archive_file" "placeholder" {
  type        = "zip"
  output_path = "${path.root}/.build/${var.name}.zip"

  source {
    filename = "index.mjs"
    content  = <<-EOT
      // Placeholder created by Terraform. Real code: scripts/deploy-keepalive.sh.
      export const handler = async () => {
        console.error(JSON.stringify({ error: "not_deployed", message: "${var.name} has no code yet" }));
        throw new Error("${var.name} has no code yet");
      };
    EOT
  }
}

# Created before the function so the role never needs logs:CreateLogGroup.
resource "aws_cloudwatch_log_group" "this" {
  name              = "/aws/lambda/${var.name}"
  retention_in_days = var.log_retention_days
  tags              = var.tags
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
  name               = "${var.name}-lambda"
  assume_role_policy = data.aws_iam_policy_document.assume.json
  tags               = var.tags
}

# Exactly three permissions: write its own logs, read exactly the SSM
# parameters it was given (never "/ott-chat/*" or similar), and decrypt them
# through SSM only. No S3, no other service's Lambda config, no wildcard ARN.
data "aws_iam_policy_document" "this" {
  statement {
    sid       = "Logs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.this.arn}:*"]
  }

  statement {
    sid       = "ReadTargets"
    actions   = ["ssm:GetParameters"]
    resources = local.ssm_parameter_arns
  }

  statement {
    sid       = "DecryptTargets"
    actions   = ["kms:Decrypt"]
    resources = [local.ssm_kms_key_arn]

    condition {
      test     = "StringEquals"
      variable = "kms:ViaService"
      values   = ["ssm.${var.region}.amazonaws.com"]
    }
  }
}

resource "aws_iam_role_policy" "this" {
  name   = "keepalive"
  role   = aws_iam_role.this.id
  policy = data.aws_iam_policy_document.this.json
}

resource "aws_lambda_function" "this" {
  function_name = var.name
  role          = aws_iam_role.this.arn

  handler       = "index.handler"
  runtime       = "nodejs22.x"
  architectures = ["arm64"]
  memory_size   = var.memory_size
  timeout       = var.timeout

  filename         = data.archive_file.placeholder.output_path
  source_code_hash = data.archive_file.placeholder.output_base64sha256
  publish          = true

  environment {
    variables = {
      # Comma-separated SSM parameter names — the handler resolves each with
      # one GetParameters call and never sees a URL that isn't listed here.
      TARGETS = join(",", var.keepalive_targets)
    }
  }

  depends_on = [aws_cloudwatch_log_group.this, aws_iam_role_policy.this]
  tags       = var.tags

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

# EventBridge invokes this alias, never $LATEST — same reasoning as
# modules/service: a rollback repoints one alias, no redeploy needed.
resource "aws_lambda_alias" "live" {
  name             = "live"
  function_name    = aws_lambda_function.this.function_name
  function_version = aws_lambda_function.this.version

  lifecycle {
    # scripts/deploy-keepalive.sh moves it on every deploy; Terraform must not pull it back.
    ignore_changes = [function_version]
  }
}

resource "aws_cloudwatch_event_rule" "daily" {
  name                = coalesce(var.rule_name, "${var.name}-daily")
  description         = "Pings the Supabase keepalive targets once a day (docs/ops/aws-account.md)."
  schedule_expression = var.schedule_expression
  tags                = var.tags
}

resource "aws_cloudwatch_event_target" "keepalive" {
  rule = aws_cloudwatch_event_rule.daily.name
  arn  = aws_lambda_alias.live.arn
}

resource "aws_lambda_permission" "eventbridge" {
  statement_id  = "AllowEventBridgeInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_alias.live.function_name
  qualifier     = aws_lambda_alias.live.name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.daily.arn
}

# Errors is a per-FunctionName metric: it aggregates the scheduled invocation
# AND a manual test invoke, from any version/alias. treat_missing_data =
# notBreaching because a day with zero invocations (the rule disabled, or
# Terraform not yet applied) is not itself a failure.
resource "aws_cloudwatch_metric_alarm" "errors" {
  alarm_name          = "${var.name}-errors"
  alarm_description   = "ott-keepalive Lambda Errors >= 1 in a day — a Supabase project may not have been pinged."
  comparison_operator = "GreaterThanOrEqualToThreshold"
  evaluation_periods  = 1
  metric_name         = "Errors"
  namespace           = "AWS/Lambda"
  period              = 86400 # 1 day
  statistic           = "Sum"
  threshold           = 1
  treat_missing_data  = "notBreaching"

  dimensions = {
    FunctionName = aws_lambda_function.this.function_name
  }

  # Empty by default: no SNS topic is reachable (no SNS topic
  # exists in this repo yet). The alarm still exists and is visible in the console/CLI;
  # it just does not page anyone until var.alarm_actions is set.
  alarm_actions = var.alarm_actions
  ok_actions    = var.alarm_actions

  tags = var.tags
}
