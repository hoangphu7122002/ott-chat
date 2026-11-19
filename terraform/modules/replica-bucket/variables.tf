variable "bucket_name" {
  description = "Globally unique, and different from the source bucket's (the -dr suffix)."
  type        = string
}

variable "kind" {
  description = "Whose lifecycle to copy: \"backup\" (modules/backup) or \"media\" (modules/media)."
  type        = string

  validation {
    condition     = contains(["backup", "media"], var.kind)
    error_message = "kind must be \"backup\" or \"media\"."
  }
}

# Same numbers as modules/backup (mirrored in tools/backup/src/naming.ts).
variable "daily_retention_days" {
  type    = number
  default = 14
}

variable "weekly_retention_days" {
  type    = number
  default = 56
}

variable "backup_noncurrent_days" {
  type    = number
  default = 7
}

# Same number as modules/media.
variable "media_noncurrent_days" {
  type    = number
  default = 30
}

variable "tags" {
  type    = map(string)
  default = {}
}
