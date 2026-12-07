// Generates docs/VOICE_MATRIX.md from the personality registry (RW-VOICE.37). Run: node scripts/voice-matrix.cjs
const fs = require("node:fs"), path = require("node:path");
const P = require("../public/coach-personalities.js");
const {voices} = require("../public/guided-coach.js");
function render() {
  const rows = P.ids.map(id => `| ${P.labels[id]} | \`${id}\` | ${P.get(id).autoVoice} | ${["low","normal","high"].map(i => P.speedFor(id, i)).join(" / ")} | ${P.deviceRateFor(id, "normal")} | yes | yes | yes | not yet | not yet |`);
  return `# BeyondRep voice and personality matrix

Generated from \`public/coach-personalities.js\` by \`node scripts/voice-matrix.cjs\`; \`test/voice-matrix.test.cjs\` fails if this file is out of date.

Voices (any voice can be paired with any personality; "Auto" uses the personality's pairing): ${voices.join(", ")}.

| Personality | ID | Auto voice | AI speech speed (low / normal / high intensity) | Phone-voice rate | Configured | Implemented | Fixture-tested (all 10 voices x 3 intensities) | Live-provider listened | Device-verified (iPhone + headphones) |
|---|---|---|---|---|---|---|---|---|---|
${rows.join("\n")}

## Paths and failure behaviour

| Path | Engine | When it is used | If it fails |
|---|---|---|---|
| Guided Coach cues | AI speech (server, gpt-4o-mini-tts) | AI voice available, passcode set | Server answers 502; phone voice speaks the cue at the personality's rate, disclosed once |
| Recurring cues ("How did that set feel?") | Same, cached per voice/style/intensity on /data/audio-cache | Fixed, non-personal lines only | Cache read/write errors are ignored and fresh speech is generated |
| Voice previews | AI speech, cached | Settings → Preview this Coach | Error message; nothing is played |
| Live Coach | OpenAI Realtime | Online, AI consent, OpenAI provider | Conversation ends with a plain message; workout logging continues |
| Offline / no AI | Phone voice (speechSynthesis) | No connection or AI off | Status text only if the phone has no voice |
| Interval countdown | Phone voice, tick if busy | Cardio intervals, setting on | Silent if sound is off |

Failure cases covered by tests: provider refusal (400), expired model (404), rate limit (429), offline, timeout, non-audio or empty responses, unknown voice or personality, unwritable cache.
Live listening and device checks are owner tasks (RW-VOICE.29, RW-VOICE.30).
`;
}
if (require.main === module) fs.writeFileSync(path.join(__dirname, "..", "docs", "VOICE_MATRIX.md"), render());
module.exports = {render};
