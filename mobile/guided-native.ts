import { AppState } from 'react-native';
import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import { ExpoSpeechRecognitionModule as recognition } from 'expo-speech-recognition';

import { coachWakePhrase, matchesCoachWake, parseCoachWake, WAKE_COOLDOWN_MS } from './coach-wake';
import { nativeAudioAvailable, audioPrepare, audioPlay, audioPlayFile, audioSpeak, audioStop, audioTone, audioBusy, appleMusicState, guardAppleMusicAcrossMicStart } from './music-native';

type ListenResult = { text: string } | { notice: string };
type NativeAudioState = 'idle' | 'wake' | 'listen' | 'cue' | 'interrupted';

const HANDOFF_SETTLE_MS = 180;
const MIN_WAKE_BACKOFF_MS = 1000;
const MAX_WAKE_BACKOFF_MS = 15000;
const INTERIM_WAKE_SETTLE_MS = 550;
const POST_SPEECH_WAKE_COOLDOWN_MS = 2200;
const WAKE_RENEW_MS = 10 * 60 * 1000;

let audioState: NativeAudioState = 'idle';
let stopListening: (() => void) | undefined;
let stopPlayer: (() => void) | undefined;
let playbackId = 0;
let wakeStop: (() => void) | undefined;
let wakeNextAt = 0;
let wakeMicReleasedAt = 0;
let wakeLastTriggeredAt = 0;
let wakeFailures = 0;
let ignoreWakeUntil = 0;
let cueGeneration = 0;
function suppressWakeResult() {
  return nativeAudioAvailable && (!!stopPlayer || audioBusy() || Date.now() < ignoreWakeUntil);
}

export function getNativeAudioState(): NativeAudioState {
  return audioState;
}

export function resetWakeBackoff() {
  wakeFailures = 0;
  wakeNextAt = 0;
}

// No transcript is retained or delivered to the web app. Only a matched
// wake phrase (and optional trailing command) emits the event.
export function stopCoachWake() {
  const wasListening = !!wakeStop;
  wakeStop?.();
  return wasListening;
}

export async function requestCoachWakePermission() {
  try {
    if (AppState.currentState !== 'active' || !recognition.supportsOnDeviceRecognition()) return false;
    return (await recognition.requestPermissionsAsync()).granted;
  } catch {
    return false;
  }
}

export type WakeStatusEvent = {
  status: 'listening' | 'standby' | 'error';
  nextAt?: number;
  reason?: string;
};

