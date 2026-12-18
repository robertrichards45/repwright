// Adds build-time values to app.json. BEYONDREP_APP_PASSCODE is fetched with GitHub OIDC during the
// TestFlight upload build only (see ios-testflight.yml); it is never written to the repository.
// BEYONDREP_WIDGET=1 adds the Home/Lock Screen widget target (mobile/targets/widget) and the App Group.
// Leave it unset until the App Group and widget provisioning profile exist in the Apple Developer account,
// otherwise signing fails.
const APP_GROUP = 'group.com.robert.repwright';
module.exports = ({ config }) => {
  const widget = process.env.BEYONDREP_WIDGET === '1';
  return {
    ...config,
    plugins: [...(config.plugins || []), ...(widget ? ['@bacons/apple-targets'] : [])],
    ios: widget ? {
      ...config.ios,
      entitlements: { ...(config.ios?.entitlements || {}), 'com.apple.security.application-groups': [APP_GROUP] },
    } : config.ios,
    extra: { ...(config.extra || {}), appPass: process.env.BEYONDREP_APP_PASSCODE || '', widget },
  };
};
