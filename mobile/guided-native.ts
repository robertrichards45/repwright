import { AppState } from 'react-native';
import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import { ExpoSpeechRecognitionModule as recognition } from 'expo-speech-recognition';
import { coachWakeName, coachWakeMatches } from './coach-wake';

type ListenResult = { text: string } | { notice: string };

let stopListening: (() => void) | undefined;
let stopPlayer: (() => void) | undefined;
let playbackId = 0;
let cuePreparing = false;
// Native abort completion is asynchronous; retain this fence even if the web
// first sends a disable message and then immediately requests explicit dictation.
const WAKE_MIC_SETTLE_MS = 350;
let wakeReleaseAt = 0;

// One microphone owner: foreground wake recognition yields to explicit
// dictation and workout audio. Never send ambient transcripts to the web app.
type WakeConfig = { name: string; id: string; failures: number; permissionPending: boolean; dispatch: (event: { id: string; status?: string; state?: "listening" | "paused" }) => void };
let wakeConfig: WakeConfig | undefined;
let wakeStop: (() => void) | undefined;
let wakeTimer: ReturnType<typeof setTimeout> | undefined;
let wakeHandoffTimer: ReturnType<typeof setTimeout> | undefined;
function pauseWake() {
  clearTimeout(wakeTimer);
  clearTimeout(wakeHandoffTimer);
  wakeTimer = undefined;
  wakeHandoffTimer = undefined;
  const target = wakeConfig;
  wakeStop?.();
  if (target && wakeConfig === target) target.dispatch({ id: target.id, state: "paused" });
}
export function disableCoachWake() {
  wakeConfig = undefined;
  pauseWake();
}
function scheduleWake(delay = 1000) {
  clearTimeout(wakeTimer);
  if (!wakeConfig || wakeConfig.permissionPending || wakeStop || wakeHandoffTimer || stopListening || stopPlayer || cuePreparing || AppState.currentState !== 'active') return;
  const target = wakeConfig;
  wakeTimer = setTimeout(() => {
    wakeTimer = undefined;
    if (wakeConfig === target) void startWake(target);
  }, Math.max(delay, wakeReleaseAt - Date.now()));
}
async function startWake(target: WakeConfig) {
  if (wakeConfig !== target || target.permissionPending || wakeStop || wakeHandoffTimer || stopListening || stopPlayer || cuePreparing || AppState.currentState !== 'active') return;
  let stopped = false, started = false, handled = false;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  let confirmedAt: number | undefined;
  const subscriptions: { remove: () => void }[] = [];
  const finish = (abort = true) => {
    if (stopped) return;
    stopped = true;
    clearTimeout(watchdog);
    subscriptions.forEach(sub => sub.remove());
    if (wakeStop === cancel) wakeStop = undefined;
    if (started && abort) {
      wakeReleaseAt = Date.now() + WAKE_MIC_SETTLE_MS;
      try { recognition.abort(); } catch {}
    }
  };
  const cancel = () => finish();
  wakeStop = cancel;
  const current = () => !stopped && wakeConfig === target && AppState.currentState === 'active' && !stopListening && !stopPlayer && !cuePreparing;
  const failed = () => {
    if (!current()) { finish(); return; }
    finish();
    if (++target.failures >= 3) {
      disableCoachWake();
      target.dispatch({ id: target.id, status: 'Wake recognition was interrupted repeatedly. Re-enable hands-free wake in Coach settings to retry.' });
    } else {
      target.dispatch({ id: target.id, state: 'paused' });
      scheduleWake(10000);
    }
  };
  try {
    if (!recognition.supportsOnDeviceRecognition()) {
      finish(false);
      if (wakeConfig === target) { disableCoachWake(); target.dispatch({ id: target.id, status: 'On-device wake recognition is unavailable on this device.' }); }
      return;
    }
    const permission = await recognition.getPermissionsAsync();
    if (!current()) { finish(); return; }
    if (!permission.granted) {
      finish(false);
      if (wakeConfig === target) { disableCoachWake(); target.dispatch({ id: target.id, status: 'Allow microphone and speech recognition in iPhone Settings to use the wake phrase.' }); }
      return;
    }
    subscriptions.push(
      recognition.addListener('start', () => {
        if (!current() || handled || confirmedAt !== undefined) return;
        clearTimeout(watchdog);
        confirmedAt = Date.now();
        target.dispatch({ id: target.id, state: 'listening' });
      }),
      recognition.addListener('result', event => {
        if (!current() || handled || confirmedAt === undefined) return;
        const result = event.results[0];
        if (!coachWakeMatches(target.name, result?.transcript, event.isFinal, result?.confidence)) return;
        handled = true;
        finish();
        // Abort recognition before handing the mic to Live Coach. A new
        // explicit capture, cue, mute or config cancels this pending handoff.
        wakeHandoffTimer = setTimeout(() => {
          wakeHandoffTimer = undefined;
          if (wakeConfig !== target) return;
          if (AppState.currentState === 'active' && !stopListening && !stopPlayer && !cuePreparing) {
            disableCoachWake();
            target.dispatch({ id: target.id });
          } else scheduleWake();
        }, WAKE_MIC_SETTLE_MS);
      }),
      recognition.addListener('end', () => {
        if (stopped) return;
        if (confirmedAt === undefined) { failed(); return; }
        finish(false);
        if (wakeConfig === target) {
          if (confirmedAt !== undefined && Date.now() - confirmedAt >= 30000) target.failures = 0;
          target.dispatch({ id: target.id, state: 'paused' });
          scheduleWake(1500);
        }
      }),
      recognition.addListener('error', event => {
        if (!current()) return;
        // Silence is normal for an opt-in wake listener, not a permanent fault.
        if (event.error === 'no-speech' && confirmedAt !== undefined) {
          finish();
          target.failures = 0;
          target.dispatch({ id: target.id, state: 'paused' });
          scheduleWake(3000);
          return;
        }
        if (confirmedAt !== undefined && Date.now() - confirmedAt >= 30000) target.failures = 0;
        failed();
      }),
    );
    // Some interruptions never produce a start event. Recover with bounded retries.
    watchdog = setTimeout(failed, 8000);
    started = true;
    recognition.start({
      lang: 'en-US', requiresOnDeviceRecognition: true, continuous: true, interimResults: false,
      addsPunctuation: false, iosVoiceProcessingEnabled: true,
      iosCategory: { category: 'playAndRecord', categoryOptions: ['mixWithOthers', 'allowBluetooth', 'allowBluetoothA2DP', 'defaultToSpeaker'] },
    });
  } catch {
    finish();
    if (wakeConfig === target) { disableCoachWake(); target.dispatch({ id: target.id, status: 'Wake recognition could not start. Use Talk to Coach.' }); }
  }
}
export async function configureCoachWake(name: unknown, id: unknown, requestPermission: boolean, dispatch: WakeConfig['dispatch']) {
  disableCoachWake();
  const normalized = coachWakeName(name);
  if (!normalized || typeof id !== 'string' || !id || id.length > 80 || AppState.currentState !== 'active') return;
  const target: WakeConfig = { name: normalized, id, failures: 0, permissionPending: requestPermission, dispatch };
  wakeConfig = target;
  if (requestPermission) {
    try {
      const permission = await recognition.requestPermissionsAsync();
      if (wakeConfig !== target) return;
      if (!permission.granted) {
        disableCoachWake();
        dispatch({ id, status: 'Wake phrase is off until microphone and speech recognition access is allowed.' });
        return;
      }
    } catch {
      if (wakeConfig === target) { disableCoachWake(); dispatch({ id, status: 'Wake permission could not be checked.' }); }
      return;
    }
  }
  if (wakeConfig === target) { target.permissionPending = false; scheduleWake(); }
}


