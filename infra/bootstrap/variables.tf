variable "aws_region" {
  description = "AWS region ott-chat resources live in"
  type        = string
  default     = "ap-southeast-1"
}

variable "aws_account_id" {
  description = "AWS account id ott-chat resources live in (AGENTS.md rule 18 — shared account, ott- prefix)"
  type        = string
  default     = "810412312423"
}

variable "github_repository" {
  description = "GitHub repo (owner/name) allowed to assume the CI role via OIDC"
  type        = string
  default     = "hoangphu7122002/ott-chat"

  validation {
    condition     = can(regex("^[^/]+/[^/]+$", var.github_repository))
    error_message = "github_repository must be in \"owner/name\" form."
  }
}
