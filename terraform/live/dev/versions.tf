terraform {
  required_version = ">= 1.9"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.60"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.4"
    }
  }
}

provider "aws" {
  region = module.config_aws.region

  # Applied to everything this root creates, so a resource cannot be untagged by
  # forgetting — which is what makes a shared account's bill readable.
  default_tags {
    tags = local.common_tags
  }
}
