#!/bin/bash
# Archives the app and uploads it to TestFlight from the Mac.
#   ASC_KEY_PATH=... ASC_KEY_ID=... ASC_ISSUER_ID=... \
#     mobile/ios/scripts/testflight.sh [--dry-run] [--skip-checks] BUILD_NUMBER
# Run it from a clean checkout whose HEAD is origin/main. BUILD_NUMBER must be
# higher than the last build on TestFlight. --dry-run archives and stops.
# Before archiving it runs check.sh --no-shots and requires successful Web and
# Mobile runs on GitHub for HEAD; --skip-checks skips both.
# Optional: SENTRY_AUTH_TOKEN, SENTRY_ORG and SENTRY_PROJECT_IOS upload the dSYMs.
set -euo pipefail

SENTRY_CLI_VERSION=3.8.2
SENTRY_CLI_SHA256=2d1b118fa46960ba5e8e0cca9a6e197366905776a0ddc5a89c7d05a3908b77db

dry_run=0
skip_checks=0
build=
for arg in "$@"; do
  case "$arg" in
    --dry-run) dry_run=1 ;;
    --skip-checks) skip_checks=1 ;;
    -*) echo "unknown flag: $arg" >&2; exit 2 ;;
    *) build=$arg ;;
  esac
done
case "$build" in
  ''|*[!0-9]*) echo "usage: testflight.sh [--dry-run] [--skip-checks] BUILD_NUMBER" >&2; exit 2 ;;
esac

cd "$(dirname "$0")/.."
ios_dir=$(pwd)
repo=$(git rev-parse --show-toplevel)

git -C "$repo" fetch -q origin
if [ -n "$(git -C "$repo" status --porcelain)" ]; then
  echo "the checkout is not clean" >&2; exit 1
fi
if [ "$(git -C "$repo" rev-parse HEAD)" != "$(git -C "$repo" rev-parse origin/main)" ]; then
  echo "HEAD is not origin/main" >&2; exit 1
fi

if [ "$skip_checks" -eq 0 ]; then
  sha=$(git -C "$repo" rev-parse HEAD)
  for wf in web.yml mobile.yml; do
    url="https://api.github.com/repos/aytutuna/Judge/actions/workflows/$wf/runs?head_sha=$sha&status=success&per_page=1"
    response=$(curl -fsS --max-time 20 -H "Accept: application/vnd.github+json" "$url") ||
      { echo "could not ask GitHub about $wf for ${sha:0:7}" >&2; exit 1; }
    count=$(printf '%s' "$response" | grep -o '"total_count": *[0-9]*' | grep -o '[0-9]*$' || true)
    if [ -z "$count" ] || [ "$count" -eq 0 ]; then
      echo "no successful $wf run for ${sha:0:7} on GitHub" >&2; exit 1
    fi
  done
  "$ios_dir/scripts/check.sh" --no-shots || { echo "check.sh failed, not archiving" >&2; exit 1; }
fi

if [ "$dry_run" -eq 0 ]; then
  for v in ASC_KEY_PATH ASC_KEY_ID ASC_ISSUER_ID; do
    [ -n "${!v:-}" ] || { echo "$v is not set" >&2; exit 1; }
  done
  [ -f "$ASC_KEY_PATH" ] || { echo "no key file at ASC_KEY_PATH" >&2; exit 1; }
fi

export DEVELOPER_DIR=${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}
xcodebuild -version

work=build/testflight
rm -rf "$work"
mkdir -p "$work"
archive=$work/Judge.xcarchive

xcodebuild -project Judge.xcodeproj -scheme Judge -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$archive" \
  CURRENT_PROJECT_VERSION="$build" CODE_SIGNING_ALLOWED=NO archive \
  >"$work/archive.log" 2>&1 || { tail -n 40 "$work/archive.log"; exit 1; }

# The archive is unsigned. Sign it ad hoc so the export has something to
# re-sign: frameworks first, then the app with its Release entitlements.
ents=$(xcodebuild -project Judge.xcodeproj -scheme Judge -configuration Release \
  -showBuildSettings 2>/dev/null | sed -n 's/^ *JUDGE_ENTITLEMENTS = //p' | head -1)
[ -f "$ents" ] || { echo "entitlements file not found: $ents" >&2; exit 1; }
app=$archive/Products/Applications/Judge.app
for f in "$app"/Frameworks/*; do
  [ -e "$f" ] || continue
  codesign --force --sign - --timestamp=none "$f"
done
codesign --force --sign - --timestamp=none --entitlements "$ents" "$app"

if [ "$dry_run" -eq 1 ]; then
  echo "dry run: archived build $build at $ios_dir/$archive, nothing uploaded"
  exit 0
fi

# Exporting with destination upload sends the build to App Store Connect.
xcodebuild -exportArchive -archivePath "$archive" \
  -exportOptionsPlist ExportOptions.plist -exportPath "$work/export" \
  -allowProvisioningUpdates \
  -authenticationKeyPath "$ASC_KEY_PATH" \
  -authenticationKeyID "$ASC_KEY_ID" \
  -authenticationKeyIssuerID "$ASC_ISSUER_ID" \
  >"$work/export.log" 2>&1 || { tail -n 40 "$work/export.log"; exit 1; }
echo "uploaded build $build"

# The build is already on TestFlight; missing symbols are not an error.
if [ -n "${SENTRY_AUTH_TOKEN:-}" ] && [ -n "${SENTRY_ORG:-}" ] && [ -n "${SENTRY_PROJECT_IOS:-}" ]; then
  cli=$work/sentry-cli
  export SENTRY_PROJECT=$SENTRY_PROJECT_IOS
  if curl -sSfL -o "$cli" "https://github.com/getsentry/sentry-cli/releases/download/$SENTRY_CLI_VERSION/sentry-cli-Darwin-universal" &&
     echo "$SENTRY_CLI_SHA256  $cli" | shasum -a 256 -c - >/dev/null &&
     chmod +x "$cli" &&
     "$cli" debug-files upload "$archive/dSYMs"; then
    echo "dSYMs uploaded to Sentry"
  else
    echo "Sentry dSYM upload failed, the build is uploaded anyway" >&2
  fi
else
  echo "Sentry variables not set, skipping dSYM upload"
fi
