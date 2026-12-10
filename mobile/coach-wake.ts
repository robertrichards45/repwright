// A wake phrase is deliberately narrower than a conversational command.
// It authorizes opening Coach only, never logging a set or approving a change.
export const MIN_WAKE_CONFIDENCE = 0.85;
const normalize = (text: string) => text.normalize('NFKC').toLocaleLowerCase('en-US').replace(/\u2019/g, "'").trim().replace(/[.!?,]+$/, '').trim().replace(/\s+/g, ' ');
export function coachWakePhrase(name: unknown): string | null {
  if (typeof name !== 'string' || name.length > 24) return null;
  const clean = name.trim() === '' ? 'coach' : normalize(name);
  // Names are user supplied, not selected from an allowlist. Reject names with
  // no letters and obvious repeated-letter placeholders (e.g. XXX).
  // Actual pronunciation/recognizer compatibility still requires a device check.
  if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:[ '-][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*$/u.test(clean) ||
      !/\p{L}/u.test(clean) || /^(\p{L})\1{2,}$/u.test(clean)) return null;
  return 'hey ' + clean;
}
export function matchesCoachWake(name: unknown, transcript: unknown, confidence: unknown, final: boolean): boolean {
  const phrase = coachWakePhrase(name);
  return !!phrase && final === true && typeof transcript === 'string' && transcript.length <= 80 &&
    typeof confidence === 'number' && Number.isFinite(confidence) && confidence >= MIN_WAKE_CONFIDENCE && confidence <= 1 &&
    normalize(transcript) === phrase;
}
