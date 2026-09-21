variable "aws_region" {
  description = "AWS region ott-chat dev resources live in"
  type        = string
  default     = "ap-southeast-1"
}

variable "aws_account_id" {
  description = "AWS account id (AGENTS.md rule 18 — shared account, ott- prefix)"
  type        = string
  default     = "810412312423"
}
