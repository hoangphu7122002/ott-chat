#!/usr/bin/env bash
# Adds the Capacitor Android platform (clients/mobile/android) if it is missing.
# `cap add` needs the web build (webDir) to exist, but no Java or Android SDK.
set -euo pipefail
cd "$(dirname "$0")/../../clients/mobile"
if [ -d android ]; then echo "android/ already exists"; exit 0; fi
pnpm exec cap add android
