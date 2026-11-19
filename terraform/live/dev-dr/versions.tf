terraform {
  required_version = ">= 1.9"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.60"
    }
  }
}

provider "aws" {
  region = module.config_aws.dr_region

  default_tags {
    tags = local.common_tags
  }
}
