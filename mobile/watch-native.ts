// Sends today's workout and the live set to the BeyondRep Apple Watch app (modules/beyondrep-watch).
// The watch only displays this; logging and saving stay on the phone.
import { requireOptionalNativeModule } from 'expo';

export type WatchStatus = { supported: boolean; activated?: boolean; paired: boolean; installed: boolean; reachable?: boolean };
type WatchModule = { update(json: string): boolean; status(): WatchStatus; takePending?(): unknown; updateComplication?(json: string): boolean;
  addListener(name: 'onWatchAction' | 'onWatchActionsPending', listener: (event: { action?: unknown; key?: unknown }) => void): { remove(): void } };
const watch = requireOptionalNativeModule<WatchModule>('BeyondRepWatch');
export const nativeWatchAvailable = !!watch;

// Exercise uid : set id, plus an optional fingerprint of what the watch shows (see watchSetKey in app.js).
const WATCH_KEY = /^[A-Za-z0-9_-]{1,64}:[A-Za-z0-9_-]{1,64}(:[a-z0-9]{1,13})?$/;
const text = (v: unknown, n: number) => typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : undefined;
const num = (v: unknown, max = 10000) => Number.isFinite(v) && (v as number) >= 0 && (v as number) < max ? Math.round(v as number) : undefined;

export function watchPayload(message: unknown): string | null {
  const m = message as { today?: any; live?: any } | null;
  if (!m || typeof m !== 'object') return null;
  const t = m.today && typeof m.today === 'object' ? m.today : null;
  const l = m.live && typeof m.live === 'object' ? m.live : null;
  const now = Date.now();
  const restEnd = Number.isFinite(l?.restEnd) && l.restEnd > now && l.restEnd < now + 3 * 3600e3 ? Math.round(l.restEnd) : undefined;
  const restStart = restEnd && Number.isFinite(l?.restStart) && l.restStart < restEnd && restEnd - l.restStart <= 2 * 3600e3 ? Math.round(l.restStart) : undefined;
  const payload = {
    today: t ? { name: text(t.name, 60), when: text(t.when, 20), minutes: num(t.minutes), exercises: num(t.exercises),
      done: num(t.done), planned: num(t.planned), active: t.active === true } : undefined,
    live: l && text(l.exercise, 60) ? { workout: text(l.workout, 60), exercise: text(l.exercise, 60), set: num(l.set, 100), sets: num(l.sets, 100),
      target: text(l.target, 60), restEnd, restStart,
      key: typeof l.key === 'string' && WATCH_KEY.test(l.key) ? l.key : undefined, canLog: l.canLog === true && typeof l.key === 'string',
      next: text(l.next, 60), completed: num(l.completed, 1000), total: num(l.total, 1000) } : undefined,
    updated: now,
  };
  const json = JSON.stringify(payload);
  return json.length <= 4000 ? json : null;
}

// What the watch face shows: idle week ring, the set gauge, or a rest countdown. Only a change here spends one of
// the roughly 50 daily complication wake-ups.
export function complicationSignature(json: string): string {
  try {
    const p = JSON.parse(json), l = p.live, t = p.today;
    // One wake-up per logged set (about 24 in a long workout), not per rest start, to stay inside the budget.
    return JSON.stringify(l ? [1, l.completed ?? 0, l.total ?? 0]
      : [0, t?.name ?? '', t?.when ?? '', t?.done ?? 0, t?.planned ?? 0]);
  } catch { return ''; }
}
let lastComplication = '';
export function sendToWatch(message: unknown): boolean {
  if (!watch) return false;
  const json = watchPayload(message);
  if (!json) return false;
  let ok = false;
  try { ok = watch.update(json); } catch { ok = false; }
  const sig = complicationSignature(json);
  if (ok && sig && sig !== lastComplication && watch.updateComplication) {
    try { if (watch.updateComplication(json)) lastComplication = sig; } catch {}
  }
  return ok;
}

// "Log set" taps from the watch, passed to the web app, which checks the key against the workout first.
export function onWatchAction(listener: (action: { action: 'logSet'; key: string }) => void): () => void {
  if (!watch?.addListener) return () => {};
  const sub = watch.addListener('onWatchAction', event => {
    if (event?.action === 'logSet' && typeof event.key === 'string' && WATCH_KEY.test(event.key))
      listener({ action: 'logSet', key: event.key });
  });
  return () => sub.remove();
}

const KEY = WATCH_KEY;
export type QueuedWatchAction = { action: 'logSet'; key: string; at: number; via: 'message' | 'transfer' };
// Taps the watch queued while the phone was out of reach (oldest first). Taking them clears the phone's copy.
export function takePendingWatchActions(): QueuedWatchAction[] {
  if (!watch?.takePending) return [];
  let raw: unknown;
  try { raw = watch.takePending(); } catch { return []; }
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((x: any) => x?.action === 'logSet' && typeof x.key === 'string' && KEY.test(x.key)
    ? [{ action: 'logSet' as const, key: x.key, at: Number.isFinite(x.at) ? Math.round(x.at) : Date.now(), via: x.via === 'message' ? 'message' as const : 'transfer' as const }] : [])
    .sort((a, b) => a.at - b.at);
}
export const watchQueueAvailable = !!watch?.takePending;
export function onWatchActionsPending(listener: () => void): () => void {
  if (!watch?.addListener) return () => {};
  const sub = watch.addListener('onWatchActionsPending', () => listener());
  return () => sub.remove();
}

export function watchStatus(): WatchStatus | null {
  if (!watch) return null;
  try { return watch.status(); } catch { return null; }
}
// Why a send didn't reach the watch, in plain terms the diagnostics and the testing center can show.
export function watchSendCause(status: WatchStatus | null): string {
  if (!status) return 'module-missing';
  if (!status.supported) return 'unsupported';
  if (status.activated === false) return 'session-inactive';
  if (!status.paired) return 'not-paired';
  if (!status.installed) return 'watch-app-not-installed';
  return 'send-failed';
}