export async function listenForCoachWake(
  name: string,
  matched: (detail?: { trailingCommand?: string | null }) => void,
  onStatus?: (ev: WakeStatusEvent) => void
) {
  const phrase = coachWakePhrase(name);
  if (
    !phrase ||
    wakeStop ||
    stopListening ||
    stopPlayer ||
    audioState === 'cue' ||
    audioState === 'listen' ||
    Date.now() < wakeNextAt ||
    Date.now() < ignoreWakeUntil ||
    AppState.currentState !== 'active'
  ) {
    return;
  }

  let started = false;
  let finished = false;
  let startedAt = 0;
  const subscriptions: { remove: () => void }[] = [];
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let interimWake: ReturnType<typeof setTimeout> | undefined;

  function finish(hit: { trailingCommand?: string | null } | null = null, terminal = false) {
    if (finished) return;
    finished = true;
    clearTimeout(timeout);
    clearTimeout(interimWake);
    subscriptions.forEach(sub => {
      try {
        sub.remove();
      } catch {}
    });
    wakeStop = undefined;
    if (audioState === 'wake') audioState = 'idle';
    wakeNextAt = Date.now() + 1200;
    if (started) {
      wakeMicReleasedAt = Date.now();
      if (!terminal) {
        try {
          recognition.abort();
        } catch {}
      }
    }
    if (hit && AppState.currentState === 'active') {
      wakeLastTriggeredAt = Date.now();
      try {
        matched(hit);
      } catch {}
    }
  }

  wakeStop = () => finish();

  function ended(error = false, reason = '') {
    if (finished) return;
    if (!started || Date.now() - startedAt < 5000) wakeFailures++;
    else wakeFailures = 0;
    finish(null, true);
    if (wakeFailures || error) {
      const exponent = Math.min(4, Math.max(0, wakeFailures - 1));
      wakeNextAt = Date.now() + Math.min(MAX_WAKE_BACKOFF_MS, MIN_WAKE_BACKOFF_MS * 2 ** exponent);
      try { onStatus?.({ status: 'error', nextAt: wakeNextAt, reason: reason || 'recognition_error' }); } catch {}
    } else {
      try { onStatus?.({ status: 'standby', nextAt: wakeNextAt, reason: 'session_ended' }); } catch {}
    }
  }

  try {
    if (!recognition.supportsOnDeviceRecognition()) {
      finish();
      wakeNextAt = Date.now() + 10000;
      try { onStatus?.({ status: 'error', nextAt: wakeNextAt, reason: 'on_device_unavailable' }); } catch {}
      return;
    }
    const permission = await recognition.getPermissionsAsync();
    if (finished) return;
    if (!permission.granted || stopListening || stopPlayer || AppState.currentState !== 'active') {
      finish();
      wakeNextAt = Date.now() + 8000;
      try { onStatus?.({ status: permission.granted ? 'standby' : 'error', nextAt: wakeNextAt, reason: permission.granted ? 'busy' : 'permission_denied' }); } catch {}
      return;
    }

    audioState = 'wake';
    subscriptions.push(
      recognition.addListener('result', event => {
        const result = event?.results?.[0];
        if (!result || finished) return;
        // Coach's own voice or a timer tone isn't the person saying the wake phrase.
        clearTimeout(interimWake);
        if (suppressWakeResult()) return;
        const isFinal = event.isFinal === true;
        if (typeof parseCoachWake === 'function') {
          const match = parseCoachWake(name, result.transcript, result.confidence, isFinal, {
            allowInterim: true,
            lastTriggeredAt: wakeLastTriggeredAt,
            cooldownMs: typeof WAKE_COOLDOWN_MS === 'number' ? WAKE_COOLDOWN_MS : 1500,
          });
          if (match.matched && isFinal) {
            wakeFailures = 0;
            finish({ trailingCommand: match.trailingCommand });
          } else if (match.matched && match.isExact && result.confidence >= 0.85) {
            // Allow a short pause to settle, but cancel on any continuation.
            // Only a final transcript can supply command words.
            const generation = cueGeneration;
            interimWake = setTimeout(() => {
              if (generation !== cueGeneration || suppressWakeResult()) return;
              if (finished || AppState.currentState !== 'active') return;
              wakeFailures = 0;
              finish({ trailingCommand: null });
            }, INTERIM_WAKE_SETTLE_MS);
          }
        } else if (matchesCoachWake(name, result.transcript, result.confidence, isFinal)) {
          wakeFailures = 0;
          finish({ trailingCommand: null });
        }
      }),
      recognition.addListener('end', () => ended(false, 'session_renew')),
      recognition.addListener('error', (ev: any) => ended(true, String(ev?.error || ev?.message || 'speech_error')))
    );

    // Renew the passive session only rarely. Every restart stops and restarts the microphone engine, and each one
    // can make music in AirPods skip (owner report 2026-12-22: music still cutting out). It used to renew every
    // 65 seconds; on-device recognition has no one-minute limit, and iOS ending a session restarts it anyway.
    timeout = setTimeout(() => {
      finish();
      try { onStatus?.({ status: 'standby', nextAt: wakeNextAt, reason: 'periodic_renew' }); } catch {}
    }, WAKE_RENEW_MS);

    // Passive wake does not play speech. Keep voice-processing off and use A2DP + Bluetooth + mixWithOthers
    // so external music (Apple Music / Spotify) continues playing cleanly while Bluetooth headset mics work.
    if (nativeAudioAvailable) {
      await audioPrepare();
      if (finished || AppState.currentState !== 'active') { finish(); return; }
    }
    const musicBefore = await appleMusicState();
    if (finished || AppState.currentState !== 'active') { finish(); return; }
    started = true;
    startedAt = Date.now();
    guardAppleMusicAcrossMicStart(musicBefore, () => AppState.currentState === 'active', 'wake');
    recognition.start({
      lang: 'en-US',
      requiresOnDeviceRecognition: true,
      continuous: true,
      interimResults: true,
      contextualStrings: [phrase],
      addsPunctuation: false,
      iosVoiceProcessingEnabled: false,
      iosCategory: {
        category: 'playAndRecord',
        mode: 'default',
        categoryOptions: ['defaultToSpeaker', 'allowBluetoothA2DP', 'mixWithOthers'],
      },
    });
    try { onStatus?.({ status: 'listening' }); } catch {}
  } catch {
    ended(true);
  }
}

