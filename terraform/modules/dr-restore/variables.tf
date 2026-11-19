variable "name" {
  description = "Function name; scripts/deploy-restore.sh derives the same (ott-dr-restore-<env>)."
  type        = string
}

variable "account_id" {
  type = string
}

variable "region" {
  description = "Where the function and the SSM parameters are (the primary region)."
  type        = string
}

variable "replica_bucket_name" {
  description = "The Sydney replica of the backup bucket (live/dev-dr)."
  type        = string
}

variable "replica_bucket_arn" {
  type = string
}

variable "replica_region" {
  description = "The replica bucket's region."
  type        = string
}

variable "targets" {
  description = "The standby databases: name (the S3 prefix under daily/), the SSM parameter NAME holding its URL, and whose migrations build its schema."
  type = list(object({
    name   = string
    param  = string
    owners = list(string)
  }))
}

variable "ssm_parameter_names" {
  type = list(string)
}

variable "schedule_expression" {
  description = "After the backup (19:00 UTC) and its replication."
  type        = string
}

variable "memory_size" {
  type    = number
  default = 1024
}

variable "timeout" {
  type    = number
  default = 900
}

variable "log_retention_days" {
  type    = number
  default = 14
}

variable "tags" {
  type    = map(string)
  default = {}
}
