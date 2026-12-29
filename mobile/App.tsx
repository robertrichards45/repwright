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
import * as AppleAuthentication from 'expo-apple-authentication';
import { outdoorRunCommand } from './run-native';
import { nativeMusicAvailable, otherAudioPlaying, onOtherAudio, onAudioRouteChange, onAudioInterruption, nativeMusicCommand, renderCoachSound, nativeAudioAvailable, audioPrepare, audioStop, onMusicGuard } from './music-native';
import { nativeLiveActivityAvailable, syncLiveActivity, liveActivityEnabled } from './live-activity-native';
import { nativeWatchAvailable, sendToWatch, sendWatchVoiceConfig, watchVoiceAvailable, onWatchAction, watchStatus, watchSendCause, takePendingWatchActions, watchQueueAvailable, onWatchActionsPending, onWatchHeartRate, startWatchWorkout, watchCoachAvailable, onWatchCoachRequest, completeWatchCoach, watchCoachVoiceAvailable, onWatchCoachVoice, completeWatchCoachVoice, clearWatchCoachVoice } from './watch-native';
import { isHealthDataAvailable, requestAuthorization, queryStatisticsCollectionForQuantity, queryQuantitySamples, saveWorkoutSample, WorkoutActivityType, authorizationStatusFor, deleteObjects, queryWorkoutSamples } from '@kingstinct/react-native-healthkit';
import { listenOnce, playGuidedCue, playCoachSoundFile, stopGuidedNative, stopGuidedPlayback, listenForCoachWake, stopCoachWake, requestCoachWakePermission, resetWakeBackoff, playCoachClip, playCoachTone, speakCoachText } from './guided-native';
import { nativeStoreKitAvailable, loadSubscriptionProducts, purchaseSubscription, finishSubscription, restoreSubscriptions, pendingSubscriptions, onSubscriptionUpdate } from './storekit-native';

const APP_URL: string = (Constants.expoConfig?.extra as any)?.appUrl;
const VERSION = Constants.expoConfig?.version ?? '';
const BUILD = String((Constants.expoConfig?.ios as any)?.buildNumber ?? '');
// The app passcode, built in fetched at TestFlight build time (never in the repository), so testers
// don't type it. It is handed only to the BeyondRep page itself.
const APP_PASS: string = (Constants.expoConfig?.extra as any)?.appPass || '';
const WIDGET: boolean = (Constants.expoConfig?.extra as any)?.widget === true;
// Sign in with Apple: only in builds whose signing profile has the capability (see app.config.js).
const APPLE_SIGN_IN: boolean = (Constants.expoConfig?.extra as any)?.appleSignIn === true;
// Live Activities ship inside the widget extension, so they exist only in builds that include the widget.
const LIVE_ACTIVITY: boolean = (Constants.expoConfig?.extra as any)?.liveActivity === true && nativeLiveActivityAvailable;
const APP_GROUP = 'group.com.robert.repwright';
// The Apple Watch app is part of builds with BEYONDREP_WATCH=1; the phone module must also be present.
const WATCH_BUILD: boolean = (Constants.expoConfig?.extra as any)?.watch === true;
const WATCH: boolean = WATCH_BUILD && nativeWatchAvailable;
// The watch app runs Health workout sessions (live heart rate, start from the watch) only when its profile has HealthKit.
const WATCH_HEALTH: boolean = WATCH && (Constants.expoConfig?.extra as any)?.watchHealth === true;
const APP_ORIGIN = (() => { try { return new URL(APP_URL).origin; } catch { return ''; } })();

Notifications.setNotificationHandler({
  handleNotification: async notification => {
    // Rest is over with BeyondRep open: Coach says it through the app (other music is lowered, then comes back, and
    // the silent switch doesn't mute it) instead of the notification sound; the banner still shows.
    const data = notification.request.content.data as { kind?: unknown; coachSound?: unknown } | undefined;
    // Only an opted-in page owns foreground speech. Do not play the OS
    // chime over it, even when sound-file rendering missed its deadline.
    if (data?.kind === 'rest' && foregroundRestId && notification.request.identifier === foregroundRestId && AppState.currentState === 'active') {
      return { shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false };
    }
    if (data?.kind === 'rest' && typeof data.coachSound === 'string' && AppState.currentState === 'active' &&
        await playCoachSoundFile(data.coachSound).catch(() => false)) {
      return { shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false };
    }
    return { shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false };
  },
});

