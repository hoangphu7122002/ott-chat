#!/usr/bin/env bash
# Proves the architecture rules actually fire, by writing a deliberate violation and
# checking dependency-cruiser rejects it.
#
# This exists because the rules have silently stopped working twice:
#   - `options.exclude` dropped node_modules from the graph, so rule 1 could never see
#     `domain` importing a database driver;
#   - adding `@` path aliases made every cross-ring import unresolvable, so ALL FIVE
#     rules passed a repository that violated them.
#
# Neither failure produced a warning. Run this after any change to tsconfig paths,
# dependency-cruiser options, or the folder layout.
set -uo pipefail
cd "$(dirname "$0")/.."

S=services/identity/internal
fail=0

PROBES=(
  "$S/domain/__probe.ts"
  "$S/application/__probe.ts"
  "$S/adapters/outbound/store/__probe.ts"
  "services/chat/internal/application/__probe.ts"
  "clients/web/src/__probe.ts"
)
cleanup() {
  rm -f "${PROBES[@]}"
}
trap cleanup EXIT INT TERM

probe() { # <file> <content> <rule-pattern>
  printf '%s' "$2" > "$1"
  # Capture first, then match. Piping directly would be wrong under `pipefail`: the
  # linter exits non-zero precisely when it *does* catch the violation, so the
  # pipeline's status reports failure even though grep matched.
  local out
  out=$(pnpm lint:arch 2>&1 || true)
  if printf '%s' "$out" | grep -qE "rule-$3[- :]"; then
    printf '  ✅ rule %s fires\n' "$3"
  else
    printf '  ❌ rule %s DID NOT FIRE — the rule is not enforcing anything\n' "$3"
    fail=1
  fi
  rm -f "$1"
}

echo "verifying the architecture rules actually reject violations…"
probe "$S/domain/__probe.ts"      "import { Pool } from 'pg';
export const p = new Pool();" "1"
probe "$S/application/__probe.ts" "export { toProfile } from '@identity/adapters/outbound/store/rows.js';" "2"
probe "$S/adapters/outbound/store/__probe.ts" \
                                  "export { identityApp } from '@identity/adapters/inbound/http/routes.js';" "3"
probe "$S/application/__probe.ts" "import { createLogger } from '@ott/platform';
export const l = createLogger;" "5"

# Probed in chat, not identity: dependency-cruiser can only see an edge to a
# package that actually resolves, and only chat has an @aws-sdk dependency. A
# probe importing something uninstalled proves nothing — it is the same
# vanishing-edge that switched rule 1 off for weeks.
probe "services/chat/internal/application/__probe.ts" \
      "import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
export const c = DynamoDBDocumentClient;" "6"

probe "services/chat/internal/application/__probe.ts" \
      "export { createProfileRepository } from '@identity/adapters/outbound/store/profile-repository.js';" "4-no-service-reaches-into-another"

probe "services/chat/internal/application/__probe.ts" \
      "export { createConsentRepository } from '@ai/adapters/outbound/store/consent-repository.js';" "4-no-service-reaches-into-another"

probe "clients/web/src/__probe.ts" \
      "export { createConsentRepository } from '@ai/adapters/outbound/store/consent-repository.js';" "4-clients-never-reach-service-internal"

if [ "$fail" -ne 0 ]; then
  echo "one or more rules are not enforcing. The lint output being green means nothing until this passes."
  exit 1
fi
echo "all testable rules enforce."
