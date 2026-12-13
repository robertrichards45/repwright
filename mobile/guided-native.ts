import { AppState } from 'react-native';
import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import { ExpoSpeechRecognitionModule as recognition } from 'expo-speech-recognition';

import { coachWakePhrase, matchesCoachWake } from './coach-wake';

type ListenResult = { text: string } | { notice: string };

let stopListening: (() => void) | undefined;
let stopPlayer: (() => void) | undefined;
let playbackId = 0;
let wakeStop: (() => void) | undefined;
let wakeNextAt = 0;
let wakeMicReleasedAt = 0;
let wakeQuickFailures = 0;

// No transcript is retained or delivered to the web app. Only a matched
// wake phrase can emit the event. Dictation and playback own the mic first.
export function stopCoachWake() {
  const wasListening = !!wakeStop;
  wakeStop?.();
  return wasListening;
}
export async function requestCoachWakePermission() {
  try {
    if (AppState.currentState !== 'active' || !recognition.supportsOnDeviceRecognition()) return false;
    return (await recognition.requestPermissionsAsync()).granted;
  } catch { return false; }
}
export async function listenForCoachWake(name: string, matched: () => void) {
  const phrase = coachWakePhrase(name);
  if (!phrase || wakeStop || stopListening || stopPlayer ||
      Date.now() < wakeNextAt || AppState.currentState !== 'active') return;
  let started = false, finished = false, startedAt = 0;
  const subscriptions: { remove: () => void }[] = [];
  let timeout: ReturnType<typeof setTimeout> | undefined;
  function finish(hit = false, terminal = false) {
    if (finished) return;
    finished = true;
    clearTimeout(timeout);
    subscriptions.forEach(sub => { try { sub.remove(); } catch {} });
    wakeStop = undefined;
    wakeNextAt = Date.now() + 1200;
    if (started) { wakeMicReleasedAt = Date.now(); if (!terminal) { try { recognition.abort(); } catch {} } }
    if (hit && AppState.currentState === 'active') { try { matched(); } catch {} }
  }
  wakeStop = () => finish();
  function ended(error = false) {
    if (finished) return;
    if (!started || Date.now() - startedAt < 5000) wakeQuickFailures++; else wakeQuickFailures = 0;
    finish(false, true);
    if (wakeQuickFailures >= 3) { wakeNextAt = Date.now() + 60000; wakeQuickFailures = 0; }
    else if (error) wakeNextAt = Date.now() + 15000;
  }
  try {
    if (!recognition.supportsOnDeviceRecognition()) { finish(); wakeNextAt = Date.now() + 15000; return; }
    const permission = await recognition.getPermissionsAsync();
    if (finished) return;
    if (!permission.granted || stopListening || stopPlayer || AppState.currentState !== 'active') {
      finish(); wakeNextAt = Date.now() + 15000; return;
    }
    subscriptions.push(
      recognition.addListener('result', event => {
        const result = event?.results?.[0];
        if (result && matchesCoachWake(name, result.transcript, result.confidence, event.isFinal)) { wakeQuickFailures = 0; finish(true); }
      }),
      recognition.addListener('end', () => ended()),
      recognition.addListener('error', () => ended(true)),
    );
    // Fewer forced audio-session turnovers; iOS may still end a session earlier.
    timeout = setTimeout(() => finish(), 65000);
    // Passive wake does not play speech. Avoid enabling a voice-processing
    // output path (which can change Bluetooth routing or music volume).
    // Intentional command dictation below retains its echo-processing setup.
    started = true;
    startedAt = Date.now();
    recognition.start({
      lang: 'en-US', requiresOnDeviceRecognition: true, continuous: true, interimResults: false,
      contextualStrings: [phrase],
      addsPunctuation: false, iosVoiceProcessingEnabled: false,
      // Match Alice's passive capture options: no HFP profile request while listening.
      iosCategory: { category: 'playAndRecord', mode: 'default', categoryOptions: ['defaultToSpeaker', 'allowBluetoothA2DP', 'mixWithOthers'] },
    });
  } catch { ended(true); }
}


export function stopGuidedPlayback() {
  playbackId++;
  stopPlayer?.();
}

