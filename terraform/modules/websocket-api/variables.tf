variable "name" {
  description = "Full function/table-family name, e.g. \"ott-chat-ws-dev\" (AGENTS.md rule 18 — must start with \"ott-\"). The caller builds this from config/, not this module."
  type        = string

  validation {
    condition     = can(regex("^ott-", var.name))
    error_message = "name must start with \"ott-\" (AGENTS.md rule 18)."
  }
}

variable "table_name" {
  description = "Full DynamoDB table name, e.g. \"ott-connections-dev\" (rule 18 — must start with \"ott-\"). The caller builds this from config/."
  type        = string

  validation {
    condition     = can(regex("^ott-", var.table_name))
    error_message = "table_name must start with \"ott-\" (AGENTS.md rule 18)."
  }
}

variable "stage_name" {
  description = <<-EOT
    The WebSocket API's stage name, e.g. "dev". Unlike an HTTP API, a WebSocket
    API cannot use "$default" as a stage name — AWS reserves that for HTTP
    APIs only, so every environment needs its own named stage.
  EOT
  type        = string
}

variable "throttle" {
  description = "Stage-wide throttle for the socket's routes (E06, D-148): requests per second across all connections, and burst. null = API Gateway's account defaults."
  type = object({
    rate  = number
    burst = number
  })
  default = null
}

variable "environment" {
  description = "Environment variables for the chat-ws function (e.g. the Supabase JWT secret it verifies $connect tokens with)."
  type        = map(string)
  default     = {}
}

variable "extra_policy_json" {
  description = "An additional IAM policy for the function's role, or null (FR-3.10, D-181: publishing PresenceChanged to the event bus). Same contract as modules/service."
  type        = string
  default     = null
}

variable "memory_size" {
  description = "Lambda memory, MB"
  type        = number
  default     = 128
}

variable "timeout" {
  description = "Lambda timeout, seconds"
  type        = number
  default     = 10
}

variable "log_retention_days" {
  description = "CloudWatch log group retention"
  type        = number
  default     = 7
}

variable "tags" {
  description = "Extra tags merged onto every resource this module creates"
  type        = map(string)
  default     = {}
}

variable "alarm_actions" {
  description = <<-EOT
    SNS topic ARNs notified when the Errors alarm changes state. Empty by
    default: no on-call topic exists yet (vision Stage 0.5 F7). The alarm is
    created either way, because scripts/deploy-service.sh reads its state.
  EOT
  type        = list(string)
  default     = []
}
