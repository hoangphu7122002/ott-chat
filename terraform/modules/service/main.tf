# One Lambda function plus everything it needs, on its own — ten lines to call
# this from infra/live/dev/<service>.tf (D-76), no shared file for four people
# to collide in.
#
# Terraform provisions the function; it does not deploy code (ADR-003, D-70).
# The zip below is a placeholder so `apply` has something to create the
# function with. CI's `update-function-code` + `publish-version` +
# `update-alias` own the function's code and the `live` alias from then on —
# hence `ignore_changes` on both.

locals {
  function_name = "ott-${var.name}"
}

data "archive_file" "placeholder" {
  type        = "zip"
  output_path = "${path.module}/.build/${var.name}.zip"

  source {
    filename = "index.mjs"
    content  = <<-EOT
      // Placeholder deployed by Terraform so the function exists to route to.
      // Real code is deployed by CI via update-function-code (ADR-003, D-70) —
      // this file never ships.
      export const handler = async () => ({
        statusCode: 200,
        body: JSON.stringify({ service: "${var.name}", placeholder: true }),
      });
    EOT
  }
}

# --- log group, created ahead of the function so the role never needs
#     logs:CreateLogGroup — one function, its own log group, nothing wider. ---
resource "aws_cloudwatch_log_group" "this" {
  name              = "/aws/lambda/${local.function_name}"
  retention_in_days = var.log_retention_days

  tags = var.tags
}

# --- execution role, scoped to this function's own resources only (NFR-9) ---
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
  name               = "${local.function_name}-lambda"
  assume_role_policy = data.aws_iam_policy_document.assume.json

  tags = var.tags
}

data "aws_iam_policy_document" "logs" {
  statement {
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.this.arn}:*"]
  }
}

resource "aws_iam_role_policy" "logs" {
  name   = "logs"
  role   = aws_iam_role.this.id
  policy = data.aws_iam_policy_document.logs.json
}

# --- the function itself ---
resource "aws_lambda_function" "this" {
  function_name = local.function_name
  role          = aws_iam_role.this.arn

  handler       = "index.handler"
  runtime       = "nodejs22.x"
  architectures = ["arm64"]

  memory_size = var.memory_size
  timeout     = var.timeout

  filename         = data.archive_file.placeholder.output_path
  source_code_hash = data.archive_file.placeholder.output_base64sha256
  publish          = true

  environment {
    variables = var.environment
  }

  depends_on = [aws_cloudwatch_log_group.this, aws_iam_role_policy.logs]

  tags = var.tags

  lifecycle {
    # CI owns the deployed code from the first `update-function-code` onward.
    ignore_changes = [filename, source_code_hash]
  }
}

# --- the "live" alias every rollback repoints (D-70), instead of the version ---
resource "aws_lambda_alias" "live" {
  name             = "live"
  function_name    = aws_lambda_function.this.function_name
  function_version = aws_lambda_function.this.version

  lifecycle {
    # CI repoints this at a new version on every deploy; Terraform must not
    # fight it back to the placeholder's version 1.
    ignore_changes = [function_version]
  }
}

# --- the route on the shared HTTP API ---
resource "aws_apigatewayv2_integration" "this" {
  api_id                 = var.http_api_id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_alias.live.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "this" {
  for_each = var.route_keys

  api_id    = var.http_api_id
  route_key = each.value
  target    = "integrations/${aws_apigatewayv2_integration.this.id}"

  # Terraform creates every route on its Lambda. Which compute serves a route afterwards is an
  # operational switch (scripts/api-compute.sh, D-164), flipped with `update-route`; without this
  # the next plan would flip it back.
  lifecycle {
    ignore_changes = [target]
  }
}

resource "aws_lambda_permission" "apigw" {
  statement_id  = "AllowAPIGatewayInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_alias.live.function_name
  qualifier     = aws_lambda_alias.live.name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${var.http_api_execution_arn}/*/*"
}

# --- Errors alarm: what scripts/deploy-service.sh watches after moving `live` ---
# Named "<function>-errors", the convention modules/scheduled-function already
# uses, so the deploy script finds every function's alarm without asking
# Terraform. FunctionName alone aggregates every version, which here means the
# alias: nothing else invokes these functions. A one-minute period because the
# deploy watch is ten minutes long; a day-long period would never fire inside it.
resource "aws_cloudwatch_metric_alarm" "errors" {
  alarm_name          = "${local.function_name}-errors"
  alarm_description   = "${local.function_name} threw at least once in a minute. deploy-service.sh rolls the live alias back on this during its watch."
  comparison_operator = "GreaterThanOrEqualToThreshold"
  evaluation_periods  = 1
  metric_name         = "Errors"
  namespace           = "AWS/Lambda"
  period              = 60
  statistic           = "Sum"
  threshold           = 1
  treat_missing_data  = "notBreaching"

  dimensions = {
    FunctionName = aws_lambda_function.this.function_name
  }

  # Empty until an SNS topic exists (vision Stage 0.5 F7 / Stage 3 S5). The
  # deploy script reads the alarm's state directly, so it does not need one.
  alarm_actions = var.alarm_actions
  ok_actions    = var.alarm_actions

  tags = var.tags
}

resource "aws_iam_role_policy" "extra" {
  count = var.extra_policy_json == null ? 0 : 1

  name   = "${var.name}-extra"
  role   = aws_iam_role.this.id
  policy = var.extra_policy_json
}
