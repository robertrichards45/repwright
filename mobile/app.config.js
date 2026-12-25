// Adds build-time values to app.json. BEYONDREP_APP_PASSCODE is fetched with GitHub OIDC during the
// TestFlight upload build only (see ios-testflight.yml); it is never written to the repository.
// BEYONDREP_WIDGET=1 adds the Home/Lock Screen widget target (mobile/targets/widget) and the App Group.
// BEYONDREP_WATCH=1 adds the Apple Watch app (mobile/targets/watch); BEYONDREP_COMPLICATION=1 adds its watch face
// complication (mobile/targets/watch-widget) and puts the watch app in the App Group.
// Leave each unset until its App ID and provisioning profile exist in the Apple Developer account,
// otherwise signing fails.
const APP_GROUP = 'group.com.robert.repwright';
// The watch target's Info.plist. @bacons/apple-targets only creates an empty one, so write it here.
// The Health purpose strings are always present: the watch code links HealthKit, and App Store Connect rejects
// any build whose watch app references HealthKit without them (ITMS-90683), even when the feature is off.
// They grant nothing by themselves. Only BEYONDREP_WATCH_HEALTH=1 (watch profile includes HealthKit) turns on the
// watch workout sessions (BeyondRepWorkoutSessions) and their background mode. Generated at prebuild, not in git.
// Since 2026-12-19 the watch profile includes HealthKit, so TestFlight uploads build with watch workout sessions on.
function watchInfoPlist(health) {
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const session = health ? `
  <key>BeyondRepWorkoutSessions</key>
  <true/>
  <key>WKBackgroundModes</key>
  <array><string>workout-processing</string></array>` : '';
  const body = `${session}
  <key>NSMicrophoneUsageDescription</key>
  <string>${esc('BeyondRep listens when you tap Coach, so you can log sets and ask questions by voice.')}</string>
  <key>NSHealthShareUsageDescription</key>
  <string>${esc('BeyondRep reads your heart rate during workouts to show it live and record it with your sets.')}</string>
  <key>NSHealthUpdateUsageDescription</key>
  <string>${esc('BeyondRep saves your workouts, with heart rate and calories, to Apple Health.')}</string>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>${body}
</dict>
</plist>
`;
}
function writeWatchInfoPlist(health) {
  const fs = require('fs'), path = require('path');
  const dir = path.join(__dirname, 'targets', 'watch');
  if (!fs.existsSync(dir)) return;
  fs.writeFileSync(path.join(dir, 'Info.plist'), watchInfoPlist(health));
}

module.exports = ({ config }) => {
  const widget = process.env.BEYONDREP_WIDGET === '1';
  const appleSignIn = process.env.BEYONDREP_APPLE_SIGNIN === '1';
  const watch = process.env.BEYONDREP_WATCH === '1';
  // The watch face complication lives inside the watch app, so it needs the watch app too.
  const complication = watch && process.env.BEYONDREP_COMPLICATION === '1';
  if (watch) writeWatchInfoPlist(process.env.BEYONDREP_WATCH_HEALTH === '1');
  // Order matters: Expo runs these target steps in reverse, and the complication must be embedded after the
  // watch app target exists (otherwise it falls back to the iPhone app). So the complication is listed first.
  const targets = [...(complication ? ['watch-widget'] : []), ...(widget ? ['widget'] : []), ...(watch ? ['watch'] : [])];
  const match = targets.length > 1 ? `{${targets.join(',')}}` : targets[0];
  // The workflow enables this only when the selected distribution profile
  // contains the capability. Remove any stale generated/base entitlement when
  // it does not, so an older prebuild cannot make archive signing fail.
  const entitlements = { ...(config.ios?.entitlements || {}) };
  if (appleSignIn) entitlements['com.apple.developer.applesignin'] = ['Default'];
  else delete entitlements['com.apple.developer.applesignin'];
  return {
    ...config,
    plugins: [...(config.plugins || []), ...(targets.length ? [['@bacons/apple-targets', { match }]] : [])],
    // The workout Live Activity (Lock Screen and Dynamic Island) is drawn by the widget extension, so it ships
    // with the widget and needs no App ID or profile of its own, only this Info.plist key.
    ios: {
      ...config.ios,
      entitlements: { ...entitlements,
        ...(widget ? { 'com.apple.security.application-groups': [APP_GROUP] } : {}) },
      ...(widget ? { infoPlist: { ...(config.ios?.infoPlist || {}), NSSupportsLiveActivities: true } } : {}),
    },
    extra: { ...(config.extra || {}), appPass: process.env.BEYONDREP_APP_PASSCODE || '', widget, watch, liveActivity: widget,
      watchHealth: watch && process.env.BEYONDREP_WATCH_HEALTH === '1', appleSignIn },
  };
};
module.exports.watchInfoPlist = watchInfoPlist;
