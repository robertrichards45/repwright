// Repwright for iPhone: a native shell around the Repwright web app.
// Native extras the web can't do reliably: rest-timer notifications when the phone is locked,
// haptics, keeping the screen awake during a workout, and real file export via the share sheet.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Linking, Pressable, Text, View, ActivityIndicator } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { WebView, WebViewMessageEvent } from 'react-native-webview';
import * as Haptics from 'expo-haptics';
import * as Notifications from 'expo-notifications';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import * as Sharing from 'expo-sharing';
import { File, Paths } from 'expo-file-system';
import Constants from 'expo-constants';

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

// react-native-webview's class typings don't line up with React 19.3's; runtime is unaffected.
const WV: any = WebView;

const BRIDGE = `window.RW_NATIVE = { platform: 'ios', alice: true, version: ${JSON.stringify(VERSION)} }; window.dispatchEvent(new Event('rw-native')); true;`;

export default function App() {
  const ref = useRef<any>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const pageReady = useRef(false);
  const todayPending = useRef(false);

  const openPendingToday = useCallback(() => {
    if (!pageReady.current || !todayPending.current || !ref.current) return;
    todayPending.current = false;
    ref.current.injectJavaScript("window.location.hash = '#today'; true;");
  }, []);

  useEffect(() => {
    let active = true;
    const handle = (url: string | null | undefined) => {
      if (!active || (url !== 'repwright://today' && url !== 'repwright://today/')) return;
      todayPending.current = true;
      openPendingToday();
    };
    const subscription = Linking.addEventListener('url', ({ url }) => handle(url));
    Linking.getInitialURL().then(handle).catch(() => {});
    return () => { active = false; subscription.remove(); };
  }, [openPendingToday]);

  const onMessage = useCallback(async (e: WebViewMessageEvent) => {
    let m: any; try { m = JSON.parse(e.nativeEvent.data); } catch { return; }
    try {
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
  }, []);

  useEffect(() => () => { deactivateKeepAwake('workout'); }, []);

  if (!APP_URL) return <Centered text="Repwright isn't configured with a server address yet." />;
  if (failed) return (
    <View style={{ flex: 1, backgroundColor: '#0b0d11', alignItems: 'center', justifyContent: 'center', padding: 28 }}>
      <StatusBar style="light" />
      <Text style={{ color: '#fff', fontSize: 22, fontWeight: '700', marginBottom: 10 }}>Can't reach Repwright</Text>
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
        onLoadStart={() => { pageReady.current = false; }}
        onLoad={() => { pageReady.current = true; openPendingToday(); }}
        onLoadEnd={() => setLoading(false)}
        onError={(e: any) => setFailed(e.nativeEvent.description || 'Network error')}
        onHttpError={(e: any) => { if (e.nativeEvent.statusCode >= 500) setFailed(`Server error ${e.nativeEvent.statusCode}`); }}
        onContentProcessDidTerminate={() => ref.current?.reload()}
        onShouldStartLoadWithRequest={(req: any) => req.url.startsWith(APP_URL) || req.url.startsWith('about:') || req.url.startsWith('blob:')}
      />
      {loading && <View style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: '#0b0d11' } as any}><ActivityIndicator color="#e0392b" size="large" /></View>}
    </View>
  );
}
function Centered({ text }: { text: string }) {
  return <View style={{ flex: 1, backgroundColor: '#0b0d11', alignItems: 'center', justifyContent: 'center', padding: 28 }}><Text style={{ color: '#fff', fontSize: 17, textAlign: 'center' }}>{text}</Text></View>;
}
