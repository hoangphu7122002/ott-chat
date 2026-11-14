variable "name" {
  description = "Short service/function name, e.g. \"identity\" or \"chat\". Prefixed ott- for every resource (rule 18)."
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

variable "route_keys" {
  description = <<-EOT
    The HTTP API route keys this service answers, e.g.
    ["ANY /api/v1/contacts", "ANY /api/v1/contacts/{proxy+}"].

    Keyed on the service's top-level nouns, not on its individual routes. A
    service's route table lives in its own `routes.ts` and is the one definition
    of what it serves; repeating each route here would be a second one, free to
    drift, and nothing would notice until a request 404'd in production.

    So adding a route under a noun this service already owns needs no change
    here — and adding a new top-level noun does, which is a boundary change and
    worth being visible.
  EOT
  type        = set(string)

  validation {
    condition     = length(var.route_keys) > 0
    error_message = "a service with no route keys is unreachable."
  }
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
  description = <<-EOT
    Lambda timeout, seconds.

    10 is right for a request/response handler: everything it does is one or two
    round trips, and a handler still running after ten seconds is stuck rather
    than slow. Raising it globally would hide that.

    Two things coming will need their own, passed per service rather than by
    moving this default: media processing in #6 (a 25 MB mp4 poster frame is
    minutes, not seconds) and any analytics rollup in #8 that scans rather than
    queries a day. Both are far below Lambda's 15-minute ceiling; neither fits
    in ten seconds.
  EOT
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

variable "extra_policy_json" {
  description = <<-EOT
    An additional IAM policy for this function's role, or null.

    Exists because a function occasionally needs something no other one does —
    chat has to reach DynamoDB and post to WebSocket connections, and the two
    other services must not. Passing the policy in keeps "one role per function,
    scoped to what it uses" (D-43, layer 6) true without this module growing a
    flag per AWS service.
  EOT
  type        = string
  default     = null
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