export function stopGuidedPlayback() {
  playbackId++;
  stopPlayer?.();
}

export function stopGuidedNative() {
  stopCoachWake();
  stopGuidedPlayback();
  stopListening?.();
  if (audioState !== 'idle') audioState = 'idle';
}

export async function listenOnce(dispatch: (result: ListenResult) => void, preserveMusic = false) {
  if (stopListening || AppState.currentState !== 'active') {
    dispatch({ notice: 'The microphone is busy. Try again when ready.' });
    return;
  }
  const interruptedWake = stopCoachWake();
  stopGuidedPlayback();

  let finished = false;
  let started = false;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const subscriptions: { remove: () => void }[] = [];

  function finish(result?: ListenResult, terminal = false) {
    if (finished) return;
    finished = true;
    clearTimeout(timeout);
    subscriptions.forEach(sub => {
      try {
        sub.remove();
      } catch {}
    });
    stopListening = undefined;
    if (audioState === 'listen') audioState = 'idle';
    if (started && !terminal) {
      try {
        recognition.abort();
      } catch {}
    }
    if (result) {
      try {
        dispatch(result);
      } catch {}
    }
  }

  stopListening = () => finish();

  try {
    const elapsedSinceWake = Date.now() - wakeMicReleasedAt;
    const handoffDelay = interruptedWake
      ? HANDOFF_SETTLE_MS
      : Math.max(0, HANDOFF_SETTLE_MS - elapsedSinceWake);
    if (handoffDelay > 0) await new Promise(resolve => setTimeout(resolve, handoffDelay));
    if (finished) return;

    if (!recognition.supportsOnDeviceRecognition()) {
      finish({ notice: 'On-device dictation is unavailable. Type your check-in.' });
      return;
    }
    const permission = await recognition.requestPermissionsAsync();
    if (finished) return;
    if (!permission.granted || AppState.currentState !== 'active') {
      finish({ notice: 'Allow microphone and speech recognition access, or type your check-in.' });
      return;
    }

    audioState = 'listen';
    subscriptions.push(
      recognition.addListener('result', event => {
        const result = event?.results?.[0];
        if (!event.isFinal || !result?.transcript?.trim()) return;
        if (typeof result.confidence === 'number' && result.confidence >= 0 && result.confidence < 0.62) {
          finish({ notice: 'I couldn’t separate that command from the background. Try again or type it.' });
          return;
        }
        finish({ text: result.transcript.trim().slice(0, 1200) });
      }),
      recognition.addListener('end', () => finish({ notice: 'I didn’t hear a clear command. Check in again or type it.' }, true)),
      recognition.addListener('error', () => finish({ notice: 'Voice check-in was interrupted. Try again or type it.' }, true))
    );

    timeout = setTimeout(() => finish({ notice: 'Mic off. Check in again when you’re ready.' }), 8000);
    const musicBefore = preserveMusic ? await appleMusicState() : null;
    // Cancelled or backgrounded while Apple Music's state was being read: the capture is already finished and its
    // listeners are gone, so the microphone must not start (Codex P2 on #1320).
    if (finished || AppState.currentState !== 'active') { finish(); return; }
    started = true;
    if (preserveMusic) guardAppleMusicAcrossMicStart(musicBefore, () => AppState.currentState === 'active', 'listen');
    recognition.start({
      lang: 'en-US',
      requiresOnDeviceRecognition: true,
      continuous: false,
      interimResults: false,
      addsPunctuation: false,
      iosVoiceProcessingEnabled: !preserveMusic,
      iosCategory: preserveMusic
        ? { category: 'playAndRecord', mode: 'default', categoryOptions: ['defaultToSpeaker', 'allowBluetoothA2DP', 'mixWithOthers'] }
        : { category: 'playAndRecord', categoryOptions: ['mixWithOthers', 'allowBluetooth', 'allowBluetoothA2DP', 'defaultToSpeaker'] },
    });
  } catch {
    finish({ notice: 'On-device dictation could not start. Type your check-in.' });
  }
}

