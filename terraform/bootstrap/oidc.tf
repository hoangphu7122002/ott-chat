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

locals {
  github_owner_id      = "74962711"
  github_repository_id = "1379719883"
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
    #
    # Two spellings of the same repository. GitHub's immutable subject
    # (`use_immutable_subject`, on by default for new repos and switched on here)
    # puts the numeric owner and repository ids into `sub`, so a renamed or
    # re-created repo can't inherit this trust. Keep the name form too: it is what
    # a repo without the setting sends, and removing it is a separate decision.
    # The ids are stable: `gh api repos/<owner>/<repo> -q .id` and
    # `gh api users/<owner> -q .id`.
    condition {
      test     = "StringLike"
      variable = "token.actions.githubusercontent.com:sub"
      values = [
        "repo:${module.config_github.full_name}:*",
        "repo:${module.config_github.organization}@${local.github_owner_id}/${module.config_github.repository}@${local.github_repository_id}:*",
      ]
    }
  }
}

resource "aws_iam_role" "github_ci" {
  name               = "ott-github-ci"
  description        = "Assumed by GitHub Actions in ${module.config_github.full_name} via OIDC. No long-lived keys (D-78)."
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

# ─── what CI may do beyond touching state ───────────────────────────────────
#
# Deliberately narrow, and deliberately **not** enough to run `terraform apply`.
#
# CI ships *code*: a new Lambda zip, a new web bundle, a cache invalidation.
# Creating or destroying infrastructure stays a human action with an admin
# identity, because the blast radius of a bad apply is the whole environment and
# the blast radius of a bad code deploy is one alias, rolled back in one call.
#
# That split is D-70 ("Terraform manages infrastructure only; CI deploys
# function code") expressed as permissions rather than as a convention — a
# convention is a thing people follow until a Friday.
data "aws_iam_policy_document" "github_ci_deploy" {
  statement {
    sid    = "ShipFunctionCode"
    effect = "Allow"
    actions = [
      "lambda:GetFunction",
      "lambda:GetFunctionConfiguration",
      "lambda:UpdateFunctionCode",
      "lambda:PublishVersion",
      "lambda:UpdateAlias",
      "lambda:GetAlias",
    ]
    # Only this project's functions. The account is shared (rule 18), and a
    # wildcard here would let a compromised workflow rewrite momos-servant.
    resources = ["arn:aws:lambda:*:${var.aws_account_id}:function:ott-*"]
  }

  statement {
    sid       = "PublishWebBundle"
    effect    = "Allow"
    actions   = ["s3:ListBucket"]
    # The admin app (D-125) has its own bucket, ott-chat-admin-<env>-<account>.
    resources = ["arn:aws:s3:::ott-chat-web-*", "arn:aws:s3:::ott-chat-admin-*"]
  }

  statement {
    sid       = "PublishWebObjects"
    effect    = "Allow"
    actions   = ["s3:PutObject", "s3:DeleteObject", "s3:GetObject"]
    resources = ["arn:aws:s3:::ott-chat-web-*/*", "arn:aws:s3:::ott-chat-admin-*/*"]
  }

  statement {
    sid    = "InvalidateCache"
    effect = "Allow"
    # CloudFront is global and its ARNs are not regional; scoping to a
    # distribution id would mean bootstrap knowing about live/, which is the
    # wrong direction for a dependency.
    actions   = ["cloudfront:CreateInvalidation", "cloudfront:GetInvalidation"]
    resources = ["*"]
  }

  statement {
    sid    = "ReadOwnConfiguration"
    effect = "Allow"
    # Read-only, and only this project's tree: a deploy needs to know where to
    # send things, never how to change them (rule 4).
    actions   = ["ssm:GetParameter", "ssm:GetParameters", "ssm:GetParametersByPath"]
    resources = ["arn:aws:ssm:*:${var.aws_account_id}:parameter/ott-chat/*"]
  }
}

resource "aws_iam_role_policy" "github_ci_deploy" {
  name   = "ott-github-ci-deploy"
  role   = aws_iam_role.github_ci.id
  policy = data.aws_iam_policy_document.github_ci_deploy.json
}
