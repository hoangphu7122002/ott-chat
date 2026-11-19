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
  description = "CloudFront price class. 200 adds Asia (Singapore, Hong Kong, Japan, India, ...) to the US and Europe of 100; the users are in Vietnam."
  type        = string
  default     = "PriceClass_200"
}

variable "tags" {
  description = "Extra tags merged onto every resource this module creates"
  type        = map(string)
  default     = {}
}

variable "media_origin" {
  description = <<-EOT
    Release #6 (D-50, D-117) — the media bucket's origin + the /media/*
    behaviour, or null.

    Optional, and defaulted to null, for the same reason `modules/media`
    exists as its own module rather than resources inlined here: CloudFront
    has no standalone "cache behaviour" resource — every behaviour lives
    inside this one `aws_cloudfront_distribution` block, so a bucket built by
    a different module can only be attached by handing this module its
    origin, its OAC id and its key group id. null keeps this module usable
    on its own (e.g. a future second environment that has not stood up media
    yet) without every caller having to know about a release-#6 concept.
  EOT
  type = object({
    bucket_regional_domain_name = string
    origin_access_control_id    = string
    key_group_id                = string
  })
  default = null
}

variable "aliases" {
  type        = list(string)
  default     = []
  description = "Custom hostnames for the distribution (needs acm_certificate_arn). Empty = D-98, cloudfront.net only."
}

variable "acm_certificate_arn" {
  type        = string
  default     = ""
  description = "us-east-1 ACM certificate covering every alias."
}

variable "content_security_policy_report_only" {
  type        = string
  default     = ""
  description = "Value of a Content-Security-Policy-Report-Only response header. Empty = no CSP header. Report-only on purpose: it logs violations to the browser console and blocks nothing."
}

variable "permissions_policy" {
  type        = string
  default     = "camera=(self), microphone=(self), geolocation=()"
  description = "Permissions-Policy response header. The app does 1-1 calls (getUserMedia audio and video), so camera and microphone stay on for the app's own origin; it never uses geolocation, screen share or notifications."
}