// What Coach says when rest is over: the next exercise when the app knows it.
function restLine(title: string) {
  const name = title.replace(/[^\p{L}\p{N} ,.'’()&+\/-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  return name ? `Rest is over. Next up, ${name}.` : 'Rest is over. Time for your next set.';
}

let restNotificationId: string | null = null;
let foregroundRestId: string | null = null;
let restGeneration = 0;
// Serialize OS notification mutations only. Permission and speech preparation can be slow;
// neither may block a cancel or let a superseded timer schedule a new notification.
let restNotificationWork: Promise<void> = Promise.resolve();
function queueRestNotification<T>(fn: () => Promise<T>): Promise<T> {
  const work = restNotificationWork.then(fn);
  restNotificationWork = work.then(() => {}, () => {});
  return work;
}
async function clearRestNotification(): Promise<boolean> {
  if (!restNotificationId) return true;
  try {
    await Notifications.cancelScheduledNotificationAsync(restNotificationId);
    restNotificationId = null;
    return true;
  } catch { return false; } // Retain the ID for the next cancel/retry.
}
type RestVoice = { at: number; voice: boolean };
async function scheduleRest(seconds: number, title: string, voice = false, foreground = false): Promise<RestVoice | null> {
  const generation = ++restGeneration;
  const at = Date.now() + Math.round(seconds) * 1000;
  const current = () => generation === restGeneration;
  try {
    if (!(await queueRestNotification(clearRestNotification)) || !current() ||
        !Number.isFinite(at) || seconds < 3 || at <= Date.now()) return null;
    const perm = await Notifications.getPermissionsAsync();
    if (!current() || at <= Date.now()) return null;
    let ok = perm.granted;
    if (!ok && perm.canAskAgain) ok = (await Notifications.requestPermissionsAsync()).granted;
    if (!ok || !current() || at - Date.now() < 1000) return null;
    // Coach's voice as the notification sound (owner request 2026-12-22). Use the original
    // deadline, not a new countdown after permission or speech generation returns.
    let coachSound: string | null = null;
    const speechBudget = Math.min(2500, at - Date.now() - 1500);
    // Keep time to register an ordinary notification if speech cannot be ready.
    if (voice && speechBudget >= 500) try {
      coachSound = await renderCoachSound(restLine(title), `coach-rest-${at}-${generation}`, speechBudget);
    } catch {}
    const sound = coachSound ? coachSound.split('/').pop() ?? true : true;
    return await queueRestNotification(async () => {
      if (!current() || at - Date.now() < 1000) return null;
      restNotificationId = await Notifications.scheduleNotificationAsync({
        content: { title: "Rest's over", body: title ? `Next set: ${title}` : 'Time for your next set.', sound,
          data: coachSound ? { kind: 'rest', coachSound } : { kind: 'rest' } },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: Math.max(1, Math.round((at - Date.now()) / 1000)) },
      });
      if (!current()) {
        // The OS completed an old scheduling request after cancel/restart. Remove
        // that exact notification before any later request can mutate the OS schedule.
        await clearRestNotification();
        return null;
      }
      foregroundRestId = voice && foreground ? restNotificationId : null;
      return { at, voice: !!coachSound };
    });
  } catch { return null; }
}
// Workout reminders as phone notifications, so they arrive when BeyondRep is closed. The web app sends the
// next two weeks of reminder times whenever the schedule changes; earlier reminders are replaced, never doubled.
const REMINDER_PREFIX = 'workout-reminder-';
type ReminderResult = { ok: boolean; count: number; cause?: string };
let reminderGeneration = 0;
let reminderNotificationWork: Promise<void> = Promise.resolve();
function scheduleWorkoutReminders(items: unknown): Promise<ReminderResult> {
  const generation = ++reminderGeneration;
  // A newer settings sync must win, even if an older OS schedule operation resolves late.
  // Skip work that has already been superseded before it reaches the OS.
  const work = reminderNotificationWork.then((): Promise<ReminderResult> =>
    generation === reminderGeneration ? replaceWorkoutReminders(items) :
      Promise.resolve({ ok: false, count: 0, cause: 'superseded' }));
  reminderNotificationWork = work.then(() => {}, () => {});
  return work;
}
async function replaceWorkoutReminders(items: unknown): Promise<ReminderResult> {
  if (!Array.isArray(items)) return { ok: false, count: 0, cause: 'invalid' };
  const now = Date.now();
  const clean = items.slice(0, 20).flatMap(item => {
    const i = item as { id?: unknown; at?: unknown; title?: unknown; body?: unknown };
    if (typeof i?.id !== 'string' || !/^workout-reminder-\d{4}-\d{2}-\d{2}$/.test(i.id)) return [];
    if (typeof i.at !== 'number' || !Number.isFinite(i.at) || i.at <= now + 5000 || i.at > now + 20 * 86400e3) return [];
    return [{ id: i.id, at: i.at, title: typeof i.title === 'string' ? i.title.slice(0, 80) : 'Workout time',
      body: typeof i.body === 'string' ? i.body.slice(0, 200) : 'Your workout window is open.' }];
  });
  try {
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    let cleared = true;
    for (const n of scheduled) if (n.identifier.startsWith(REMINDER_PREFIX)) {
      try { await Notifications.cancelScheduledNotificationAsync(n.identifier); }
      catch { cleared = false; }
    }
    // Never report a disabled/replaced schedule when old notifications could remain.
    if (!cleared) return { ok: false, count: 0, cause: 'cancel-failed' };
  } catch { return { ok: false, count: 0, cause: 'inventory-failed' }; }
  if (!clean.length) return { ok: true, count: 0 };
  try {
    const perm = await Notifications.getPermissionsAsync();
    let ok = perm.granted;
    if (!ok && perm.canAskAgain) ok = (await Notifications.requestPermissionsAsync()).granted;
    if (!ok) return { ok: false, count: 0, cause: 'notifications-denied' };
  } catch { return { ok: false, count: 0, cause: 'permission-check-failed' }; }
  let count = 0;
  for (const r of clean) {
    try {
      await Notifications.scheduleNotificationAsync({
        identifier: r.id,
        content: { title: r.title, body: r.body, sound: true, data: { url: 'repwright://today' } },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(r.at) },
      });
      count++;
    } catch { /* skip one bad entry, keep the rest */ }
  }
  return count === clean.length ? { ok: true, count } : { ok: false, count, cause: 'some-not-scheduled' };
}
// Meal reminders (owner, 2026-12-29: "being able to set reminders to tell them it is time to eat"): one daily
// repeating notification per chosen time, so they arrive while BeyondRep is closed. The web app sends the whole list
// whenever it changes; earlier meal reminders are replaced, never doubled. An empty list turns them all off.
const MEAL_REMINDER_PREFIX = 'meal-reminder-';
let mealReminderGeneration = 0;
let mealReminderWork: Promise<void> = Promise.resolve();
function scheduleMealReminders(items: unknown): Promise<ReminderResult> {
  const generation = ++mealReminderGeneration;
  const work = mealReminderWork.then((): Promise<ReminderResult> =>
    generation === mealReminderGeneration ? replaceMealReminders(items) :
      Promise.resolve({ ok: false, count: 0, cause: 'superseded' }));
  mealReminderWork = work.then(() => {}, () => {});
  return work;
}
async function replaceMealReminders(items: unknown): Promise<ReminderResult> {
  if (!Array.isArray(items)) return { ok: false, count: 0, cause: 'invalid' };
  const clean = items.slice(0, 8).flatMap(item => {
    const i = item as { id?: unknown; hour?: unknown; minute?: unknown; title?: unknown; body?: unknown };
    if (typeof i?.id !== 'string' || !/^meal-reminder-[0-7]$/.test(i.id)) return [];
    if (!Number.isInteger(i.hour) || (i.hour as number) < 0 || (i.hour as number) > 23) return [];
    if (!Number.isInteger(i.minute) || (i.minute as number) < 0 || (i.minute as number) > 59) return [];
    return [{ id: i.id, hour: i.hour as number, minute: i.minute as number, title: typeof i.title === 'string' ? i.title.slice(0, 80) : 'Time to eat',
      body: typeof i.body === 'string' ? i.body.slice(0, 200) : 'Your next meal is due.' }];
  });
  try {
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    let cleared = true;
    for (const n of scheduled) if (n.identifier.startsWith(MEAL_REMINDER_PREFIX)) {
      try { await Notifications.cancelScheduledNotificationAsync(n.identifier); }
      catch { cleared = false; }
    }
    if (!cleared) return { ok: false, count: 0, cause: 'cancel-failed' };
  } catch { return { ok: false, count: 0, cause: 'inventory-failed' }; }
  if (!clean.length) return { ok: true, count: 0 };
  try {
    const perm = await Notifications.getPermissionsAsync();
    let ok = perm.granted;
    if (!ok && perm.canAskAgain) ok = (await Notifications.requestPermissionsAsync()).granted;
    if (!ok) return { ok: false, count: 0, cause: 'notifications-denied' };
  } catch { return { ok: false, count: 0, cause: 'permission-check-failed' }; }
  let count = 0;
  for (const r of clean) {
    try {
      await Notifications.scheduleNotificationAsync({
        identifier: r.id,
        content: { title: r.title, body: r.body, sound: true, data: { url: 'repwright://fuel' } },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DAILY, hour: r.hour, minute: r.minute },
      });
      count++;
    } catch { /* skip one bad entry, keep the rest */ }
  }
  return count === clean.length ? { ok: true, count } : { ok: false, count, cause: 'some-not-scheduled' };
}
// Owner device checks: what this iPhone build can do right now. No health values, only permission states.
async function nativeStatus() {
  const perm = await Notifications.getPermissionsAsync().catch(() => null);
  const scheduled = await Notifications.getAllScheduledNotificationsAsync().catch(() => [] as Notifications.NotificationRequest[]);
  const reminders = scheduled.filter(n => n.identifier.startsWith(REMINDER_PREFIX));
  const nextAt = reminders.map(n => { const t = (n.trigger as any)?.value ?? (n.trigger as any)?.date; return typeof t === 'number' ? t : t ? new Date(t).getTime() : NaN; })
    .filter(Number.isFinite).sort((a, b) => a - b)[0] ?? null;
  let health: { available: boolean; workoutWrite?: string } = { available: false };
  try {
    if (await isHealthDataAvailable()) {
      const st = authorizationStatusFor('HKWorkoutTypeIdentifier') as unknown as number;
      health = { available: true, workoutWrite: st === 2 ? 'allowed' : st === 1 ? 'denied' : 'not-asked' };
    }
  } catch { health = { available: false }; }
  return {
    version: VERSION, build: String((Constants.expoConfig?.ios as any)?.buildNumber ?? ''),
    notifications: { status: perm?.status ?? 'unknown', canAskAgain: perm?.canAskAgain ?? null, reminders: reminders.length, nextReminderAt: nextAt },
    watch: WATCH_BUILD ? watchStatus() : null, watchApp: WATCH_BUILD, widget: WIDGET, health,
    liveActivity: LIVE_ACTIVITY ? { enabled: liveActivityEnabled() } : null,
  };
}
async function cancelRest() {
  ++restGeneration;
  await queueRestNotification(clearRestNotification);
}

