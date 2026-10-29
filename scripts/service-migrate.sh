#!/usr/bin/env bash
# Applies services/<svc>/migrations/*.sql to that service's own database, in
# filename order, each file and its bookkeeping row in ONE transaction — a file
# that fails leaves nothing behind and is retried whole next time.
#
#   ./scripts/service-migrate.sh chat            local stand-in (docker-compose.yml)
#   ./scripts/service-migrate.sh chat cloud      the Neon project (AWS_PROFILE; direct URL from SSM)
#
# Not the Supabase CLI: it wants a supabase/ project directory around every
# migration folder, and this is twenty lines of psql. The ledger is
# `public.service_migrations`, so it can never collide with Supabase's own.
#
# Touches only the service database it is pointed at. supabase/migrations and
# the Supabase project are not read or written here.
set -euo pipefail
export PGOPTIONS='-c client_min_messages=warning'

svc="${1:?usage: service-migrate.sh <service> [local|cloud]}"
target="${2:-local}"
dir="services/$svc/migrations"
[ -d "$dir" ] || { echo "no $dir" >&2; exit 1; }

case "$target" in
  local)
    case "$svc" in
      chat) port=54432 ;;
      analytics) port=54433 ;;
      *) echo "no local database for $svc" >&2; exit 1 ;;
    esac
    url="postgresql://${svc}_owner:local@127.0.0.1:${port}/${svc}" ;;
  cloud)
    : "${AWS_PROFILE:?set AWS_PROFILE to read the URL from SSM}"
    # Direct, never the pooler: DDL does not belong behind transaction mode.
    url=$(aws ssm get-parameter --region ap-southeast-1 --with-decryption \
      --name "/ott-chat/dev/neon/${svc}-database-url-direct" \
      --query Parameter.Value --output text) ;;
  *) echo "target must be local or cloud" >&2; exit 1 ;;
esac

psql "$url" -q -v ON_ERROR_STOP=1 -c "
  create table if not exists public.service_migrations (
    version    text primary key,
    applied_at timestamptz not null default now()
  )" >/dev/null

applied=$(psql "$url" -Atc 'select version from public.service_migrations')
count=0
for file in "$dir"/*.sql; do
  version=$(basename "$file" .sql)
  if grep -qxF "$version" <<<"$applied"; then continue; fi
  echo "· $svc ($target): $version"
  { cat "$file"; printf "\ninsert into public.service_migrations (version) values ('%s');\n" "$version"; } \
    | psql "$url" -q -v ON_ERROR_STOP=1 --single-transaction >/dev/null
  count=$((count + 1))
done
echo "✓ $svc ($target): $count applied, $(psql "$url" -Atc 'select count(*) from public.service_migrations') total"
