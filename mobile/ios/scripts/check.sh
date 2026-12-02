#!/bin/bash
# Builds and tests the iOS app on the Mac and captures a screenshot of every
# screen from the fixture states. Run it from a checkout:
#   mobile/ios/scripts/check.sh [--no-ui] [--no-shots] [--no-age] [OUT_DIR]
# OUT_DIR defaults to build/shots; a relative OUT_DIR is resolved from
# mobile/ios, not the current directory. Old PNGs in it are removed first.
# Exits non-zero if anything failed.
set -euo pipefail

SIM_NAME="Judge UI"
BUNDLE_ID=com.okjudge.judge

run_ui=1
run_shots=1
run_age=1
out=
for arg in "$@"; do
  case "$arg" in
    --no-ui) run_ui=0 ;;
    --no-shots) run_shots=0 ;;
    --no-age) run_age=0 ;;
    -*) echo "unknown flag: $arg" >&2; exit 2 ;;
    *) out=$arg ;;
  esac
done

cd "$(dirname "$0")/.."
ios_dir=$(pwd)
mkdir -p build
[ -n "$out" ] || out=build/shots
mkdir -p "$out"
out=$(cd "$out" && pwd)

export DEVELOPER_DIR=${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}
xcodebuild -version

# The newest iOS runtime, from the available runtimes list.
find_runtime() {
  xcrun simctl list runtimes available |
    sed -n 's/^iOS .* - \(com\.apple\.CoreSimulator\.SimRuntime\.iOS-[0-9-]*\)$/\1/p' |
    sort -V | tail -1
}

udid=$(xcrun simctl list devices available | sed -n "s/^ *$SIM_NAME (\([0-9A-F-]*\)) .*/\1/p" | head -1)
if [ -z "$udid" ]; then
  runtime=$(find_runtime)
  [ -n "$runtime" ] || { echo "no iOS runtime installed" >&2; exit 1; }
  udid=$(xcrun simctl create "$SIM_NAME" "iPhone 17" "$runtime")
  echo "created $SIM_NAME ($udid) on $runtime"
fi
echo "simulator: $SIM_NAME ($udid)"

cleanup() { xcrun simctl shutdown "$udid" >/dev/null 2>&1 || true; }
trap cleanup EXIT

xcrun simctl boot "$udid" 2>/dev/null || true
xcrun simctl bootstatus "$udid" -b
xcrun simctl status_bar "$udid" override --time 9:41 --batteryState charged \
  --batteryLevel 100 --cellularBars 4 --wifiBars 3 || true

failed=0
summary=""
failed_shots=""

# step NAME LOG BUNDLE COMMAND...: runs the command, logs to build/LOG, records
# the result. BUNDLE is the xcresult the test counts come from, or "-" for none.
step() {
  local name=$1 log=build/$2 bundle=$3 rc=0 line=
  shift 3
  echo "== $name"
  "$@" >"$log" 2>&1 || rc=$?
  if [ "$bundle" != - ] && [ -d "$bundle" ]; then
    line=$(xcrun xcresulttool get test-results summary --path "$bundle" 2>/dev/null |
      xcrun python3 -c 'import json, sys; d = json.load(sys.stdin); print("%s passed, %s failed" % (d.get("passedTests", 0), d.get("failedTests", 0)))' ||
      true)
  fi
  if [ "$rc" -eq 0 ]; then
    summary="$summary
$name: passed ${line:+($line)}"
  else
    failed=1
    summary="$summary
$name: FAILED (see $ios_dir/$log) ${line:+($line)}"
    tail -n 25 "$log"
  fi
  return "$rc"
}

rm -rf build/Judge.xcresult build/JudgeUI.xcresult
build_ok=1
step "Debug build and unit tests" xcodebuild.log build/Judge.xcresult \
  xcodebuild -project Judge.xcodeproj -scheme Judge \
  -destination "id=$udid" -derivedDataPath build/DerivedData \
  -resultBundlePath build/Judge.xcresult CODE_SIGNING_ALLOWED=NO build test || build_ok=0

if [ "$run_age" -eq 1 ]; then
  step "Build with the age range framework" xcodebuild-age.log - \
    xcodebuild -project Judge.xcodeproj -scheme Judge \
    -destination "id=$udid" -derivedDataPath build/DerivedDataAge \
    CODE_SIGNING_ALLOWED=NO DECLARED_AGE_RANGE=YES build || true
