# BeyondRep internal TestFlight distribution — staged, not enabled

This is a distribution-only change. Keep the existing Expo native shell, bundle identifier `com.robert.repwright`, URL scheme, Railway origin, native bridge, HealthKit capability, app icon, and existing unsigned GitHub/Codemagic validation workflows. No new Capacitor application, backend migration, Coach rewrite, or production deployment is required by this change.

## Owner activation (only when ready for internal beta)

1. Enroll in the Apple Developer Program. Create or verify the explicit app ID `com.robert.repwright` and enable HealthKit; create the matching App Store Connect app record. Record its numeric Apple ID.
2. In Codemagic, connect the existing repository and the App Store Connect team API key under integration name `beyondrep-testflight`. Keep private keys and passwords out of GitHub. Add an App Store distribution certificate and matching provisioning profile with the existing entitlements; verify that the owner has authorized this access.
3. Create the Codemagic environment group `beyondrep_testflight` containing `APP_STORE_APPLE_ID` (numeric app ID) and `BEYONDREP_TESTFLIGHT_BUILD_OFFSET` (a fixed nonnegative integer at least as large as the current checked-in and Apple build numbers; for example 1000 if both are below 1000). Leave `BEYONDREP_TESTFLIGHT_ENABLED` absent or 0 until the owner approves the first upload. Use a single build/publishing lane and one concurrency; do not run concurrent signed distribution workflows or cancel an in-flight upload. Never lower the build offset, and recheck it if recreating the Codemagic project resets its project counter.
4. The signed workflow is stored in [the inactive template](codemagic-testflight.example.yaml), not the active root codemagic.yaml. After account and signing setup, generate a review-only candidate with `ruby scripts/testflight-activation-preview.rb > /tmp/beyondrep-codemagic-candidate.yaml`, then inspect `diff -u codemagic.yaml /tmp/beyondrep-codemagic-candidate.yaml` (exit 1 means changes are present). The generator preserves all existing bytes, checks the merged YAML semantics, rejects duplicate keys and refuses automatic triggers or public distribution. It never writes the active configuration. Use a reviewed activation PR to append only its workflow entry under the existing root workflows mapping. Keep the unsigned workflow intact. Validate the combined YAML in Codemagic before running it. Set `BEYONDREP_TESTFLIGHT_ENABLED=1` only after the owner approves internal distribution. Run the staged signed workflow manually from main. No automatic push trigger is active yet.
5. Confirm App Store Connect processes the signed internal-only build. Complete any required export compliance or app information, create an internal tester group, add the owner, and manually add the build if needed. Check the What to Test notes. Do not submit for external beta review or production release.
6. Install on the owner's iPhone through TestFlight. Use [the device acceptance record](testflight-device-acceptance.md), with every device result initially NOT RUN. Use the local acceptance evidence tool to bind observations to each build manifest. Verify sign-in, existing saved account/workout/nutrition data, Coach memory/settings, HealthKit permissions, camera, voice, timers, Bluetooth routing, interruptions, screen locking, and background behavior. Test a second build as an in-place upgrade without uninstalling. Do not treat source tests or an unsigned compile as proof of real device behavior.
7. After both device checks pass and the owner reviews the evidence, enable a controlled automatic-update trial using the commented main-only trigger and native-path changeset in codemagic.yaml, configure the repository webhook, enable automatic distribution for the internal group in App Store Connect, and enable TestFlight automatic updates on the owner's device. Keep builds batched if cost or processing time warrants it. Codemagic always considers its own YAML changes; the first build after enabling filtering may run regardless of path changes. Backend-only/web-only changes normally do not need a new native shell build because the existing shell loads the deployed site; changes to the native/web bridge must remain coordinated and backwards compatible.
8. Observe the first automated update end-to-end (record the separate automatic-phase acceptance record, including C08, before unattended distribution): successful tests, higher build number, signed IPA, App Store Connect processing, internal distribution, and in-place install. Stop future distribution by disabling the webhook/trigger and setting the owner gate to 0; cancel any already queued/running builds separately (running jobs may retain their original environment values). Record the last known good build and manifest; its continued availability depends on TestFlight expiry and Apple. Prefer a corrected higher-numbered release instead of assuming downgrade is available.

## Controls

