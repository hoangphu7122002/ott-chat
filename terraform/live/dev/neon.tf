# One Neon project per service that moves off the shared Supabase database:
# its own compute, its own CU-hour quota, its own autoscaling. A database per
# service in the physical sense, not just a schema per service.
#
# A service is cut over by pointing its functions' DATABASE_URL here
# (`service_database_environment` below), once it no longer reads another
# service's tables. analytics, chat, notification and ai are cut over (D-129,
# D-184); only identity stays on Supabase, where its users sign in.
#
# Not in keepalive.tf on purpose. A Neon free project scales to zero after
# 5 idle minutes and resumes on the next connection; a scheduled ping would
# only burn the project's 100 CU-hours a month.

data "aws_ssm_parameter" "neon_api_key" {
  name = "${module.config_aws.ssm_prefix}/neon-api-key"
}

locals {
  neon_org_id = "org-soft-heart-84686374"

  # Each database keeps the service's schema name inside it, so the drizzle
  # schemas (`pgSchema('chat')`) do not change when the host does.
  neon_services = toset(["chat", "analytics", "notification", "ai"])
}

resource "neon_project" "service" {
  for_each = local.neon_services

  name       = "ott-${each.key}-${local.environment}"
  org_id     = local.neon_org_id
  region_id  = "aws-${module.config_aws.region}"
  pg_version = 17 # matches supabase/config.toml

  # Free plan maximum; the provider's one-day default is refused on Free.
  history_retention_seconds = 21600

  branch {
    name          = "main"
    database_name = each.key
    role_name     = "${each.key}_owner"
  }

  # 0.25 CU fixed: anything larger spends the 100 CU-hours a month in fewer
  # hours, and nothing at this scale needs more.
  primary_compute {
    autoscaling_limit_min_cu = 0.25
    autoscaling_limit_max_cu = 0.25
  }

  # The project IS the database: destroying it (a stray `terraform destroy`, or
  # a `name`/`region_id` edit that forces a replace) deletes the data, and the
  # 6 h point-in-time window goes with it. Must be a literal: Terraform reads
  # `lifecycle` before it evaluates variables. To retire a service on purpose,
  # set this to false and apply first, as its own change.
  lifecycle {
    prevent_destroy = true
  }
}

# Pooled (PgBouncer, transaction mode) — what platform/src/postgres/client.ts
# already expects from Supavisor: `prepare: false`, `max: 1`.
resource "aws_ssm_parameter" "neon_database_url" {
  for_each = local.neon_services

  name  = "${module.config_aws.ssm_prefix}/neon/${each.key}-database-url"
  type  = "SecureString"
  value = neon_project.service[each.key].connection_uri_pooler
}

# Direct, for migrations: DDL and session settings do not belong behind a
# transaction-mode pooler.
resource "aws_ssm_parameter" "neon_database_url_direct" {
  for_each = local.neon_services

  name  = "${module.config_aws.ssm_prefix}/neon/${each.key}-database-url-direct"
  type  = "SecureString"
  value = neon_project.service[each.key].connection_uri
}

# DATABASE_URL for the services that have been cut over, merged last into
# their functions' environments (services.tf for HTTP, websocket.tf for
# chat-ws, event-bus.tf for the consumers, outbox.tf for the relay), so it wins over `supabase_environment`'s. The rest of that map —
# SUPABASE_URL and the JWT settings — they still need: Supabase is still where
# users sign in.
locals {
  # DB_TLS=verify: the function checks Neon's certificate (platform/src/postgres/
  # pool-options.ts, docs/ops/hardening.md item E). Tested against the pooler and the
  # direct host of both projects. Rollback: "require" (or remove the line) and
  # redeploy the service: a Terraform change to a function's environment does not
  # reach the `live` alias until the next deploy.
  #
  # notification and ai (D-184) are read the same way: `notification` by its event consumer
  # (event-bus.tf), `ai` by its HTTP function (services.tf's lookup by service name). Each
  # key REPLACES `supabase_environment`'s DATABASE_URL rather than adding one, and DB_TLS is
  # 14 bytes, so no function's environment grows by more than that against the 4 KB cap.
  service_database_environment = {
    analytics    = { DATABASE_URL = aws_ssm_parameter.neon_database_url["analytics"].value, DB_TLS = "verify" }
    chat         = { DATABASE_URL = aws_ssm_parameter.neon_database_url["chat"].value, DB_TLS = "verify" }
    notification = { DATABASE_URL = aws_ssm_parameter.neon_database_url["notification"].value, DB_TLS = "verify" }
    ai           = { DATABASE_URL = aws_ssm_parameter.neon_database_url["ai"].value, DB_TLS = "verify" }
  }
}
