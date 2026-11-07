#!/usr/bin/env bash
# A private database on the local Postgres, for one branch or one agent Task.
#
#   ./scripts/db-branch.sh t2-chat-store
#   → DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/ott_t2_chat_store
#
# It holds the owners that live in the Supabase database — platform, identity,
# notification. chat and analytics have their own databases (D-129); point
# CHAT_DATABASE_URL / ANALYTICS_DATABASE_URL at a database you created on the
# neon-* stand-ins and run `OTT_DB_URL=… ./scripts/service-migrate.sh chat`.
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
for owner in platform identity notification ai; do
  OTT_DB_URL="$branch" ./scripts/service-migrate.sh "$owner" >/dev/null
done
echo "· seeding"
psql "$branch" -q -v ON_ERROR_STOP=1 -f services/identity/db/seed.sql >/dev/null
echo
echo "DATABASE_URL=$branch"
echo
echo "# run the integration tests against it:"
echo "DATABASE_URL=$branch make test-integration"
echo "# drop it when the branch is merged:"
echo "make db-branch-drop NAME=$NAME"