export function stopGuidedNative() {
  stopCoachWake();
  stopGuidedPlayback();
  stopListening?.();
}

export async function listenOnce(dispatch: (result: ListenResult) => void, preserveMusic = false, captureReady?: () => void) {
  if (stopListening || AppState.currentState !== 'active') { dispatch({notice:'The microphone is busy. Try again when ready.'}); return; }
  const interruptedWake = stopCoachWake();
  stopGuidedPlayback();
  let finished = false, started = false;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const subscriptions: { remove: () => void }[] = [];
  function finish(result?: ListenResult, terminal = false) {
    if (finished) return;
    finished = true;
    clearTimeout(timeout);
    subscriptions.forEach(sub => { try { sub.remove(); } catch {} });
    stopListening = undefined;
    if (started && !terminal) { try { recognition.abort(); } catch {} }
    if (result) { try { dispatch(result); } catch {} }
  }
  stopListening = finish;
  try {
    const handoffDelay = Math.max(interruptedWake ? 800 : 0, 800 - (Date.now() - wakeMicReleasedAt));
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
    if (captureReady) {
      let announced = false;
      subscriptions.push(recognition.addListener('start', () => {
        if (!started || finished || announced || AppState.currentState !== 'active') return;
        announced = true;
        try { captureReady(); } catch {}
      }));
    }
    subscriptions.push(
      recognition.addListener('result', event => {
        const result = event?.results?.[0];
        if (!event.isFinal || !result?.transcript?.trim()) return;
        if (result.confidence >= 0 && result.confidence < 0.65) {
          finish({ notice: 'I couldn’t separate that command from the background. Try again or type it.' });
          return;
        }
        finish({ text: result.transcript.trim().slice(0, 160) });
      }),
      recognition.addListener('end', () => finish({ notice: 'I didn’t hear a clear command. Check in again or type it.' }, true)),
      recognition.addListener('error', () => finish({ notice: 'Voice check-in was interrupted. Try again or type it.' }, true)),
    );
    timeout = setTimeout(() => finish({ notice: 'Mic off. Check in again when you’re ready.' }), 7000);
    // Wake-triggered commands keep the same audio category as passive wake.
    // The built-in mic with A2DP output avoids a forced HFP route transition.
    // Deliberate tap-to-speak retains its existing Bluetooth mic processing.
    started = true;
    recognition.start({
      lang: 'en-US', requiresOnDeviceRecognition: true, continuous: false, interimResults: false,
      addsPunctuation: false, iosVoiceProcessingEnabled: !preserveMusic,
      iosCategory: preserveMusic
        ? { category: 'playAndRecord', mode: 'default', categoryOptions: ['defaultToSpeaker', 'allowBluetoothA2DP', 'mixWithOthers'] }
        : { category: 'playAndRecord', categoryOptions: ['mixWithOthers', 'allowBluetooth', 'allowBluetoothA2DP', 'defaultToSpeaker'] },
    });
  } catch {
    finish({ notice: 'On-device dictation could not start. Type your check-in.' });
  }
}

export async function playGuidedCue(base64: string, format: 'mp3' | 'wav' = 'mp3') {
  if (AppState.currentState !== 'active' || stopListening || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || base64.length > (format === 'wav' ? 3000000 : 1400000)) return;
  stopCoachWake();
  wakeNextAt = Date.now() + 2500;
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
    if (stopPlayer === cleanup) stopPlayer = undefined;
    try { if (file.exists) file.delete(); } catch {}
  };
  // Reserve audio ownership before asynchronous file/audio-mode work.
  // Otherwise a wake poll can start recording before the player exists.
  stopPlayer = cleanup;
  try {
    file.create();
    await file.write(base64, { encoding: 'base64' });
    await setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'mixWithOthers', allowsRecording: false, shouldPlayInBackground: false });
    if (id !== playbackId || stopListening || AppState.currentState !== 'active') { cleanup(); return; }
    player = createAudioPlayer(file.uri);
    subscription = player.addListener('playbackStatusUpdate', status => { if (status.didJustFinish) cleanup(); });
    timer = setTimeout(cleanup, 40000);
    player.play();
  } catch {
    cleanup();
  }
}
