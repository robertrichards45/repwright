# BeyondRep internal TestFlight distribution — staged, not enabled

This is a distribution-only change. Keep the existing Expo native shell, bundle identifier `com.robert.repwright`, URL scheme, Railway origin, native bridge, HealthKit capability, app icon, and existing unsigned GitHub/Codemagic validation workflows. No new Capacitor application, backend migration, Coach rewrite, or production deployment is required by this change.

## Owner activation (only when ready for internal beta)

1. Enroll in the Apple Developer Program. Create or verify the explicit app ID `com.robert.repwright` and enable HealthKit; create the matching App Store Connect app record. Record its numeric Apple ID.
2. In Codemagic, connect the existing repository and the App Store Connect team API key under integration name `beyondrep-testflight`. Keep private keys and passwords out of GitHub. Add an App Store distribution certificate and matching provisioning profile with the existing entitlements; verify that the owner has authorized this access.
3. Create the Codemagic environment group `beyondrep_testflight` containing `APP_STORE_APPLE_ID` (numeric app ID). Leave `BEYONDREP_TESTFLIGHT_ENABLED` absent or 0 until the owner approves the first upload. Use a single build/publishing lane; do not run concurrent signed distribution workflows.
4. Review/merge the distribution branch when ready, ensuring no conflict with current iOS or Coach work. Set `BEYONDREP_TESTFLIGHT_ENABLED=1` only after the owner approves internal distribution. Run the staged signed workflow manually from main. No automatic push trigger is active yet.
5. Confirm App Store Connect processes the signed internal-only build. Complete any required export compliance or app information, create an internal tester group, add the owner, and manually add the build if needed. Check the What to Test notes. Do not submit for external beta review or production release.
6. Install on the owner's iPhone through TestFlight. Verify sign-in, existing saved account/workout/nutrition data, Coach memory/settings, HealthKit permissions, camera, voice, timers, Bluetooth routing, interruptions, screen locking, and background behavior. Test a second build as an in-place upgrade without uninstalling. Do not treat source tests or an unsigned compile as proof of real device behavior.
7. After both device checks pass, enable the commented main-only trigger and native-path changeset in codemagic.yaml, configure the repository webhook, enable automatic distribution for the internal group in App Store Connect, and enable TestFlight automatic updates on the owner's device. Keep builds batched if cost or processing time warrants it. Codemagic always considers its own YAML changes; the first build after enabling filtering may run regardless of path changes. Backend-only/web-only changes normally do not need a new native shell build because the existing shell loads the deployed site; changes to the native/web bridge must remain coordinated and backwards compatible.
8. Observe the first automated update end-to-end: successful tests, higher build number, signed IPA, App Store Connect processing, internal distribution, and in-place install. Stop distribution by disabling the webhook/trigger and setting the owner gate to 0; cancel any already queued/running builds separately. Keep the last known good build available.

## Controls

- Native build numbers are derived from the checked-in build number, Apple's latest build across versions, and the Codemagic project build counter. The CI checkout alone is modified before Expo prebuild; no bump is pushed into main. Failed Apple API calls fail the build; unexpected version strings fail closed.
- Root tests, bridge source checks, build-number unit tests and mobile TypeScript checks must pass before signing. The exported IPA is checked for identity, version, profile presence, ARM64 architecture, code signature and HealthKit entitlement.
- Release notes include recent native commit subjects (not a precise since-last-release change list) and explicit areas to test. Never put credentials or personal data in commit messages.
- Internal-only exports cannot be promoted to external testing or the public App Store; a separate approved distribution workflow is required later.
- Data preservation is a device acceptance criterion, not guaranteed by CI. Existing bundle ID and origin are preserved; no database changes are made here.
- Existing unsigned workflow remains available. No credentials, webhook, automatic trigger or publishing job has been activated by staging these files.
- Codemagic's build service, Apple signing, upload, post-processing and device installation still require a live authorized run. The existing pinned Xcode, Node and CocoaPods versions were retained and must be available on the selected runner.

References:
- https://docs.codemagic.io/yaml-code-signing/signing-ios/
- https://docs.codemagic.io/yaml-quick-start/building-a-native-ios-app/
- https://docs.codemagic.io/yaml-running-builds/starting-builds-automatically/
- https://docs.codemagic.io/yaml-notification/publish-release-notes/
- https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers
