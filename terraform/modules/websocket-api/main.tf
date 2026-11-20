# The first genuinely new kind of resource this project has added (R4 T4):
# a WebSocket API, its own Lambda, and the DynamoDB table that stands in for
# "where does a connection live" (a Lambda cannot hold one open).
#
# Deliberately its own module rather than a route bolted onto modules/service
# or the shared HTTP API (modules/http-api):
#   - a WebSocket API has its own aws_apigatewayv2_api (protocol_type =
#     "WEBSOCKET"), its own stage and its own deploy — sharing the HTTP API
#     would make one CloudFront-fronted request/response surface and one
#     long-lived-connection surface look like the same resource in the graph
#   - $connect/$disconnect/$default are fixed WebSocket route keys, not paths,
#     so modules/service's `route_keys` (HTTP method + path) and
#     `payload_format_version` (HTTP-API-only) do not apply
#   - chat-ws needs permissions (DynamoDB, execute-api:ManageConnections) no
#     other function needs — giving it to modules/service would widen every
#     function's blast radius for one caller's sake (D-43, layer 6)
#
# Still Terraform-provisions-infrastructure-only (D-70): the zip below is a
# placeholder so `apply` has something to create the function with. CI's
# `update-function-code` + `publish-version` + `update-alias` own the
# function's code and the `live` alias from then on (see modules/service,
# which this mirrors).

locals {
  function_name = var.name
}

# --- the connections table (T1's adapter is the only thing that reads or
#     writes it) ---
#
# On-demand billing: this is 25 GB free in perpetuity, and provisioned
# capacity is a decision nobody will revisit weekly (ticket #20, item 3).
#
# TTL is enabled on "expiresAt" — this is the contract T1's adapter must
# write to (epoch seconds). A connection nothing expires is a row that
# outlives its socket, and fan-out (T3) would try to post to it forever.
resource "aws_dynamodb_table" "connections" {
  name         = var.table_name
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "connectionId"

  attribute {
    name = "connectionId"
    type = "S"
  }

  attribute {
    name = "userId"
    type = "S"
  }

  # What `listForUsers` reads (ports.ts) — never a table scan.
  global_secondary_index {
    name            = "userId-index"
    hash_key        = "userId"
    projection_type = "ALL"
  }

  ttl {
    attribute_name = "expiresAt"
    enabled        = true
  }

  tags = var.tags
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
      export const handler = async () => ({ statusCode: 200 });
    EOT
  }
}

# --- log group, ahead of the function so the role never needs
#     logs:CreateLogGroup ---
resource "aws_cloudwatch_log_group" "this" {
  name              = "/aws/lambda/${local.function_name}"
  retention_in_days = var.log_retention_days

  tags = var.tags
}

# --- execution role, scoped to this function's own resources only (D-43,
#     layer 6 — never Resource: "*", never shared because it was convenient) ---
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

# DynamoDB: read/write on this table and its GSI only — never every table in
# the account.
data "aws_iam_policy_document" "dynamodb" {
  statement {
    actions = [
      "dynamodb:GetItem",
      "dynamodb:PutItem",
      "dynamodb:UpdateItem",
      "dynamodb:DeleteItem",
      "dynamodb:Query",
    ]
    resources = [
      aws_dynamodb_table.connections.arn,
      "${aws_dynamodb_table.connections.arn}/index/*",
    ]
  }
}

resource "aws_iam_role_policy" "dynamodb" {
  name   = "connections-table"
  role   = aws_iam_role.this.id
  policy = data.aws_iam_policy_document.dynamodb.json
}

# execute-api:ManageConnections (fan-out's "post to this socket" and this
# function's own best-effort cleanup) — scoped to this API only, never every
# API in the account.
data "aws_iam_policy_document" "manage_connections" {
  statement {
    actions   = ["execute-api:ManageConnections"]
    resources = ["${aws_apigatewayv2_api.this.execution_arn}/*/POST/@connections/*"]
  }
}

resource "aws_iam_role_policy" "manage_connections" {
  name   = "manage-connections"
  role   = aws_iam_role.this.id
  policy = data.aws_iam_policy_document.manage_connections.json
}