- Native build numbers use a fixed owner offset plus Codemagic's project-wide counter, and must exceed both the checked-in build number and Apple's latest build across versions. Delayed Apple indexing does not reuse the same counter-derived number. The CI checkout alone is modified before Expo prebuild; no bump is pushed into main. Failed Apple API calls fail the build; unexpected version strings fail closed.
- Root tests, bridge source checks, build-number/owner-gate tests, artifact-release-gate tests, synthetic IPA policy tests and mobile TypeScript checks must pass before signing. The exported IPA is checked for identity, version, expected permission descriptions, app-bound domain, profile and signing policy, ARM64 architecture, code signature and HealthKit entitlement. A manifest records the source commit, build identity and IPA SHA-256. The candidate IPA is built in a quarantine directory outside the publishing artifact glob. After all verification and the final owner gate, its manifest and hash are checked again and the directory is promoted to the publishing path. An interrupted or failed verification leaves the candidate outside that path.
- Release notes include recent native change categories (not a precise since-last-release change list) and explicit areas to test. Raw commit subjects and filenames are not published to testers.
- Internal-only exports cannot be promoted to external testing or the public App Store; a separate approved distribution workflow is required later.
- Data preservation is a device acceptance criterion, not guaranteed by CI. Existing bundle ID and origin are preserved; no database changes are made here.
- The active root Codemagic file is unchanged. The signed template cannot be selected by Codemagic unless explicitly integrated in an activation PR. No credentials, webhook, automatic trigger or publishing job has been activated by staging these files.
- Codemagic's build service, Apple signing, upload, post-processing and device installation still require a live authorized run. The existing pinned Xcode, Node and CocoaPods versions were retained and must be available on the selected runner.

References:
- https://docs.codemagic.io/yaml-code-signing/signing-ios/
- https://docs.codemagic.io/yaml-quick-start/building-a-native-ios-app/
- https://docs.codemagic.io/yaml-running-builds/starting-builds-automatically/
- https://docs.codemagic.io/yaml-notification/publish-release-notes/
- https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers

## Offline validation and remaining live checks

The release-gate, version-number and synthetic IPA regression suites are designed to run without Apple credentials. Use the dedicated offline GitHub Actions workflow results for the exact tested commit. The signing, build-number CLI flags and release-notes format were checked against Codemagic's public documentation. The official Codemagic YAML schema, actual macOS runner/software availability, complete application tests, signed Xcode export, Apple processing and device tests still require validation. The checked-in Expo configuration currently disables background playback/recording; no distribution change enables them.

Additional references:
- https://github.com/codemagic-ci-cd/cli-tools/blob/master/docs/app-store-connect/get-latest-build-number.md
- https://github.com/codemagic-ci-cd/cli-tools/blob/master/docs/xcode-project/build-ipa.md
- https://docs.codemagic.io/yaml-basic-configuration/environment-variables/
- https://docs.codemagic.io/yaml-basic-configuration/yaml-getting-started/

## Review web/native changes before distributing a new build

Run `node scripts/testflight-change-review.cjs BASE_SHA HEAD_SHA` using the full Git commit IDs from the previous build manifest and the candidate. The advisory report distinguishes native files, known bridge files, distribution tooling, web/backend files, and unclassified paths. A web-only deployment can still affect older installed native shells because the WebView loads the deployed site. Review bridge changes for backward compatibility with the oldest supported installed shell, including missing capabilities, request/response shape and unknown message handling. Unclassified paths require review; the report never skips tests, publishes, or triggers a build. No native build recommendation is a substitute for device acceptance.

## Package safety and application regression checks

Offline PR verification now includes the existing application test suite and native bridge source invariants. The release gate hashes IPA files in bounded chunks rather than loading the whole package into memory; it rejects symlinked or hardlinked packages, unexpected artifact directories and invalid manifests. Archive verification rejects case/Unicode aliases and file/directory conflicts before extraction and verifies speech and photo permission descriptions and the expected app-bound domain. These are defensive checks, not a substitute for signed macOS export or physical-device testing.

## Native configuration preflight

The offline PR workflow installs the locked mobile dependencies, typechecks the Expo/React Native shell and evaluates supported iOS config plugins with `expo config --type introspect --json`. The same checks run before the staged signing workflow. This detects missing generated HealthKit and permission configuration, altered app identity, deep-link scheme, app-bound domain and configured background modes before spending macOS build minutes. Native source changes under `mobile/` trigger this PR workflow. Expo introspection covers static modifiers, not native compilation or physical-device behavior. The output is temporary and is not published as an artifact. The existing active Codemagic configuration is unchanged.

Reference: https://docs.expo.dev/config-plugins/development-and-debugging/#introspection
