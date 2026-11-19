# The one VPC AGENTS.md rule 1 allows (D-164): public subnets, an internet gateway,
# the free gateway endpoints. No NAT Gateway, no load balancer, no interface endpoint.
#
# Why public: Supabase and Neon are outside AWS, so a task must reach the internet. A
# private subnet would need a NAT Gateway ($43/month per AZ). A task in a public subnet
# has its own public IP instead - billed $0.005/hour only while a task runs - and the
# security group below lets nothing in except the VPC Link.

data "aws_availability_zones" "available" {
  state = "available"
}

data "aws_region" "current" {}

locals {
  azs = slice(data.aws_availability_zones.available.names, 0, 2)
  # 10.20.0.0/24 and 10.20.1.0/24: two small ranges, the VPC Link places one ENI in each.
  subnet_cidrs = [for i in range(2) : cidrsubnet(var.vpc_cidr, 8, i)]
}

resource "aws_vpc" "this" {
  cidr_block           = var.vpc_cidr
  enable_dns_support   = true
  enable_dns_hostnames = true # Cloud Map's private DNS namespace needs both

  tags = merge(var.tags, { Name = var.name })
}

resource "aws_internet_gateway" "this" {
  vpc_id = aws_vpc.this.id

  tags = merge(var.tags, { Name = var.name })
}

resource "aws_subnet" "public" {
  count = 2

  vpc_id            = aws_vpc.this.id
  availability_zone = local.azs[count.index]
  cidr_block        = local.subnet_cidrs[count.index]
  # Off on purpose: the ECS service asks for a public IP per task (`assign_public_ip`),
  # so nothing else launched here can pick one up and bill for it.
  map_public_ip_on_launch = false

  tags = merge(var.tags, { Name = "${var.name}-public-${local.azs[count.index]}" })
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.this.id

  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.this.id
  }

  tags = merge(var.tags, { Name = "${var.name}-public" })
}

resource "aws_route_table_association" "public" {
  count = 2

  subnet_id      = aws_subnet.public[count.index].id
  route_table_id = aws_route_table.public.id
}

# Gateway endpoints are free (interface endpoints are $7-9 each per AZ and stay forbidden).
# They keep S3 and DynamoDB traffic on the AWS network instead of the task's public IP.
resource "aws_vpc_endpoint" "s3" {
  vpc_id            = aws_vpc.this.id
  service_name      = "com.amazonaws.${data.aws_region.current.name}.s3"
  vpc_endpoint_type = "Gateway"
  route_table_ids   = [aws_route_table.public.id]

  tags = merge(var.tags, { Name = "${var.name}-s3" })
}

resource "aws_vpc_endpoint" "dynamodb" {
  vpc_id            = aws_vpc.this.id
  service_name      = "com.amazonaws.${data.aws_region.current.name}.dynamodb"
  vpc_endpoint_type = "Gateway"
  route_table_ids   = [aws_route_table.public.id]

  tags = merge(var.tags, { Name = "${var.name}-dynamodb" })
}

# --- security groups ---------------------------------------------------------
# Rules are separate resources so the two groups can name each other without a cycle.

resource "aws_security_group" "vpc_link" {
  name        = "${var.name}-vpc-link"
  description = "API Gateway VPC Link: may reach the task on 8080, nothing else"
  vpc_id      = aws_vpc.this.id

  tags = merge(var.tags, { Name = "${var.name}-vpc-link" })
}

resource "aws_security_group" "task" {
  name        = "${var.name}-task"
  description = "The API task: 8080 in from the VPC Link group only"
  vpc_id      = aws_vpc.this.id

  tags = merge(var.tags, { Name = "${var.name}-task" })
}

resource "aws_vpc_security_group_egress_rule" "vpc_link_to_task" {
  security_group_id            = aws_security_group.vpc_link.id
  referenced_security_group_id = aws_security_group.task.id
  ip_protocol                  = "tcp"
  from_port                    = 8080
  to_port                      = 8080
  description                  = "VPC Link to the task"
}

# The ONLY inbound rule in this VPC. Do not add another (D-164).
resource "aws_vpc_security_group_ingress_rule" "task_from_vpc_link" {
  security_group_id            = aws_security_group.task.id
  referenced_security_group_id = aws_security_group.vpc_link.id
  ip_protocol                  = "tcp"
  from_port                    = 8080
  to_port                      = 8080
  description                  = "API Gateway VPC Link only"
}

# Outbound: TLS to AWS APIs, ECR, SSM and the JWKS; Postgres to Neon (5432) and the
# Supabase pooler (6543); DNS to the VPC resolver.
locals {
  egress_internet_ports = {
    https         = 443
    postgres_neon = 5432
    postgres_pool = 6543
  }
}

resource "aws_vpc_security_group_egress_rule" "task_internet" {
  for_each = local.egress_internet_ports

  security_group_id = aws_security_group.task.id
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = each.value
  to_port           = each.value
  description       = each.key
}

resource "aws_vpc_security_group_egress_rule" "task_dns_udp" {
  security_group_id = aws_security_group.task.id
  cidr_ipv4         = var.vpc_cidr
  ip_protocol       = "udp"
  from_port         = 53
  to_port           = 53
  description       = "DNS to the VPC resolver"
}

resource "aws_vpc_security_group_egress_rule" "task_dns_tcp" {
  security_group_id = aws_security_group.task.id
  cidr_ipv4         = var.vpc_cidr
  ip_protocol       = "tcp"
  from_port         = 53
  to_port           = 53
  description       = "DNS to the VPC resolver (TCP fallback)"
}
