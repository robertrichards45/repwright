# Workout sound, December 29

The phone has one shared audio session. The Watch has its own. Playback state alone cannot identify who paused another app. Only explicit player controls can request transport changes. Reading status for a wake or dictation diagnostic never starts music.

| Source | Owner and arbitration | Failure or handoff |
| --- | --- | --- |
| Calls, Siri, alarms | The system preempts the native player and capture. Interruptions invalidate the web lease and stop the current clip. | End restores eligibility. Never issue a player resume. |
| AirPods, route or service reset | BeyondRepMusicModule filters its own category events. App.tsx resets wake backoff on real route changes. | Check reconnection and volume on hardware. |
| Live Coach | WebRTC owns the system microphone during conversation. Live streams bypass the file player. | End returns session configuration to CoachAudio. WebKit routing requires hardware proof. |
| Wake, dictation | guided-native serializes capture, keeps passive recognition on-device and uses the mixed play-and-record route with A2DP. | Speech defers wake. Dictation excludes a competing file. Workout music stays open without restarting wake on Done. |
| Speech and tones | native-audio routes Web Audio, synthesis and clips through guided-native to CoachAudio. A tone cannot steal speech. Only a matching player or utterance can finish. Phone-voice fallback uses the best installed English voice (`coachVoice()`). | Drop `.duckOthers` before `notifyOthersOnDeactivation`, settle 350 ms before re-arming `ensure()` (guarded against calls/speech/duck), and hold wake restart for `POST_SPEECH_WAKE_COOLDOWN_MS` (2.2 s) after ducked speech. Discard stale delegates. No music commands on failure. |
| Rest | Each scheduled notification has an ID and deadline. An opted-in foreground page owns speech. The corresponding banner cannot play its own sound. | Locked phone uses the generated sound if available. Older pages retain notification delivery. Focus, lock, lost notification permissions and transition timing need device checks. |
| Warm-up and intervals | app.js and guided-session own deadlines. Cues use the same native output. | No timer or set save waits for a voice provider. |
| Apple Music, Spotify, imported tracks | Apple player commands stay explicit. Spotify remains external. The file music player is distinct from cue clips. | Neither background player has to be restarted by Coach. Test headset pauses as well as app taps. |
| Watch | VoiceCoach uses mixed capture, short ducked playback and releases the Watch session. | A stale download or player cannot end another reply. Test with and without phone nearby. |

Keep Android audio focus and notification handling behind the bridge capabilities. The shared lease and user-pause policy apply there too. Do not add transcripts, audio, playlist details or device names to diagnostics. Source checks and simulated bridges cannot establish acoustic performance.
