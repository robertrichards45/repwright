// A deliberately strict gate: no fuzzy substring, phonetic alias, partial
// recognition, unknown confidence, or unrelated command can activate Coach.
export function coachWakeName(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 24) return null;
  const name = value.normalize('NFC').trim().replace(/\s+/gu, ' ').replace(/’/gu, "'").toLowerCase() || 'coach';
  return /^[\p{L}\p{M}]+(?:[ '\-][\p{L}\p{M}]+)*$/u.test(name) ? name : null;
}
export function coachWakeMatches(name: unknown, transcript: unknown, final: unknown, confidence: unknown): boolean {
  const expected = coachWakeName(name);
  if (!expected || final !== true || typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence < 0.82 || confidence > 1 ||
      typeof transcript !== 'string' || transcript.length > 80 || /[\r\n]/u.test(transcript)) return false;
  const words = transcript.normalize('NFC').trim().replace(/[.!?]+$/u, '').trim().replace(/\s+/gu, ' ').replace(/’/gu, "'").toLowerCase();
  return words === 'hey ' + expected;
}
