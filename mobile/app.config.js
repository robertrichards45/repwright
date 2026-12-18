// Adds build-time values to app.json. BEYONDREP_APP_PASSCODE is fetched with GitHub OIDC during the
// TestFlight upload build only (see ios-testflight.yml); it is never written to the repository.
module.exports = ({ config }) => ({
  ...config,
  extra: { ...(config.extra || {}), appPass: process.env.BEYONDREP_APP_PASSCODE || '' },
});