// react-native-webview's class typings don't line up with React 19.3's; runtime is unaffected.
const WV: any = WebView;

const BRIDGE = `window.RW_NATIVE = { platform: 'ios', alice: true, guidedCoach: true, coachWake: true, stepImport: true, heartRateImport: true, healthWorkoutSave: true, widget: ${JSON.stringify(WIDGET)}, watch: ${JSON.stringify(WATCH)}, heartRateAuto: true, workoutReminders: true, mealReminders: true, deviceChecks: true, watchKeyV2: true, watchControlV1: ${JSON.stringify(WATCH && watchQueueAvailable)}, watchCoach: ${JSON.stringify(WATCH && watchCoachAvailable)}, watchCoachVoice: ${JSON.stringify(WATCH && watchCoachVoiceAvailable)}, healthWorkoutDelete: true, healthWorkoutImport: true, watchHealth: ${JSON.stringify(WATCH_HEALTH)}, watchVoice: ${JSON.stringify(WATCH && watchVoiceAvailable)}, liveActivity: ${JSON.stringify(LIVE_ACTIVITY)}, textShare: true, outdoorRun: true, appleMusic: ${JSON.stringify(nativeMusicAvailable)}, audioOwner: ${JSON.stringify(nativeAudioAvailable)}, foregroundRest: ${JSON.stringify(nativeAudioAvailable)}, storeKit: ${JSON.stringify(nativeStoreKitAvailable)}, storeKitV2: ${JSON.stringify(nativeStoreKitAvailable)}, openSettings: true, appleSignIn: ${JSON.stringify(APPLE_SIGN_IN)}, version: ${JSON.stringify(VERSION)}, build: ${JSON.stringify(BUILD)} }; if (location.origin === ${JSON.stringify(APP_ORIGIN)} && ${JSON.stringify(APP_PASS)}) window.RW_NATIVE.appPass = ${JSON.stringify(APP_PASS)}; window.dispatchEvent(new Event('rw-native')); true;`;