export function stopGuidedPlayback() {
  playbackId++;
  cuePreparing = false;
  stopPlayer?.();
}

export function stopGuidedNative() {
  pauseWake();
  stopGuidedPlayback();
  stopListening?.();
  scheduleWake();
}

export async function listenOnce(dispatch: (result: ListenResult) => void) {
  if (stopListening || AppState.currentState !== 'active') return;
  pauseWake();
  const releaseDelay = Math.max(0, wakeReleaseAt - Date.now());
  stopGuidedPlayback();
  let finished = false, started = false;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const subscriptions: { remove: () => void }[] = [];
  function finish(result?: ListenResult) {
    if (finished) return;
    finished = true;
    clearTimeout(timeout);
    subscriptions.forEach(sub => sub.remove());
    stopListening = undefined;
    if (started) recognition.abort();
    if (result) dispatch(result);
    scheduleWake();
  }
  stopListening = finish;
  try {
    if (releaseDelay) await new Promise(resolve => setTimeout(resolve, releaseDelay));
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
    subscriptions.push(
      recognition.addListener('result', event => {
        const result = event.results[0];
        if (!event.isFinal || !result?.transcript?.trim()) return;
        if (result.confidence >= 0 && result.confidence < 0.65) {
          finish({ notice: 'I couldn’t separate that command from the background. Try again or type it.' });
          return;
        }
        finish({ text: result.transcript.trim().slice(0, 160) });
      }),
      recognition.addListener('end', () => finish({ notice: 'I didn’t hear a clear command. Check in again or type it.' })),
      recognition.addListener('error', () => finish({ notice: 'Voice check-in was interrupted. Try again or type it.' })),
    );
    timeout = setTimeout(() => finish({ notice: 'Mic off. Check in again when you’re ready.' }), 7000);
    recognition.start({
      lang: 'en-US', requiresOnDeviceRecognition: true, continuous: false, interimResults: false,
      addsPunctuation: false, iosVoiceProcessingEnabled: true,
      iosCategory: { category: 'playAndRecord', categoryOptions: ['mixWithOthers', 'allowBluetooth', 'allowBluetoothA2DP', 'defaultToSpeaker'] },
    });
    started = true;
  } catch {
    finish({ notice: 'On-device dictation could not start. Type your check-in.' });
  }
}

export async function playGuidedCue(base64: string, format: 'mp3' | 'wav' = 'mp3') {
  if (AppState.currentState !== 'active' || stopListening || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || base64.length > (format === 'wav' ? 3000000 : 1400000)) return;
  pauseWake();
  stopGuidedPlayback();
  const id = playbackId;
  cuePreparing = true;
  const file = new File(Paths.cache, `coach-cue-${Date.now()}-${id}.${format}`);
  let player: ReturnType<typeof createAudioPlayer> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let subscription: { remove: () => void } | undefined;
  const cleanup = () => {
    clearTimeout(timer);
    subscription?.remove();
    player?.remove();
    player = undefined;
    if (stopPlayer === cleanup) stopPlayer = undefined;
    if (id === playbackId) cuePreparing = false;
    try { if (file.exists) file.delete(); } catch {}
    scheduleWake();
  };
  try {
    file.create();
    await file.write(base64, { encoding: 'base64' });
    await setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'mixWithOthers', allowsRecording: false, shouldPlayInBackground: false });
    if (id !== playbackId || stopListening || AppState.currentState !== 'active') { cleanup(); return; }
    player = createAudioPlayer(file.uri);
    stopPlayer = cleanup;
    cuePreparing = false;
    subscription = player.addListener('playbackStatusUpdate', status => { if (status.didJustFinish) cleanup(); });
    timer = setTimeout(cleanup, 40000);
    player.play();
  } catch {
    cleanup();
  }
}
