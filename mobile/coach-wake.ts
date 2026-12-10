// A wake phrase is deliberately narrower than a conversational command.
// It authorizes opening Coach only, never logging a set or approving a change.
export const MIN_WAKE_CONFIDENCE = 0.85;
const normalize = (text: string) => text.normalize('NFKC').toLocaleLowerCase('en-US').trim().replace(/[.!?,]+$/, '').trim().replace(/\s+/g, ' ');
export function coachWakePhrase(name: unknown): string | null {
  if (typeof name !== 'string' || name.length > 24) return null;
  const clean = normalize(name) || 'coach';
  if (!/^[\p{L}\p{N}]+(?:[ '\u2019-][\p{L}\p{N}]+)*$/u.test(clean)) return null;
  return 'hey ' + clean;
}
export function matchesCoachWake(name: unknown, transcript: unknown, confidence: unknown, final: boolean): boolean {
  const phrase = coachWakePhrase(name);
  return !!phrase && final === true && typeof transcript === 'string' && transcript.length <= 80 &&
    typeof confidence === 'number' && Number.isFinite(confidence) && confidence >= MIN_WAKE_CONFIDENCE && confidence <= 1 &&
    normalize(transcript) === phrase;
}
