#!/usr/bin/env bash
# Applies one owner's migrations to the database it lives in. Every schema's
# migrations sit next to the code that owns it (D-129) — there is no central
# migrations folder:
#
#   owner          migrations                               database
#   platform       platform/db/migrations                   Supabase  (public.processed_events, extensions)
#   identity       services/identity/db/migrations          Supabase  (until cognito-migration.md C3)
#   chat           services/chat/db/migrations              Neon ott-chat
#   analytics      services/analytics/db/migrations         Neon ott-analytics
#   notification   services/notification/db/migrations      Neon ott-notification   (D-184)
#   ai             services/ai/db/migrations                Neon ott-ai             (D-184)
#
#   ./scripts/service-migrate.sh chat              local stand-in (Supabase CLI or docker-compose.yml)
#   ./scripts/service-migrate.sh chat cloud        dev, URL from SSM (AWS credentials)
#   OTT_DB_URL=postgresql://… ./scripts/service-migrate.sh identity    any database (db-branch.sh)
#
# Files apply in name order, each with its ledger row in ONE transaction, so a
# file that fails leaves nothing behind. The ledger is
# `public.service_migrations (service, version)`, one table per database
# shared by the owners living there. A version is the 14-digit timestamp
# alone, so a file's description can be corrected without it looking new.
#
# A `*_baseline.sql` is the owner's schema as it stood when its migrations
# moved here. On a database where that schema already exists (every database
# created before the move), the baseline is recorded, not run.
set -euo pipefail
export PGOPTIONS='-c client_min_messages=warning'

svc="${1:?usage: service-migrate.sh <platform|identity|notification|chat|analytics|ai> [local|cloud]}"
target="${2:-local}"

SUPABASE_LOCAL=postgresql://postgres:postgres@127.0.0.1:54322/postgres
ENV_NAME="${OTT_ENV:-dev}"
case "$svc" in
  platform)     dir=platform/db/migrations;            home=supabase; sentinel="select to_regclass('public.processed_events') is not null" ;;
  identity)     dir=services/identity/db/migrations;     home=supabase; sentinel="select to_regnamespace('identity') is not null" ;;
  notification) dir=services/notification/db/migrations; home=neon;     sentinel="select to_regnamespace('notification') is not null" ;;
  chat)         dir=services/chat/db/migrations;         home=neon;     sentinel="select to_regnamespace('chat') is not null" ;;
  analytics)    dir=services/analytics/db/migrations;    home=neon;     sentinel="select to_regnamespace('analytics') is not null" ;;
  ai)           dir=services/ai/db/migrations;           home=neon;     sentinel="select to_regnamespace('ai') is not null" ;;
  *) echo "unknown owner: $svc" >&2; exit 1 ;;
esac
[ -d "$dir" ] || { echo "no $dir" >&2; exit 1; }

# Credentials from AWS_PROFILE locally, from the OIDC role's env vars in CI.
ssm() {
  aws ssm get-parameter --region ap-southeast-1 --with-decryption --name "$1" \
    --query Parameter.Value --output text
}

if [ -n "${OTT_DB_URL:-}" ]; then
  url=$OTT_DB_URL
  target=custom
elif [ "$target" = local ]; then
  case "$svc" in
    chat) url=postgresql://chat_owner:local@127.0.0.1:54432/chat ;;
    analytics) url=postgresql://analytics_owner:local@127.0.0.1:54433/analytics ;;
    notification) url=postgresql://notification_owner:local@127.0.0.1:54434/notification ;;
    ai) url=postgresql://ai_owner:local@127.0.0.1:54435/ai ;;
    *) url=$SUPABASE_LOCAL ;;
  esac
elif [ "$target" = cloud ]; then
  if [ "$home" = neon ]; then
    # Direct, never the pooler: DDL does not belong behind transaction mode.
    url=$(ssm "/ott-chat/${ENV_NAME}/neon/${svc}-database-url-direct")
  else
    # Supabase's pooler in session mode (5432), not transaction mode (6543).
    url=$(ssm "/ott-chat/${ENV_NAME}/database-url" | sed -E 's#:6543/#:5432/#')
  fi
else
  echo "target must be local or cloud" >&2
  exit 1
fi

# The ledger, and its upgrade from the single-owner shape (version alone) the
# Neon databases were created with.
psql "$url" -q -v ON_ERROR_STOP=1 >/dev/null <<SQL
create table if not exists public.service_migrations (
  service    text        not null,
  version    text        not null,
  applied_at timestamptz not null default now(),
  primary key (service, version)
);
do \$\$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'service_migrations'
                    and column_name = 'service') then
    alter table public.service_migrations add column service text;
    update public.service_migrations set service = '$svc';
    alter table public.service_migrations alter column service set not null;
    alter table public.service_migrations drop constraint service_migrations_pkey;
    alter table public.service_migrations add primary key (service, version);
  end if;
end \$\$;
update public.service_migrations set version = left(version, 14)
 where service = '$svc' and version ~ '^[0-9]{14}_';
SQL

applied=$(psql "$url" -Atc "select version from public.service_migrations where service = '$svc'")
count=0
for file in "$dir"/*.sql; do
  name=$(basename "$file")
  # <14-digit UTC timestamp>_<owner>_<what>.sql — the owner in the name, so a
  # file read out of context says whose it is.
  [[ "$name" =~ ^[0-9]{14}_${svc}_[a-z0-9_]+\.sql$ ]] || {
    echo "✗ $file: name must be <YYYYMMDDHHMMSS>_${svc}_<what>.sql" >&2; exit 1; }
  version=${name:0:14}
  if grep -qxF "$version" <<<"$applied"; then continue; fi

  if [[ "$name" == *_baseline.sql ]] && [ -z "$applied" ] \
     && [ "$(psql "$url" -Atc "$sentinel")" = t ]; then
    psql "$url" -q -c "insert into public.service_migrations (service, version) values ('$svc', '$version')"
    echo "· $svc ($target): $name recorded — the schema was already there"
    applied=$version
    continue
  fi

  echo "· $svc ($target): $name"
  { cat "$file"
    printf "\ninsert into public.service_migrations (service, version) values ('%s', '%s');\n" "$svc" "$version"
  } | psql "$url" -q -v ON_ERROR_STOP=1 --single-transaction >/dev/null
  applied=$(printf '%s\n%s' "$applied" "$version")
  count=$((count + 1))
done
echo "✓ $svc ($target): $count applied, $(psql "$url" -Atc "select count(*) from public.service_migrations where service = '$svc'") total"
