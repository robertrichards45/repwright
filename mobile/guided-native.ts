import { AppState } from 'react-native';
import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import { ExpoSpeechRecognitionModule as recognition } from 'expo-speech-recognition';

type ListenResult = { text: string } | { notice: string };

let stopListening: (() => void) | undefined;
let stopPlayer: (() => void) | undefined;
let playbackId = 0;

export function stopGuidedPlayback() {
  playbackId++;
  stopPlayer?.();
}

export function stopGuidedNative() {
  stopGuidedPlayback();
  stopListening?.();
}

export async function listenOnce(dispatch: (result: ListenResult) => void) {
  if (stopListening || AppState.currentState !== 'active') return;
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
  }
  stopListening = finish;
  try {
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
  try {
    file.create();
    await file.write(base64, { encoding: 'base64' });
    await setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'mixWithOthers', allowsRecording: false, shouldPlayInBackground: false });
    if (id !== playbackId || stopListening || AppState.currentState !== 'active') { cleanup(); return; }
    player = createAudioPlayer(file.uri);
    stopPlayer = cleanup;
    subscription = player.addListener('playbackStatusUpdate', status => { if (status.didJustFinish) cleanup(); });
    timer = setTimeout(cleanup, 40000);
    player.play();
  } catch {
    cleanup();
  }
}
