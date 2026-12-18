#!/usr/bin/env bash
set -euo pipefail

mode=${1:-}
# Scope this extra check to the existing widget draft. The shared upload job,
# signing settings, and normal host-only verification are unchanged.
if [[ "$mode" == verify && "${GITHUB_EVENT_NAME:-}" == pull_request &&
      "${GITHUB_REPOSITORY:-}" == robertrichards45/repwright &&
      "${GITHUB_REF:-}" == refs/pull/920/merge &&
      "${GITHUB_HEAD_REF:-}" == dot/widget-ready-review-1930 ]]; then
  mode=verify-widget
  echo "Widget draft: compiling the existing target without credentials."
fi
# Deliberate unsigned widget compile only; no trigger or upload mode is enabled.
if [[ "$mode" == verify-widget ]]; then
  unset BEYONDREP_APP_PASSCODE
  export BEYONDREP_WIDGET=1
fi
repo=$(cd "$(dirname "$0")/.." && pwd)
output="${RUNNER_TEMP:?}/beyondrep-testflight"
cd "$repo"

check_runner() {
  if [[ "$(uname -s)" != Darwin ]]; then
    echo "::error::The iOS build requires a macOS runner."
    exit 1
  fi
  xcode_info=$(xcodebuild -version)
  printf '%s\n' "$xcode_info"
  xcode=$(awk '/^Xcode / {print $2; exit}' <<< "$xcode_info")
  sdk=$(xcrun --sdk iphoneos --show-sdk-version)
  [[ "${xcode%%.*}" -ge 26 && "${sdk%%.*}" -ge 26 ]] || { echo "::error::The default Xcode must provide an iOS 26 or newer SDK."; exit 1; }
  xcodebuild -help > "$RUNNER_TEMP/beyondrep-xcode-help.txt" 2>&1
  if ! grep -Fq testFlightInternalTestingOnly "$RUNNER_TEMP/beyondrep-xcode-help.txt"; then
    echo "::error::Xcode cannot export a TestFlight Internal Only build."
    exit 1
  fi
}

prepare() {
  npm --prefix mobile ci
  node scripts/testflight-github-number.cjs mobile/app.json
  cd mobile
  ./node_modules/.bin/expo prebuild --platform ios --clean
}

