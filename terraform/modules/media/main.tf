# Private upload bucket and CloudFront signing primitives. The frontend
# module owns the one distribution; modules/stack adds its media bucket policy
# after both modules exist, avoiding a circular module dependency.

resource "aws_s3_bucket" "media" {
  bucket = var.bucket_name

  tags = var.tags
}

# Never public, no exceptions (NFR-8) — all four flags, not a policy that
# merely avoids granting `*`.
resource "aws_s3_bucket_public_access_block" "media" {
  bucket = aws_s3_bucket.media.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "media" {
  bucket = aws_s3_bucket.media.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

# This bucket's own OAC (rather than reusing the frontend module's) so this
# module's bucket policy is legible on its own — it never has to reach into
# `modules/frontend` to know which OAC it means.
resource "aws_cloudfront_origin_access_control" "media" {
  name                              = "${var.name}-oac"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# The stack owns the bucket policy because it needs the distribution ARN.
# --- CloudFront signed URLs (D-50) — the first asymmetric secret in this
#     project (D-117). The public key and key group are Terraform resources;
#     the private key is read from SSM by the stack. ---

# Rotation: write a new PEM to SSM (docs/ops/media-signing-key.md) and re-apply
# with an updated `signing_public_key_pem`. Do NOT delete this resource first —
# a key group may hold several public keys at once, so leaving the old one in
# place lets URLs already handed out expire on their own schedule instead of
# 403ing the moment the new key lands.
#
# `comment` is capped at 128 characters by CloudFront's CreatePublicKey API, so
# the reasoning lives here rather than in it. A longer string fails at apply
# with `InvalidArgument: The parameter Comment is too big` — and only at apply,
# since `terraform validate` does not know the limit.
resource "aws_cloudfront_public_key" "media_signing" {
  name    = "${var.name}-signing-key"
  comment = "Release #6 media viewing URLs (D-50, D-117). Rotation: docs/ops/media-signing-key.md"
  # `trimspace` + a single "\n" because CloudFront normalises the PEM it is
  # given to end with exactly one newline, and then reports that back. Passing
  # the SSM value through unchanged (it has no trailing newline) makes every
  # subsequent `terraform plan` see `encoded_key` as changed and try to REPLACE
  # this key — which then fails 409 `PublicKeyInUse`, because it is still in
  # the key group below. A permanent apply loop from one byte.
  encoded_key = "${trimspace(var.signing_public_key_pem)}\n"
}

resource "aws_cloudfront_key_group" "media" {
  name    = "${var.name}-signers"
  comment = "Trusted signer for the /uploads/* behaviour (D-50)."
  items   = [aws_cloudfront_public_key.media_signing.id]
}

# The stack adds POST-only CORS after the CloudFront domain is known.
