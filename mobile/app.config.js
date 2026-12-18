// Adds build-time values to app.json. BEYONDREP_APP_PASSCODE comes from a GitHub Actions secret during the
// TestFlight upload build only; it is never written to the repository.
module.exports = ({ config }) => ({
  ...config,
  extra: { ...(config.extra || {}), appPass: process.env.BEYONDREP_APP_PASSCODE || '' },
});