// Plays a sound file already on the phone (Coach's rest-over line) the same way as a Coach cue: other music is
// lowered while it plays and comes back after. Ignores the silent switch, unlike a notification sound.
let modeQueue = Promise.resolve();
function queueCueMode(mode: Parameters<typeof setAudioModeAsync>[0]) {
  const owner = playbackId;
  const pending = modeQueue.then(async () => {
    // A queued duck may outlive its player while the previous session restores.
    if (mode.interruptionMode === 'duckOthers' && (owner !== playbackId || !stopPlayer)) return;
    await setAudioModeAsync(mode);
  });
  modeQueue = pending.catch(() => {});
  return pending;
}

export async function playCoachSoundFile(path: string) {
  if (stopListening || typeof path !== 'string' || !/\/Library\/Sounds\/coach-[A-Za-z0-9-]{1,60}\.caf$/.test(path)) return false;
  if (nativeAudioAvailable) {
    // The clip's promise settles when it ends, but the notification handler has three seconds to answer before iOS
    // plays its own copy on top. A clip that can't start says so at once; one still playing after a moment has started.
    const played = playNativeClip(() => audioPlayFile(path, false), true).catch(() => false);
    return Promise.race([played, new Promise<boolean>(resolve => setTimeout(() => resolve(true), 700))]);
  }
  stopCoachWake();
  wakeNextAt = Date.now() + 1800;
  stopGuidedPlayback();
  const id = playbackId;
  let player: ReturnType<typeof createAudioPlayer> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let subscription: { remove: () => void } | undefined;
  const cleanup = () => {
    clearTimeout(timer);
    subscription?.remove();
    player?.remove();
    player = undefined;
    if (stopPlayer !== cleanup) return;
    stopPlayer = undefined;
    if (audioState === 'cue') audioState = 'idle';
    void queueCueMode({ playsInSilentMode: true, interruptionMode: 'mixWithOthers', allowsRecording: false, shouldPlayInBackground: true }).catch(() => {});
  };
  stopPlayer = cleanup;
  audioState = 'cue';
  try {
    await queueCueMode({ playsInSilentMode: true, interruptionMode: 'duckOthers', allowsRecording: false, shouldPlayInBackground: true });
    if (id !== playbackId || stopListening) { cleanup(); return false; }
    player = createAudioPlayer(path.startsWith('file://') ? path : `file://${path}`);
    subscription = player.addListener('playbackStatusUpdate', status => { if (status.didJustFinish) cleanup(); });
    timer = setTimeout(cleanup, 15000);
    player.play();
    return true;
  } catch {
    cleanup();
    return false;
  }
}

