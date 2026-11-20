#!/usr/bin/env bash
# A private database on the local Postgres, for one branch or one agent Task.
#
#   ./scripts/db-branch.sh t2-chat-store
#   → DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/ott_t2_chat_store
#
# It holds the owners that live in the Supabase database — platform and identity.
# chat, analytics, notification and ai have databases of their own (D-129, D-184):
# the branch also creates `ott_<name>` on each neon-* stand-in (docker-compose.yml),
# migrates it, and prints CHAT_DATABASE_URL / ANALYTICS_DATABASE_URL /
# NOTIFICATION_DATABASE_URL / AI_DATABASE_URL for the integration tests to read.
#
# ## Why this exists
#
# `supabase db reset` rebuilds the `postgres` database — the one every other
# checkout and every parallel agent Task is also using. In a wave of five Tasks
# that is five processes resetting one database under each other. File scopes are
# disjoint; local resources are not.
#
# Supabase's own branching is a **hosted** feature (`supabase branches` needs a
# `--project-ref`), and the old local `supabase db branch` command is gone. What
# is left is the thing that feature was doing anyway: one Postgres, many
# databases. The container count does not change; only the database does.
#
# ## What a branch is and is not
#
# It is a schema-complete database for **integration tests**: `make
# test-integration` with DATABASE_URL pointed at it.
#
# It is **not** a Supabase. There is no GoTrue, so nothing can sign in against
# it, and `auth.users` here is a copy of the real table's shape so the profile
# trigger has something to attach to — not a working auth system. Anything that
# needs a token still uses the one real local stack, or the deployed dev one.
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"

NAME="${1:?usage: db-branch.sh <name>}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

# Postgres identifiers: lowercase, underscores, and short enough to read.
db="ott_$(printf '%s' "$NAME" | tr '[:upper:]-' '[:lower:]_' | tr -cd 'a-z0-9_')"
admin="postgresql://postgres:postgres@127.0.0.1:54322/postgres"
branch="postgresql://postgres:postgres@127.0.0.1:54322/$db"

psql "$admin" -tAc "select 1" >/dev/null 2>&1 || {
  echo "local Postgres is not reachable — 'make dev-up' first" >&2
  exit 1
}

if psql "$admin" -tAc "select 1 from pg_database where datname = '$db'" | grep -q 1; then
  echo "· $db exists already — dropping and rebuilding"
  psql "$admin" -q -c "drop database \"$db\" with (force)"
fi

psql "$admin" -q -c "create database \"$db\""

# The shape of auth.users, generated from the live table rather than written by
# hand, so it cannot drift from what the trigger and the seed expect.
#
# Built from information_schema instead of pg_dump: the Postgres client on a
# developer's machine is routinely older than the 17.6 the container runs, and
# pg_dump refuses across a major version. This needs only columns, defaults and
# a primary key — there is no auth system here to be faithful to.
psql "$branch" -q -c "create schema if not exists auth"

auth_ddl=$(psql "$admin" -tA <<'SQL'
select 'create table auth.users (' || string_agg(
         format('%I %s%s%s', column_name, data_type,
                case when is_nullable = 'NO' then ' not null' else '' end,
                case when column_default is not null
                     then ' default ' || column_default else '' end),
         ', ' order by ordinal_position)
       || ', primary key (id));'
from information_schema.columns
where table_schema = 'auth' and table_name = 'users';
SQL
)

if [ -z "$auth_ddl" ] || [ "$auth_ddl" = "" ]; then
  echo "could not read the shape of auth.users — is the local stack running?" >&2
  exit 1
fi

printf '%s\n' "$auth_ddl" | psql "$branch" -q -v ON_ERROR_STOP=1

psql "$branch" -q -c "create extension if not exists pgcrypto"

echo "· applying migrations (the owners that live in the Supabase database)"
for owner in platform identity; do
  OTT_DB_URL="$branch" ./scripts/service-migrate.sh "$owner" >/dev/null
done
echo "· seeding"
psql "$branch" -q -v ON_ERROR_STOP=1 -f services/identity/db/seed.sql >/dev/null

# The services with a database of their own: one private database on each stand-in.
# Port per service as in docker-compose.yml; a stand-in that is not running is skipped.
neon_env=()
for svc in chat analytics notification ai; do
  case "$svc" in
    chat) port=54432 ;; analytics) port=54433 ;; notification) port=54434 ;; ai) port=54435 ;;
  esac
  neon_admin="postgresql://${svc}_owner:local@127.0.0.1:$port/$svc"
  if ! psql "$neon_admin" -tAc "select 1" >/dev/null 2>&1; then
    echo "· $svc: stand-in neon-$svc is not reachable — skipped (make dev-up)"
    continue
  fi
  psql "$neon_admin" -q -c "drop database if exists \"$db\" with (force)" -c "create database \"$db\""
  neon_url="postgresql://${svc}_owner:local@127.0.0.1:$port/$db"
  OTT_DB_URL="$neon_url" ./scripts/service-migrate.sh "$svc" >/dev/null
  echo "· $svc: $db on neon-$svc, migrated"
  neon_env+=("$(printf '%s' "$svc" | tr '[:lower:]' '[:upper:]')_DATABASE_URL=$neon_url")
done
echo
echo "DATABASE_URL=$branch"
printf '%s\n' "${neon_env[@]}"
echo
echo "# run the integration tests against them:"
echo "env DATABASE_URL=$branch ${neon_env[*]} make test-integration"
echo "# drop it when the branch is merged:"
echo "make db-branch-drop NAME=$NAME"
