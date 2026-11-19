# The Fargate side: image repository, cluster, task definition, service, service discovery.
# With desired_count = 0 (the default) none of this runs and none of it bills; the only
# recurring charge is the Cloud Map private hosted zone, $0.50/month.

# Lock the VPC's default security group (it allows all traffic between its members).
# Nothing here uses it; with no rules it stays that way.
resource "aws_default_security_group" "this" {
  vpc_id = aws_vpc.this.id

  tags = merge(var.tags, { Name = "${var.name}-default-unused" })
}

# --- image repository --------------------------------------------------------

resource "aws_ecr_repository" "this" {
  name                 = "${var.name}-server"
  image_tag_mutability = "MUTABLE" # `latest` moves; the digest is what a task definition pins when it matters

  image_scanning_configuration {
    scan_on_push = true # basic scanning is free
  }

  tags = var.tags
}

resource "aws_ecr_lifecycle_policy" "this" {
  repository = aws_ecr_repository.this.name

  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "keep the newest ${var.ecr_keep_images} images"
      selection = {
        tagStatus   = "any"
        countType   = "imageCountMoreThan"
        countNumber = var.ecr_keep_images
      }
      action = { type = "expire" }
    }]
  })
}

# --- logs ---------------------------------------------------------------------

resource "aws_cloudwatch_log_group" "this" {
  name              = "/ecs/${var.name}"
  retention_in_days = var.log_retention_days

  tags = var.tags
}

# --- roles ----------------------------------------------------------------------

data "aws_iam_policy_document" "ecs_tasks_assume" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
  }
}

# What ECS itself does before the container starts: pull the image, write logs, read the
# SSM parameters named in `secrets`. The code never holds these permissions.
resource "aws_iam_role" "execution" {
  name               = "${var.name}-execution"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json

  tags = var.tags
}

resource "aws_iam_role_policy_attachment" "execution" {
  role       = aws_iam_role.execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

data "aws_iam_policy_document" "execution_secrets" {
  count = length(var.secrets) == 0 ? 0 : 1

  statement {
    sid       = "ReadTheNamedParameters"
    actions   = ["ssm:GetParameters"]
    resources = values(var.secrets)
  }
}

resource "aws_iam_role_policy" "execution_secrets" {
  count = length(var.secrets) == 0 ? 0 : 1

  name   = "secrets"
  role   = aws_iam_role.execution.id
  policy = data.aws_iam_policy_document.execution_secrets[0].json
}

# What the code may call. Supplied by the caller from the same policy documents the
# Lambdas use, so the container holds no permission the functions do not.
resource "aws_iam_role" "task" {
  name               = "${var.name}-task"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json

  tags = var.tags
}

resource "aws_iam_role_policy" "task" {
  name   = "app"
  role   = aws_iam_role.task.id
  policy = var.task_policy_json
}

# --- cluster ---------------------------------------------------------------------

resource "aws_ecs_cluster" "this" {
  name = var.name

  # Container Insights bills per metric and per log byte. Off.
  setting {
    name  = "containerInsights"
    value = "disabled"
  }

  tags = var.tags
}

resource "aws_ecs_cluster_capacity_providers" "this" {
  cluster_name       = aws_ecs_cluster.this.name
  capacity_providers = ["FARGATE", "FARGATE_SPOT"]

  default_capacity_provider_strategy {
    capacity_provider = var.use_spot ? "FARGATE_SPOT" : "FARGATE"
    weight            = 1
  }
}

# --- task definition -----------------------------------------------------------------

resource "aws_ecs_task_definition" "this" {
  family                   = var.name
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.cpu
  memory                   = var.memory
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.task.arn

  # ARM64: about 20% cheaper than x86 on Fargate, and the Lambdas are arm64 too.
  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "ARM64"
  }

  container_definitions = jsonencode([{
    name      = "api"
    image     = "${aws_ecr_repository.this.repository_url}:${var.image_tag}"
    essential = true

    portMappings = [{ containerPort = 8080, protocol = "tcp" }]

    # The process can write nowhere it was not given.
    readonlyRootFilesystem = true

    # ECS sends SIGTERM, waits this long, then SIGKILL. The server drains in well under it.
    stopTimeout = 30

    environment = [for k, v in var.environment : { name = k, value = v }]
    secrets     = [for k, v in var.secrets : { name = k, valueFrom = v }]

    # Local to the task: no request leaves it, and it never touches a database, so it
    # cannot keep a scale-to-zero Neon compute awake. Alpine's busybox wget is enough.
    healthCheck = {
      command     = ["CMD-SHELL", "wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1"]
      interval    = 15
      timeout     = 3
      retries     = 3
      startPeriod = 10
    }

    logConfiguration = {
      logDriver = "awslogs"
      options = {
        "awslogs-group"         = aws_cloudwatch_log_group.this.name
        "awslogs-region"        = data.aws_region.current.name
        "awslogs-stream-prefix" = "api"
      }
    }
  }])

  tags = var.tags
}

# --- service discovery ----------------------------------------------------------------
# API Gateway's HTTP API reaches a private target through a VPC Link to a Cloud Map
# service (no load balancer). The service must have SRV records: they carry the port.
# A private DNS namespace is a Route 53 private hosted zone: $0.50/month, the one idle cost.

resource "aws_service_discovery_private_dns_namespace" "this" {
  name = "ott.internal"
  vpc  = aws_vpc.this.id

  tags = var.tags
}

resource "aws_service_discovery_service" "api" {
  name = "api"

  dns_config {
    namespace_id   = aws_service_discovery_private_dns_namespace.this.id
    routing_policy = "MULTIVALUE"

    dns_records {
      ttl  = 10
      type = "SRV"
    }
  }

  # ECS reports each task's health to Cloud Map, so the VPC Link only sees healthy ones.
  health_check_custom_config {
    failure_threshold = 1
  }

  tags = var.tags
}

# --- the service ------------------------------------------------------------------------

resource "aws_ecs_service" "this" {
  name            = "api"
  cluster         = aws_ecs_cluster.this.id
  task_definition = aws_ecs_task_definition.this.arn
  desired_count   = var.desired_count

  capacity_provider_strategy {
    capacity_provider = var.use_spot ? "FARGATE_SPOT" : "FARGATE"
    weight            = 1
  }

  network_configuration {
    subnets = aws_subnet.public[*].id
    # Without a public IP the task cannot pull its image or reach Neon (no NAT). Billed
    # $0.005/hour per running task; nothing when desired_count is 0.
    assign_public_ip = true
    security_groups  = [aws_security_group.task.id]
  }

  service_registries {
    registry_arn   = aws_service_discovery_service.api.arn
    container_name = "api"
    container_port = 8080
  }

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  # How many tasks run is an operational switch (scripts/api-compute.sh, `ecs update-service`),
  # like each route's target. Terraform sets the first value and leaves it.
  lifecycle {
    ignore_changes = [desired_count]
  }

  # Image `latest` is pulled each time a task starts, so a new push reaches the next
  # task without a Terraform change; an environment or secret change is a new revision.

  depends_on = [aws_ecs_cluster_capacity_providers.this]

  tags = var.tags
}
