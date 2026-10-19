#!/usr/bin/env bash
# Bundle, sign, open. Usage: run.sh [OttApp|OttAdmin]
set -euo pipefail
NAME="${1:-OttApp}"
D="$(cd "$(dirname "$0")" && pwd)"
"$D/bundle.sh" "$NAME"
open "$D/../../clients/macos/build/$NAME.app"
