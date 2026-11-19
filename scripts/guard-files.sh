#!/usr/bin/env bash
# Malicious-file guard (docs/design/supply-chain.md). Cheap, offline, no dependencies.
#
#   scripts/guard-files.sh            the repository: tracked + untracked-but-not-ignored files
#   scripts/guard-files.sh <dir|zip>  a build artifact before it ships:
#                                       clients/*/dist   static assets only, no eval/new Function/child_process
#                                       dist/lambda/*    function.zip holds exactly index.mjs (the restore Lambda also its .sql migrations), no eval/child_process
#
# What it stops: a webshell (.php/.jsp/.asp/...) or a stray script/binary slipped into the
# tree or into a bundle; a dependency that injects dynamic code execution into a bundle;
# a Lambda zip that carries more than the one file esbuild produced.
#
# A finding is a reason to look, not to add an exception. If a legitimate change trips it,
# add the narrowest exception below WITH a comment saying why.
set -uo pipefail
cd "$(dirname "$0")/.."

fail=0
bad() { echo "guard-files: ✗ $*" >&2; fail=1; }

# Server-side script / webshell extensions. Nothing in this system executes any of them.
SERVER_SCRIPT='\.(php[0-9s]?|phtml|phar|pht|inc|jspx?|jspf|aspx?|ashx|asmx|cer|cgi|pl|cfm|shtml|htaccess)$'
# Executables and native code. Allowed only at the exact paths in EXEC_ALLOWED.
EXECUTABLE='\.(sh|bash|zsh|bat|cmd|ps1|exe|dll|so|dylib|jar|war|bin|com|scr|vbs|wsf)$'
EXEC_ALLOWED='^(scripts/.*\.sh|\.githooks/[a-z-]+|clients/mobile/android/gradlew(\.bat)?|clients/mobile/android/gradle/wrapper/gradle-wrapper\.jar)$'
# Gradle 8.14.3 wrapper, checked against https://services.gradle.org/distributions/gradle-8.14.3-wrapper.jar.sha256
# A wrapper upgrade changes this: verify the new jar against Gradle's published checksum, then update it.
GRADLE_WRAPPER_SHA256='7d3a4ac4de1c32b59bc6a4eb8ecb8e612ccd0cf1ae1e99f66902da64df296172'
# Dynamic code execution in shipped JavaScript.
DYNAMIC_CODE='(^|[^A-Za-z0-9_$.])eval\(|new Function\(|child_process|execSync\(|spawnSync\('
# What a static client build may contain.
STATIC_ASSET='\.(html|js|mjs|css|map|json|webmanifest|txt|ico|png|jpe?g|webp|gif|avif|svg|woff2?|ttf)$'

sha256() { shasum -a 256 "$1" 2>/dev/null | cut -d' ' -f1 || sha256sum "$1" | cut -d' ' -f1; }

check_repo() {
  local files
  files=$(git ls-files --cached --others --exclude-standard)

  local hits
  hits=$(printf '%s\n' "$files" | grep -iE "$SERVER_SCRIPT")
  [ -n "$hits" ] && bad "server-side script files (possible webshell):"$'\n'"$hits"

  hits=$(printf '%s\n' "$files" | grep -iE "$EXECUTABLE" | grep -vE "$EXEC_ALLOWED")
  [ -n "$hits" ] && bad "executables outside the allowed paths:"$'\n'"$hits"

  hits=$(git ls-files -s | awk '$1=="100755"{print $4}' | grep -vE "$EXEC_ALLOWED")
  [ -n "$hits" ] && bad "files with the executable bit outside the allowed paths:"$'\n'"$hits"

  # Server-side markup in a tracked source file, whatever its extension. Docs and this
  # guard's own text are skipped — they describe the pattern rather than contain one.
  hits=$(git grep --untracked -lI -E '<\?php|<%@ *page|<%@ *Language' -- ':!docs' ':!*.md' ':!scripts/guard-files.sh' 2>/dev/null)
  [ -n "$hits" ] && bad "server-side script markup in:"$'\n'"$hits"

  local jar=clients/mobile/android/gradle/wrapper/gradle-wrapper.jar
  if [ -f "$jar" ] && [ "$(sha256 "$jar")" != "$GRADLE_WRAPPER_SHA256" ]; then
    bad "$jar does not match the pinned Gradle wrapper checksum"
  fi
}

check_static_dir() { # clients/<app>/dist
  local dir=$1 hits
  hits=$(find "$dir" -type f | grep -viE "$STATIC_ASSET")
  [ -n "$hits" ] && bad "non-static files in $dir:"$'\n'"$hits"
  hits=$(find "$dir" -type f -perm -u+x)
  [ -n "$hits" ] && bad "executable files in $dir:"$'\n'"$hits"
  hits=$(grep -rlE "$DYNAMIC_CODE" "$dir" --include='*.js' --include='*.mjs' --include='*.html' 2>/dev/null)
  [ -n "$hits" ] && bad "dynamic code execution (eval / new Function / child_process) in client bundle:"$'\n'"$hits"
  hits=$(grep -rliE '<script|[[:space:]]on[a-z]+[[:space:]]*=' "$dir" --include='*.svg' 2>/dev/null)
  [ -n "$hits" ] && bad "SVG with script or event handler in $dir:"$'\n'"$hits"
}

check_lambda_zip() { # dist/lambda/<fn>/function.zip
  local zip=$1 entries tmp
  # The one exception: the DR restore Lambda (ott-dr-restore) ships the owners' migrations as plain
  # .sql files beside index.mjs (scripts/deploy-restore.sh). Nothing else, and only that file name shape.
  entries=$(unzip -Z1 "$zip" 2>/dev/null | grep -vE '^migrations/([a-z]+/([0-9]{14}_[a-z]+_[a-z0-9_]+\.sql)?)?$')
  [ "$entries" = "index.mjs" ] || bad "$zip must contain exactly index.mjs, found:"$'\n'"$entries"
  tmp=$(mktemp)
  unzip -p "$zip" index.mjs > "$tmp" 2>/dev/null
  grep -qE "$DYNAMIC_CODE" "$tmp" && bad "dynamic code execution (eval / new Function / child_process) in $zip"
  rm -f "$tmp"
}

check_target() {
  local t=$1
  if [ -f "$t" ] && [[ "$t" == *.zip ]]; then
    check_lambda_zip "$t"
  elif [ -d "$t" ] && [ -n "$(find "$t" -name function.zip -print -quit)" ]; then
    local z
    for z in $(find "$t" -name function.zip); do check_lambda_zip "$z"; done
  elif [ -d "$t" ]; then
    check_static_dir "$t"
  else
    bad "no such artifact: $t"
  fi
}

if [ $# -eq 0 ]; then
  check_repo
else
  for t in "$@"; do check_target "$t"; done
fi

if [ $fail -ne 0 ]; then
  echo "guard-files: FAILED — see docs/design/supply-chain.md" >&2
  exit 1
fi
echo "guard-files: ✓ ${*:-repository}"
