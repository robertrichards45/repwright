// Sends today's workout and the live set to the BeyondRep Apple Watch app (modules/beyondrep-watch).
// The watch only displays this; logging and saving stay on the phone.
import { requireOptionalNativeModule } from 'expo';

export type WatchStatus = { supported: boolean; activated?: boolean; paired: boolean; installed: boolean; reachable?: boolean };
type WatchModule = { update(json: string): boolean; setVoiceConfig?(json: string): boolean; status(): WatchStatus; takePending?(): unknown; updateComplication?(json: string): boolean;
  startWatchWorkout?(): Promise<boolean>;
  completeCoachRequest?(id: string, text: string, ok: boolean, speakable: boolean, confirmId: string, confirmTitle: string): void;
  completeCoachVoice?(id: string, audio: string, error: string): void;
  clearCoachVoice?(): void;
  addListener(name: 'onWatchAction' | 'onWatchActionsPending' | 'onWatchHeartRate' | 'onWatchCoachRequest' | 'onWatchCoachVoice', listener: (event: any) => void): { remove(): void } };
const watch = requireOptionalNativeModule<WatchModule>('BeyondRepWatch');
export const nativeWatchAvailable = !!watch;
export const watchCoachAvailable = typeof watch?.completeCoachRequest === 'function';

// Exercise uid : set id, plus an optional fingerprint of what the watch shows (see watchSetKey in app.js).
const WATCH_KEY = /^[A-Za-z0-9_-]{1,64}:[A-Za-z0-9_-]{1,64}(:[a-z0-9]{1,13})?$/;
const CONTROL_KEY = /^w-[A-Za-z0-9_-]{1,64}$/;
const WORKOUT_ID = /^[A-Za-z0-9:_-]{1,100}$/;
const text = (v: unknown, n: number) => typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : undefined;
const num = (v: unknown, max = 10000) => Number.isFinite(v) && (v as number) >= 0 && (v as number) < max ? Math.round(v as number) : undefined;
// A displayed weight keeps its half steps (2.5 kg); reps are whole numbers.
const weight = (v: unknown) => Number.isFinite(v) && (v as number) >= 0 && (v as number) <= 2000 ? Math.round((v as number) * 2) / 2 : undefined;
const unit = (v: unknown) => v === 'kg' || v === 'lb' ? v : undefined;
const reps = (v: unknown) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 100 ? v as number : undefined;
const restSeconds = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 900 ? v as number : undefined;
// The next sets, so the watch can keep going on its own while the iPhone is locked or away.
function upcomingSets(v: unknown) {
  if (!Array.isArray(v)) return undefined;
  const out = v.slice(0, 10).flatMap((x: any) => {
    const ex = text(x?.ex, 40), set = num(x?.set, 100), sets = num(x?.sets, 100);
    if (!ex || !set || !sets) return [];
    const canLog = x.canLog === true && typeof x.key === 'string' && WATCH_KEY.test(x.key) && reps(x.r) !== undefined;
    const w = canLog ? weight(x.w) : undefined, u = w !== undefined ? unit(x.u) : undefined;
    return [{ ex, set, sets, canLog, ...(canLog ? { key: x.key, r: x.r, rest: restSeconds(x.rest) ?? 0 } : {}), ...(w !== undefined && u ? { w, u } : {}) }];
  });
  return out.length ? out : undefined;
}

