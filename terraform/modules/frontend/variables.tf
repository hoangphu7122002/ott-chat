variable "name" {
  description = "Name for this distribution's own resources (OAC, etc), e.g. \"ott-chat-dev\""
  type        = string

  validation {
    condition     = can(regex("^ott-", var.name))
    error_message = "name must start with \"ott-\" (AGENTS.md rule 18)."
  }
}

variable "bucket_name" {
  description = "Globally-unique S3 bucket name for the web app + downloads (must start with ott-)"
  type        = string

  validation {
    condition     = can(regex("^ott-", var.bucket_name))
    error_message = "bucket_name must start with \"ott-\" (AGENTS.md rule 18)."
  }
}

variable "api_domain_name" {
  description = "Domain name (no scheme) of the shared HTTP API — infra/modules/http-api's \"domain_name\" output"
  type        = string
}

variable "origin_secret_header_name" {
  description = "Header name CloudFront attaches to every request it sends to API Gateway (D-99)"
  type        = string
}

variable "origin_secret_header_value" {
  description = "The shared secret value (from SSM via random_password) — layer 2 of defense in depth (D-43, D-99)"
  type        = string
  sensitive   = true
}

variable "price_class" {
  description = "CloudFront price class"
  type        = string
  default     = "PriceClass_100"
}

variable "tags" {
  description = "Extra tags merged onto every resource this module creates"
  type        = map(string)
  default     = {}
}