export async function playGuidedCue(base64: string, format: 'mp3' | 'wav' = 'mp3') {
  if (
    stopListening ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(base64) ||
    base64.length > (format === 'wav' ? 3000000 : 1400000)
  ) {
    return;
  }
  if (nativeAudioAvailable) {
    await playNativeClip(() => audioPlay(base64, false), true);
    return;
  }
  stopCoachWake();
  wakeNextAt = Date.now() + 1800;
  stopGuidedPlayback();
  const id = playbackId;
  const file = new File(Paths.cache, `coach-cue-${Date.now()}-${id}.${format}`);
  let player: ReturnType<typeof createAudioPlayer> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let subscription: { remove: () => void } | undefined;

  const cleanup = () => {
    clearTimeout(timer);
    subscription?.remove();
    player?.remove();
    player = undefined;
    if (stopPlayer !== cleanup) return;
    stopPlayer = undefined;
    if (audioState === 'cue') audioState = 'idle';
    // Restore mixWithOthers mode so iOS promptly unducks external music (Apple Music / Spotify).
    void queueCueMode({
      playsInSilentMode: true,
      interruptionMode: 'mixWithOthers',
      allowsRecording: false,
      shouldPlayInBackground: true,
    }).catch(() => {});
    try {
      if (file.exists) file.delete();
    } catch {}
  };

  stopPlayer = cleanup;
  audioState = 'cue';
  try {
    file.create();
    await file.write(base64, { encoding: 'base64' });
    if (id !== playbackId || stopListening) {
      try { if (file.exists) file.delete(); } catch {}
      cleanup();
      return;
    }
    // Duck external music while Coach speaks, then restore on cleanup.
    await queueCueMode({
      playsInSilentMode: true,
      interruptionMode: 'duckOthers',
      allowsRecording: false,
      shouldPlayInBackground: true,
    });
    if (id !== playbackId || stopListening) {
      cleanup();
      return;
    }
    player = createAudioPlayer(file.uri);
    subscription = player.addListener('playbackStatusUpdate', status => {
      if (status.didJustFinish) cleanup();
    });
    timer = setTimeout(cleanup, 40000);
    player.play();
  } catch {
    cleanup();
  }
}

// Native playback in the app's one audio session (owner report 2026-12-28: music still cutting out). No audio
// session category change. Mix speech at the user's music volume. The second flag still gates the wake
// microphone during speech so Coach cannot trigger itself. Tones leave the mic alone.
async function playNativeClip(play: () => Promise<boolean>, duck: boolean): Promise<boolean> {
  if (stopListening) return false;
  // Speech mixes in the existing session. Gate recognition results instead of
  // aborting the microphone and restarting it after each spoken cue.
  cueGeneration++;
  stopGuidedPlayback();
  const id = playbackId;
  let stopped = false;
  const cleanup = () => {
    if (stopPlayer === mine) stopPlayer = undefined;
    if (audioState === 'cue') audioState = wakeStop ? 'wake' : 'idle';
    if (duck) {
      // Both cancellation and normal completion must guard a new mic start.
      wakeNextAt = Math.max(wakeNextAt, Date.now() + POST_SPEECH_WAKE_COOLDOWN_MS);
      ignoreWakeUntil = wakeNextAt;
    }
  };
  const mine = () => { stopped = true; void audioStop(); cleanup(); };
  stopPlayer = mine;
  if (duck) audioState = 'cue';
  try {
    const ok = await play();
    return ok && !stopped && id === playbackId;
  } finally {
    if (stopPlayer === mine) cleanup();
  }
}

export function playCoachClip(base64: string, duck = true) {
  return playNativeClip(() => audioPlay(base64, false), duck);
}

export function playCoachTone(frequency: unknown, seconds: unknown, volume: unknown) {
  // A tone never takes the microphone or another sound away.
  if (stopListening || stopPlayer) return Promise.resolve(false);
  return audioTone(frequency, seconds, volume);
}

export function speakCoachText(text: unknown, voice: unknown, rate: unknown, pitch: unknown, volume: unknown, duck = true) {
  return playNativeClip(() => audioSpeak(text, voice, rate, pitch, volume, false), duck);
}
