// BeyondRep for iPhone: a native shell around the BeyondRep web app.
// Native extras the web can't do reliably: rest-timer notifications when the phone is locked,
// haptics, keeping the screen awake during a workout, and real file export via the share sheet.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, Text, View, ActivityIndicator, Linking, AppState, Share, Alert } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { WebView, WebViewMessageEvent } from 'react-native-webview';
import * as Haptics from 'expo-haptics';
import * as Notifications from 'expo-notifications';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import * as Sharing from 'expo-sharing';
import { File, Paths } from 'expo-file-system';
import Constants from 'expo-constants';
import { outdoorRunCommand } from './run-native';
import { isHealthDataAvailable, requestAuthorization, queryQuantitySamples } from '@kingstinct/react-native-healthkit';
import { listenOnce, playGuidedCue, stopGuidedNative, stopGuidedPlayback } from './guided-native';

const APP_URL: string = (Constants.expoConfig?.extra as any)?.appUrl;
const VERSION = Constants.expoConfig?.version ?? '';

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

let restNotificationId: string | null = null;
async function scheduleRest(seconds: number, title: string) {
  await cancelRest();
  const perm = await Notifications.getPermissionsAsync();
  let ok = perm.granted;
  if (!ok && perm.canAskAgain) ok = (await Notifications.requestPermissionsAsync()).granted;
  if (!ok || seconds < 3) return;
  restNotificationId = await Notifications.scheduleNotificationAsync({
    content: { title: "Rest's over", body: title ? `Next set: ${title}` : 'Time for your next set.', sound: true },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: Math.round(seconds) },
  });
}
async function cancelRest() {
  if (restNotificationId) { try { await Notifications.cancelScheduledNotificationAsync(restNotificationId); } catch {} restNotificationId = null; }
}

// Workout alerts are a separate local-notification namespace. Never cancel rest timers.
const WORKOUT_ALERT_PREFIX = 'beyondrep-workout-reminder:';
const DAY_MS = 86400000;
let workoutAlertQueue: Promise<unknown> = Promise.resolve();
function syncWorkoutAlerts(raw: unknown, requestPermission: boolean) {
  const task = async () => {
    if (!Array.isArray(raw) || raw.length > 56) return { status: 'invalid', count: 0 };
    const now = Date.now();
    const wanted = new Map<string, number>();
    const logicalSlots = new Set<string>();
    const instants = new Set<string>();
    for (const item of raw) {
      if (!item || typeof item.id !== 'string' || !/^20[0-9]{2}-[0-9]{2}-[0-9]{2}$/.test(item.id) ||
          !Number.isSafeInteger(item.at) || item.at > now + 15 * DAY_MS) return { status: 'invalid', count: 0 };
      const parsed = new Date(item.id + 'T00:00:00Z');
      const slot = item.slot === undefined ? 0 : item.slot;
      const slotKey = item.id + ':' + slot;
      if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== item.id ||
          !Number.isInteger(slot) || slot < 0 || slot > 3 ||
          logicalSlots.has(slotKey) || instants.has(String(item.at))) return { status: 'invalid', count: 0 };
      logicalSlots.add(slotKey);
      instants.add(String(item.at));
      if (item.at <= now) continue;
      wanted.set(WORKOUT_ALERT_PREFIX + item.id + ':' + item.at, item.at);
    }
    let permission = await Notifications.getPermissionsAsync();
    if (requestPermission && !permission.granted && permission.canAskAgain)
      permission = await Notifications.requestPermissionsAsync();
    if (!permission.granted) wanted.clear();
    const existing = await Notifications.getAllScheduledNotificationsAsync();
    const retained = new Set<string>();
    for (const entry of existing) {
      if (!entry.identifier.startsWith(WORKOUT_ALERT_PREFIX)) continue;
      if (wanted.has(entry.identifier) && entry.content?.data?.kind === 'beyondrep-workout-reminder') retained.add(entry.identifier);
      else await Notifications.cancelScheduledNotificationAsync(entry.identifier);
    }
    for (const [identifier, at] of wanted) {
      if (retained.has(identifier) || at <= Date.now()) continue;
      await Notifications.scheduleNotificationAsync({
        identifier,
        content: { title: 'BeyondRep workout reminder', body: 'Your workout window is open. Train when you’re ready.', sound: true, data: { kind: 'beyondrep-workout-reminder' } },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(at) },
      });
      retained.add(identifier);
    }
    // Do not claim delivery is scheduled merely because a request resolved.
    const verified = (await Notifications.getAllScheduledNotificationsAsync())
      .filter(entry => entry.identifier.startsWith(WORKOUT_ALERT_PREFIX));
    if (verified.some(entry => !wanted.has(entry.identifier)) ||
        [...wanted].some(([id, at]) => at > Date.now() && !verified.some(entry => entry.identifier === id)))
      return { status: 'error', count: 0 };
    return { status: permission.granted ? 'scheduled' : 'permission-required', count: verified.length };
  };
  const next = workoutAlertQueue.catch(() => {}).then(task);
  workoutAlertQueue = next;
  return next;
}

