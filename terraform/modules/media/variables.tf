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

variable "distribution_arn" {
  description = <<-EOT
    ARN of the one existing CloudFront distribution (terraform/live/dev/edge.tf,
    D-98) this bucket is fronted by. The bucket policy trusts reads from this
    distribution's Origin Access Control and nothing else — not a wildcard
    principal, not any other distribution.
  EOT
  type        = string
}

variable "signing_public_key_pem" {
  description = <<-EOT
    PEM-encoded RSA public key for CloudFront signed URLs (D-50, D-117).

    Not generated here. A human generates the RSA key pair out of band and
    writes both halves to SSM with scripts/put-secrets.sh (AGENTS rule 4);
    terraform/live/dev/ssm.tf reads this half back with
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

variable "upload_origins" {
  type        = list(string)
  description = <<-EOT
    Browser origins allowed to POST an upload straight to this bucket.

    The upload is the one request in this system that goes from the page to
    storage without passing through the API (AGENTS rule 10), which makes it
    cross-origin — the page is served from the CloudFront distribution, the
    presigned POST targets `*.s3.amazonaws.com` — and therefore subject to CORS.
    Without this, the browser blocks the POST before it is sent and the only
    symptom is an upload that never starts: the presign is issued, nothing
    follows it, and no error reaches the server.

    `curl` is not subject to CORS, so every command-line test of the upload path
    passes while every real browser fails. That is how this was missed.
  EOT
}
