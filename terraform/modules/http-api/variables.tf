variable "name" {
  description = "Name of the HTTP API (AGENTS.md rule 18 — must start with ott-)"
  type        = string

  validation {
    condition     = can(regex("^ott-", var.name))
    error_message = "name must start with \"ott-\" (AGENTS.md rule 18)."
  }
}

variable "tags" {
  description = "Extra tags merged onto every resource this module creates"
  type        = map(string)
  default     = {}
}

variable "access_log_retention_days" {
  description = "How long the stage's access logs are kept. 7: they answer \"what happened to that request this week\", and storage is billed per GB-month."
  type        = number
  default     = 7
}

variable "cors_allow_origins" {
  description = "Origins allowed by CORS (D-127). Empty = no cors_configuration (same-origin web only). Bearer tokens, so credentials are always off."
  type        = list(string)
  default     = []
}

variable "default_throttle" {
  description = "Stage-wide throttle for every route without its own entry: requests per second (all callers together) and burst. From config/limits."
  type = object({
    rate  = number
    burst = number
  })

  validation {
    condition     = var.default_throttle.rate > 0 && var.default_throttle.burst >= var.default_throttle.rate
    error_message = "default_throttle needs rate > 0 and burst >= rate."
  }
}

variable "route_throttles" {
  description = "Tighter throttle per exact route key, e.g. \"POST /api/v1/conversations/{id}/messages\". Each key must be a route some service declares (routed_keys)."
  type = map(object({
    rate  = number
    burst = number
  }))
  default = {}

  validation {
    condition     = alltrue([for t in values(var.route_throttles) : t.rate > 0 && t.burst >= t.rate])
    error_message = "every route throttle needs rate > 0 and burst >= rate."
  }
}

variable "routed_keys" {
  description = "Every route key the services attached to this API. The stage refuses a throttle for a key not in here. Passing the services' own outputs also makes the stage wait for the routes to exist."
  type        = set(string)
  default     = []
}
