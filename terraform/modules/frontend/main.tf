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
  default_cache_behavior {
    target_origin_id       = "s3-web"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    cache_policy_id        = data.aws_cloudfront_cache_policy.caching_optimized.id
  }

  # behaviour 2: /downloads/* -> S3 (installers)
  ordered_cache_behavior {
    path_pattern           = "/downloads/*"
    target_origin_id       = "s3-web"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    cache_policy_id        = data.aws_cloudfront_cache_policy.caching_optimized.id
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

      trusted_key_groups = [ordered_cache_behavior.value.key_group_id]
    }
  }

  # A single-page app has one real file. `/c/<id>` is a route the router
  # invents *after* `index.html` has loaded, so S3 is asked for an object of
  # that name, does not have it, and — because the bucket is private behind OAC
  # — answers 403 rather than 404. Either way the viewer gets an XML error page
  # instead of the app.
  #
  # In-app navigation never hits this, which is why it went unnoticed through
  # release #6: only a typed URL, a bookmark or a refresh mid-route does. Both
  # codes are mapped, not just 404, because which one S3 returns depends on the
  # bucket policy rather than on anything the app controls.
  #
  # `response_code = 200` is deliberate: returning 404 with the app's HTML
  # would render correctly and still tell crawlers the page does not exist.
  # `/uploads/*` is a separate behaviour and a real 403 there (an expired or
  # forged signature) must stay a 403 — these responses are distribution-wide,
  # so that is worth knowing: a genuinely missing asset now also answers 200
  # with HTML, which is the accepted cost of the pattern.
  dynamic "custom_error_response" {
    for_each = toset([403, 404])

    content {
      error_code            = custom_error_response.value
      response_code         = 200
      response_page_path    = "/index.html"
      error_caching_min_ttl = 0
    }
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  # No custom domain (D-98) — the default CloudFront certificate is already
  # valid TLS for *.cloudfront.net, so there is nothing to provision.
  viewer_certificate {
    cloudfront_default_certificate = true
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
}

resource "aws_s3_bucket_policy" "web" {
  bucket = aws_s3_bucket.web.id
  policy = data.aws_iam_policy_document.web_bucket.json
}
