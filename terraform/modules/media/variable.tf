variable "name" {
  description = "Prefix for this module's own resources (OAC, key group, public key), e.g. \"ott-media-dev\""
  type        = string

  validation {
    condition     = can(regex("^ott-", var.name))
    error_message = "name must start with \"ott-\" (AGENTS.md rule 18)."
  }
}

variable "bucket_name" {
  description = "Globally-unique S3 bucket name for uploaded media (must start with ott-). Never public (NFR-8)."
  type        = string

  validation {
    condition     = can(regex("^ott-", var.bucket_name))
    error_message = "bucket_name must start with \"ott-\" (AGENTS.md rule 18)."
  }
}

variable "signing_public_key_pem" {
  description = <<-EOT
    PEM-encoded RSA public key for CloudFront signed URLs (D-50, D-117).

    Not generated here. A human generates the RSA key pair out of band and
    writes both halves to SSM with terraform/put-secrets.sh (AGENTS rule 4);
    the stack reads this half back from SSM with
    data "aws_ssm_parameter", the same as every other secret in this project,
    and passes it straight through. The private half never reaches this
    module — CloudFront's key group only ever needs the public key.
  EOT
  type        = string
}

variable "tags" {
  description = "Extra tags merged onto every resource this module creates"
  type        = map(string)
  default     = {}
}
