# chat.phufamily.com → this stack's CloudFront distribution.
#
# phufamily.com is the owner's family domain (registrar iNET, nameservers
# delegated to a Route53 zone managed by banhloc-be-anh/terraform/live/domain).
# Other family sites live beside it (beanh., phuphong.); this root only adds the
# `chat` records. The cloudfront.net name (D-98) keeps working, so nothing that
# already points at it breaks.

locals {
  chat_host = "chat.phufamily.com"
}

data "aws_route53_zone" "family" {
  name = "phufamily.com"
}

resource "aws_acm_certificate" "chat" {
  provider          = aws.us_east_1
  domain_name       = local.chat_host
  validation_method = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_route53_record" "chat_cert_validation" {
  for_each = { for o in aws_acm_certificate.chat.domain_validation_options : o.domain_name => o }

  zone_id         = data.aws_route53_zone.family.zone_id
  name            = each.value.resource_record_name
  type            = each.value.resource_record_type
  records         = [each.value.resource_record_value]
  ttl             = 300
  allow_overwrite = true
}

resource "aws_acm_certificate_validation" "chat" {
  provider                = aws.us_east_1
  certificate_arn         = aws_acm_certificate.chat.arn
  validation_record_fqdns = [for r in aws_route53_record.chat_cert_validation : r.fqdn]
}

resource "aws_route53_record" "chat" {
  for_each = toset(["A", "AAAA"])

  zone_id = data.aws_route53_zone.family.zone_id
  name    = local.chat_host
  type    = each.value

  alias {
    name                   = module.frontend.distribution_domain_name
    zone_id                = module.frontend.hosted_zone_id
    evaluate_target_health = false
  }
}

output "chat_url" {
  value = "https://${local.chat_host}"
}

# Release #13 (D-125): the admin app on admin.chat.phufamily.com, the same
# pattern as chat above (a us-east-1 certificate for CloudFront, DNS
# validation, then alias records).
locals {
  admin_host = "admin.chat.phufamily.com"
}

resource "aws_acm_certificate" "admin" {
  provider          = aws.us_east_1
  domain_name       = local.admin_host
  validation_method = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_route53_record" "admin_cert_validation" {
  for_each = { for o in aws_acm_certificate.admin.domain_validation_options : o.domain_name => o }

  zone_id         = data.aws_route53_zone.family.zone_id
  name            = each.value.resource_record_name
  type            = each.value.resource_record_type
  records         = [each.value.resource_record_value]
  ttl             = 300
  allow_overwrite = true
}

resource "aws_acm_certificate_validation" "admin" {
  provider                = aws.us_east_1
  certificate_arn         = aws_acm_certificate.admin.arn
  validation_record_fqdns = [for r in aws_route53_record.admin_cert_validation : r.fqdn]
}

resource "aws_route53_record" "admin" {
  for_each = toset(["A", "AAAA"])

  zone_id = data.aws_route53_zone.family.zone_id
  name    = local.admin_host
  type    = each.value

  alias {
    name                   = module.admin_frontend.distribution_domain_name
    zone_id                = module.admin_frontend.hosted_zone_id
    evaluate_target_health = false
  }
}

output "admin_url" {
  value = "https://${local.admin_host}"
}