fi

if [ "$run_ui" -eq 1 ]; then
  step "UI tests" xcodebuild-ui.log build/JudgeUI.xcresult \
    xcodebuild -project Judge.xcodeproj -scheme JudgeUITests \
    -destination "id=$udid" -derivedDataPath build/DerivedDataUI \
    -resultBundlePath build/JudgeUI.xcresult CODE_SIGNING_ALLOWED=NO test || true
fi

launch_md5=""

# A slow first launch can still show the launch screen after a fixed wait, so
# keep capturing until the picture differs from it and holds still.
shot() { # STATE_ARG FILE_STEM WAIT_SECONDS
  local tmp="$out/.shot.png" prev="" now="" tries=0
  xcrun simctl terminate "$udid" "$BUNDLE_ID" 2>/dev/null || true
  if xcrun simctl launch "$udid" "$BUNDLE_ID" -JudgeScreenshotState "$1" >/dev/null; then
    if [ -z "$launch_md5" ]; then
      xcrun simctl io "$udid" screenshot "$tmp" >/dev/null 2>&1 && launch_md5=$(md5 -q "$tmp")
    fi
    sleep "$3"
    while [ "$tries" -lt 20 ]; do
      xcrun simctl io "$udid" screenshot "$tmp" >/dev/null 2>&1 || break
      now=$(md5 -q "$tmp")
      if [ "$now" != "$launch_md5" ] && [ "$now" = "$prev" ]; then
        mv "$tmp" "$out/$2.png"
        return 0
      fi
      prev=$now
      tries=$((tries + 1))
      sleep 1
    done
    # Animated screens (judging) never hold still; keep the last frame.
    if [ -n "$now" ] && [ "$now" != "$launch_md5" ]; then
      mv "$tmp" "$out/$2.png"
      return 0
    fi
  fi
  rm -f "$tmp"
  failed=1
  failed_shots="$failed_shots $2"
  return 0
}

if [ "$run_shots" -eq 1 ] && [ "$build_ok" -eq 1 ]; then
  echo "== Screenshots"
  app=build/DerivedData/Build/Products/Debug-iphonesimulator/Judge.app
  xcrun simctl install "$udid" "$app"
  fixtures=../shared/fixtures/verdicts.json
  samples=$(xcrun python3 -c 'import json, sys; d = json.load(open(sys.argv[1])); print(" ".join([*d["verdictResponses"], *d["manySidedResponses"]]))' "$fixtures")
  rm -f "$out"/*.png
  [ -n "$samples" ] || { echo "no verdict samples found in $fixtures" >&2; exit 1; }
  premium="balance/welcome balance/none pricing pricing-store pricing-buy clarify evidence"
  cases="mode-both case-write case-write-answered menu case/awaiting case/judging case/judged case/one-sided case/appeal case/failed case/expired case/removed"
  social="friends friends-join friends-add friends-send notifications blocked upgrade billing billing-cancelling usage report"
  extra=""
  for s in $samples; do extra="$extra verdict/$s"; done
  for lang in en tr; do
    for state in home home-example home-error judging judging-plain verdict-thread settings signin signin-code account $premium $cases $social $extra; do
      shot "$state:$lang" "$(echo "$state" | tr / _)_$lang" 4
    done
  done
  # Right to left, and two scripts the brand fonts lack, on the main screens.
  for lang in ar hi ja; do
    for state in home judging verdict-thread settings pricing; do
      shot "$state:$lang" "${state}_$lang" 4
    done
  done
  # Age and delete screens, English, light and dark.
  for mode in light dark; do
    for state in age-date age-confirm age-blocked delete-alert delete-alert-reauth settings-teen friends notifications; do
      arg="$state:en"
      [ "$mode" = dark ] && arg="$arg:dark"
      shot "$arg" "${state}_en_$mode" 8
    done
  done
  summary="$summary
Screenshots: $(ls "$out" | wc -l | tr -d ' ') files in $out"
  if [ -n "$failed_shots" ]; then
    summary="$summary
Screenshots FAILED:$failed_shots"
  fi
elif [ "$run_shots" -eq 1 ]; then
  summary="$summary
Screenshots: skipped, the Debug build failed"
fi

echo
echo "Summary:$summary"
exit "$failed"