export default function App() {
  const ref = useRef<any>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const ready = useRef(false);
  // Watch Coach: the web app acknowledges a request at once; without that, its page is suspended (BeyondRep in the
  // background) and the shell answers read-only from the context the app last shared. Memory only, never stored.
  const watchCoachAcks = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const musicGeneration = useRef(0);
  const musicBusy = useRef(false);
  const pendingCheckIn = useRef(false);
  const pendingToday = useRef(false);
  const pendingFuel = useRef(false);
  const healthAuthorization = useRef<Promise<unknown> | null>(null);
  const emitGuided = useCallback((name: string, value?: object) => {
    ref.current?.injectJavaScript(`window.dispatchEvent(new CustomEvent(${JSON.stringify(name)}, {detail:${JSON.stringify(value ?? null)}})); true;`);
  }, []);
  // Queued watch taps, oldest first, marked so the web app can say what happened to a late one.
  // Every watch tap waits in the module (saved to disk) until the web app can act on it: only while BeyondRep is
  // in front, because a web view behind a locked screen is suspended and would lose it. "queued" tells the web app
  // the tap is late (delivered after the phone was away, or held while it was locked).
  const deliverWatchQueue = useCallback(() => {
    if (!WATCH || !ready.current || AppState.currentState !== 'active') return;
    for (const a of takePendingWatchActions()) {
      if (a.action === 'hrBatch') {
        for (const sample of a.samples || []) emitGuided('rw-watch-hr', { ...sample, workoutId: a.key });
        continue;
      }
        emitGuided('rw-watch-action', { action: a.action, key: a.key, at: a.at, queued: a.via === 'transfer' || Date.now() - a.at > 15000,
        ...(a.controlKey ? { controlKey: a.controlKey } : {}),
        ...(a.action === 'workoutEnded' ? { saved: a.saved === true } : {}),
        ...(a.action === 'logSet' ? { repDelta: a.repDelta, weightDelta: a.weightDelta } : {}),
        ...(a.actionId ? { actionId: a.actionId } : {}) });
    }
  }, [emitGuided]);
  const checkIn = useCallback(() => {
    if (!ready.current || AppState.currentState !== 'active') return;
    if (pendingToday.current && ref.current) {
      pendingToday.current = false;
      ref.current.injectJavaScript("window.location.hash = '#today'; true;");
    }
    // Tapping a meal reminder opens Nutrition.
    if (pendingFuel.current && ref.current) {
      pendingFuel.current = false;
      ref.current.injectJavaScript("window.location.hash = '#fuel'; true;");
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
      else if (url === 'repwright://fuel' || url === 'repwright://fuel/') pendingFuel.current = true;
      else if (url === 'repwright://coach/check-in' || url === 'repwright://coach/check-in/') pendingCheckIn.current = true;
      else return;
      checkIn();
    };
    // Renewals and Ask to Buy approvals. If the page isn't ready the transaction stays unfinished and the page picks it
    // up with storekitSync on its next start.
    const stopStoreKit = onSubscriptionUpdate(result => { if (ready.current) emitGuided('rw-storekit-result', { op: 'update', ...result, ok: true }); });
    const urls = Linking.addEventListener('url', event => link(event.url));
    // "Log set" from the Apple Watch goes to the web app, which logs it only if it is still the set the watch showed.
    // Older phone modules sent taps straight as events; this build saves them first and drains the queue below.
    const stopWatch = WATCH ? onWatchAction(() => deliverWatchQueue()) : () => {};
    // Taps the watch queued while the phone was out of reach wait in the module until the web app is ready.
    const stopWatchQueue = WATCH ? onWatchActionsPending(() => deliverWatchQueue()) : () => {};
    // Live heart rate only matters while BeyondRep is in front (it's recorded with the sets being logged).
    // The page owns the current account and AI consent. A suspended page
    // must not cause a second provider request from cached personal context.
    const watchCoachUnavailable = (id: string) =>
      completeWatchCoach(id, 'Open BeyondRep on your iPhone and ask again.', false);
    const stopWatchCoach = WATCH && watchCoachAvailable ? onWatchCoachRequest(request => {
      if (!ready.current || !ref.current) { watchCoachUnavailable(request.id); return; }
      const timer = setTimeout(() => {
        watchCoachAcks.current.delete(request.id);
        watchCoachUnavailable(request.id);
      }, 1500);
      watchCoachAcks.current.set(request.id, timer);
      emitGuided('rw-watch-coach-request', request);
    }) : () => {};
    const stopWatchVoice = WATCH && watchCoachVoiceAvailable ? onWatchCoachVoice(request => {
      if (ready.current && ref.current) emitGuided('rw-watch-coach-voice', request);
      else completeWatchCoachVoice(request.id, '', 'Open BeyondRep on your iPhone.');
    }) : () => {};
    const stopWatchHr = WATCH_HEALTH ? onWatchHeartRate(e => { if (ready.current && AppState.currentState === 'active') emitGuided('rw-watch-hr', e); }) : () => {};
    // Another app's music started or stopped: the web app mixes its own sounds under it from that moment.
    const stopOtherAudio = onOtherAudio(other => { if (ready.current) emitGuided('rw-audio-probe', { id: 'push', other }); });
    // Record playback changes without resuming a possible user pause.
    onMusicGuard(detail => { if (ready.current) emitGuided('rw-music-guard', detail); });
    // Bluetooth headphone connect/disconnect or OS audio route changes: reset wake backoff and inform web audio coordinator.
    const stopAudioRoute = onAudioRouteChange(ev => {
      resetWakeBackoff();
      if (ready.current) emitGuided('rw-audio-route', ev);
    });
    // OS audio interruptions (phone call, Siri, alarm): pause native capture on began, recover wake on ended.
    // The app's one audio session (playAndRecord + mixed + AirPods in music quality), set once at launch so the
    // first sound never starts from iPhone's default, which stops other apps' music.
    void audioPrepare();
    const stopAudioInterruption = onAudioInterruption(ev => {
      if (ev.type === 'began') stopGuidedNative();
      else if (ev.shouldResume) { resetWakeBackoff(); void audioPrepare(); }
      if (ready.current) emitGuided('rw-audio-interruption', ev);
    });
    // Tapping a workout reminder opens Today.
    const tapped = Notifications.addNotificationResponseReceivedListener(response => {
      const url = response.notification.request.content.data?.url;
      if (typeof url === 'string') link(url);
    });
    const appState = AppState.addEventListener('change', state => {
      if (state === 'active') {
        resetWakeBackoff();
        void audioPrepare();
        checkIn();
        if (ready.current) { emitGuided('rw-health-resume'); deliverWatchQueue(); }
      } else stopGuidedNative();
      if (state !== 'active') clearWatchCoachVoice();
      // Lets the web app apply a waiting update while it's out of sight (never during a workout).
      if (state === 'background' && ready.current) emitGuided('rw-app-background');
    });
    void Linking.getInitialURL().then(link).catch(() => {});
    return () => { mounted = false; ready.current = false; urls.remove(); stopStoreKit(); tapped.remove(); stopWatch(); stopWatchQueue(); stopWatchCoach(); for (const t of watchCoachAcks.current.values()) clearTimeout(t); watchCoachAcks.current.clear(); stopWatchVoice(); clearWatchCoachVoice(); stopWatchHr(); stopOtherAudio(); stopAudioRoute(); stopAudioInterruption(); appState.remove(); stopGuidedNative(); };
  }, [checkIn, emitGuided, deliverWatchQueue]);

  const onMessage = useCallback(async (e: WebViewMessageEvent) => {
    let m: any; try { m = JSON.parse(e.nativeEvent.data); } catch { return; }
    try {
      // "Open iPhone Settings" from Workout music, after iPhone stopped asking for Apple Music access.
      // Sign in with Apple for the web app's account sign-in: Apple's identity token goes back to the page, which
      // sends it to BeyondRep's server to check. Nothing is stored here.
      if (m.type === 'appleSignIn') {
        if (e.nativeEvent.url?.split('#')[0] !== APP_URL || typeof m.id !== 'string' || !/^[a-z0-9:-]{1,80}$/i.test(m.id)) return;
        if (!APPLE_SIGN_IN || !(await AppleAuthentication.isAvailableAsync().catch(() => false))) {
          emitGuided('rw-apple-signin', { id: m.id, ok: false, error: 'unavailable' });
          return;
        }
        try {
          const c = await AppleAuthentication.signInAsync({ requestedScopes: [
            AppleAuthentication.AppleAuthenticationScope.FULL_NAME, AppleAuthentication.AppleAuthenticationScope.EMAIL] });
          emitGuided('rw-apple-signin', { id: m.id, ok: !!c.identityToken, identityToken: c.identityToken || '',
            givenName: c.fullName?.givenName || '', familyName: c.fullName?.familyName || '' });
        } catch (err: any) {
          emitGuided('rw-apple-signin', { id: m.id, ok: false, error: err?.code === 'ERR_REQUEST_CANCELED' ? 'cancelled' : 'failed' });
        }
        return;
      }
      if (m.type === 'openSettings') {
        if (e.nativeEvent.url?.split('#')[0] !== APP_URL || AppState.currentState !== 'active') return;
        void Linking.openSettings().catch(() => {});
        return;
      }
      // Is another app (Apple Music, Spotify, a podcast) playing right now? The web app then plays its own short
      // sounds mixed under it instead of as main media, which would stop that music.
      if (m.type === 'audioProbe') {
        if (e.nativeEvent.url?.split('#')[0] !== APP_URL || typeof m.id !== 'string' || m.id.length > 100) return;
        emitGuided('rw-audio-probe', { id: m.id, other: otherAudioPlaying() });
        return;
      }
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
      // The page's own sounds, played in the app's one audio session (owner report 2026-12-28: music still cutting
      // out). In this app the page plays no audio itself: WebKit setting the shared session for each sound was one of
      // the things that stopped or skipped other apps' music.
      if (['audioClip', 'audioTone', 'audioSpeak', 'audioStop', 'audioReset'].includes(m.type)) {
        if (e.nativeEvent.url?.split('#')[0] !== APP_URL || !nativeAudioAvailable) return;
        if (m.type === 'audioStop') { stopGuidedPlayback(); void audioStop(); return; }
        if (m.type === 'audioReset') { void audioPrepare(); return; }
        if (typeof m.id !== 'string' || !/^[a-z0-9:-]{1,80}$/i.test(m.id)) return;
        const done = (ok: boolean) => { if (ready.current) emitGuided('rw-native-audio', { id: m.id, ok }); };
        if (AppState.currentState !== 'active') { done(false); return; }
        if (m.type === 'audioClip') done(typeof m.audio === 'string' && await playCoachClip(m.audio, m.duck !== false));
        if (m.type === 'audioTone') done(await playCoachTone(m.frequency, m.seconds, m.volume));
        if (m.type === 'audioSpeak') done(await speakCoachText(m.text, m.voice, m.rate, m.pitch, m.volume, m.duck !== false));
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
        await listenForCoachWake(m.name, detail => {
          if (ready.current && AppState.currentState === 'active') {
            emitGuided('rw-coach-wake', { name: m.name, epoch: m.epoch, ...(detail?.trailingCommand ? { command: detail.trailingCommand } : {}) });
          }
        }, status => {
          if (ready.current && AppState.currentState === 'active') {
            emitGuided('rw-coach-wake-status', { ...status, epoch: m.epoch });
          }
        });
        return;
      }
      if (['guidedReady', 'guidedListen', 'guidedCue', 'guidedStop', 'guidedStopCue'].includes(m.type)) {
        if (e.nativeEvent.url?.split('#')[0] !== APP_URL) return;
        if (m.type === 'guidedReady') { ready.current = true; checkIn(); deliverWatchQueue(); }
        if (m.type === 'guidedListen') {
          if (!ready.current || AppState.currentState !== 'active' || typeof m.id !== 'string' || m.id.length > 100) return;
          // Always keep music playing while Coach listens (owner report 2026-12-22: music cutting out). Voice
          // processing ducks other audio hard and the call profile (HFP) drops AirPods out of music quality.
          await listenOnce(result => { if (ready.current) emitGuided('rw-guided-result', { ...result, id: m.id }); }, true);
        }
        if (m.type === 'guidedCue' && typeof m.audio === 'string') await playGuidedCue(m.audio, m.format === 'wav' ? 'wav' : 'mp3');
        if (m.type === 'guidedStop') stopGuidedNative();
        if (m.type === 'guidedStopCue') stopGuidedPlayback();
        return;
      }
      // Apple Watch status: today's workout and the live set, sent as WatchConnectivity application context.
      if (m.type === 'watchSummary') {
        if (!WATCH || e.nativeEvent.url?.split('#')[0] !== APP_URL) return;
        const sent = sendToWatch(m);
        emitGuided('rw-native-result', { op: 'watch.update', ok: sent, ...(sent ? {} : { cause: watchSendCause(watchStatus()) }) });
        return;
      }
      // Talk to Coach on the watch: consent, server and access code for the watch's own requests (see watch-native).
      if (m.type === 'watchVoiceConfig') {
        if (!WATCH || e.nativeEvent.url?.split('#')[0] !== APP_URL) return;
        sendWatchVoiceConfig(m.config, APP_ORIGIN);
        return;
      }
      // Home/Lock Screen widget summary: written to the shared App Group, then the widget reloads.
      if (m.type === 'widgetSummary') {
        if (!WIDGET || e.nativeEvent.url?.split('#')[0] !== APP_URL || !m.summary || typeof m.summary !== 'object') return;
        const s = m.summary;
        const text = (v: unknown, n: number) => typeof v === 'string' ? v.slice(0, n) : undefined;
        const num = (v: unknown) => Number.isFinite(v) && (v as number) >= 0 && (v as number) < 10000 ? Math.round(v as number) : undefined;
        const clean = { name: text(s.name, 60), when: text(s.when, 20), minutes: num(s.minutes), exercises: num(s.exercises),
          done: num(s.done), planned: num(s.planned), active: s.active === true, updated: Date.now() };
        try {
          const { ExtensionStorage } = require('@bacons/apple-targets');
          new ExtensionStorage(APP_GROUP).set('today', JSON.stringify(clean));
          ExtensionStorage.reloadWidget();
          emitGuided('rw-native-result', { op: 'widget.update', ok: true });
        } catch {
          emitGuided('rw-native-result', { op: 'widget.update', ok: false, cause: 'app-group-write-failed' });
        }
        return;
      }
      // Workouts recorded by other apps (Apple Workout, Strava, a gym's app...) read from Apple Health so BeyondRep's
      // history, Coach and event prep see all training. BeyondRep's own workouts are skipped. Only summary numbers
      // leave HealthKit: type, times, distance, energy, average heart rate and the source app's name.
      if (m.type === 'importWorkouts') {
        if (e.nativeEvent.url?.split('#')[0] !== APP_URL) return;
        const request = typeof m.request === 'string' ? m.request.slice(0, 40) : '';
        const from = Number(m.from), to = Number(m.to);
        const send = (value: object) => emitGuided('rw-health-workouts', { request, ...value });
        if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to || to - from > 400 * 864e5) { send({ error: 'invalid', cause: 'invalid' }); return; }
        try {
          if (!(await isHealthDataAvailable())) { send({ error: 'unavailable', cause: 'unavailable' }); return; }
          await requestAuthorization({ toRead: ['HKWorkoutTypeIdentifier', 'HKQuantityTypeIdentifierHeartRate'] });
          const found = await queryWorkoutSamples({ filter: { date: { startDate: new Date(from), endDate: new Date(to) } }, limit: 200, ascending: true });
          const out: object[] = [];
          for (const w of found as any[]) {
            const sync = String(w.metadata?.HKMetadataKeySyncIdentifier ?? '');
            const bundle = String(w.sourceRevision?.source?.bundleIdentifier ?? '');
            if (sync.startsWith('beyondrep:') || bundle === 'com.robert.repwright') continue;
            const q = (x: any, to: 'km' | 'kcal' | 's') => {
              if (!x || !Number.isFinite(x.quantity)) return null;
              const u = String(x.unit || '').toLowerCase();
              if (to === 'km') return u === 'm' ? x.quantity / 1000 : u === 'km' ? x.quantity : u === 'mi' ? x.quantity * 1.609344 : u === 'yd' ? x.quantity * 0.0009144 : null;
              if (to === 'kcal') return u === 'kcal' || u === 'cal' ? x.quantity : u === 'kj' ? x.quantity / 4.184 : null;
              return u === 's' ? x.quantity : u === 'min' ? x.quantity * 60 : u === 'hr' || u === 'h' ? x.quantity * 3600 : null;
            };
            let hr: number | null = null;
            try {
              const stat: any = await w.getStatistic('HKQuantityTypeIdentifierHeartRate', 'count/min');
              const avg = stat?.averageQuantity?.quantity;
              if (Number.isFinite(avg) && avg > 30 && avg < 230) hr = Math.round(avg);
            } catch {}
            const start = new Date(w.startDate).getTime(), end = new Date(w.endDate).getTime();
            if (!(end > start)) continue;
            out.push({ uuid: String(w.uuid), type: Number(w.workoutActivityType) || 0, start, end,
              seconds: q(w.duration, 's') ?? Math.round((end - start) / 1000), km: q(w.totalDistance, 'km'), kcal: q(w.totalEnergyBurned, 'kcal'),
              hr, indoor: w.metadata?.HKIndoorWorkout === true || w.metadata?.HKIndoorWorkout === 1,
              app: String(w.sourceRevision?.source?.name ?? '').slice(0, 40) });
          }
          send({ workouts: out, more: found.length >= 200 });
        } catch { send({ error: 'failed', cause: 'failed' }); }
        return;
      }
      // A workout deleted in BeyondRep is removed from Apple Health too. HealthKit only lets an app delete what it
      // saved, and the sync identifier picks exactly that workout. No permission prompt: without write access
      // there is nothing of ours to delete.
      if (m.type === 'deleteWorkout') {
        if (e.nativeEvent.url?.split('#')[0] !== APP_URL || typeof m.id !== 'string' || !/^[a-z0-9:_-]{1,100}$/i.test(m.id)) return;
        const send = (value: object) => emitGuided('rw-health-delete', { id: m.id, ...value });
        try {
          if (!(await isHealthDataAvailable())) { send({ deleted: 0, cause: 'unavailable' }); return; }
          if ((authorizationStatusFor('HKWorkoutTypeIdentifier') as unknown as number) !== 2) { send({ deleted: 0, cause: 'not-authorized' }); return; }
          const deleted = await deleteObjects('HKWorkoutTypeIdentifier', {
            metadata: { withMetadataKey: 'HKMetadataKeySyncIdentifier', operatorType: 4 as any, value: 'beyondrep:' + m.id },
          });
          send({ deleted: Number(deleted) || 0 });
        } catch { send({ error: 'failed', cause: 'failed' }); }
        return;
      }
      // Save a finished BeyondRep workout to Apple Health when the person turned that on.
      // The sync identifier makes a repeat save replace the same workout instead of duplicating it.
      if (m.type === 'saveWorkout') {
        if (e.nativeEvent.url?.split('#')[0] !== APP_URL || typeof m.id !== 'string' || !/^[a-z0-9:_-]{1,100}$/i.test(m.id)) return;
        const send = (value: object) => emitGuided('rw-health-save', { id: m.id, ...value });
        // A retry uses a higher sync version, so if the first save did land (and only its reply was lost) the
        // retry replaces that record instead of being refused or duplicated.
        const syncVersion = Number.isInteger(m.version) && m.version >= 1 && m.version <= 20 ? m.version : 1;
        const start = Number(m.start), end = Number(m.end);
        if (!Number.isFinite(start) || !Number.isFinite(end) || start <= 0 || end <= start || end > Date.now() + 60000 || end - start > 12 * 3600000) {
          send({ error: 'That workout has no valid time range.', cause: 'invalid' });
          return;
        }
        try {
          if (!(await isHealthDataAvailable())) { send({ error: 'Apple Health is unavailable on this device.', cause: 'unavailable' }); return; }
          await requestAuthorization({ toShare: ['HKWorkoutTypeIdentifier'] });
          const type = m.kind === 'cardio' ? WorkoutActivityType.mixedCardio : WorkoutActivityType.traditionalStrengthTraining;
          await saveWorkoutSample(type, [], new Date(start), new Date(end), undefined, {
            HKMetadataKeySyncIdentifier: 'beyondrep:' + m.id, HKMetadataKeySyncVersion: syncVersion,
            HKMetadataKeyWorkoutBrandName: 'BeyondRep',
          });
          send({ saved: true });
        } catch {
          let denied = false;
          try { denied = (authorizationStatusFor('HKWorkoutTypeIdentifier') as unknown as number) === 1; } catch {}
          send({ error: 'BeyondRep could not save this workout to Apple Health. Check its Health permissions.', cause: denied ? 'denied' : 'failed' });
        }
        return;
      }
      if (m.type === 'healthSteps') {
        if (e.nativeEvent.url?.split('#')[0] !== APP_URL || AppState.currentState !== 'active' ||
            typeof m.id !== 'string' || !/^steps-\d+-\d+$/.test(m.id)) return;
        const reply = (value: object) => emitGuided('rw-step-result', { ...value, id: m.id });
        try {
          if (!(await isHealthDataAvailable())) return reply({ error: true });
          const type = 'HKQuantityTypeIdentifierStepCount';
          if (m.connect === true) await requestAuthorization({ toRead: [type] });
          const endDate = new Date();
          const startDate = new Date(endDate);
          startDate.setHours(0, 0, 0, 0);
          startDate.setDate(startDate.getDate() - 29);
          // HealthKit combines sources. Never add raw phone and Watch samples.
          const stats = await queryStatisticsCollectionForQuantity(type, ['cumulativeSum'],
            startDate, { day: 1 }, { unit: 'count', filter: { date: { startDate, endDate } } });
          const days: Record<string, number> = {};
          for (const row of stats) {
            const date = row.startDate, count = row.sumQuantity?.quantity;
            if (!date || date < startDate || date > endDate || typeof count !== 'number' || !Number.isFinite(count) || count < 0) continue;
            const key = [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');
            days[key] = Math.round(count);
          }
          reply({ days });
        } catch { reply({ error: true }); }
        return;
      }
      if (m.type === 'stepGoalNotice') {
        if (e.nativeEvent.url?.split('#')[0] !== APP_URL || AppState.currentState !== 'active') return;
        if (m.enable === true) {
          const granted = (await Notifications.requestPermissionsAsync()).granted;
          emitGuided('rw-step-notices', { granted, id: m.id });
        } else if ((await Notifications.getPermissionsAsync()).granted) {
          await Notifications.scheduleNotificationAsync({ content: { title: 'BeyondRep', body: 'You reached your daily goal!', sound: false }, trigger: null });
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
        case 'restStart': {
          // Tells the web app whether Coach's voice will announce the end of this rest, so it doesn't also chime.
          const pending = scheduleRest(Number(m.seconds) || 0, String(m.title || ''), m.voice === true, m.foregroundVoice === true);
          const generation = restGeneration;
          const rest = await pending;
          if (ready.current && generation === restGeneration) emitGuided('rw-rest-voice', rest ?? { at: 0, voice: false });
          break;
        }
        case 'restCancel': await cancelRest(); break;
        case 'workoutReminders': {
          if (e.nativeEvent.url?.split('#')[0] === APP_URL) {
            const pending = scheduleWorkoutReminders(m.items);
            const generation = reminderGeneration;
            const result = await pending;
            if (ready.current && generation === reminderGeneration) emitGuided('rw-native-result', { op: 'reminders.schedule', ...result });
          }
          break;
        }
        case 'mealReminders': {
          if (e.nativeEvent.url?.split('#')[0] === APP_URL) {
            const pending = scheduleMealReminders(m.items);
            const generation = mealReminderGeneration;
            const result = await pending;
            // The page waits for the answer to its own request (requestId) before saying reminders are on.
            const requestId = typeof m.requestId === 'string' ? m.requestId.slice(0, 64) : undefined;
            if (ready.current && generation === mealReminderGeneration) emitGuided('rw-native-result', { op: 'mealReminders.schedule', ...result, ...(requestId ? { requestId } : {}) });
          }
          break;
        }
        case 'watchCoachVoiceClear':
          if (WATCH && e.nativeEvent.url?.split('#')[0] === APP_URL) clearWatchCoachVoice();
          break;
        case 'watchCoachVoiceReply':
          if (WATCH && watchCoachVoiceAvailable && ready.current && e.nativeEvent.url?.split('#')[0] === APP_URL)
            completeWatchCoachVoice(m.id, m.audio, m.error);
          break;
        case 'watchCoachAck': {
          const t = typeof m.id === 'string' ? watchCoachAcks.current.get(m.id) : undefined;
          if (t && e.nativeEvent.url?.split('#')[0] === APP_URL) { clearTimeout(t); watchCoachAcks.current.delete(m.id); }
          break;
        }
        case 'watchCoachReply': {
          if (!WATCH || !watchCoachAvailable || e.nativeEvent.url?.split('#')[0] !== APP_URL) break;
          const t = typeof m.id === 'string' ? watchCoachAcks.current.get(m.id) : undefined;
          if (t) { clearTimeout(t); watchCoachAcks.current.delete(m.id); }
          completeWatchCoach(m.id, m.text, m.ok === true, m.speakable === true, m.confirmId, m.confirmTitle);
          break;
        }
        case 'watchStartWorkout':
          if (WATCH_HEALTH && e.nativeEvent.url?.split('#')[0] === APP_URL) {
            const ok = await startWatchWorkout();
            emitGuided('rw-native-result', { op: 'watch.start', ok, ...(ok ? {} : { cause: 'watch-start-failed' }) });
          }
          break;
        case 'liveActivity':
          if (LIVE_ACTIVITY && e.nativeEvent.url?.split('#')[0] === APP_URL) {
            const r = await syncLiveActivity(m);
            const ok = ['started', 'updated', 'ended', 'none'].includes(r);
            emitGuided('rw-native-result', { op: 'liveActivity', ok, ...(ok ? { result: r } : { cause: 'live-' + r }) });
          }
          break;
        case 'nativeStatus':
          if (e.nativeEvent.url?.split('#')[0] === APP_URL) emitGuided('rw-native-status', await nativeStatus());
          break;
        case 'storekitProducts':
          if (e.nativeEvent.url?.split('#')[0] === APP_URL)
            emitGuided('rw-storekit-result', { op: 'products', ok: true, products: await loadSubscriptionProducts() });
          break;
        case 'storekitPurchase':
          if (e.nativeEvent.url?.split('#')[0] === APP_URL && typeof m.productId === 'string') {
            const result = await purchaseSubscription(m.productId, typeof m.accountToken === 'string' ? m.accountToken : '');
            emitGuided('rw-storekit-result', { op: 'purchase', ...result, ok: result.status === 'purchased' || result.status === 'pending' });
          }
          break;
        case 'storekitFinish':
          if (e.nativeEvent.url?.split('#')[0] === APP_URL && typeof m.transactionId === 'string') await finishSubscription(m.transactionId);
          break;
        case 'storekitRestore':
          if (e.nativeEvent.url?.split('#')[0] === APP_URL) emitGuided('rw-storekit-result', { op: 'restore', ...(await restoreSubscriptions()) });
          break;
        case 'storekitSync':
          if (e.nativeEvent.url?.split('#')[0] === APP_URL)
            emitGuided('rw-storekit-result', { op: 'sync', ok: true, transactions: await pendingSubscriptions() });
          break;
        case 'storekitManage':
          if (e.nativeEvent.url?.split('#')[0] === APP_URL) await Linking.openURL('https://apps.apple.com/account/subscriptions');
          break;
        case 'testNotification':
          if (e.nativeEvent.url?.split('#')[0] === APP_URL) {
            const perm = await Notifications.getPermissionsAsync();
            let ok = perm.granted;
            if (!ok && perm.canAskAgain) ok = (await Notifications.requestPermissionsAsync()).granted;
            if (!ok) { emitGuided('rw-native-result', { op: 'notification.test', ok: false, cause: 'notifications-denied' }); break; }
            try {
              await Notifications.scheduleNotificationAsync({ identifier: 'beyondrep-test',
                content: { title: 'BeyondRep test notification', body: 'Notifications reach this iPhone.', sound: true },
                trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 5 } });
              emitGuided('rw-native-result', { op: 'notification.test', ok: true });
            } catch { emitGuided('rw-native-result', { op: 'notification.test', ok: false, cause: 'schedule-failed' }); }
          }
          break;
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
