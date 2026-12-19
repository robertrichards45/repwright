// BeyondRep Apple Watch app (watchOS, SwiftUI). Built only when BEYONDREP_WATCH=1 (see app.config.js), because it
// needs its own App ID (com.robert.repwright.watchkitapp) and provisioning profile in the owner's Apple Developer account.
// The phone sends it today's workout and the live set through WatchConnectivity (modules/beyondrep-watch).
// With BEYONDREP_COMPLICATION=1 it also joins the App Group so the watch face complication can read the same status.
/** @type {import('@bacons/apple-targets/app.plugin').Config} */
module.exports = {
  type: 'watch',
  name: 'BeyondRepWatch',
  displayName: 'BeyondRep',
  bundleIdentifier: '.watchkitapp',
  deploymentTarget: '10.0',
  icon: '../../assets/icon.png',
  colors: {
    $accent: { color: '#D20F2A', darkColor: '#D20F2A' },
  },
  ...(process.env.BEYONDREP_COMPLICATION === '1'
    ? { entitlements: { 'com.apple.security.application-groups': ['group.com.robert.repwright'] } } : {}),
};
