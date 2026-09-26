# Release #6, ticket T4 — the media bucket, the CloudFront behaviour, the key
# group (docs/plan/release-6-media.md, HANDOFF-release-6.md). **Plan only —
# the CI identity cannot apply (D-70), and neither can a Task; a human runs
# `terraform apply` by hand after reading the plan.**
#
# What this file wires together, and why it is the one place that does:
#   - `modules/media` (new) builds the bucket + the CloudFront signing
#     primitives (public key, key group) — declared once here.
#   - `modules/frontend`'s `media_origin` variable attaches a /media/*
#     behaviour to the *existing* distribution (edge.tf) — CloudFront has no
#     resource for "one more behaviour on a distribution I don't own", so
#     the bucket this module builds has to be handed to the frontend module
#     that owns the one distribution (D-98).
#   - The chat function's own IAM role (already declared in services.tf,
#     module.service["chat"]) gets one more inline policy here, scoped to
#     this bucket's `uploads/*` prefix — extending that role rather than
#     creating a second one, per this ticket.
#   - Chat's Lambda environment gets the values T2's adapter needs to presign
#     uploads and sign viewing URLs (bucket name, CloudFront domain, the
#     CloudFront key-pair id, and the private key read back in ssm.tf).
#
# `services.tf` and `edge.tf` both get a small, additive edit because of the
# two points above — outside this ticket's originally stated file list, but
# unavoidable: a CloudFront behaviour and a Lambda's environment variables
# each live inside exactly one resource block, and neither block is declared
# in a file this ticket was handed alone. Said explicitly on the ticket.

locals {
  media_bucket_name = "${module.config_general.resource_prefix}-media-${local.environment}-${module.config_aws.account_id}"
  media_module_name = "${module.config_general.resource_prefix}-media-${local.environment}"
}

module "media" {
  source = "../../modules/media"

  name        = local.media_module_name
  bucket_name = local.media_bucket_name

  # The behaviour this bucket is fronted by lives on the one distribution
  # `edge.tf` already stands up (D-98) — never a second distribution.
  distribution_arn = module.frontend.distribution_arn

  signing_public_key_pem = data.aws_ssm_parameter.media_signing_public_key.value

  tags = local.common_tags
}

# --- chat's IAM, extended rather than duplicated (D-43 layer 6: one role per
#     function) ---
#
# Two actions, both scoped to this bucket's `uploads/<userId>/` prefix only
# (D-53's layout) — never `s3:*`, never `arn:aws:s3:::*`.
data "aws_iam_policy_document" "chat_media_access" {
  statement {
    sid    = "PresignUploadUnderOwnPrefix"
    effect = "Allow"
    # T2's adapter calls createPresignedPost with these credentials; the
    # browser then PUTs directly to S3 using the fields that presign
    # produces. S3 authorises that PUT against the *signing* identity's
    # permissions, so this role needs s3:PutObject even though this role
    # never calls PutObject itself.
    actions   = ["s3:PutObject"]
    resources = ["${module.media.bucket_arn}/uploads/*"]
  }

  statement {
    sid    = "VerifyUploadedObjectExists"
    effect = "Allow"
    # D-53 — the server confirms an object exists (and only under the
    # caller's own prefix) before a message may reference its key. There is
    # no HeadObject-specific IAM action: AWS authorises the HeadObject API
    # under s3:GetObject, the same action GetObject uses (see the HeadObject
    # entry in the S3 API reference) — so this grant necessarily also
    # permits reading the object's body, not only its metadata. That is an
    # unavoidable consequence of AWS's action list, not extra scope chosen
    # here.
    actions   = ["s3:GetObject"]
    resources = ["${module.media.bucket_arn}/uploads/*"]
  }
}

resource "aws_iam_role_policy" "chat_media_access" {
  name = "ott-chat-media-${local.environment}"
  # modules/service only outputs role_arn, not the bare role name — extracted
  # here rather than adding a role_name output there, since this reference is
  # the only thing in this whole root that needs it.
  role   = regex("role/(.*)$", module.service["chat"].role_arn)[0]
  policy = data.aws_iam_policy_document.chat_media_access.json
}

locals {
  # T2's adapter reads these four as the "media" capability is present
  # (entrypoints/http/lambda.ts's gated block, modelled on the existing
  # EVENTS_TOPIC_ARN one). Absent entirely until this is applied — which is
  # exactly what lets T2 merge before a human runs `terraform apply` here
  # (HANDOFF-release-6.md).
  #
  # MEDIA_CF_PRIVATE_KEY_PEM is the SSM value, passed through unchanged: this
  # root does not decide how a PEM survives an environment variable (T2 owns
  # that decision and the comment explaining it, per ticket #44) — it only
  # gets the value from SSM to the function that needs it, the same as every
  # other secret in this file.
  media_lambda_environment = {
    MEDIA_BUCKET_NAME        = module.media.bucket_name
    MEDIA_CLOUDFRONT_DOMAIN  = module.frontend.distribution_domain_name
    MEDIA_CF_KEY_PAIR_ID     = module.media.public_key_id
    MEDIA_CF_PRIVATE_KEY_PEM = data.aws_ssm_parameter.media_signing_private_key.value
  }
}
