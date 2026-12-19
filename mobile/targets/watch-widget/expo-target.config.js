// BeyondRep watch face complication (WidgetKit on watchOS), embedded in the watch app. Built only when
// BEYONDREP_COMPLICATION=1 (with BEYONDREP_WATCH=1), because it needs its own App ID and profile and the App Group
// on both the watch app and this extension. The watch app writes the phone's latest status to the App Group.
/** @type {import('@bacons/apple-targets/app.plugin').Config} */
module.exports = {
  type: 'watch-widget',
  name: 'BeyondRepComplication',
  displayName: 'BeyondRep',
  bundleIdentifier: '.watchkitapp.complication',
  deploymentTarget: '10.0',
  colors: {
    $accent: { color: '#D20F2A', darkColor: '#D20F2A' },
  },
  entitlements: { 'com.apple.security.application-groups': ['group.com.robert.repwright'] },
};
