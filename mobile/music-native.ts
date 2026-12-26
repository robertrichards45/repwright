import { requireOptionalNativeModule } from 'expo';

type MusicResult = { ok: boolean; state?: string; reason?: string; title?: string; artist?: string; album?: string; count?: number; kind?: string;
  duration?: number; position?: number; shuffle?: string; repeat?: string; index?: number; artwork?: string; playlists?: string[] };
type MusicModule = {
  authorize(): Promise<boolean>;
  authorizationStatus?(): string;
  command(action: string, kind: string, term: string): Promise<MusicResult>;
  otherAudioPlaying?(): boolean;
  addListener?(event: 'onOtherAudio', listener: (e: { other?: boolean }) => void): { remove(): void };
  addListener?(event: 'onAudioRouteChange', listener: (e: { reason?: string; hasBluetooth?: boolean; outputPort?: string }) => void): { remove(): void };
  addListener?(event: 'onAudioInterruption', listener: (e: { type?: string; shouldResume?: boolean }) => void): { remove(): void };
  renderSpeechSound?(text: string, name: string): Promise<string | null>;
};

const music = requireOptionalNativeModule<MusicModule>('BeyondRepMusic');
export const nativeMusicAvailable = !!music;

export async function nativeMusicCommand(message: unknown, current: () => boolean): Promise<MusicResult> {
  const m = message as { action?: unknown; kind?: unknown; term?: unknown } | null;
  const action = m?.action;
  if (typeof action !== 'string' || !['authorize','search','play','resume','pause','stop','next','previous','status','shuffle','repeat','seek','playlists','playlist'].includes(action))
    return {ok:false,reason:'unsupported'};
  if (!music || !current()) return {ok:false,reason:'unavailable'};
  if (action === 'authorize') {
    const ok = await music.authorize();
    if (ok) return {ok:true,reason:'permission'};
    // Builds with authorizationStatus say why: the Settings switch (denied) or Screen Time/device limits (restricted).
    let status = 'unknown';
    try { status = music.authorizationStatus?.() ?? 'unknown'; } catch {}
    return {ok:false,reason:status === 'restricted' ? 'restricted' : status === 'notDetermined' ? 'not-asked' : 'permission'};
  }
  const kind = m?.kind ?? 'any', term = m?.term ?? '';
  if (typeof kind !== 'string' || !['any','song','artist','album','playlist'].includes(kind) ||
      typeof term !== 'string' || term.length > 120 || ((action === 'search' || action === 'playlist') && !term.trim()) ||
      (action === 'shuffle' && !['on','off'].includes(term)) || (action === 'repeat' && !['off','one','all'].includes(term)) ||
      (action === 'seek' && !/^\d{1,5}(?:\.\d{1,2})?$/.test(term)))
    return {ok:false,reason:'query'};
  if (!current()) return {ok:false,reason:'unavailable'};
  return music.command(action,kind,term.trim());
}

// Read-only: another app's audio is playing (never changes the audio session). null on builds without it.
export function otherAudioPlaying(): boolean | null {
  try { return typeof music?.otherAudioPlaying === 'function' ? music.otherAudioPlaying() === true : null; } catch { return null; }
}

// Pushed the moment another app's music starts or stops (read-only). A no-op on builds without it.
export function onOtherAudio(listener: (other: boolean) => void): () => void {
  try {
    const sub = typeof music?.addListener === 'function' ? music.addListener('onOtherAudio', e => listener(e?.other === true)) : null;
    return () => { try { sub?.remove(); } catch {} };
  } catch { return () => {}; }
}

// Pushed on Bluetooth headphone connect/disconnect or audio route changes (read-only; never touches AVAudioSession).
export function onAudioRouteChange(listener: (ev: { reason: string; hasBluetooth: boolean; outputPort: string }) => void): () => void {
  try {
    const sub = typeof music?.addListener === 'function'
      ? music.addListener('onAudioRouteChange', e => listener({
          reason: String(e?.reason || 'other'),
          hasBluetooth: e?.hasBluetooth === true,
          outputPort: String(e?.outputPort || 'unknown'),
        }))
      : null;
    return () => { try { sub?.remove(); } catch {} };
  } catch { return () => {}; }
}

// Pushed when an OS audio interruption (call, Siri, alarm) begins or ends (read-only).
export function onAudioInterruption(listener: (ev: { type: 'began' | 'ended'; shouldResume: boolean }) => void): () => void {
  try {
    const sub = typeof music?.addListener === 'function'
      ? music.addListener('onAudioInterruption', e => listener({
          type: e?.type === 'began' ? 'began' : 'ended',
          shouldResume: e?.shouldResume === true,
        }))
      : null;
    return () => { try { sub?.remove(); } catch {} };
  } catch { return () => {}; }
}

// Coach's spoken line written to a notification sound file in Library/Sounds (device voice, offline). Resolves the
// file's path, or null on builds without it or if it can't be written in time.
export async function renderCoachSound(text: string, name: string, timeoutMs = 2500): Promise<string | null> {
  if (typeof music?.renderSpeechSound !== 'function') return null;
  try {
    return await Promise.race([
      music.renderSpeechSound(text, name).then(path => (typeof path === 'string' && path ? path : null)),
      new Promise<null>(resolve => setTimeout(() => resolve(null), timeoutMs)),
    ]);
  } catch { return null; }
}
