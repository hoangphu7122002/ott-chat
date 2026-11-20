# Lambda warmer (D-185): OFF by default, a temporary tool for demo days.
#
#   ON : terraform apply -var warmer_enabled=true     (after the functions carry the warm-up code)
#   OFF: terraform apply                              (default false removes every resource here)
#
# docs/ops/lambda-warmer.md has the cost table, the pitfalls and the verification commands.

variable "warmer_enabled" {
  description = "Invoke the user-facing Lambdas on a schedule so one instance stays warm. Off by default; a demo-day tool (D-185)."
  type        = bool
  default     = false
}

variable "warmer_rate_minutes" {
  description = "Minutes between warm-ups. At least 5, so nobody sets rate(1 minute) by accident (cost, and log noise)."
  type        = number
  default     = 5

  validation {
    condition     = var.warmer_rate_minutes >= 5 && floor(var.warmer_rate_minutes) == var.warmer_rate_minutes
    error_message = "warmer_rate_minutes must be a whole number >= 5."
  }
}

locals {
  # Only functions that serve a user waiting on a response. Not the SQS consumers or outbox relays.
  # realtime has no interactive entrypoint (SQS only), so it is not here.
  warmer_targets = var.warmer_enabled ? {
    chat-http     = { function_name = module.service["chat"].function_name, alias_arn = module.service["chat"].alias_arn }
    identity-http = { function_name = module.service["identity"].function_name, alias_arn = module.service["identity"].alias_arn }
    chat-ws       = { function_name = module.chat_ws.function_name, alias_arn = module.chat_ws.alias_arn }
  } : {}
}

resource "aws_cloudwatch_event_rule" "warmer" {
  for_each = local.warmer_targets

  name                = "${each.value.function_name}-warmer"
  description         = "D-185: keeps one instance of ${each.value.function_name} warm. Temporary."
  schedule_expression = "rate(${var.warmer_rate_minutes} minutes)"
}

# The target is the `live` ALIAS, not $LATEST or the bare function ARN: real traffic (API Gateway)
# invokes the alias, and a warm instance of $LATEST is a different execution environment that
# nobody calls. The warm-up input is recognised before any I/O (platform/src/warmup.ts).
resource "aws_cloudwatch_event_target" "warmer" {
  for_each = local.warmer_targets

  rule  = aws_cloudwatch_event_rule.warmer[each.key].name
  arn   = each.value.alias_arn
  input = jsonencode({ warmup = true })
}

resource "aws_lambda_permission" "warmer" {
  for_each = local.warmer_targets

  statement_id  = "AllowWarmerRule"
  action        = "lambda:InvokeFunction"
  function_name = each.value.function_name
  qualifier     = "live"
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.warmer[each.key].arn
}
