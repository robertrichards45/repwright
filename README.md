# BeyondRep

Personal strength-training app: offline workout logger, your imported program, progress reviews, exercise library, plate/warm-up calculator, and an on-device camera coach for bodyweight squats.

## Install on your iPhone (same way as Alice)
1. A push to `main` that changes `mobile/**` builds the unsigned `BeyondRep.ipa`. For a manual build, open GitHub Actions → **BeyondRep iPhone IPA** → **Run workflow**. Web-only changes do not start an IPA build.
2. Open the successful run, download the `BeyondRep-iPhone-IPA` artifact, and unzip it.
3. On your PC, open **Sideloadly**, plug in your iPhone, drag in `BeyondRep.ipa`, sign in with your Apple ID, **Start**.
4. On the iPhone: Settings → General → VPN & Device Management → trust your Apple ID. Free Apple IDs need a re-sign every 7 days.

The iPhone app wraps the web app and adds rest notifications on the lock screen, haptics, keep-screen-awake during workouts, and the share sheet for exports. An installed wrapper loads the deployed Railway app. For a web-only update, reopen it; if it still looks old, use **Settings → Reload app update** when online. You can also open the Railway link in Safari → Share → Add to Home Screen.

For a no-AI check, open **More → Help & status → Device voice check**. Play the test tone first on the speaker and then on your headphones. The separate 10-second check shows whether the timer reaches zero; it does not start a workout or play a background alert. Test microphone is available only in a supported installed wrapper. These checks do not certify lock-screen, AirPods, or Watch behavior.

## Run it on your Windows PC
1. Install Node.js 24 (nodejs.org). Production is pinned to Node 24 through `engines` in package.json.
2. In this folder: `npm install` then `npm start`
3. Open http://localhost:3000

