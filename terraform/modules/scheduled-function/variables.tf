variable "name" {
  description = "Function name, e.g. ott-identity-outbox-dev. scripts/deploy-service.sh <svc> <env> <entrypoint> derives the same name."
  type        = string
}

variable "description" {
  description = "What the schedule does, for the rule and the alarm."
  type        = string
}

variable "schedule_expression" {
  description = "EventBridge schedule, e.g. rate(1 minute)."
  type        = string
}

variable "environment" {
  description = "Lambda environment variables."
  type        = map(string)
  default     = {}
  sensitive   = true
}

variable "policy_json" {
  description = "What the function may do beyond writing its own logs."
  type        = string
}

variable "memory_size" {
  type    = number
  default = 256
}

variable "timeout" {
  type    = number
  default = 60
}

variable "log_retention_days" {
  type    = number
  default = 14
}

variable "tags" {
  type    = map(string)
  default = {}
}

variable "alarm_actions" {
  description = "SNS topic ARNs notified when the Errors alarm (three failing 5-minute periods in a row) changes state. Empty: pages nobody."
  type        = list(string)
  default     = []
}
