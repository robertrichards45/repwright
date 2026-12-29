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
  // CoachAudio: the app's one audio session and player (see BeyondRepMusicModule.swift).
  audioAvailable?(): boolean;
  audioPrepare?(): Promise<boolean>;
  audioBusy?(): boolean;
  audioStop?(): Promise<void>;
  audioPlay?(base64: string, duck: boolean): Promise<boolean>;
  audioPlayFile?(path: string, duck: boolean): Promise<boolean>;
  audioTone?(frequency: number, seconds: number, volume: number): Promise<boolean>;
  audioSpeak?(text: string, voice: string, rate: number, pitch: number, volume: number, duck: boolean): Promise<boolean>;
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
  if (action === 'pause' || action === 'stop') explicitPauseAt = Date.now();
  return music.command(action,kind,term.trim());
}

// Apple Music's playback state for the microphone guard below; null when it can't be read (no access, no module).
export async function appleMusicState(): Promise<string | null> {
  if (!music) return null;
  try { const r = await music.command('status', 'any', ''); return r?.ok ? String(r.state ?? '') : null; } catch { return null; }
}
// Starting the microphone can make iPhone pause Apple Music (owner report 2026-12-29: music stopped the instant the
// Workout music sheet closed and the wake phrase listener started again). If Apple Music was playing just before the
// microphone started and is paused about a second later, it is resumed once. Nothing happens when it was already
// paused, when it's still playing, or when it was stopped on purpose (a stopped player isn't resumed).
// The app reports each time this happens (where: 'wake' | 'listen'), so a device test shows whether the microphone
// start is what pauses the music.
let musicGuardReporter: ((detail: { where: string; resumed: boolean }) => void) | null = null;
// A pause or stop the person asked for in the app (Workout music, a voice command) is never undone by the guard
// (Codex P2 on #1320). A pause from headphone buttons in that same second can't be told apart and isn't covered.
let explicitPauseAt = 0;
export function onMusicGuard(report: (detail: { where: string; resumed: boolean }) => void) { musicGuardReporter = report; }
export function guardAppleMusicAcrossMicStart(before: string | null, stillWanted: () => boolean = () => true, where = 'mic'): void {
  if (before !== 'playing' || !music) return;
  const armedAt = Date.now();
  setTimeout(async () => {
    if (!stillWanted() || explicitPauseAt >= armedAt) return;
    const now = await appleMusicState();
    if (now !== 'paused' || !stillWanted() || explicitPauseAt >= armedAt) return;
    let resumed = false;
    try { resumed = (await music.command('resume', 'any', ''))?.ok === true; } catch {}
    try { musicGuardReporter?.({ where, resumed }); } catch {}
  }, 1000);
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

// The app's one audio session and player (owner report 2026-12-28: music still cutting out). All Coach sound goes
// through here, so the audio session is set in one place and never switches category.
export const nativeAudioAvailable = (() => { try { return music?.audioAvailable?.() === true; } catch { return false; } })();
const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
export async function audioPrepare(): Promise<boolean> {
  try { return (await music?.audioPrepare?.()) === true; } catch { return false; }
}
export function audioBusy(): boolean {
  try { return music?.audioBusy?.() === true; } catch { return false; }
}
export async function audioStop(): Promise<void> {
  try { await music?.audioStop?.(); } catch {}
}
export async function audioPlay(base64: string, duck: boolean): Promise<boolean> {
  if (typeof base64 !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || base64.length > 4000000) return false;
  try { return (await music?.audioPlay?.(base64, duck === true)) === true; } catch { return false; }
}
export async function audioPlayFile(path: string, duck: boolean): Promise<boolean> {
  try { return (await music?.audioPlayFile?.(path, duck === true)) === true; } catch { return false; }
}
export async function audioTone(frequency: unknown, seconds: unknown, volume: unknown): Promise<boolean> {
  try { return (await music?.audioTone?.(num(frequency, 660), num(seconds, 0.3), num(volume, 0.3))) === true; } catch { return false; }
}
export async function audioSpeak(text: unknown, voice: unknown, rate: unknown, pitch: unknown, volume: unknown, duck: boolean): Promise<boolean> {
  if (typeof text !== 'string' || !text.trim() || text.length > 1200) return false;
  const id = typeof voice === 'string' && /^[A-Za-z0-9._-]{1,120}$/.test(voice) ? voice : '';
  try { return (await music?.audioSpeak?.(text, id, num(rate, 1), num(pitch, 1), num(volume, 1), duck === true)) === true; } catch { return false; }
}
