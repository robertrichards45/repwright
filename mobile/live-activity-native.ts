// Lock Screen and Dynamic Island card for the active workout (modules/beyondrep-live-activity). The card is drawn
// by the widget extension; this only passes the web app's live workout state, sanitized, to ActivityKit.
import { requireOptionalNativeModule } from 'expo';

type LiveModule = { available(): boolean; sync(json: string): Promise<string> };
const live = requireOptionalNativeModule<LiveModule>('BeyondRepLiveActivity');
export const nativeLiveActivityAvailable = !!live;

const text = (v: unknown, n: number) => typeof v === 'string' ? v.trim().slice(0, n) : '';
const int = (v: unknown, max = 1000) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max ? v as number : 0;
const time = (v: unknown) => Number.isFinite(v) && (v as number) > 1.5e12 && (v as number) < 4e12 ? Math.round(v as number) : undefined;

export function liveActivityPayload(m: any): string | null {
  if (!m || typeof m !== 'object') return null;
  if (m.active !== true) return JSON.stringify({ active: false });
  const id = text(m.workoutId, 100), workout = text(m.workout, 60), s = m.state || {};
  if (!id || !/^[A-Za-z0-9:_-]+$/.test(id) || !workout) return null;
  const state = { exercise: text(s.exercise, 60), detail: text(s.detail, 80), next: text(s.next, 60),
    completed: int(s.completed), total: int(s.total), restStart: time(s.restStart), restEnd: time(s.restEnd), done: s.done === true };
  return JSON.stringify({ active: true, workoutId: id, workout, state });
}

export function liveActivityEnabled(): boolean {
  try { return !!live?.available(); } catch { return false; }
}

// Resolves with "started", "updated", "ended", "none", "disabled", "unsupported", "invalid" or "failed".
export async function syncLiveActivity(message: unknown): Promise<string> {
  if (!live) return 'unsupported';
  const json = liveActivityPayload(message);
  if (!json) return 'invalid';
  try { return await live.sync(json); } catch { return 'failed'; }
}
