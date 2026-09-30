variable "environment" {
  type = string

  validation {
    condition     = contains(["dev", "prod"], var.environment)
    error_message = "environment must be dev or prod."
  }
}

variable "aws_account_id" {
  type = string
}

variable "project_name" {
  type = string
}

variable "resource_prefix" {
  type = string

  validation {
    condition     = var.resource_prefix == "ott"
    error_message = "ott-chat resources must use the ott prefix."
  }
}
