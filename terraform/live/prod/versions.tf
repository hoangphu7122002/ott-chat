terraform {
  required_version = ">= 1.10"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.60"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.4"
    }
  }

  backend "s3" {
    bucket       = "ott-tfstate-810412312423"
    key          = "prod/terraform.tfstate"
    region       = "ap-southeast-1"
    encrypt      = true
    use_lockfile = true
  }
}

provider "aws" {
  region              = module.config_general.aws_region
  allowed_account_ids = [module.config_general.aws_account_id]

  default_tags {
    tags = {
      Project     = module.config_general.project_name
      Environment = "prod"
      ManagedBy   = "terraform"
    }
  }
}