## Server settings (Railway → service → Variables)
| Variable | Purpose |
|---|---|
| `OPENAI_API_KEY` | Enables the AI coach, session adjustments and meal estimates with OpenAI. Takes precedence if both providers have keys. |
| `OPENAI_REALTIME_MODEL` | Optional Live Coach voice model override. Defaults to `gpt-realtime-1.5`. |
| `OPENAI_MODEL` | Optional vision-capable model override. Defaults to `gpt-4.1-mini`. |
| `ANTHROPIC_API_KEY` | Alternative provider for the same features. |
| `APP_PASSCODE` | Required on AI requests so strangers can't use your key. Enter it once in BeyondRep → Settings → AI. |
| `ANTHROPIC_MODEL` | Optional model override. |
| `OPENAI_MODEL_<ROLE>` / `ANTHROPIC_MODEL_<ROLE>` | Optional per-role model: `DIALOGUE` (Coach chat), `TEXT`, `PLANNING` (program design), `STRUCTURED`, `VISION` (photos and workout screenshots). Unset roles use the main model; a failing override falls back once to the main model. Remove the variable to roll back. |
| `RW_DISABLED_FEATURES` | Optional kill switches for experimental features, comma-separated: `live-voice`, `cloud-voice`, `camera`, `photo-import`. Switched-off features are refused by the server, listed in `/api/health`, and shown as "turned off right now" in the app; manual logging, timers and saved data are unaffected. Unknown names are ignored. `RW_AI_PAUSED=true` still pauses all AI. |
| `RW_REPLACEMENT_TEXT_MODEL`, `RW_REPLACEMENT_SPEECH_MODEL` | Optional: the models Settings → Model check compares against the current ones (defaults `gpt-6-luna` and `gpt-realtime-2.1-mini`, OpenAI's announced replacements). Comparing changes nothing; switching is done with `OPENAI_MODEL` and `RW_STAGING_REALTIME_SPEECH=1`. |

## Data & privacy
- Workouts, programs, notes, food logs and clips are stored **only on the device** (IndexedDB). Export backups from Progress or Settings.
- Camera analysis runs on the phone (MediaPipe). Nothing is uploaded.
- AI features are opt-in per provider and send only what each feature needs. API keys stay on the server.

## Tests
- `npm test` — all unit and server tests (squat analysis, AI provider and limits, voice, progression, imports, records, feature switches, graceful shutdown and more).
- `test/*.py` — Chromium acceptance suites (Playwright). Start local servers first: `PORT=3187 node server.js`, `PORT=3123 node server.js`, and `PORT=3188 RW_FEEDBACK_FILE=/tmp/fb.jsonl node server.js` (problem reports). Each suite exits non-zero on failure.
- CI: `.github/workflows/phase2-browser.yml` and `.github/workflows/full-browser.yml` together run every suite; `docs/SCENARIO_COVERAGE.md` maps suites to scenarios.

## Version 1.1

Progress photos, dated comparisons, optional AI visual reviews, and password-encrypted photo exports are under Progress Photos in More. Photos stay in a separate local store and are excluded from ordinary training backups and trainer exports. Save an encrypted photo archive before deleting the app or clearing its data.

Build a Program supports equipment and exclusion filters, schedule selection, offline generation, and optional AI design. Review validates exercise IDs, restrictions, and estimated session time before activation. Program Reviews compare the first two and latest two available non-overlapping weeks. Plan includes a working-set balance view. Reusable blocks can be saved and inserted from the day editor.

Nutrition includes barcode photo reading, Open Food Facts lookup, editable servings in grams, and saved meals.

Known remaining features include cross-device accounts and sync, Apple Health, Apple Watch controls, direct Alice integration, additional camera movements and licensed exercise demonstration videos. These require further implementation or provider/device access. Physical iPhone camera accuracy has not been verified.

## Version 1.2

The routine builder accepts a specific outcome and preferred exercises. AI previews explain the structure and suggest a benchmark. Equipment and movement exclusions still gate all exercise selections. Free-text goals and preferences are shared with the AI provider only when using the AI builder with consent.

Workout Music plays audio files selected from the device. It also opens Spotify or Apple Music, where the user can choose what plays. The iPhone wrapper supports these links in version 1.2 and later.

Hands-free Coach confirms each strength set before logging it. Spoken encouragement and feedback-based rep adjustment are separate options. “Too easy” and “too hard” adjust only unfilled working sets within the programmed rep range. Recent feedback can prefill the next session in the same program, within that session’s rep range. Voice input depends on the browser or device speech service. Typed commands are available when that service is unavailable. AI-generated encouragement offers Calm, Motivational, Intense, and Gym Bro styles.

Exercise illustrations: Exercise data by [RepDB (repdb.co)](https://repdb.co). The images are downloaded from a pinned commit of RepDB's free dataset by `scripts/fetch-exercise-art.js` during `npm install` and are not stored in this repository (RepDB's terms forbid republishing them). See `public/exercise-art/ATTRIBUTION.md`.

The exercise library imports written reference entries from [Free Exercise DB](https://github.com/yuhonas/free-exercise-db), pinned to the source revision in `tools/import-exercise-library.mjs`. These entries support manual logging. Automatic programs and substitutions use Repwright’s reviewed catalog.

The original handoff also calls for actionable lock-screen controls, additional exercise demos and camera movements, and a hands-free progress-photo countdown. Current integrations are Strong file import and export, Lose It! CSV import, and calendar file export. Direct Alice, Strong and Lose It! sync remain open.

Live Coach is available from **Talk to Coach** on Coach and during a workout. It streams microphone audio to OpenAI only after you start a call. It can answer questions, follow up and take interruptions. It uses your training plan and recent workouts, plus a snapshot of the current workout when you start the conversation. Voice set logging stays available separately.

Guided Coach is opt-in for each workout. Use Voice check-in in the updated iPhone app or add a shortcut called **Workout Coach Check-in** with one **Open URLs** action pointed at `repwright://coach/check-in`. Say “Siri, Workout Coach Check-in” while your iPhone is unlocked. After the check-in starts, say “I did six at 135 pounds.” Wake it again and say “confirm” to log the set. A custom phrase can invoke the same shortcut through iPhone Vocal Shortcuts. iOS listens for that phrase if you enable the feature. Repwright itself keeps its mic closed between check-ins.

Use the microphone on a headset in a noisy gym. BeyondRep requires on-device dictation for guided voice commands, enables echo processing, and discards low-confidence recognition. A separate confirmation protects set logs and future load changes. Spoken cues mix with other iPhone audio. Guided voice, camera review, and periodic cardio cues run while Repwright is open. This mode has a typed check-in alongside the ordinary manual logger.

After a lift, say “that felt too easy” or “that felt too hard” for a possible small load change. BeyondRep reads the completed set, program target, and available high-confidence camera timing before making a suggestion. Visible slowing prompts a check-in and can block an increase. The camera does not measure effort or identify the correct weight on its own. Confirmed suggestions prefill blank working sets for that exercise in future workouts of the same program. Use the exercise menu to forget a saved guided load.

The current web update adds the Today shortcut for AI Coach, a manual audio player for AI previews, a 10-second progress-photo camera timer, beta side-view push-up tracking, and load suggestions after two comparable sessions at manageable recorded effort.

(The internal bundle ID stays `com.robert.repwright` so the installed app updates in place and keeps its data.)
