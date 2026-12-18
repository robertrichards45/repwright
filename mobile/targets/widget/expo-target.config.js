// BeyondRep Home and Lock Screen widget (WidgetKit). Built only when BEYONDREP_WIDGET=1 (see app.config.js),
// because it needs the App Group and a widget provisioning profile in the owner's Apple Developer account.
/** @type {import('@bacons/apple-targets/app.plugin').Config} */
module.exports = {
  type: 'widget',
  name: 'BeyondRepWidget',
  displayName: 'BeyondRep',
  bundleIdentifier: '.workout-widget',
  deploymentTarget: '17.0',
  colors: {
    $accent: { color: '#D20F2A', darkColor: '#D20F2A' },
    $widgetBackground: { color: '#0B0B0C', darkColor: '#0B0B0C' },
  },
  entitlements: { 'com.apple.security.application-groups': ['group.com.robert.repwright'] },
};
