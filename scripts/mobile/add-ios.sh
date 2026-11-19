#!/usr/bin/env bash
# Adds the Capacitor iOS platform (clients/mobile/ios) if it is missing.
# `cap add ios` needs the web build (webDir) to exist, but no Xcode and no CocoaPods:
# Capacitor 8 scaffolds a Swift Package Manager project.
set -euo pipefail
cd "$(dirname "$0")/../../clients/mobile"
if [ -d ios ]; then echo "ios/ already exists"; exit 0; fi
pnpm exec cap add ios --packagemanager SPM
