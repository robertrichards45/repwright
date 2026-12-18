#!/usr/bin/env bash
# Deliberate Mac development verification only. No archive, signing, credentials,
# export, artifact upload, or TestFlight job is used.
set -euo pipefail
repo=$(cd "$(dirname "$0")/../.." && pwd)
[[ "$(uname -s)" == Darwin ]] || { echo "The widget compile requires macOS and Xcode." >&2; exit 1; }
scratch=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/beyondrep-widget-unsigned.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
export RUNNER_TEMP="$scratch" CI=1 EXPO_NO_TELEMETRY=1

bash "$repo/scripts/testflight-github-build.sh" prepare
cd "$repo/mobile"
workspaces=(ios/*.xcworkspace)
[[ ${#workspaces[@]} -eq 1 && -d "${workspaces[0]}" ]] || { echo "Expected one Expo Xcode workspace." >&2; exit 1; }
workspace=${workspaces[0]}
scheme=$(basename "$workspace" .xcworkspace)
project="ios/$scheme.xcodeproj/project.pbxproj"
node widget-source/embed-workout-widget.cjs "$project"
if ! xcodebuild -workspace "$workspace" -scheme "$scheme" -configuration Release \
  -sdk iphoneos -destination 'generic/platform=iOS' -derivedDataPath "$scratch/build" \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="" > "$scratch/compile.log" 2>&1; then
  tail -n 65 "$scratch/compile.log"
  exit 1
fi
app="$scratch/build/Build/Products/Release-iphoneos/$scheme.app"
python3 -B widget-source/check_embedded_widget.py "$app"
host_exe=$(/usr/libexec/PlistBuddy -c 'Print CFBundleExecutable' "$app/Info.plist")
widget="$app/PlugIns/BeyondRepWorkoutWidget.appex/BeyondRepWorkoutWidget"
xcrun lipo "$app/$host_exe" -verify_arch arm64
xcrun lipo "$widget" -verify_arch arm64
printf '%s\n' 'Unsigned arm64 BeyondRep host and embedded workout widget compile verified.'
