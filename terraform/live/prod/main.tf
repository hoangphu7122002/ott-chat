module "config_general" {
  source = "../../config/general"
}

module "stack" {
  source          = "../../modules/stack"
  environment     = "prod"
  aws_account_id  = module.config_general.aws_account_id
  project_name    = module.config_general.project_name
  resource_prefix = module.config_general.resource_prefix
}
