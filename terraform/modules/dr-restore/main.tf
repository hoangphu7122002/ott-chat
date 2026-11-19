# The daily restore into the Sydney standby databases (D-162, docs/ops/disaster-recovery.md): a
# Lambda that reads the newest dump from the Sydney replica bucket and loads it into the three
# standby databases. It runs in the PRIMARY region on purpose: a Sydney Lambda would be a second
# stack to keep in step, and if Singapore is gone there is nothing left to restore.
#
# Same shape as modules/scheduled-function (placeholder zip from Terraform, real code from
# scripts/deploy-restore.sh, EventBridge invoking the `live` alias, one IAM role), minus one thing:
# **no Errors alarm**. The account already has more alarms than CloudWatch's ten free ones, so each
# is $0.10 a month, and D-162 wants $0 idle. The run writes one `RestoreResult` JSON line per
# database to its log group instead (docs/ops/disaster-recovery.md, `make dr-check`).
#
# Cost: ~30 invocations a month, 1 GB for about two minutes each: inside the Lambda free tier.
# The rule and the log group (14 days, a few KB a day) are free. No VPC, no NAT (rule 1).

locals {
  ssm_parameter_arns = [for p in var.ssm_parameter_names : "arn:aws:ssm:${var.region}:${var.account_id}:parameter${p}"]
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
      // Placeholder created by Terraform. Real code: scripts/deploy-restore.sh.
      export const handler = async () => {
        throw new Error("${var.name} has no code yet");
      };
    EOT
  }
}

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

# Read-only on the replica; the three standby connection strings; its own logs. No s3:Put*, no
# s3:Delete*: a restore cannot change a backup.
data "aws_iam_policy_document" "this" {
  statement {
    sid       = "ListDailyDumps"
    actions   = ["s3:ListBucket"]
    resources = [var.replica_bucket_arn]

    condition {
      test     = "StringLike"
      variable = "s3:prefix"
      values   = ["daily/*"]
    }
  }

  statement {
    sid       = "ReadDailyDumps"
    actions   = ["s3:GetObject"]
    resources = ["${var.replica_bucket_arn}/daily/*"]
  }

  statement {
    sid       = "ReadConnectionStrings"
    actions   = ["ssm:GetParameters"]
    resources = local.ssm_parameter_arns
  }

  statement {
    sid       = "DecryptThroughSsmOnly"
    actions   = ["kms:Decrypt"]
    resources = [data.aws_kms_alias.ssm.target_key_arn]

    condition {
      test     = "StringEquals"
      variable = "kms:ViaService"
      values   = ["ssm.${var.region}.amazonaws.com"]
    }
  }

  statement {
    sid       = "Logs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.this.arn}:*"]
  }
}

resource "aws_iam_role_policy" "this" {
  name   = "dr-restore"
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
      REPLICA_BUCKET  = var.replica_bucket_name
      REPLICA_REGION  = var.replica_region
      RESTORE_TARGETS = jsonencode(var.targets)
    }
  }

  depends_on = [aws_cloudwatch_log_group.this, aws_iam_role_policy.this]
  tags       = var.tags

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

resource "aws_lambda_alias" "live" {
  name             = "live"
  function_name    = aws_lambda_function.this.function_name
  function_version = aws_lambda_function.this.version

  lifecycle {
    # scripts/deploy-restore.sh moves it on every deploy; Terraform must not pull it back.
    ignore_changes = [function_version]
  }
}

resource "aws_cloudwatch_event_rule" "this" {
  name                = var.name
  description         = "Restores the newest replicated dump into the Sydney standby databases (D-162)."
  schedule_expression = var.schedule_expression
  tags                = var.tags
}

resource "aws_cloudwatch_event_target" "this" {
  rule = aws_cloudwatch_event_rule.this.name
  arn  = aws_lambda_alias.live.arn
}

resource "aws_lambda_permission" "eventbridge" {
  statement_id  = "AllowEventBridgeInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_alias.live.function_name
  qualifier     = aws_lambda_alias.live.name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.this.arn
}
