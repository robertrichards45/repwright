#!/usr/bin/env bash
set -euo pipefail

mode=${1:-}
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
    echo "::error::Xcode does not support the required TestFlight export option."
    exit 1
  fi
}

prepare() {
  npm --prefix mobile ci
  node scripts/testflight-github-number.cjs mobile/app.json
  cd mobile
  ./node_modules/.bin/expo prebuild --platform ios --clean
  # Some native/config plugins can leave the Apple sign-in entitlement in the
  # generated project even when the selected distribution profile does not
  # contain that capability. Keep the email-only fallback signing-safe. The
  # Detect step sets BEYONDREP_APPLE_SIGNIN only when the profile supports it.
  if [[ "${BEYONDREP_APPLE_SIGNIN:-}" != "1" ]]; then
    while IFS= read -r -d '' entitlement; do
      /usr/libexec/PlistBuddy -c 'Delete :com.apple.developer.applesignin' "$entitlement" >/dev/null 2>&1 || true
    done < <(find ios -type f -name '*.entitlements' -print0)
  fi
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
  verify)
    prepare
    workspace_and_scheme
    # Privacy manifests: list every project reference so a manifest added twice to one target is easy to spot.
    echo '--- PrivacyInfo.xcprivacy references in the Xcode project ---'
    grep -n 'PrivacyInfo.xcprivacy' "$IOS_PROJECT/project.pbxproj" || true
    find ios -name PrivacyInfo.xcprivacy -not -path '*/Pods/*' -print || true
    # No -sdk override: an embedded watchOS app must build with its own SDK (same as the signed archive).
    if ! xcodebuild -workspace "$IOS_WORKSPACE" -scheme "$IOS_SCHEME" -configuration Release \
      -destination 'generic/platform=iOS' -derivedDataPath "$output/unsigned" \
      CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO > "$RUNNER_TEMP/beyondrep-unsigned.log" 2>&1; then
      # Xcode emits Swift compiler diagnostics well before its final build summary.
      # This lane is unsigned and has no App Store credentials; print only diagnostic lines.
      echo '--- Unsigned Xcode compiler diagnostics ---'
      grep -nE '^[^[:cntrl:]]*([[:space:]]|^)(fatal error|error):' "$RUNNER_TEMP/beyondrep-unsigned.log" | head -n 60 || true
      echo '--- Unsigned Xcode build summary ---'
      tail -n 65 "$RUNNER_TEMP/beyondrep-unsigned.log"
      exit 1
    fi
    app="$output/unsigned/Build/Products/Release-iphoneos/$IOS_SCHEME.app"
    /usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$app/Info.plist" | grep -Fx com.robert.repwright
    expected=$(node -p 'require("./app.json").expo.ios.buildNumber')
    [[ "$(/usr/libexec/PlistBuddy -c 'Print CFBundleVersion' "$app/Info.plist")" == "$expected" ]]
    exe=$(/usr/libexec/PlistBuddy -c 'Print CFBundleExecutable' "$app/Info.plist")
    xcrun lipo "$app/$exe" -verify_arch arm64
    # Every bundle we ship carries a privacy manifest (App Store review requires one per bundle that uses
    # UserDefaults or other required-reason APIs).
    for bundle in "$app" "$app"/PlugIns/*.appex "$app"/Watch/*.app "$app"/Watch/*.app/PlugIns/*.appex; do
      [[ -d "$bundle" ]] || continue
      label=${bundle#$app/}; [[ "$bundle" == "$app" ]] && label="$IOS_SCHEME.app"
      if [[ -f "$bundle/PrivacyInfo.xcprivacy" ]]; then echo "Privacy manifest present: $label"
      else echo "::warning::No privacy manifest in $label"; fi
    done
    if [[ "${BEYONDREP_WATCH:-}" == "1" ]]; then
      [[ -d "$app/Watch/BeyondRepWatch.app" ]] || { echo "::error::The Apple Watch app was not embedded."; ls -la "$app"; exit 1; }
      echo 'Apple Watch app compiled and embedded.'
      if [[ "${BEYONDREP_COMPLICATION:-}" == "1" ]]; then
        [[ -d "$app/Watch/BeyondRepWatch.app/PlugIns/BeyondRepComplication.appex" ]] || { echo "::error::The complication was not embedded in the watch app."; ls -la "$app/Watch/BeyondRepWatch.app"; exit 1; }
        echo 'Watch face complication compiled and embedded in the watch app.'
      fi
    fi
    echo 'Unsigned arm64 iPhone compile verified on GitHub-hosted macOS.'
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
    **({"IOS_WATCH_PROVISIONING_PROFILE_BASE64": "watch.mobileprovision"} if os.environ.get("BEYONDREP_WATCH") == "1" else {}),
    **({"IOS_COMPLICATION_PROVISIONING_PROFILE_BASE64": "complication.mobileprovision"} if os.environ.get("BEYONDREP_COMPLICATION") == "1" and os.environ.get("BEYONDREP_WATCH") == "1" else {}),
}.items():
    try:
        data = base64.b64decode(os.environ[name], validate=True)
        if not data:
            raise ValueError()
        (private / file).write_bytes(data)
    except (ValueError, OSError):
        raise SystemExit(f"Invalid or unreadable {name}") from None
PY
    unset ASC_PRIVATE_KEY_BASE64 IOS_DISTRIBUTION_P12_BASE64 IOS_PROVISIONING_PROFILE_BASE64 IOS_WIDGET_PROVISIONING_PROFILE_BASE64 IOS_WATCH_PROVISIONING_PROFILE_BASE64 IOS_COMPLICATION_PROVISIONING_PROFILE_BASE64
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
    widget_plist="-" watch_plist="-" complication_plist="-"
    if [[ "${BEYONDREP_WIDGET:-}" == "1" ]]; then
      security cms -D -i "$signing/widget.mobileprovision" > "$signing/widget-profile.plist"
      widget_plist="$signing/widget-profile.plist"
    fi
    if [[ "${BEYONDREP_WATCH:-}" == "1" ]]; then
      security cms -D -i "$signing/watch.mobileprovision" > "$signing/watch-profile.plist"
      watch_plist="$signing/watch-profile.plist"
    fi
    if [[ "${BEYONDREP_WATCH:-}" == "1" && "${BEYONDREP_COMPLICATION:-}" == "1" ]]; then
      security cms -D -i "$signing/complication.mobileprovision" > "$signing/complication-profile.plist"
      complication_plist="$signing/complication-profile.plist"
    fi
    IOS_PROFILE_UUID=$(python3 "$repo/scripts/testflight-github-profile.py" "$signing/profile.plist" "$signing/export.plist" "$widget_plist" "$watch_plist" "$complication_plist")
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
    if [[ "${BEYONDREP_WATCH:-}" == "1" ]]; then
      export IOS_WATCH_PROFILE_UUID IOS_WATCH_PROFILE_NAME
      IOS_WATCH_PROFILE_UUID=$(/usr/libexec/PlistBuddy -c 'Print UUID' "$signing/watch-profile.plist")
      IOS_WATCH_PROFILE_NAME=$(/usr/libexec/PlistBuddy -c 'Print Name' "$signing/watch-profile.plist")
      cp "$signing/watch.mobileprovision" "$profiles/$IOS_WATCH_PROFILE_UUID.mobileprovision"
    fi
    if [[ "$complication_plist" != "-" ]]; then
      export IOS_COMPLICATION_PROFILE_UUID IOS_COMPLICATION_PROFILE_NAME
      IOS_COMPLICATION_PROFILE_UUID=$(/usr/libexec/PlistBuddy -c 'Print UUID' "$complication_plist")
      IOS_COMPLICATION_PROFILE_NAME=$(/usr/libexec/PlistBuddy -c 'Print Name' "$complication_plist")
      cp "$signing/complication.mobileprovision" "$profiles/$IOS_COMPLICATION_PROFILE_UUID.mobileprovision"
    fi
    fastlane ios testflight_upload
    ;;
  *)
    echo 'Usage: scripts/testflight-github-build.sh verify|prepare|upload'
    exit 2
    ;;
esac