# FR-3.10, D-181 — anything this function needs that no other module consumer does. Today that
# is publishing `PresenceChanged` to the event bus (`sns:Publish` on one topic, nothing wider).
# Null creates nothing, so an environment with no bus keeps exactly the role it had.
resource "aws_iam_role_policy" "extra" {
  count = var.extra_policy_json == null ? 0 : 1

  name   = "${local.function_name}-extra"
  role   = aws_iam_role.this.id
  policy = var.extra_policy_json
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
    variables = merge(var.environment, {
      CONNECTIONS_TABLE_NAME = aws_dynamodb_table.connections.name

      # Release #7, T6 — typing (FR-3.5, D-11). The management endpoint is this
      # API's own URL with an `https://` scheme; the SDK cannot infer it,
      # because unlike every other AWS service this one is addressed per-API
      # rather than per-region.
      #
      # Set here rather than passed in from `live/`, which would be circular:
      # the caller would need this module's own output to build its input.
      # `realtime` derives the same value from `module.chat_ws.ws_url` because
      # it is a different function in a different module — from outside, the
      # output is the right source.
      #
      # This is what lets chat-ws relay a typing frame itself. It must, because
      # D-11 forbids typing the event bus, and the bus is the only way into
      # `services/realtime`, where message fan-out lives (R5 T7).
      WS_ENDPOINT = replace(aws_apigatewayv2_stage.this.invoke_url, "wss://", "https://")
    })
  }

  depends_on = [
    aws_cloudwatch_log_group.this,
    aws_iam_role_policy.logs,
    aws_iam_role_policy.dynamodb,
    aws_iam_role_policy.manage_connections,
    aws_iam_role_policy.extra,
  ]

  tags = var.tags

  lifecycle {
    # CI owns the deployed code from the first `update-function-code` onward.
    ignore_changes = [filename, source_code_hash]
  }
}

# --- the "live" alias every rollback repoints (D-70), so chat-ws rolls back
#     independently of chat's HTTP alias ---
resource "aws_lambda_alias" "live" {
  name             = "live"
  function_name    = aws_lambda_function.this.function_name
  function_version = aws_lambda_function.this.version

  lifecycle {
    ignore_changes = [function_version]
  }
}

# --- Errors alarm, watched by scripts/deploy-service.sh after it moves `live`.
#     Same shape and "<function>-errors" name as modules/service. ---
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

  alarm_actions = var.alarm_actions
  ok_actions    = var.alarm_actions

  tags = var.tags
}

# --- the WebSocket API: its own resource, own stage, own deploy (not the
#     HTTP API with another route) ---
resource "aws_apigatewayv2_api" "this" {
  name                       = var.name
  protocol_type              = "WEBSOCKET"
  route_selection_expression = "$request.body.action"

  tags = var.tags
}

resource "aws_apigatewayv2_integration" "this" {
  api_id           = aws_apigatewayv2_api.this.id
  integration_type = "AWS_PROXY"
  integration_uri  = aws_lambda_alias.live.invoke_arn

  # WebSocket AWS_PROXY integrations only support payload format 1.0 — unlike
  # modules/service's HTTP API integration, there is no 2.0 to opt into.
}

resource "aws_apigatewayv2_route" "connect" {
  api_id    = aws_apigatewayv2_api.this.id
  route_key = "$connect"
  target    = "integrations/${aws_apigatewayv2_integration.this.id}"
}

resource "aws_apigatewayv2_route" "disconnect" {
  api_id    = aws_apigatewayv2_api.this.id
  route_key = "$disconnect"
  target    = "integrations/${aws_apigatewayv2_integration.this.id}"
}

resource "aws_apigatewayv2_route" "default" {
  api_id    = aws_apigatewayv2_api.this.id
  route_key = "$default"
  target    = "integrations/${aws_apigatewayv2_integration.this.id}"
}

# Auto-deployed, same as modules/http-api's "$default" stage — no separate
# deploy step for the API itself. "$default" is not a legal stage *name* here
# (that reservation is HTTP-API-only); var.stage_name is the environment.
resource "aws_apigatewayv2_stage" "this" {
  api_id      = aws_apigatewayv2_api.this.id
  name        = var.stage_name
  auto_deploy = true

  # E06 (D-148): API Gateway's throttle on the socket's routes — shared by every
  # connection, so it bounds the cost of a flood of frames, not one connection's
  # behaviour (the per-connection guard in chat-ws does that). Only set when the
  # caller passes one, so another environment's socket is left as it was.
  dynamic "default_route_settings" {
    for_each = var.throttle == null ? [] : [var.throttle]
    content {
      throttling_rate_limit  = default_route_settings.value.rate
      throttling_burst_limit = default_route_settings.value.burst
    }
  }

  tags = var.tags
}

resource "aws_lambda_permission" "apigw" {
  statement_id  = "AllowAPIGatewayInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_alias.live.function_name
  qualifier     = aws_lambda_alias.live.name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.this.execution_arn}/*/*"
}
