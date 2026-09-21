variable "name" {
  description = "Short service/function name, e.g. \"identity\" or \"hello-dev\". Prefixed ott- for every resource (rule 18)."
  type        = string
}

variable "http_api_id" {
  description = "id of the shared HTTP API (infra/modules/http-api) this service routes off"
  type        = string
}

variable "http_api_execution_arn" {
  description = "execution ARN of the shared HTTP API, to scope this function's invoke permission"
  type        = string
}

variable "route_key" {
  description = "HTTP API route key for this service, e.g. \"ANY /api/v1/hello\""
  type        = string
}

variable "environment" {
  description = "Environment variables for the function (e.g. the shared origin-secret header, DB connection string)"
  type        = map(string)
  default     = {}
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
