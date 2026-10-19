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

variable "cors_allow_origins" {
  description = "Origins allowed by CORS (D-127). Empty = no cors_configuration (same-origin web only). Bearer tokens, so credentials are always off."
  type        = list(string)
  default     = []
}