// react-native-webview's class typings don't line up with React 19.3's; runtime is unaffected.
const WV: any = WebView;

// Only a default tap on our own scheduled reminder can open the Today view.
// A rest notification, custom action, or arbitrary data payload is not a workout tap.
function workoutReminderTap(response: Notifications.NotificationResponse | null) {
  const request = response?.notification?.request;
  if (response?.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER ||
      typeof request?.identifier !== 'string' ||
      !request.identifier.startsWith(WORKOUT_ALERT_PREFIX) ||
      request.content?.data?.kind !== 'beyondrep-workout-reminder') return null;
  return request.identifier;
}

const BRIDGE = `window.RW_NATIVE = { platform: 'ios', alice: true, guidedCoach: true, heartRateImport: true, heartRateAuto: true, textShare: true, outdoorRun: true, workoutReminders: true, version: ${JSON.stringify(VERSION)} }; window.dispatchEvent(new Event('rw-native')); true;`;

export default function App() {
  const ref = useRef<any>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const ready = useRef(false);
  const pendingCheckIn = useRef(false);
  const pendingToday = useRef(false);
  const pendingWorkoutReminder = useRef(false);
  const lastWorkoutReminderTap = useRef<string | null>(null);
  const healthAuthorization = useRef<Promise<unknown> | null>(null);
  const emitGuided = useCallback((name: string, value?: object) => {
    ref.current?.injectJavaScript(`window.dispatchEvent(new CustomEvent(${JSON.stringify(name)}, {detail:${JSON.stringify(value ?? null)}})); true;`);
  }, []);
  const checkIn = useCallback(() => {
    if (!ready.current || AppState.currentState !== 'active') return;
    if (pendingToday.current && ref.current) {
      pendingToday.current = false;
      ref.current.injectJavaScript("window.location.hash = '#today'; true;");
    }
    if (pendingWorkoutReminder.current) {
      pendingWorkoutReminder.current = false;
      emitGuided('rw-workout-reminder-open');
    }
    if (!pendingCheckIn.current) return;
    pendingCheckIn.current = false;
    setTimeout(() => {
      if (ready.current && AppState.currentState === 'active') emitGuided('rw-guided-wake');
      else pendingCheckIn.current = true;
    }, 350);
  }, [emitGuided]);
  useEffect(() => {
    let mounted = true;
    const link = (url: string | null | undefined) => {
      if (!mounted) return;
      if (url === 'repwright://today' || url === 'repwright://today/') pendingToday.current = true;
      else if (url === 'repwright://coach/check-in' || url === 'repwright://coach/check-in/') pendingCheckIn.current = true;
      else return;
      checkIn();
    };
    const urls = Linking.addEventListener('url', event => link(event.url));
    const handleWorkoutReminder = (response: Notifications.NotificationResponse | null) => {
      const id = workoutReminderTap(response);
      if (!mounted || !id || lastWorkoutReminderTap.current === id) return;
      lastWorkoutReminderTap.current = id;
      pendingWorkoutReminder.current = true;
      checkIn();
      // Consume the handled response so a later cold launch does not replay it.
      void Notifications.clearLastNotificationResponseAsync().catch(() => {});
    };
    const notificationResponses = Notifications.addNotificationResponseReceivedListener(handleWorkoutReminder);
    void Notifications.getLastNotificationResponseAsync().then(handleWorkoutReminder).catch(() => {});
    const appState = AppState.addEventListener('change', state => {
      if (state === 'active') {
        checkIn();
        if (ready.current) emitGuided('rw-health-resume');
      } else stopGuidedNative();
    });
    void Linking.getInitialURL().then(link).catch(() => {});
    return () => { mounted = false; ready.current = false; urls.remove(); appState.remove(); notificationResponses.remove(); stopGuidedNative(); };
  }, [checkIn, emitGuided]);

  const onMessage = useCallback(async (e: WebViewMessageEvent) => {
    let m: any; try { m = JSON.parse(e.nativeEvent.data); } catch { return; }
    try {
      if (m?.type === 'workoutReminderSync') {
        if (e.nativeEvent.url?.split('#')[0] !== APP_URL || typeof m.id !== 'string' || m.id.length > 80) return;
        try {
          const result = await syncWorkoutAlerts(m.alerts, m.requestPermission === true && AppState.currentState === 'active');
          emitGuided('rw-workout-reminders', { ...result, id: m.id });
        } catch {
          emitGuided('rw-workout-reminders', { status: 'error', count: 0, id: m.id });
        }
        return;
      }
      if (['guidedReady', 'guidedListen', 'guidedCue', 'guidedStop', 'guidedStopCue'].includes(m.type)) {
        if (e.nativeEvent.url?.split('#')[0] !== APP_URL) return;
        if (m.type === 'guidedReady') { ready.current = true; checkIn(); }
        if (m.type === 'guidedListen') {
          await listenOnce(result => emitGuided('rw-guided-result', { ...result, id: m.id }));
        }
        if (m.type === 'guidedCue' && typeof m.audio === 'string') await playGuidedCue(m.audio, m.format === 'wav' ? 'wav' : 'mp3');
        if (m.type === 'guidedStop') stopGuidedNative();
        if (m.type === 'guidedStopCue') stopGuidedPlayback();
        return;
      }
      if (m.type === 'importHeartRate' || m.type === 'authorizeHeartRate') {
        if (e.nativeEvent.url?.split('#')[0] !== APP_URL || typeof m.id !== 'string' || m.id.length > 80) return;
        const { id, from, to } = m;
        const send = (value: object) => emitGuided('rw-heart-rate', { id, ...value });
        if (m.type === 'importHeartRate' && (!Number.isFinite(from) || !Number.isFinite(to) || from <= 0 || to <= from || to > Date.now() + 60000 || to - from > 8 * 3600000)) {
          send({ error: 'That cardio set has no valid time range.' });
          return;
        }
        try {
          if (!(await isHealthDataAvailable())) {
            send({ error: 'Apple Health is unavailable on this device.' });
            return;
          }
          const heartRate = 'HKQuantityTypeIdentifierHeartRate';
          healthAuthorization.current ||= requestAuthorization({ toRead: [heartRate] }).catch(error => {
            healthAuthorization.current = null;
            throw error;
          });
          await healthAuthorization.current;
          if (m.type === 'authorizeHeartRate') {
            send({ authorized: true });
            return;
          }
          const samples = await queryQuantitySamples(heartRate, {
            filter: { date: { startDate: new Date(from), endDate: new Date(to), strictStartDate: true, strictEndDate: true } },
            limit: 0, unit: 'count/min',
          });
          const watchSamples = samples
            .filter(sample => /^watch/i.test(sample.sourceRevision.productType || '') || /watch/i.test(sample.device?.model || ''))
            .map(sample => sample.quantity)
            .filter(bpm => Number.isFinite(bpm) && bpm > 0);
          if (!watchSamples.length) {
            send({ retryable: true, error: 'No Apple Watch readings found. Check Health permissions and try again after your Watch syncs.' });
            return;
          }
          send({ bpm: Math.round(watchSamples.reduce((sum, bpm) => sum + bpm, 0) / watchSamples.length) });
        } catch {
          send({ error: 'BeyondRep could not read Apple Health. Check its Health permissions and app signing.' });
        }
        return;
      }
      if (['runStart', 'runStatus', 'runStop', 'runClear'].includes(m.type)) {
        if (e.nativeEvent.url?.split('#')[0] !== APP_URL || typeof m.id !== 'string' || !/^[a-z0-9:-]{1,100}$/i.test(m.id) ||
            typeof m.request !== 'string' || m.request.length > 40) return;
        try {
          const result = await outdoorRunCommand(m.type, m.id, m.unit === 'km' ? 'km' : 'mi');
          emitGuided('rw-run-result', {...result, request:m.request});
        } catch (error) {
          emitGuided('rw-run-result', {error:error instanceof Error ? error.message : 'Outdoor GPS is unavailable.', request:m.request});
        }
        return;
      }
      switch (m.type) {
        case 'openAlice':
          if (e.nativeEvent.url?.split('#')[0] !== APP_URL) return;
          try { await Linking.openURL('alice://repwright'); }
          catch { Alert.alert('Could not open Alice', 'Install the updated Alice app, then try again.'); }
          break;
        case 'haptic':
          if (m.style === 'success') await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          else if (m.style === 'warning') await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
          else await Haptics.impactAsync(m.style === 'heavy' ? Haptics.ImpactFeedbackStyle.Heavy : Haptics.ImpactFeedbackStyle.Light);
          break;
        case 'keepAwake':
          if (m.on) await activateKeepAwakeAsync('workout'); else deactivateKeepAwake('workout');
          break;
        case 'restStart': await scheduleRest(Number(m.seconds) || 0, String(m.title || '')); break;
        case 'restCancel': await cancelRest(); break;
        case 'shareText':
          if (e.nativeEvent.url?.split('#')[0] === APP_URL && typeof m.message === 'string' && m.message.length <= 100000) {
            await Share.share({message:m.message}, {subject:String(m.title || 'BeyondRep').slice(0,160)});
          }
          break;
        case 'share': {
          const name = String(m.filename || 'repwright-export.txt').replace(/[^\w.\-]+/g, '_');
          const f = new File(Paths.cache, name);
          if (f.exists) f.delete();
          f.create(); await f.write(String(m.data ?? ''));
          if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(f.uri, { mimeType: m.mime || 'text/plain', dialogTitle: name });
          break;
        }
      }
    } catch (err) { console.warn('bridge', m?.type, err); }
  }, [checkIn, emitGuided]);

  useEffect(() => () => { deactivateKeepAwake('workout'); }, []);

  if (!APP_URL) return <Centered text="BeyondRep isn't configured with a server address yet." />;
  if (failed) return (
    <View style={{ flex: 1, backgroundColor: '#0b0d11', alignItems: 'center', justifyContent: 'center', padding: 28 }}>
      <StatusBar style="light" />
      <Text style={{ color: '#fff', fontSize: 22, fontWeight: '700', marginBottom: 10 }}>Can't reach BeyondRep</Text>
      <Text style={{ color: '#9199a5', fontSize: 16, textAlign: 'center', marginBottom: 22 }}>The first launch needs an internet connection. After that, workouts open and log offline.{'\n\n'}{failed}</Text>
      <Pressable onPress={() => { setFailed(null); setLoading(true); }} style={{ backgroundColor: '#e0392b', paddingHorizontal: 26, paddingVertical: 14, borderRadius: 12 }}>
        <Text style={{ color: '#fff', fontSize: 17, fontWeight: '700' }}>Try again</Text>
      </Pressable>
    </View>
  );
  return (
    <View style={{ flex: 1, backgroundColor: '#0b0d11' }}>
      <StatusBar style="light" />
      <WV
        ref={ref}
        source={{ uri: APP_URL }}
        style={{ flex: 1, backgroundColor: '#0b0d11' }}
        originWhitelist={['https://*']}
        limitsNavigationsToAppBoundDomains
        injectedJavaScriptBeforeContentLoaded={BRIDGE}
        onMessage={onMessage}
        javaScriptEnabled
        domStorageEnabled
        cacheEnabled
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        mediaCapturePermissionGrantType="grant"
        allowsBackForwardNavigationGestures={false}
        bounces={false}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        setSupportMultipleWindows={false}
        onLoadStart={() => { ready.current = false; stopGuidedNative(); }}
        onLoadEnd={() => setLoading(false)}
        onError={(e: any) => setFailed(e.nativeEvent.description || 'Network error')}
        onHttpError={(e: any) => { if (e.nativeEvent.statusCode >= 500) setFailed(`Server error ${e.nativeEvent.statusCode}`); }}
        onContentProcessDidTerminate={() => ref.current?.reload()}
        onShouldStartLoadWithRequest={(req: any) => {
          if (req.url === 'https://open.spotify.com/' || req.url === 'https://music.apple.com/') {
            void Linking.openURL(req.url).catch(() => {});
            return false;
          }
          return req.url.startsWith(APP_URL) || req.url.startsWith('about:') || req.url.startsWith('blob:');
        }}
      />
      {loading && <View style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: '#0b0d11' } as any}><ActivityIndicator color="#e0392b" size="large" /></View>}
    </View>
  );
}
function Centered({ text }: { text: string }) {
  return <View style={{ flex: 1, backgroundColor: '#0b0d11', alignItems: 'center', justifyContent: 'center', padding: 28 }}><Text style={{ color: '#fff', fontSize: 17, textAlign: 'center' }}>{text}</Text></View>;
}
