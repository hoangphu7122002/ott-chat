# A private S3 bucket for uploaded media (release #6, NFR-8), plus the
# CloudFront signing primitives (D-50, D-117) that let the existing
# distribution (terraform/live/dev/edge.tf, D-98) serve it through a single
# new behaviour rather than a second distribution.
#
# No `aws_cloudfront_distribution` here, on purpose: D-98's one distribution
# is the only public entry (D-43 layer 1), and CloudFront has no standalone
# "cache behaviour" resource — every behaviour lives inside the one
# `aws_cloudfront_distribution` block that already exists in
# `modules/frontend`. This module hands that block an origin, an OAC id and a
# key group id (via its outputs); the behaviour itself is wired in
# `modules/frontend` + `live/dev/edge.tf`.

resource "aws_s3_bucket" "media" {
  bucket = var.bucket_name

  tags = var.tags

  # Every upload and avatar lives here. `lifecycle` cannot read a variable, so
  # this is a literal in the module; to retire the bucket on purpose, set it to
  # false and apply first, as its own change.
  lifecycle {
    prevent_destroy = true
  }
}

# Versioning, so an overwrite or a delete is recoverable for as long as the
# rule below keeps the old version (30 days).
resource "aws_s3_bucket_versioning" "media" {
  bucket = aws_s3_bucket.media.id

  versioning_configuration {
    status = "Enabled"
  }
}

# Without this versioning only ever adds: a delete leaves the bytes behind, and
# the account-deletion consumer (D-147) would erase nothing. 30 days is the
# window to undo a mistake and the longest an erased object's bytes stay.
resource "aws_s3_bucket_lifecycle_configuration" "media" {
  bucket = aws_s3_bucket.media.id

  rule {
    id     = "expire-noncurrent-and-abort-multipart"
    status = "Enabled"

    filter {}

    noncurrent_version_expiration {
      noncurrent_days = 30
    }

    # A presigned POST that never finished leaves parts that are billed and
    # invisible to a listing.
    abort_incomplete_multipart_upload {
      days_after_initiation = 7
    }
  }

  # A delete marker left with no versions behind it is clutter that is still
  # listed; S3 removes it once nothing is under it.
  rule {
    id     = "remove-orphaned-delete-markers"
    status = "Enabled"

    filter {}

    expiration {
      expired_object_delete_marker = true
    }
  }

  # Versioning must be on before a rule that names noncurrent versions.
  depends_on = [aws_s3_bucket_versioning.media]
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

# Only CloudFront, through this OAC, from the one distribution named by
# `distribution_arn`, may read an object — never a wider principal. Writing
# (the presigned POST) and HeadObject (D-53) are both identity-based grants on
# the chat function's own role (terraform/live/dev/media.tf), not here: a
# bucket policy would have to widen to "any authenticated principal in this
# account" to cover them, which is a bigger grant than "the one function that
# needs it".
data "aws_iam_policy_document" "media_bucket" {
  statement {
    sid = "AllowCloudFrontOAC"

    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }

    # `uploads/*` only (was `/*`, release #11): every attachment key is
    # `uploads/<userId>/<uuid>` (`mediaKeyPrefix`), and naming the prefix
    # means the avatar statement below is the only other thing CloudFront may
    # read — nothing else ever put in this bucket becomes readable by accident.
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.media.arn}/uploads/*"]

    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [var.distribution_arn]
    }
  }

  # Release #11, D-122: the unsigned `/avatars/*` behaviour reads here, and
  # only here. Profile and group avatars both live under `avatars/`.
  statement {
    sid = "AllowCloudFrontOACAvatars"

    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }

    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.media.arn}/avatars/*"]

    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [var.distribution_arn]
    }
  }

  # Refuse plain HTTP: an explicit Deny is the only thing that blocks it (an
  # Allow-only policy does not). Merged into this bucket's single policy.
  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.media.arn, "${aws_s3_bucket.media.arn}/*"]

    principals {
      type        = "*"
      identifiers = ["*"]
    }

    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "media" {
  bucket = aws_s3_bucket.media.id
  policy = data.aws_iam_policy_document.media_bucket.json
}

# --- CloudFront signed URLs (D-50) — the first asymmetric secret in this
#     project (D-117). The public key and the key group are Terraform's; the
#     private key never is — see `signing_public_key_pem`'s description and
#     `live/dev/ssm.tf`. ---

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
  comment = "Trusted signer for the /media/* behaviour (live/dev/edge.tf) — an unsigned request must 403 (D-50)."
  items   = [aws_cloudfront_public_key.media_signing.id]
}

# See `upload_origins` for why this is required and how its absence presents.
# POST only: the browser uploads with a presigned POST and reads nothing back
# from this bucket — viewing goes through CloudFront (D-50), which is
# same-origin as the page and needs no CORS entry of its own.
resource "aws_s3_bucket_cors_configuration" "media" {
  bucket = aws_s3_bucket.media.id

  cors_rule {
    allowed_methods = ["POST"]
    allowed_origins = var.upload_origins
    # The presigned POST's own fields are form data, not headers, but the
    # browser still sends `content-type` on the multipart body.
    allowed_headers = ["content-type"]
    # So a client can correlate the stored object with what it sent.
    expose_headers  = ["ETag"]
    max_age_seconds = 3600
  }
}
