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
import { classifyLaunchLink, type LaunchLink } from './launch-link';
import { nativeMusicAvailable, nativeMusicCommand } from './music-native';
import { isHealthDataAvailable, requestAuthorization, queryQuantitySamples, saveWorkoutSample, WorkoutActivityType } from '@kingstinct/react-native-healthkit';
import { listenOnce, playGuidedCue, stopGuidedNative, stopGuidedPlayback, listenForCoachWake, stopCoachWake, requestCoachWakePermission } from './guided-native';

const APP_URL: string = (Constants.expoConfig?.extra as any)?.appUrl;
const VERSION = Constants.expoConfig?.version ?? '';
// The app passcode, built in fetched at TestFlight build time (never in the repository), so testers
// don't type it. It is handed only to the BeyondRep page itself.
const APP_PASS: string = (Constants.expoConfig?.extra as any)?.appPass || '';
// The first Home Screen widget is navigation-only, with no summary export.
const WIDGET_SUMMARIES: boolean = false;
const APP_GROUP = 'group.com.robert.repwright';
const APP_ORIGIN = (() => { try { return new URL(APP_URL).origin; } catch { return ''; } })();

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

// react-native-webview's class typings don't line up with React 19.3's; runtime is unaffected.
const WV: any = WebView;

const BRIDGE = `window.RW_NATIVE = { platform: 'ios', alice: true, guidedCoach: true, coachWake: true, heartRateImport: true, healthWorkoutSave: true, widget: ${JSON.stringify(WIDGET_SUMMARIES)}, heartRateAuto: true, textShare: true, outdoorRun: true, appleMusic: ${JSON.stringify(nativeMusicAvailable)}, version: ${JSON.stringify(VERSION)} }; if (location.origin === ${JSON.stringify(APP_ORIGIN)} && ${JSON.stringify(APP_PASS)}) window.RW_NATIVE.appPass = ${JSON.stringify(APP_PASS)}; window.dispatchEvent(new Event('rw-native')); true;`;

