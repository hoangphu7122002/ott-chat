output "tfstate_bucket" {
  description = "Name of the Terraform state bucket every ott-chat root uses"
  value       = aws_s3_bucket.tfstate.bucket
}

output "github_oidc_provider_arn" {
  description = "ARN of the GitHub Actions OIDC provider"
  value       = aws_iam_openid_connect_provider.github.arn
}

output "github_ci_role_arn" {
  description = "ARN of the role GitHub Actions assumes in CI"
  value       = aws_iam_role.github_ci.arn
}
