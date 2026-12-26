#!/usr/bin/env bash
# Live check of the app's API client against the deployed Brain. The token is read from the macOS
# Keychain at run time and never printed. Usage: scripts/live-check.sh [brain-url]
set -euo pipefail
cd "$(dirname "$0")/.."
export PM_BRAIN_URL="${1:-https://pocketmind-brain.mks-easy2buy.workers.dev}"
PM_BRAIN_TOKEN="$(security find-generic-password -s pocketmind-brain-token -w)"
export PM_BRAIN_TOKEN
exec npx jest src/api/__tests__/live.test.ts