export default function App() {
  const ref = useRef<any>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const ready = useRef(false);
  const musicGeneration = useRef(0);
  const musicBusy = useRef(false);
  const pendingCheckIn = useRef(false);
  const pendingNavigation = useRef<Exclude<LaunchLink, 'check-in'> | null>(null);
  const launchEpoch = useRef(0);
  const healthAuthorization = useRef<Promise<unknown> | null>(null);
  const emitGuided = useCallback((name: string, value?: object) => {
    ref.current?.injectJavaScript(`window.dispatchEvent(new CustomEvent(${JSON.stringify(name)}, {detail:${JSON.stringify(value ?? null)}})); true;`);
  }, []);
  const checkIn = useCallback(() => {
    if (!ready.current || AppState.currentState !== 'active') return;
    const next = pendingNavigation.current;
    if (next && ref.current) {
      pendingNavigation.current = null;
      if (next === 'workout') emitGuided('rw-open-workout-shortcut');
      else {
        emitGuided('rw-clear-workout-shortcut');
        ref.current.injectJavaScript("window.location.hash = '#today'; true;");
      }
    }
    if (!pendingCheckIn.current) return;
    pendingCheckIn.current = false;
    emitGuided('rw-clear-workout-shortcut');
    const accepted = launchEpoch.current;
    setTimeout(() => {
      if (launchEpoch.current !== accepted) return;
      if (ready.current && AppState.currentState === 'active') emitGuided('rw-guided-wake');
      else pendingCheckIn.current = true;
    }, 350);
  }, [emitGuided]);
  useEffect(() => {
    let mounted = true, seenLiveLink = false;
    const link = (url: string | null | undefined) => {
      const next = classifyLaunchLink(url);
      if (!mounted || !next) return false;
      launchEpoch.current++;
      pendingCheckIn.current = next === 'check-in';
      pendingNavigation.current = next === 'check-in' ? null : next;
      checkIn();
      return true;
    };
    const urls = Linking.addEventListener('url', event => { if (link(event.url)) seenLiveLink = true; });
    const appState = AppState.addEventListener('change', state => {
      if (state === 'active') {
        checkIn();
        if (ready.current) emitGuided('rw-health-resume');
      } else stopGuidedNative();
    });
    void Linking.getInitialURL().then(url => { if (!seenLiveLink) link(url); }).catch(() => {});
    return () => { mounted = false; launchEpoch.current++; ready.current = false; urls.remove(); appState.remove(); stopGuidedNative(); };
  }, [checkIn, emitGuided]);

  const onMessage = useCallback(async (e: WebViewMessageEvent) => {
    let m: any; try { m = JSON.parse(e.nativeEvent.data); } catch { return; }
    try {
      if (m.type === 'appleMusic') {
        if (e.nativeEvent.url?.split('#')[0] !== APP_URL || !ready.current ||
            AppState.currentState !== 'active' || typeof m.id !== 'string' || !/^[a-z0-9:-]{1,80}$/i.test(m.id)) return;
        const generation = musicGeneration.current;
        const current = () => ready.current && generation === musicGeneration.current && AppState.currentState === 'active';
        const send = (result: object) => { if (current()) emitGuided('rw-apple-music', {id:m.id,...result}); };
        if (musicBusy.current) { send({ok:false,reason:'busy'}); return; }
        musicBusy.current = true;
        try { send(await nativeMusicCommand(m,current)); }
        catch { send({ok:false,reason:'unavailable'}); }
        finally { musicBusy.current = false; }
        return;
      }
      if (['coachWakePermission', 'coachWakePoll', 'coachWakeStop'].includes(m.type)) {
        if (e.nativeEvent.url?.split('#')[0] !== APP_URL || !ready.current) return;
        if (m.type === 'coachWakeStop') { stopCoachWake(); return; }
        if (AppState.currentState !== 'active' || !Number.isSafeInteger(m.epoch)) return;
        if (m.type === 'coachWakePermission') {
          const granted = await requestCoachWakePermission();
          if (ready.current && AppState.currentState === 'active') emitGuided('rw-coach-wake-permission', { granted, epoch: m.epoch });
          return;
        }
        if (typeof m.name !== 'string' || m.name.length > 24) return;
        await listenForCoachWake(m.name, () => {
          if (ready.current && AppState.currentState === 'active') emitGuided('rw-coach-wake', { name: m.name, epoch: m.epoch });
        });
        return;
      }
      if (['guidedReady', 'guidedListen', 'guidedCue', 'guidedStop', 'guidedStopCue'].includes(m.type)) {
        if (e.nativeEvent.url?.split('#')[0] !== APP_URL) return;
        if (m.type === 'guidedReady') { ready.current = true; checkIn(); }
        if (m.type === 'guidedListen') {
          if (!ready.current || AppState.currentState !== 'active' || typeof m.id !== 'string' || m.id.length > 100) return;
          await listenOnce(result => { if (ready.current) emitGuided('rw-guided-result', { ...result, id: m.id }); }, m.source === 'wake');
        }
        if (m.type === 'guidedCue' && typeof m.audio === 'string') await playGuidedCue(m.audio, m.format === 'wav' ? 'wav' : 'mp3');
        if (m.type === 'guidedStop') stopGuidedNative();
        if (m.type === 'guidedStopCue') stopGuidedPlayback();
        return;
      }
      // Home/Lock Screen widget summary: written to the shared App Group, then the widget reloads.
      if (m.type === 'widgetSummary') {
        if (!WIDGET_SUMMARIES || e.nativeEvent.url?.split('#')[0] !== APP_URL || !m.summary || typeof m.summary !== 'object') return;
        const s = m.summary;
        const text = (v: unknown, n: number) => typeof v === 'string' ? v.slice(0, n) : undefined;
        const num = (v: unknown) => Number.isFinite(v) && (v as number) >= 0 && (v as number) < 10000 ? Math.round(v as number) : undefined;
        const clean = { name: text(s.name, 60), when: text(s.when, 20), minutes: num(s.minutes), exercises: num(s.exercises),
          done: num(s.done), planned: num(s.planned), active: s.active === true, updated: Date.now() };
        try {
          const { ExtensionStorage } = require('@bacons/apple-targets');
          new ExtensionStorage(APP_GROUP).set('today', JSON.stringify(clean));
          ExtensionStorage.reloadWidget();
        } catch { /* widget storage unavailable in this build */ }
        return;
      }
      // Save a finished BeyondRep workout to Apple Health when the person turned that on.
      // The sync identifier makes a repeat save replace the same workout instead of duplicating it.
      if (m.type === 'saveWorkout') {
        if (e.nativeEvent.url?.split('#')[0] !== APP_URL || typeof m.id !== 'string' || !/^[a-z0-9:_-]{1,100}$/i.test(m.id)) return;
        const send = (value: object) => emitGuided('rw-health-save', { id: m.id, ...value });
        const start = Number(m.start), end = Number(m.end);
        if (!Number.isFinite(start) || !Number.isFinite(end) || start <= 0 || end <= start || end > Date.now() + 60000 || end - start > 12 * 3600000) {
          send({ error: 'That workout has no valid time range.' });
          return;
        }
        try {
          if (!(await isHealthDataAvailable())) { send({ error: 'Apple Health is unavailable on this device.' }); return; }
          await requestAuthorization({ toShare: ['HKWorkoutTypeIdentifier'] });
          const type = m.kind === 'cardio' ? WorkoutActivityType.mixedCardio : WorkoutActivityType.traditionalStrengthTraining;
          await saveWorkoutSample(type, [], new Date(start), new Date(end), undefined, {
            HKMetadataKeySyncIdentifier: 'beyondrep:' + m.id, HKMetadataKeySyncVersion: 1,
            HKMetadataKeyWorkoutBrandName: 'BeyondRep',
          });
          send({ saved: true });
        } catch {
          send({ error: 'BeyondRep could not save this workout to Apple Health. Check its Health permissions.' });
        }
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
        onLoadStart={() => { ready.current = false; musicGeneration.current++; stopGuidedNative(); }}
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
