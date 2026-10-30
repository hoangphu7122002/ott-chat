terraform {
  required_version = ">= 1.9"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.70"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.4"
    }
    # Community provider, sponsored but not maintained by Neon — pinned exactly,
    # because an upgrade can change defaults and force a project replacement.
    neon = {
      source  = "kislerdm/neon"
      version = "= 0.18.0"
    }
  }
}

# The org API key lives in SSM (rule 4) and is read here rather than passed as a
# variable, the same way the Supabase connection details are (ssm.tf).
provider "neon" {
  api_key = data.aws_ssm_parameter.neon_api_key.value
}

provider "aws" {
  region = module.config_aws.region

  # Applied to everything this root creates, so a resource cannot be untagged by
  # forgetting — which is what makes a shared account's bill readable.
  default_tags {
    tags = local.common_tags
  }
}

# CloudFront only accepts ACM certificates from us-east-1 (domain.tf).
provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"

  default_tags {
    tags = local.common_tags
  }
}
