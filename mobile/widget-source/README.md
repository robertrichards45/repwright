# Home Screen workout shortcut (source prototype)

The small WidgetKit shortcut has no workout content, data sharing, or background requests. A tap sends `repwright://workout`, separate from the Coach check-in URL; the app decides between the active workout and Today.

**Not an Xcode target or TestFlight build.** Add the source to an embedded Widget Extension in the Expo-generated project, use a distinct extension bundle ID beneath the existing app’s identity, and add the matching signing, export, and verification steps before building. Do not replace the main app ID. No app-group data transfer is used here. Follow the existing release approval; do not trigger a signed beta simply by landing a source prototype.

Acceptance on a signed build: install over the current app and confirm existing data is intact, add the widget from the gallery, then tap from both a cold launch and a running app. With active rest or no workout, verify the app opens Train or Today respectively, without starting a second workout, a duplicate timer or a Coach capture. Verify display and tap with large text, and fold/lock/actual music separately.

The proposed target/product is `BeyondRepWorkoutWidget` with bundle ID
`com.robert.repwright.workout-widget`. Synchronize the app and extension build
and marketing versions in the generated project. Use the supplied extension
Info.plist; do not inherit the app's Info.plist or its entitlements.

After an unsigned SDK compile, run
`python3 mobile/widget-source/check_embedded_widget.py path/to/BeyondRep.app`
to reject a missing or mismatched embedded extension. The check is structural
only. After signing, also verify the host and extension's separate profile,
team and distribution signature before uploading. Fixture tests:
`python3 -B mobile/widget-source/check_embedded_widget_test.py`.

For development verification only, after generating Expo's iOS project with the
correct build-time `app.json`, run
`node widget-source/embed-workout-widget.cjs ios/BeyondRep.xcodeproj/project.pbxproj`
from `mobile`. The explicit generator uses the Xcode parser already locked in
the app's dependency graph. It adds one Swift target, one embed phase and one
host dependency. It does not register the preset in Expo configuration or run
automatically; an ambiguous or conflicting generated project is rejected.

To check structure offline, set `BEYONDREP_EXPO_IOS_TEMPLATE` to the
`project.pbxproj` in the unmodified Expo SDK 58 bare minimum iOS template and
run `node --test widget-source/embed-workout-widget.test.cjs` from `mobile`.
This verifies serialized project structure, not compilation or signing.

The candidate includes a deliberate unsigned verification entry point,
`bash mobile/widget-source/verify-unsigned.sh`, for an approved Mac or standard
macOS runner. It reuses the existing native preparation, embeds the extension
before the compile, and verifies both built arm64 binaries and the actual
PlugIns metadata. It does not archive, sign, package, upload or change Apple
settings. Run it only in a disposable checkout: native preparation regenerates
the iOS project and sets a test build number as in the existing verify workflow.