workspace_and_scheme() {
  cd "$repo/mobile"
  workspaces=(ios/*.xcworkspace)
  [[ ${#workspaces[@]} -eq 1 && -d "${workspaces[0]}" ]] || { echo "::error::Expected one Expo Xcode workspace."; exit 1; }
  export IOS_WORKSPACE="${workspaces[0]}"
  export IOS_SCHEME
  IOS_SCHEME=$(basename "$IOS_WORKSPACE" .xcworkspace)
  export IOS_PROJECT="ios/$IOS_SCHEME.xcodeproj"
  test -d "$IOS_PROJECT"
}

check_runner
case "$mode" in
  prepare)
    prepare
    ;;
  verify|verify-widget)
    prepare
    workspace_and_scheme
    if ! xcodebuild -workspace "$IOS_WORKSPACE" -scheme "$IOS_SCHEME" -configuration Release \
      -sdk iphoneos -destination 'generic/platform=iOS' -derivedDataPath "$output/unsigned" \
      CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="" > "$RUNNER_TEMP/beyondrep-unsigned.log" 2>&1; then
      tail -n 65 "$RUNNER_TEMP/beyondrep-unsigned.log"
      exit 1
    fi
    app="$output/unsigned/Build/Products/Release-iphoneos/$IOS_SCHEME.app"
    /usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$app/Info.plist" | grep -Fx com.robert.repwright
    expected=$(node -p 'require("./app.json").expo.ios.buildNumber')
    [[ "$(/usr/libexec/PlistBuddy -c 'Print CFBundleVersion' "$app/Info.plist")" == "$expected" ]]
    exe=$(/usr/libexec/PlistBuddy -c 'Print CFBundleExecutable' "$app/Info.plist")
    xcrun lipo "$app/$exe" -verify_arch arm64
    if [[ "$mode" == verify-widget ]]; then
      widget_exe=$(python3 -B "$repo/scripts/testflight-check-widget-app.py" "$app" --print-executable)
      xcrun lipo "$widget_exe" -verify_arch arm64
      echo 'Unsigned arm64 iPhone app and embedded workout widget verified.'
    else
      echo 'Unsigned arm64 iPhone app verified.'
    fi
    ;;
  upload)
    [[ "${GITHUB_REF:-}" == refs/heads/main ]]
    for key in APPLE_TEAM_ID ASC_KEY_ID ASC_ISSUER_ID ASC_PRIVATE_KEY_BASE64 IOS_DISTRIBUTION_P12_BASE64 IOS_DISTRIBUTION_P12_PASSWORD IOS_PROVISIONING_PROFILE_BASE64; do
      if [[ -z "${!key}" ]]; then echo "::error::Missing TestFlight setting $key"; exit 1; fi
    done
    [[ "$APPLE_TEAM_ID" =~ ^[A-Z0-9]{10}$ ]]
    workspace_and_scheme
    command -v fastlane >/dev/null
    fastlane --version
    umask 077
    export IOS_OUTPUT="$output"
    mkdir -p "$IOS_OUTPUT"
    signing=$(mktemp -d "$RUNNER_TEMP/beyondrep-signing.XXXXXXXX")
    keychain="$signing/ios.keychain-db"
    profile_path=""
    cleanup() {
      security delete-keychain "$keychain" >/dev/null 2>&1 || true
      if [[ -n "$profile_path" ]]; then rm -f "$profile_path"; fi
      rm -rf "$signing"
    }
    trap cleanup EXIT
    export IOS_SIGNING_DIR="$signing"
    python3 - <<'PY'
import base64
import os
from pathlib import Path

private = Path(os.environ["IOS_SIGNING_DIR"])
for name, file in {
    "ASC_PRIVATE_KEY_BASE64": "AuthKey.p8",
    "IOS_DISTRIBUTION_P12_BASE64": "distribution.p12",
    "IOS_PROVISIONING_PROFILE_BASE64": "distribution.mobileprovision",
    **({"IOS_WIDGET_PROVISIONING_PROFILE_BASE64": "widget.mobileprovision"} if os.environ.get("BEYONDREP_WIDGET") == "1" else {}),
}.items():
    try:
        data = base64.b64decode(os.environ[name], validate=True)
        if not data:
            raise ValueError()
        (private / file).write_bytes(data)
    except (ValueError, OSError):
        raise SystemExit(f"Invalid or unreadable {name}") from None
PY
    unset ASC_PRIVATE_KEY_BASE64 IOS_DISTRIBUTION_P12_BASE64 IOS_PROVISIONING_PROFILE_BASE64 IOS_WIDGET_PROVISIONING_PROFILE_BASE64
    password=$(openssl rand -hex 24)
    security create-keychain -p "$password" "$keychain" >/dev/null
    security set-keychain-settings -lut 3600 "$keychain"
    security unlock-keychain -p "$password" "$keychain"
    security list-keychains -d user -s "$keychain" "$HOME/Library/Keychains/login.keychain-db"
    security import "$signing/distribution.p12" -k "$keychain" -P "$IOS_DISTRIBUTION_P12_PASSWORD" -T /usr/bin/codesign >/dev/null
    unset IOS_DISTRIBUTION_P12_PASSWORD
    security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$password" "$keychain" >/dev/null
    security find-identity -v -p codesigning "$keychain" | grep -Fq 'Apple Distribution'
    security cms -D -i "$signing/distribution.mobileprovision" > "$signing/profile.plist"
    export IOS_PROFILE_UUID
    widget_args=()
    if [[ "${BEYONDREP_WIDGET:-}" == "1" ]]; then
      security cms -D -i "$signing/widget.mobileprovision" > "$signing/widget-profile.plist"
      widget_args=("$signing/widget-profile.plist")
    fi
    IOS_PROFILE_UUID=$(python3 "$repo/scripts/testflight-github-profile.py" "$signing/profile.plist" "$signing/export.plist" ${widget_args[@]+"${widget_args[@]}"})
    export IOS_PROFILE_NAME
    IOS_PROFILE_NAME=$(/usr/libexec/PlistBuddy -c 'Print Name' "$signing/profile.plist")
    profiles="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"
    mkdir -p "$profiles"
    profile_path="$profiles/$IOS_PROFILE_UUID.mobileprovision"
    cp "$signing/distribution.mobileprovision" "$profile_path"
    if [[ "${BEYONDREP_WIDGET:-}" == "1" ]]; then
      export IOS_WIDGET_PROFILE_UUID IOS_WIDGET_PROFILE_NAME
      IOS_WIDGET_PROFILE_UUID=$(/usr/libexec/PlistBuddy -c 'Print UUID' "$signing/widget-profile.plist")
      IOS_WIDGET_PROFILE_NAME=$(/usr/libexec/PlistBuddy -c 'Print Name' "$signing/widget-profile.plist")
      cp "$signing/widget.mobileprovision" "$profiles/$IOS_WIDGET_PROFILE_UUID.mobileprovision"
    fi
    fastlane ios internal_testflight
    ;;
  *)
    echo 'Usage: scripts/testflight-github-build.sh verify|verify-widget|prepare|upload'
    exit 2
    ;;
esac
