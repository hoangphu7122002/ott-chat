module "config_general" {
  source = "../../config/general"
}

module "config_aws" {
  source = "../../config/aws"

  environment = local.environment
}

locals {
  environment = "dev"

  common_tags = {
    Project     = module.config_general.stack_name
    Environment = local.environment
    ManagedBy   = "terraform"
    Role        = "dr-pilot-light"
  }
}
