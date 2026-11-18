# The configuration layer (service-poc's pattern). These modules create nothing
# — they return the values every root would otherwise repeat as literals.
#
# The point is not tidiness. In a shared AWS account an unprefixed or
# wrong-region resource is the failure mode (AGENTS.md rule 18), and a literal
# typed into fifteen files is fifteen chances to get one wrong.
module "config_general" {
  source = "../../config/general"
}

module "config_aws" {
  source = "../../config/aws"

  environment = local.environment
}

# E06 (D-148): API Gateway throttles and the per-user rules the services read.
module "config_limits" {
  source = "../../config/limits"
}

locals {
  environment = "dev"
  name_prefix = "${module.config_general.resource_prefix}-${local.environment}"

  common_tags = {
    Project     = module.config_general.stack_name
    Environment = local.environment
    ManagedBy   = "terraform"
  }
}
