variable "name" {
  description = "Name prefix for every resource (AGENTS.md rule 18 - must start with ott-), e.g. \"ott-api-dev\"."
  type        = string

  validation {
    condition     = can(regex("^ott-", var.name))
    error_message = "name must start with \"ott-\" (AGENTS.md rule 18)."
  }
}

variable "tags" {
  description = "Extra tags merged onto every resource this module creates"
  type        = map(string)
  default     = {}
}

# ---- cost switches --------------------------------------------------------

variable "desired_count" {
  description = "Tasks to run. 0 = nothing runs and nothing bills (no task, no public IPv4). The experiment turns it to 1 to measure."
  type        = number
  default     = 0

  validation {
    condition     = var.desired_count >= 0 && var.desired_count <= 2
    error_message = "desired_count is 0 (idle) to 2: this is an experiment, not a fleet."
  }
}

variable "use_spot" {
  description = "Run the task on FARGATE_SPOT (up to 70% cheaper; a 2-minute notice, then SIGTERM). The experiment's choice; a production service would keep one FARGATE task."
  type        = bool
  default     = true
}

variable "cpu" {
  description = "Task CPU units. 256 = 0.25 vCPU, the smallest Fargate size."
  type        = number
  default     = 256
}

variable "memory" {
  description = "Task memory in MB. 512 is the smallest size that goes with 256 CPU."
  type        = number
  default     = 512
}

variable "log_retention_days" {
  description = "awslogs retention. 7: logs are billed per GB ingested and stored, and the experiment's are small."
  type        = number
  default     = 7
}

variable "ecr_keep_images" {
  description = "ECR lifecycle: keep this many images, expire the rest (storage is $0.10/GB-month)."
  type        = number
  default     = 10
}

# ---- network --------------------------------------------------------------

variable "vpc_cidr" {
  description = "The one VPC's range (D-164). Nothing is peered to it, so it only has to not overlap what is."
  type        = string
  default     = "10.20.0.0/16"
}

# ---- the container --------------------------------------------------------

variable "image_tag" {
  description = "Tag of the image in this module's ECR repository (scripts/build-api-image.sh pushes it)."
  type        = string
  default     = "latest"
}

variable "environment" {
  description = "Plain environment variables for the container. Nothing secret: those go in `secrets`."
  type        = map(string)
  default     = {}
}

variable "secrets" {
  description = "Container variable name => ARN of the SSM parameter that holds it. ECS injects the value at task start, so it never enters the task definition or Terraform state."
  type        = map(string)
  default     = {}
}

variable "task_policy_json" {
  description = "IAM policy for the task role (what the code may call: SNS, DynamoDB, S3, Lambda invoke). Required, and not optional via count: the JSON is unknown until apply when it embeds a new resource's ARN."
  type        = string
}

# ---- the API Gateway route ------------------------------------------------

variable "http_api_id" {
  description = "id of the shared HTTP API (modules/http-api)"
  type        = string
}

variable "route_key" {
  description = "The ONE route this module owns, more specific than the Lambda's `ANY` route so it wins. D-164: the experiment switches one route, then measures."
  type        = string
  default     = "GET /api/v1/me"
}

variable "lambda_integration_id" {
  description = "The Lambda integration the route points at by default (modules/service output `integration_id`). It stays deployed, which is what makes switching back one variable."
  type        = string
}

variable "route_to_ecs" {
  description = "false (default): the route goes to Lambda, exactly as without this module. true: it goes through the VPC Link to the task. Only set it with desired_count >= 1, or the route answers 503."
  type        = bool
  default     = false
}
