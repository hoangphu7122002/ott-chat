variable "aws_region" {
  type        = string
  description = "AWS region for regional resources."
  default     = "ap-southeast-1"

  validation {
    condition     = var.aws_region == "ap-southeast-1"
    error_message = "ott-chat uses ap-southeast-1 in this AWS account."
  }
}

variable "aws_account_id" {
  type        = string
  description = "Only this AWS account may be used."
  default     = "810412312423"

  validation {
    condition     = var.aws_account_id == "810412312423"
    error_message = "ott-chat may target only AWS account 810412312423."
  }
}

variable "environment" {
  type        = string
  description = "Environment suffix for every resource."
  default     = "dev"

  validation {
    condition     = contains(["dev", "prod"], var.environment)
    error_message = "environment must be dev or prod."
  }
}
