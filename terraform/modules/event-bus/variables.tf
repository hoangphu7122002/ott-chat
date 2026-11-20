variable "name" {
  description = "Prefix for every resource this module creates, e.g. \"ott-events-dev\"."
  type        = string
}

variable "consumers" {
  description = <<-EOT
    One entry per consumer service — e.g. "notification", "analytics",
    "moderation" (docs/plan/release-5-events.md). Each gets its own SQS queue,
    its own DLQ, and its own IAM role scoped to that queue alone (D-43 layer
    6) — three consumers sharing one role is exactly what that layer exists
    to stop. Each also gets a placeholder Lambda; CI ships the real code
    (D-70), same as `modules/service`.
  EOT
  type = map(object({
    # Handed to the consumer's Lambda as-is — e.g. the Supabase connection
    # string, same shape as `modules/service`'s `environment`.
    environment = optional(map(string), {})

    # A consumer occasionally needs something no other one does. Scoped to
    # that consumer's own role only — never a policy shared across consumers,
    # which is the mistake D-43 layer 6 exists to prevent.
    extra_policy_json = optional(string)

    # An SNS subscription filter policy (JSON) on the `type` message attribute, or null for
    # "every event". Exists so a consumer that has no use for the most frequent event on the bus
    # (`PresenceChanged`, FR-3.10, D-181) is not invoked for it at all.
    filter_policy = optional(string)

    memory_size                = optional(number)
    timeout                    = optional(number)
    log_retention_days         = optional(number)
    batch_size                 = optional(number)
    visibility_timeout_seconds = optional(number)
  }))

  validation {
    condition     = length(var.consumers) > 0
    error_message = "an event bus with no consumers has nothing to fan out to."
  }
}

variable "max_receive_count" {
  description = "Deliveries before a message moves to its consumer's DLQ (NFR-15)."
  type        = number
  # 5, AWS's floor for a Lambda consumer: a receive the function was throttled
  # on still counts, so at 3 a few minutes of throttling, a deploy or a slow
  # database could park good events in the DLQ (audit 2026-11, A3). Each retry
  # waits one visibility timeout, so 5 gives a transient fault ~4-5 minutes.
  # Keep in step with LAST_DELIVERY_ATTEMPT in
  # services/identity/contract/events/account-deletion-step-reported.ts — a test
  # fails when they differ.
  default = 5
}

variable "dlq_message_retention_seconds" {
  description = "14 days, the SQS maximum — a poisoned message waits for a human to look rather than expiring unseen."
  type        = number
  default     = 1209600
}

variable "dlq_alarm_threshold" {
  description = "Any message visible in a DLQ means a consumer gave up on it three times (NFR-15) — alarm on the first one, not a backlog."
  type        = number
  default     = 0
}

variable "dlq_alarm_actions" {
  description = <<-EOT
    SNS topic ARNs (or other CloudWatch alarm targets) notified when a DLQ's
    depth alarm changes state. A message in a DLQ has used every retry and is
    deleted after its retention unless a human redrives it, so this is the
    alarm that pages. The alarm is created either way — "an alarm nobody set
    is a DLQ nobody reads".
  EOT
  type        = list(string)
  default     = []
}

variable "alarm_actions" {
  description = <<-EOT
    SNS topic ARNs notified when a consumer's Errors alarm changes state.
    Empty by default: one failed invocation is retried by SQS and pages nobody;
    deploy-service.sh reads these alarms for its rollback watch, and a record
    that exhausts its retries reaches the DLQ, whose alarm does page.
  EOT
  type        = list(string)
  default     = []
}

variable "memory_size" {
  description = "Default Lambda memory, MB — overridable per consumer."
  type        = number
  default     = 128
}

variable "timeout" {
  description = "Default Lambda timeout, seconds — overridable per consumer."
  type        = number
  default     = 10
}

variable "batch_size" {
  description = "Default SQS batch size — overridable per consumer."
  type        = number
  default     = 10
}

variable "log_retention_days" {
  description = "Default CloudWatch log retention — overridable per consumer."
  type        = number
  default     = 7
}

variable "tags" {
  description = "Extra tags merged onto every resource this module creates."
  type        = map(string)
  default     = {}
}
