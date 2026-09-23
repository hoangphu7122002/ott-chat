# The Terraform state bucket itself (rule 18 / D-76). This is the chicken-and-egg
# resource: nothing can use it as a backend until it exists, hence the two-step
# apply documented in README.md.

resource "aws_s3_bucket" "tfstate" {
  bucket = "ott-tfstate-${var.aws_account_id}"

  # This bucket holds the state for every ott-chat Terraform root, including its
  # own. Destroying it by a stray `terraform destroy` would be unrecoverable.
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_versioning" "tfstate" {
  bucket = aws_s3_bucket.tfstate.id

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_public_access_block" "tfstate" {
  bucket = aws_s3_bucket.tfstate.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "tfstate" {
  bucket = aws_s3_bucket.tfstate.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
    bucket_key_enabled = true
  }
}

# No DynamoDB lock table (rule: S3 native locking). The `use_lockfile = true`
# backend setting in backend.hcl uses conditional writes on the bucket itself —
# nothing further to provision here.
