variable "name" {
  description = "Full function name, e.g. \"ott-keepalive-dev\". Must start with ott-."
  type        = string

  validation {
    condition     = can(regex("^ott-", var.name))
    error_message = "name must start with \"ott-\"."
  }
}

variable "rule_name" {
  description = "EventBridge rule name. Defaults to \"<name>-daily\"."
  type        = string
  default     = null
}

variable "schedule_expression" {
  description = "EventBridge schedule. Default: once a day at 03:00 UTC."
  type        = string
  default     = "cron(0 3 * * ? *)"
}

variable "keepalive_targets" {
  description = <<-EOT
    SSM parameter names (SecureString) holding database URLs to ping once a
    day, so the Supabase free-tier project never sees 7 days of inactivity.
    One list: prod's parameter is added here, not by a second module call.
  EOT
  type        = list(string)

  validation {
    condition     = length(var.keepalive_targets) > 0
    error_message = "keepalive_targets must not be empty."
  }
}

variable "account_id" {
  description = "Used to build the SSM parameter ARNs the role is scoped to."
  type        = string
}

variable "region" {
  type = string
}

variable "memory_size" {
  type    = number
  default = 128
}

variable "timeout" {
  type    = number
  default = 30
}

variable "log_retention_days" {
  type    = number
  default = 14
}

variable "alarm_actions" {
  description = "SNS topic ARNs to notify when Errors >= 1. Empty: the alarm exists but pages nobody."
  type        = list(string)
  default     = []
}

variable "tags" {
  type    = map(string)
  default = {}
}
