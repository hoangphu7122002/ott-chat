# The shared secret header (D-99): random_password -> SSM -> both a CloudFront
# origin custom header and a Lambda environment variable, so a request arriving
# at API Gateway without it can be rejected on the handler's first line.
#
# Rotating it means changing both places at once — a mismatch is a 403 on the
# whole API, by design (D-99).

resource "random_password" "origin_verify" {
  length  = 32
  special = false
}

# Secrets only in SSM (rule 4) — this is the source of truth; the CloudFront
# header and every service's environment variable below read the same value
# out of `random_password.origin_verify`, never out of a committed file.
resource "aws_ssm_parameter" "origin_verify" {
  name  = "/ott-chat/dev/origin-verify-header"
  type  = "SecureString"
  value = random_password.origin_verify.result
}

locals {
  origin_verify_header_name = "X-Ott-Origin-Verify"
}