export function watchPayload(message: unknown): string | null {
  const m = message as { today?: any; live?: any; endedWorkoutId?: unknown; ackActionId?: unknown; ackStatus?: unknown; ackMessage?: unknown; acks?: unknown } | null;
  if (!m || typeof m !== 'object') return null;
  const t = m.today && typeof m.today === 'object' ? m.today : null;
  const l = m.live && typeof m.live === 'object' ? m.live : null;
  const now = Date.now();
  const restEnd = Number.isFinite(l?.restEnd) && l.restEnd > now && l.restEnd < now + 3 * 3600e3 ? Math.round(l.restEnd) : undefined;
  const restStart = restEnd && Number.isFinite(l?.restStart) && l.restStart < restEnd && restEnd - l.restStart <= 2 * 3600e3 ? Math.round(l.restStart) : undefined;
  const endedWorkoutId = typeof m.endedWorkoutId === 'string' && WORKOUT_ID.test(m.endedWorkoutId) ? m.endedWorkoutId : undefined;
  const ackActionId = typeof m.ackActionId === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(m.ackActionId) ? m.ackActionId : undefined;
  const ackStatus = m.ackStatus === 'applied' || m.ackStatus === 'duplicate' || m.ackStatus === 'rejected' ? m.ackStatus : undefined;
  const acks = Array.isArray(m.acks) ? m.acks.slice(-12).flatMap((a: any) => Array.isArray(a) && typeof a[0] === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(a[0]) &&
    ['applied', 'duplicate', 'rejected'].includes(a[1]) ? [[a[0], a[1]]] : []) : [];
  const payload = {
    endedWorkoutId,
    ...(ackActionId && ackStatus ? { ackActionId, ackStatus, ackMessage: ackStatus === 'rejected' ? text(m.ackMessage, 100) : undefined } : {}),
    ...(acks.length ? { acks } : {}),
    today: t ? { name: text(t.name, 60), when: text(t.when, 20), minutes: num(t.minutes), exercises: num(t.exercises),
      done: num(t.done), planned: num(t.planned), active: t.active === true } : undefined,
    live: l && text(l.exercise, 60) ? { workout: text(l.workout, 60), exercise: text(l.exercise, 60), set: num(l.set, 100), sets: num(l.sets, 100),
      target: text(l.target, 60), restEnd, restStart,
      key: typeof l.key === 'string' && WATCH_KEY.test(l.key) ? l.key : undefined, canLog: l.canLog === true && typeof l.key === 'string',
      next: text(l.next, 60), completed: num(l.completed, 1000), total: num(l.total, 1000),
      controlKey: typeof l.controlKey === 'string' && CONTROL_KEY.test(l.controlKey) ? l.controlKey : undefined,
      canDefer: l.canDefer === true,
      paused: typeof l.paused === 'boolean' ? l.paused : undefined,
      kind: l.kind === 'strength' || l.kind === 'cardio' ? l.kind : undefined,
      w: weight(l.w), u: weight(l.w) !== undefined ? unit(l.u) : undefined, r: reps(l.r), rest: restSeconds(l.rest),
      upcoming: upcomingSets(l.upcoming),
      workoutId: typeof l.workoutId === 'string' && WORKOUT_ID.test(l.workoutId) ? l.workoutId : undefined } : undefined,
    updated: now,
    healthSave: (m as any).healthSave === true ? true : undefined,
    canStart: (m as any).canStart === true ? true : undefined,
  };
  let json = JSON.stringify(payload);
  // Too long (very long exercise names): send the live set without the look-ahead rather than nothing at all.
  if (json.length > 8000 && payload.live?.upcoming) { delete (payload.live as any).upcoming; json = JSON.stringify(payload); }
  // Application context and complication transfers allow far more; the phone module caps at 16 KB.
  return json.length <= 8000 ? json : null;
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
export function onWatchAction(listener: (action: { action: 'logSet'; key: string; repDelta?: number; weightDelta?: number }) => void): () => void {
  if (!watch?.addListener) return () => {};
  const sub = watch.addListener('onWatchAction', event => {
    if (event?.action === 'logSet' && typeof event.key === 'string' && WATCH_KEY.test(event.key)) {
      const repDelta = Number.isInteger(event.repDelta) ? Math.max(-20, Math.min(20, event.repDelta)) : undefined;
      const weightDelta = Number.isFinite(event.weightDelta) ? Math.max(-100, Math.min(100, event.weightDelta)) : undefined;
      listener({ action: 'logSet', key: event.key, ...(repDelta ? { repDelta } : {}), ...(weightDelta ? { weightDelta } : {}) });
    }
  });
  return () => sub.remove();
}

export type WatchCoachRequest = { id: string; text: string; workoutId: string; key: string; at: number; changeId: string; answer: '' | 'confirm' | 'cancel' };
const COACH_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function completeWatchCoach(id: unknown, reply: unknown, ok: boolean, speakable = false, confirmId: unknown = '', confirmTitle: unknown = ''): void {
  if (typeof id !== 'string' || !COACH_ID.test(id) || typeof reply !== 'string' || !reply.trim()) return;
  const cid = typeof confirmId === 'string' && /^[A-Za-z0-9:_-]{1,80}$/.test(confirmId) ? confirmId : '';
  const title = cid && typeof confirmTitle === 'string' ? confirmTitle.slice(0, 80) : '';
  try { watch?.completeCoachRequest?.(id, reply.slice(0, 600), ok === true, speakable === true, cid, title); } catch {}
}
export function onWatchCoachRequest(listener: (request: WatchCoachRequest) => void): () => void {
  if (!watchCoachAvailable || !watch?.addListener) return () => {};
  const sub = watch.addListener('onWatchCoachRequest', e => {
    if (typeof e?.id !== 'string' || !COACH_ID.test(e.id)) return;
    if (typeof e.text !== 'string' || !e.text.trim() || e.text.length > 400 ||
        typeof e.workoutId !== 'string' || (e.workoutId !== '' && !WORKOUT_ID.test(e.workoutId)) ||
        typeof e.key !== 'string' || (e.key !== '' && !WATCH_KEY.test(e.key)) ||
        !Number.isFinite(e.at) || Math.abs(Date.now() - e.at) > 15000) {
      completeWatchCoach(e.id, 'Invalid or expired request. Ask again.', false); return;
    }
    const changeId = typeof e.changeId === 'string' && /^[A-Za-z0-9:_-]{1,80}$/.test(e.changeId) ? e.changeId : '';
    const answer = changeId && (e.answer === 'confirm' || e.answer === 'cancel') ? e.answer : '';
    listener({id:e.id, text:e.text, workoutId:e.workoutId, key:e.key, at:e.at, changeId: answer ? changeId : '', answer});
  });
  return () => sub.remove();
}

export const watchCoachVoiceAvailable = typeof watch?.completeCoachVoice === 'function';
export function completeWatchCoachVoice(id: unknown, audio: unknown, error: unknown): void {
  if (typeof id !== 'string' || !COACH_ID.test(id)) return;
  const bytes = typeof audio === 'string' && audio.length <= 2796204 && /^[A-Za-z0-9+/]*={0,2}$/.test(audio) ? audio : '';
  try { watch?.completeCoachVoice?.(id, bytes, typeof error === 'string' ? error.slice(0,150) : ''); } catch {}
}
export function onWatchCoachVoice(listener: (request: {id:string}) => void): () => void {
  if (!watchCoachVoiceAvailable || !watch?.addListener) return () => {};
  const sub = watch.addListener('onWatchCoachVoice', e => {
    if (typeof e?.id === 'string' && COACH_ID.test(e.id)) listener({id:e.id});
  });
  return () => sub.remove();
}
export function clearWatchCoachVoice(): void { try { watch?.clearCoachVoice?.(); } catch {} }

const KEY = WATCH_KEY;
export type QueuedWatchAction = { action: 'logSet' | 'startWorkout' | 'workoutEnded' | 'skipRest' | 'skipExercise' | 'nextExercise' | 'pauseWorkout' | 'resumeWorkout' | 'finishWorkout'; key: string; controlKey?: string; at: number; via: 'message' | 'transfer'; saved?: boolean; actionId?: string; repDelta?: number; weightDelta?: number };
// Taps the watch queued while the phone was out of reach (oldest first). Taking them clears the phone's copy.
export function takePendingWatchActions(): QueuedWatchAction[] {
  if (!watch?.takePending) return [];
  let raw: unknown;
  try { raw = watch.takePending(); } catch { return []; }
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((x: any): QueuedWatchAction[] => {
    if (typeof x?.key !== 'string') return [];
    const ok = x.action === 'logSet' ? KEY.test(x.key) : x.action === 'startWorkout' ? x.key === 'today'
      : ['workoutEnded', 'skipRest', 'skipExercise', 'nextExercise', 'pauseWorkout', 'resumeWorkout', 'finishWorkout'].includes(x.action) ? WORKOUT_ID.test(x.key) : false;
    if (!ok) return [];
    const repDelta = x.action === 'logSet' && Number.isInteger(x.repDelta) ? Math.max(-20, Math.min(20, x.repDelta)) : undefined;
    const weightDelta = x.action === 'logSet' && Number.isFinite(x.weightDelta) ? Math.max(-100, Math.min(100, x.weightDelta)) : undefined;
    return [{ action: x.action, key: x.key, at: Number.isFinite(x.at) ? Math.round(x.at) : Date.now(),
      ...(typeof x.controlKey === 'string' && CONTROL_KEY.test(x.controlKey) ? {controlKey:x.controlKey} : {}),
      via: x.via === 'message' ? 'message' : 'transfer', ...(x.action === 'workoutEnded' ? { saved: x.saved === true } : {}),
      ...(repDelta ? { repDelta } : {}), ...(weightDelta ? { weightDelta } : {}),
      ...(typeof x.actionId === 'string' && WORKOUT_ID.test(x.actionId) ? { actionId:x.actionId } : {}) }];
  }).sort((a, b) => a.at - b.at);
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

// Live heart rate from the watch's workout session.
export function onWatchHeartRate(listener: (e: { bpm: number; workoutId: string; at: number }) => void): () => void {
  if (!watch?.addListener) return () => {};
  const sub = watch.addListener('onWatchHeartRate', (e: any) => {
    if (Number.isInteger(e?.bpm) && e.bpm > 30 && e.bpm < 230) listener({ bpm: e.bpm, workoutId: typeof e.workoutId === 'string' ? e.workoutId.slice(0, 100) : '', at: Number(e.at) || Date.now() });
  });
  return () => sub.remove();
}
// Opens the watch app into a workout session (HKHealthStore.startWatchApp). False when no watch or not allowed.
export async function startWatchWorkout(): Promise<boolean> {
  if (!watch?.startWatchWorkout) return false;
  try { return await watch.startWatchWorkout(); } catch { return false; }
}

// When the web app can't answer (BeyondRep is in the background and its page is suspended), the shell answers a Watch
// question itself from the last context the app shared while it was open, using the same server and credential.
// Read-only: it never changes anything, and it says so when a change was asked for.
export type WatchCoachContext = { consent: boolean; provider: string; system: string; at: number };
export async function answerWatchCoachDirect(origin: string, pass: string, ctx: WatchCoachContext | null, text: string, signal: AbortSignal): Promise<string> {
  if (!ctx || !ctx.consent || !origin) return 'Open BeyondRep on your iPhone once so Coach can answer from your Watch.';
  const system = ctx.system.slice(0, 6000) + '\nYou are answering on the Apple Watch while the iPhone app is in the background. Answer in at most 450 characters of plain text. You cannot change anything from here: if the person asks for a change, say you will need BeyondRep open on the iPhone to make it, and do not claim anything was saved.';
  const r = await fetch(`${origin}/api/ai`, { method: 'POST', signal, headers: { 'content-type': 'application/json', 'x-rw-pass': pass, 'x-rw-provider': ctx.provider || 'openai' },
    body: JSON.stringify({ task: 'coach', system, messages: [{ role: 'user', content: text.slice(0, 400) }] }) });
  const j: any = await r.json().catch(() => ({}));
  const answer = typeof j?.text === 'string' ? j.text.replace(/```[\s\S]*?```/g, '').trim() : '';
  if (!r.ok || !answer) return 'Coach could not answer right now. Open BeyondRep on your iPhone and ask again.';
  return answer.slice(0, 500);
}

// Talk to Coach on the watch: the watch records, sends the clip to this app's own server and acts on the decision,
// so it works with the iPhone locked. It needs the consent decision, the server and the access code the app already
// uses. Only an https server on this app's own origin is passed on; without consent the watch's copy is cleared.
export const watchVoiceAvailable = typeof watch?.setVoiceConfig === 'function';
export function sendWatchVoiceConfig(config: unknown, appOrigin: string): boolean {
  if (!watch?.setVoiceConfig) return false;
  const c = config as { consent?: unknown; origin?: unknown; pass?: unknown; provider?: unknown; units?: unknown; coach?: unknown;
    style?: unknown; voice?: unknown; intensity?: unknown; adult?: unknown } | null;
  const word = (v: unknown, fallback: string) => typeof v === 'string' && /^[a-z0-9_-]{1,24}$/i.test(v) ? v : fallback;
  const ok = !!c && c.consent === true && typeof c.origin === 'string' && c.origin === appOrigin && /^https:\/\//.test(c.origin) &&
    typeof c.pass === 'string' && c.pass.length > 0 && c.pass.length <= 400 && c.provider === 'openai';
  const clean = ok ? { consent: true, origin: c!.origin, pass: c!.pass, provider: 'openai', units: c!.units === 'kg' ? 'kg' : 'lb',
    coach: typeof c!.coach === 'string' ? c!.coach.slice(0, 30) : 'Coach',
    style: word(c!.style, 'motivational'), voice: word(c!.voice, 'auto'), intensity: word(c!.intensity, 'normal'), adult: c!.adult === true } : { consent: false };
  try { return watch.setVoiceConfig(JSON.stringify(clean)); } catch { return false; }
}
