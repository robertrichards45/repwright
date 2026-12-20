// A wake phrase is deliberately narrower than a conversational command.
// It authorizes opening Coach (and optionally carrying a trailing command), never logging a set or approving a change directly.
export const MIN_WAKE_CONFIDENCE = 0.85;
export const MIN_TRAILING_WAKE_CONFIDENCE = 0.78;
export const WAKE_COOLDOWN_MS = 1500;

const normalize = (text: string) =>
  text
    .normalize('NFKC')
    .toLocaleLowerCase('en-US')
    .replace(/\u2019/g, "'")
    .trim()
    .replace(/[.!?,]+$/, '')
    .trim()
    .replace(/\s+/g, ' ');

export function coachWakePhrase(name: unknown): string | null {
  if (typeof name !== 'string' || name.length > 24) return null;
  const clean = name.trim() === '' ? 'coach' : normalize(name);
  // Names are user supplied, not selected from an allowlist. Reject names with
  // no letters and obvious repeated-letter placeholders (e.g. XXX).
  // Actual pronunciation/recognizer compatibility still requires a device check.
  if (
    !/^[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:[ '-][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*$/u.test(clean) ||
    !/\p{L}/u.test(clean) ||
    /^(\p{L})\1{2,}$/u.test(clean)
  ) {
    return null;
  }
  return 'hey ' + clean;
}

export function matchesCoachWake(name: unknown, transcript: unknown, confidence: unknown, final: boolean): boolean {
  const phrase = coachWakePhrase(name);
  return (
    !!phrase &&
    final === true &&
    typeof transcript === 'string' &&
    transcript.length <= 80 &&
    typeof confidence === 'number' &&
    Number.isFinite(confidence) &&
    confidence >= MIN_WAKE_CONFIDENCE &&
    confidence <= 1 &&
    normalize(transcript) === phrase
  );
}

export type WakeMatchResult =
  | { matched: false; reason: string }
  | { matched: true; phrase: string; isExact: boolean; trailingCommand: string | null; confidence: number };

export function parseCoachWake(
  name: unknown,
  transcript: unknown,
  confidence: unknown,
  isFinal: boolean,
  options: { allowInterim?: boolean; now?: number; lastTriggeredAt?: number; cooldownMs?: number } = {}
): WakeMatchResult {
  const phrase = coachWakePhrase(name);
  if (!phrase) return { matched: false, reason: 'invalid_name' };
  const allowInterim = options.allowInterim !== false;
  if (!isFinal && !allowInterim) return { matched: false, reason: 'not_final' };
  if (typeof transcript !== 'string' || !transcript.trim() || transcript.length > 160) {
    return { matched: false, reason: 'invalid_transcript' };
  }
  const now = typeof options.now === 'number' ? options.now : Date.now();
  const lastAt = typeof options.lastTriggeredAt === 'number' ? options.lastTriggeredAt : 0;
  const cooldown = typeof options.cooldownMs === 'number' ? options.cooldownMs : WAKE_COOLDOWN_MS;
  if (lastAt > 0 && now - lastAt < cooldown) {
    return { matched: false, reason: 'cooldown' };
  }

  // On iOS, interim results sometimes report confidence -1 or undefined before finalization.
  const hasConf = typeof confidence === 'number' && Number.isFinite(confidence) && confidence >= 0;
  if (hasConf && confidence > 1) return { matched: false, reason: 'invalid_confidence' };
  if (isFinal && (!hasConf || confidence < MIN_TRAILING_WAKE_CONFIDENCE)) {
    return { matched: false, reason: 'low_confidence' };
  }

  const norm = normalize(transcript).replace(/^(?:uh|um|ok|okay)[, ]+/, '');
  if (norm === phrase) {
    if (isFinal && hasConf && confidence < MIN_WAKE_CONFIDENCE) {
      return { matched: false, reason: 'low_confidence' };
    }
    return { matched: true, phrase, isExact: true, trailingCommand: null, confidence: hasConf ? confidence : 0.9 };
  }

  // Allow wake phrase followed immediately by a spoken command ("Hey Coach log 8 reps at 185")
  // only on final results so we don't truncate the command mid-utterance.
  if (isFinal && norm.startsWith(phrase + ' ')) {
    const trailing = norm.slice(phrase.length + 1).trim();
    const words = trailing.split(/\s+/).filter(Boolean);
    if (words.length >= 2 && trailing.length <= 120) {
      return {
        matched: true,
        phrase,
        isExact: false,
        trailingCommand: trailing,
        confidence: hasConf ? confidence : MIN_TRAILING_WAKE_CONFIDENCE,
      };
    }
  }

  return { matched: false, reason: 'no_match' };
}
