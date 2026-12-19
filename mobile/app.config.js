// Adds build-time values to app.json. BEYONDREP_APP_PASSCODE is fetched with GitHub OIDC during the
// TestFlight upload build only (see ios-testflight.yml); it is never written to the repository.
// BEYONDREP_WIDGET=1 adds the Home/Lock Screen widget target (mobile/targets/widget) and the App Group.
// BEYONDREP_WATCH=1 adds the Apple Watch app (mobile/targets/watch); BEYONDREP_COMPLICATION=1 adds its watch face
// complication (mobile/targets/watch-widget) and puts the watch app in the App Group.
// Leave each unset until its App ID and provisioning profile exist in the Apple Developer account,
// otherwise signing fails.
const APP_GROUP = 'group.com.robert.repwright';
module.exports = ({ config }) => {
  const widget = process.env.BEYONDREP_WIDGET === '1';
  const watch = process.env.BEYONDREP_WATCH === '1';
  // The watch face complication lives inside the watch app, so it needs the watch app too.
  const complication = watch && process.env.BEYONDREP_COMPLICATION === '1';
  // Order matters: Expo runs these target steps in reverse, and the complication must be embedded after the
  // watch app target exists (otherwise it falls back to the iPhone app). So the complication is listed first.
  const targets = [...(complication ? ['watch-widget'] : []), ...(widget ? ['widget'] : []), ...(watch ? ['watch'] : [])];
  const match = targets.length > 1 ? `{${targets.join(',')}}` : targets[0];
  return {
    ...config,
    plugins: [...(config.plugins || []), ...(targets.length ? [['@bacons/apple-targets', { match }]] : [])],
    // The workout Live Activity (Lock Screen and Dynamic Island) is drawn by the widget extension, so it ships
    // with the widget and needs no App ID or profile of its own, only this Info.plist key.
    ios: widget ? {
      ...config.ios,
      entitlements: { ...(config.ios?.entitlements || {}), 'com.apple.security.application-groups': [APP_GROUP] },
      infoPlist: { ...(config.ios?.infoPlist || {}), NSSupportsLiveActivities: true },
    } : config.ios,
    extra: { ...(config.extra || {}), appPass: process.env.BEYONDREP_APP_PASSCODE || '', widget, watch, liveActivity: widget },
  };
};
