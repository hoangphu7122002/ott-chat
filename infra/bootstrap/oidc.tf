# CI identity (D-78): GitHub Actions authenticates with OIDC, never a long-lived
# access key. The trust policy is scoped to exactly this repository — an OIDC
# provider admitting any `repo:*` subject is the failure mode this ticket exists
# to avoid.

data "tls_certificate" "github" {
  url = "https://token.actions.githubusercontent.com/.well-known/openid-configuration"
}

resource "aws_iam_openid_connect_provider" "github" {
  url = "https://token.actions.githubusercontent.com"

  client_id_list = [
    "sts.amazonaws.com",
  ]

  thumbprint_list = [data.tls_certificate.github.certificates[0].sha1_fingerprint]
}

data "aws_iam_policy_document" "github_ci_trust" {
  statement {
    sid     = "GitHubActionsOIDC"
    effect  = "Allow"
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.github.arn]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }

    # Scoped to this repository, any branch/tag/PR/environment (D-72 needs both
    # merge-to-main and tag-push to assume this role). Nothing wider.
    condition {
      test     = "StringLike"
      variable = "token.actions.githubusercontent.com:sub"
      values   = ["repo:${var.github_repository}:*"]
    }
  }
}

resource "aws_iam_role" "github_ci" {
  name               = "ott-github-ci"
  description        = "Assumed by GitHub Actions in ${var.github_repository} via OIDC. No long-lived keys (D-78)."
  assume_role_policy = data.aws_iam_policy_document.github_ci_trust.json
}

# Scope of this ticket is "state and identity" — no deploy permissions (Lambda,
# CloudFront, API Gateway, ...) belong here; those arrive with infra/modules and
# infra/live. The one permission the role needs immediately is read/write on its
# own state backend, or `terraform init`/`plan` in CI can't even run.
data "aws_iam_policy_document" "github_ci_tfstate" {
  statement {
    sid       = "ListStateBucket"
    effect    = "Allow"
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.tfstate.arn]
  }

  statement {
    sid       = "ReadWriteState"
    effect    = "Allow"
    actions   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
    resources = ["${aws_s3_bucket.tfstate.arn}/*"]
  }
}

resource "aws_iam_role_policy" "github_ci_tfstate" {
  name   = "ott-github-ci-tfstate"
  role   = aws_iam_role.github_ci.id
  policy = data.aws_iam_policy_document.github_ci_tfstate.json
}
