#!/bin/bash
# Local EAS archive for a manually managed internal TestFlight group. No upload.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
for tool in eas fastlane python3; do
  command -v "$tool" >/dev/null || { echo "Install $tool to build locally." >&2; exit 1; }
done

# EAS generates the signing profile map just before invoking gym. Preserve the map
# and the temporary keychain. Limit these changes to this build's Fastlane process.
launcher=$(mktemp -d "${TMPDIR:-/tmp}/pocketmind-export.XXXXXX")
# Expo's DOM transforms can contain absolute paths into the previous local EAS job.
# Isolate Metro's temporary cache so later builds never reuse those paths.
mkdir "$launcher/tmp"
trap 'rm -rf -- "$launcher"' EXIT
real_fastlane=$(command -v fastlane)
{
  printf '#!/bin/bash\nset -euo pipefail\n'
  printf 'if [[ "${1:-}" = gym ]]; then\n  python3 %q\nfi\n' "$PWD/scripts/configure-internal-export.py"
  printf 'exec %q "$@"\n' "$real_fastlane"
} > "$launcher/fastlane"
chmod 700 "$launcher/fastlane"
TMPDIR="$launcher/tmp/" PATH="$launcher:$PATH" eas build --local --platform ios --profile testflight --non-interactive
