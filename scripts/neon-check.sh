#!/usr/bin/env bash
# Proves a service database is reachable the way the app reaches it: through
# the transaction-mode pooler, with the app's own driver settings
# (`prepare: false`, `max: 1` — platform/src/postgres/client.ts).
#
#   ./scripts/neon-check.sh            the local stand-ins (docker-compose.yml)
#   ./scripts/neon-check.sh cloud      the Neon projects, URLs read from SSM (AWS_PROFILE)
#
# Same assertions in both places, so "passes locally" means the same thing as
# "passes in the cloud".
set -euo pipefail

target="${1:-local}"
services=(chat analytics notification ai)

url_for() { # <service> <pooled|direct>
  local svc=$1 kind=$2
  if [ "$target" = local ]; then
    local port
    if [ "$kind" = pooled ]; then port=54439
    else
      case "$svc" in
        chat) port=54432 ;;
        analytics) port=54433 ;;
        notification) port=54434 ;;
        ai) port=54435 ;;
      esac
    fi
    printf 'postgresql://%s_owner:local@127.0.0.1:%s/%s' "$svc" "$port" "$svc"
  else
    : "${AWS_PROFILE:?set AWS_PROFILE to read the URLs from SSM}"
    local suffix=""
    [ "$kind" = direct ] && suffix="-direct"
    aws ssm get-parameter --region ap-southeast-1 --with-decryption \
      --name "/ott-chat/dev/neon/${svc}-database-url${suffix}" \
      --query Parameter.Value --output text
  fi
}

fail=0
check() { # <label> <command...>
  local label=$1; shift
  if out=$("$@" 2>&1); then echo "  ✓ $label${out:+ — $out}"
  else echo "  ✗ $label — $(printf '%s' "$out" | tail -1)"; fail=1; fi
}

# The app's driver, settings copied from platform/src/postgres/client.ts.
driver_query() { # <url>
  DB_URL="$1" node --input-type=module -e "
    import postgres from 'postgres';
    const sql = postgres(process.env.DB_URL, { prepare: false, max: 1, connect_timeout: 15 });
    const [r] = await sql\`select current_database() as db, \${1}::int + 1 as two\`;
    if (r.two !== 2) throw new Error('bad result');
    await sql.begin(async (tx) => { await tx\`select 1\`; });
    await sql.end();
    console.log(r.db);
  "
}

echo "── neon-check ($target)"
for svc in "${services[@]}"; do
  echo "$svc"
  direct=$(url_for "$svc" direct)
  pooled=$(url_for "$svc" pooled)
  check "direct connection" psql "$direct" -Atc "select current_user||'@'||current_database()||' pg'||current_setting('server_version_num')"
  check "pooled connection" psql "$pooled" -Atc "select current_database()"
  check "app driver through the pooler" bash -c "cd platform && $(declare -f driver_query); driver_query '$pooled'"
done

# One project per service: a service's credentials must not open another's database.
# Each service's role is tried on the next service's database name, round the list.
other_db_url() { printf '%s' "$(url_for "$1" direct)" | sed -E "s#/$1(\\?|\$)#/$2\\1#"; }
echo "isolation"
for i in "${!services[@]}"; do
  from=${services[$i]}
  to=${services[$(( (i + 1) % ${#services[@]} ))]}
  if psql "$(other_db_url "$from" "$to")" -Atc 'select 1' >/dev/null 2>&1; then
    echo "  ✗ $from's credentials opened the $to database"; fail=1
  else
    echo "  ✓ $from's credentials cannot open the $to database"
  fi
done

[ "$fail" = 0 ] && echo "✅ all checks passed" || { echo "❌ some checks failed"; exit 1; }
