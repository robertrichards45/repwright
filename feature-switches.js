// RW-P53.05: per-feature kill switches for experimental features, set without a code change:
//   RW_DISABLED_FEATURES=live-voice,cloud-voice,camera,photo-import
// Unknown names are ignored (and reported) so a typo can't switch off something else. Manual logging,
// timers and saved data never depend on these.
const FEATURES = Object.freeze({
  "live-voice": "Live voice",
  "cloud-voice": "Cloud coach voice",
  "camera": "Camera rep counting",
  "form-check": "Check My Form",
  "photo-import": "AI photo and screenshot reading",
  "watch-voice": "Talk to Coach on the watch",
});
function featureSwitches(env = process.env) {
  const named = String(env.RW_DISABLED_FEATURES || "").split(",").map(x => x.trim().toLowerCase()).filter(Boolean);
  const disabled = [...new Set(named.filter(x => Object.hasOwn(FEATURES, x)))].sort();
  const unknown = named.filter(x => !Object.hasOwn(FEATURES, x));
  const off = name => disabled.includes(name);
  // Which switch, if any, blocks an API request.
  function blocks(path, body) {
    if (path === "/api/live-coach" && off("live-voice")) return "live-voice";
    if ((path === "/api/voice" || path === "/api/guided-voice") && off("cloud-voice")) return "cloud-voice";
    if (path === "/api/watch-coach" && off("watch-voice")) return "watch-voice";
    if (path === "/api/ai" && off("photo-import") && Array.isArray(body?.images) && body.images.length) return "photo-import";
    return null;
  }
  const message = name => `${FEATURES[name]} is turned off right now. Everything else, including manual logging, still works.`;
  return {disabled, unknown, off, blocks, message};
}
module.exports = {featureSwitches, FEATURES};
