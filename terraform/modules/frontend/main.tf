# S3 (private, OAC only) + one CloudFront distribution with exactly three
# behaviours (D-98): /* -> S3, /downloads/* -> S3, /api/v1/* -> API Gateway.
# No custom domain (D-98) — the CloudFront default *.cloudfront.net URL and
# certificate are the address; nothing to provision for TLS.

resource "aws_s3_bucket" "web" {
  bucket = var.bucket_name

  tags = var.tags
}

resource "aws_s3_bucket_public_access_block" "web" {
  bucket = aws_s3_bucket.web.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "web" {
  bucket = aws_s3_bucket.web.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_cloudfront_origin_access_control" "web" {
  name                              = "${var.name}-oac"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# AWS managed cache/origin-request policies — no reason to hand-roll these.
data "aws_cloudfront_cache_policy" "caching_optimized" {
  name = "Managed-CachingOptimized"
}

data "aws_cloudfront_cache_policy" "caching_disabled" {
  name = "Managed-CachingDisabled"
}

data "aws_cloudfront_origin_request_policy" "all_viewer_except_host" {
  name = "Managed-AllViewerExceptHostHeader"
}

# A single-page app has one real file. `/c/<id>` is a route the router invents
# *after* `index.html` has loaded, so without this S3 is asked for an object of
# that name, does not have it and (private bucket behind OAC) answers 403: a
# typed URL, a bookmark or a refresh mid-route got an XML error page.
#
# This was a distribution-wide `custom_error_response` mapping 403/404 to
# `/index.html` with 200. Those apply to *every* behaviour, `/api/v1/*`
# included, so every API 403 and 404 reached the client as 200 + HTML:
# a tier-1 moderation refusal, "not a member" and "no such conversation" all
# looked like success. Nothing local could show it, because the dev server has
# no CloudFront in front of it; the deployed moderation smoke test did.
#
# So the rewrite happens on the way in, and only on the default (web bucket)
# behaviour: a path whose last segment has no dot is a route, and is served
# `index.html`. Assets keep their real status, and the API is never touched.
resource "aws_cloudfront_function" "spa_routes" {
  name    = "${var.name}-spa-routes"
  runtime = "cloudfront-js-2.0"
  comment = "serve index.html for client-side routes on the web bucket"
  publish = true
  code    = <<-JS
    function handler(event) {
      var request = event.request;
      var last = request.uri.split('/').pop();
      if (last.indexOf('.') === -1) {
        request.uri = '/index.html';
      }
      return request;
    }
  JS
}

# Release #11, D-122. The /avatars/* behaviour is unsigned, and the bucket
# policy lets this distribution read `uploads/*` too (for the signed /uploads/*
# behaviour). So a path that only *starts* with /avatars/ but climbs out of it
# (`/avatars/../uploads/<key>`, raw or percent-encoded) must never reach S3
# through the unsigned behaviour. Only one shape is allowed through:
# `/avatars/(users|conversations)/<id>/<file>`, with no dot segments.
resource "aws_cloudfront_function" "avatar_paths" {
  count   = var.media_origin == null ? 0 : 1
  name    = "${var.name}-avatar-paths"
  runtime = "cloudfront-js-2.0"
  comment = "refuse avatar paths that are not avatars/<kind>/<id>/<file>"
  publish = true
  code    = <<-JS
    function handler(event) {
      var uri = event.request.uri;
      if (/^\/avatars\/(users|conversations)\/[0-9a-fA-F-]{1,64}\/[0-9a-f-]{36}\.(webp|jpg|png)$/.test(uri)) {
        return event.request;
      }
      return { statusCode: 404, statusDescription: 'Not Found' };
    }
  JS
}

# Security headers on every response this distribution serves (the SPA, the
# installers, the API and the two media behaviours). One policy, attached to
# the default behaviour and to each ordered one, so no path is left out.
#
# - HSTS starts at one day, no includeSubDomains, no preload: both are hard to
#   take back. Raise max-age in steps (1 week, 1 month, 1 year) once nothing
#   has broken.
# - No Cross-Origin-Opener-Policy: `same-origin` severs window.opener, which is
#   what a Google sign-in popup uses to hand its result back.
# - CSP is Report-Only: see var.content_security_policy_report_only.
resource "aws_cloudfront_response_headers_policy" "security" {
  name    = "${var.name}-security-headers"
  comment = "HSTS 1 day, nosniff, frame SAMEORIGIN, referrer, permissions, CSP report-only"

  security_headers_config {
    strict_transport_security {
      access_control_max_age_sec = 86400
      include_subdomains         = false
      preload                    = false
      override                   = true
    }

    content_type_options {
      override = true
    }

    frame_options {
      frame_option = "SAMEORIGIN"
      override     = true
    }

    referrer_policy {
      referrer_policy = "strict-origin-when-cross-origin"
      override        = true
    }
  }

  custom_headers_config {
    items {
      header   = "Permissions-Policy"
      value    = var.permissions_policy
      override = true
    }

    dynamic "items" {
      for_each = var.content_security_policy_report_only == "" ? [] : [var.content_security_policy_report_only]

      content {
        header   = "Content-Security-Policy-Report-Only"
        value    = items.value
        override = true
      }
    }
  }
}

resource "aws_cloudfront_distribution" "this" {
  enabled             = true
  is_ipv6_enabled     = true
  default_root_object = "index.html"
  price_class         = var.price_class
  comment             = var.name

  origin {
    domain_name              = aws_s3_bucket.web.bucket_regional_domain_name
    origin_id                = "s3-web"
    origin_access_control_id = aws_cloudfront_origin_access_control.web.id
  }

  origin {
    domain_name = var.api_domain_name
    origin_id   = "api-http"

    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "https-only"
      origin_ssl_protocols   = ["TLSv1.2"]
    }

    # D-99: the shared secret only CloudFront sends. The handler's first line
    # rejects any request arriving at API Gateway without it.
    custom_header {
      name  = var.origin_secret_header_name
      value = var.origin_secret_header_value
    }
  }

  # origin 3 (release #6, D-50): the media bucket, only when media_origin is
  # set. See var.media_origin's description for why this is optional and why
  # it lives here rather than as a fourth near-identical resource.
  dynamic "origin" {
    for_each = var.media_origin == null ? [] : [var.media_origin]

    content {
      domain_name              = origin.value.bucket_regional_domain_name
      origin_id                = "s3-media"
      origin_access_control_id = origin.value.origin_access_control_id
    }
  }

  # behaviour 1: /* -> S3 (the SPA)
  #
  # `compress = true`: JS, CSS, HTML and the manifest go out gzip or brotli.
  # Managed-CachingOptimized already keys on Accept-Encoding with both enabled,
  # so no policy change is needed — and none is made: the same policy is what
  # keeps `index.html` fresh today. Its TTLs are min 1 s / default 1 day / max
  # 1 year and the origin's Cache-Control is honoured within them, so
  # deploy-web.sh's `no-cache,must-revalidate` on index.html still means a 1 s
  # cache, exactly as before. Content-Type comes from the object's metadata
  # (set at upload), which is what CloudFront matches to decide what to compress.
  default_cache_behavior {
    target_origin_id       = "s3-web"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    cache_policy_id        = data.aws_cloudfront_cache_policy.caching_optimized.id
    compress               = true

    response_headers_policy_id = aws_cloudfront_response_headers_policy.security.id

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.spa_routes.arn
    }
  }

  # behaviour 2: /downloads/* -> S3 (installers)
  ordered_cache_behavior {
    path_pattern           = "/downloads/*"
    target_origin_id       = "s3-web"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    cache_policy_id        = data.aws_cloudfront_cache_policy.caching_optimized.id

    response_headers_policy_id = aws_cloudfront_response_headers_policy.security.id
  }

  # behaviour 3: /api/v1/* -> API Gateway HTTP API (D-99), not Function URLs
  ordered_cache_behavior {
    path_pattern             = "/api/v1/*"
    target_origin_id         = "api-http"
    viewer_protocol_policy   = "https-only"
    allowed_methods          = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods           = ["GET", "HEAD"]
    cache_policy_id          = data.aws_cloudfront_cache_policy.caching_disabled.id
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all_viewer_except_host.id

    response_headers_policy_id = aws_cloudfront_response_headers_policy.security.id
  }

  # behaviour 4 (release #6, D-50, D-117): /media/* -> the media bucket,
  # GET/HEAD only (uploads go straight from the browser to S3 via presigned
  # POST — they never go through CloudFront), signed-URL-only via a trusted
  # key group. An unsigned or expired request 403s before it reaches S3.
  #
  # Range and caching: CachingOptimized is an AWS managed policy that keys the
  # cache on nothing but the URL path (no headers, cookies or query strings) —
  # it does not, and cannot, strip or ignore the `Range` header. Honoring
  # `Range` end to end is intrinsic to CloudFront (it forwards Range to the
  # origin on a cache miss and serves partial content out of its own cache on
  # a hit) and is not something any cache policy here turns on or off. That is
  # what NFR-8 depends on: a browser seeking to minute 18 of a 20-minute video
  # sends a fresh Range request against the same signed URL, long after the
  # object first entered cache, and gets exactly those bytes back rather than
  # a fresh full download or a 403. `compress = false` because video/image/PDF
  # bytes are already compressed formats — recompressing them costs CPU for
  # nothing and this behaviour would rather stay boring than save the
  # occasional byte.
  #
  # The signed-URL query parameters (`Signature`, `Key-Pair-Id`, `Expires`)
  # are not part of this — CloudFront validates them against
  # `trusted_key_groups` as a distinct step before the cache policy's
  # forwarding rules ever apply, the same way `trusted_signers` always has.
  dynamic "ordered_cache_behavior" {
    for_each = var.media_origin == null ? [] : [var.media_origin]

    content {
      # `/uploads/*`, not `/media/*`: an object's CloudFront path IS its S3 key,
      # and every key is `uploads/<userId>/<uuid>` (`mediaKeyPrefix` in
      # `chat/contract/api/media.ts`, which D-53's prefix check, the presign
      # condition and this bucket's IAM policy all read back). CloudFront has no
      # way to strip a prefix before asking the origin, so a `/media/*` pattern
      # would have to be signed as `/media/uploads/...` and then fetch an object
      # of that name, which does not exist.
      #
      # This was `/media/*` when first applied, and the failure taught nothing:
      # a signed URL under `/uploads/` simply missed this behaviour, fell through
      # to the default one (the web bucket) and came back as S3 `AccessDenied` —
      # indistinguishable, without reading the XML, from a rejected signature.
      path_pattern           = "/uploads/*"
      target_origin_id       = "s3-media"
      viewer_protocol_policy = "https-only"
      allowed_methods        = ["GET", "HEAD"]
      cached_methods         = ["GET", "HEAD"]
      cache_policy_id        = data.aws_cloudfront_cache_policy.caching_optimized.id
      compress               = false

      # Headers only: the signed-URL requirement (trusted_key_groups) is unchanged.
      response_headers_policy_id = aws_cloudfront_response_headers_policy.security.id

      trusted_key_groups = [ordered_cache_behavior.value.key_group_id]
    }
  }

  # behaviour 5 (release #11, D-122): /avatars/* -> the same media bucket,
  # UNSIGNED. An avatar is shown to anyone who can see its owner (every list
  # row, search, a profile), so a per-viewer signature would make each row
  # uncacheable. Safe to leave unsigned because the key is a server-chosen
  # uuid and a new avatar is a new key: objects are immutable, so the cache
  # never needs invalidating.
  #
  # The path IS the key, as for /uploads/* above. The bucket policy
  # (modules/media) lets this distribution read `avatars/*` only through
  # this behaviour's pattern; `uploads/*` still needs a signature, because no
  # request for `/uploads/...` can match `/avatars/*`.
  dynamic "ordered_cache_behavior" {
    for_each = var.media_origin == null ? [] : [var.media_origin]

    content {
      path_pattern           = "/avatars/*"
      target_origin_id       = "s3-media"
      viewer_protocol_policy = "https-only"
      allowed_methods        = ["GET", "HEAD"]
      cached_methods         = ["GET", "HEAD"]
      cache_policy_id        = data.aws_cloudfront_cache_policy.caching_optimized.id
      # WebP/JPEG/PNG are already compressed.
      compress = false

      response_headers_policy_id = aws_cloudfront_response_headers_policy.security.id

      function_association {
        event_type   = "viewer-request"
        function_arn = aws_cloudfront_function.avatar_paths[0].arn
      }
    }
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  # Optional custom domain (chat.phufamily.com, family zone in Route53). With
  # no certificate this is D-98 unchanged: the default *.cloudfront.net cert.
  # The cloudfront.net name keeps answering either way.
  aliases = var.aliases

  viewer_certificate {
    cloudfront_default_certificate = var.acm_certificate_arn == ""
    acm_certificate_arn            = var.acm_certificate_arn == "" ? null : var.acm_certificate_arn
    ssl_support_method             = var.acm_certificate_arn == "" ? null : "sni-only"
    minimum_protocol_version       = var.acm_certificate_arn == "" ? "TLSv1" : "TLSv1.2_2021"
  }

  tags = var.tags
}

# Only this distribution, via OAC, may read the bucket (rule: private, OAC only).
data "aws_iam_policy_document" "web_bucket" {
  statement {
    sid = "AllowCloudFrontOAC"

    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }

    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.web.arn}/*"]

    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [aws_cloudfront_distribution.this.arn]
    }
  }

  # Refuse plain HTTP: an explicit Deny is the only thing that blocks it (an
  # Allow-only policy does not). Merged into this bucket's single policy.
  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.web.arn, "${aws_s3_bucket.web.arn}/*"]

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

resource "aws_s3_bucket_policy" "web" {
  bucket = aws_s3_bucket.web.id
  policy = data.aws_iam_policy_document.web_bucket.json
}
