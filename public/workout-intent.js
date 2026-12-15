// BeyondRep workout intent validation (owner's critical addition, Dec 14): an independent, deterministic check that
// every exercise in a generated workout matches what the person asked for. It never uses the generator's own logic:
// it reads the request, turns it into allowed and forbidden primary muscles, and checks each exercise's catalog
// metadata. A workout that "generates" but contradicts the request is a failed generation. Pure functions, shared by
// the app, the builder and tests.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.RWIntent = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";
  const LOWER = ["quads", "hamstrings", "glutes", "calves", "adductors", "abductors"];
  const UPPER = ["chest", "back", "lats", "upper back", "shoulders", "rear delts", "traps", "biceps", "triceps", "forearms", "rotator cuff"];
  const CORE = ["core", "obliques"];
  // Muscle groups a person can ask for, and the primary muscles each one means.
  const GROUPS = {
    chest:["chest"], back:["back", "lats", "upper back", "traps", "rear delts"], shoulders:["shoulders", "rear delts", "rotator cuff"],
    biceps:["biceps"], triceps:["triceps"], arms:["biceps", "triceps", "forearms"], forearms:["forearms"],
    legs:LOWER, quads:["quads"], hamstrings:["hamstrings"], glutes:["glutes", "abductors", "adductors"], calves:["calves"], core:CORE,
  };
  const GROUP_LABEL = {chest:"Chest", back:"Back", shoulders:"Shoulders", biceps:"Biceps", triceps:"Triceps", arms:"Arms", forearms:"Forearms",
    legs:"Legs", quads:"Quads", hamstrings:"Hamstrings", glutes:"Glutes", calves:"Calves", core:"Core"};
  // Words people use -> group keys. Order matters: longer phrases first.
  const WORDS = [
    [/\b(?:biceps?|bi'?s|curls?)\b/, "biceps"], [/\b(?:triceps?|tri'?s)\b/, "triceps"], [/\barms?\b|\bguns\b/, "arms"], [/\bforearms?|grip\b/, "forearms"],
    [/\b(?:chest|pecs?)\b/, "chest"], [/\b(?:back|lats?|upper back|traps?)\b/, "back"], [/\b(?:shoulders?|delts?)\b/, "shoulders"],
    [/\b(?:quads?|quadriceps)\b/, "quads"], [/\b(?:hamstrings?|hammies)\b/, "hamstrings"], [/\b(?:glutes?|butt|booty|hips?)\b/, "glutes"], [/\bcalf|calves\b/, "calves"],
    [/\b(?:legs?|leg day)\b/, "legs"], [/\b(?:core|abs|abdominals?|obliques?)\b/, "core"]];

  // A request in plain words -> structured intent. Returns {focus, groups, muscles, label} or null when nothing is said.
  // focus: upper | lower | full | conditioning | muscles.
  function parse(text) {
    const t = String(text || "").toLowerCase().replace(/[’']/g, "'");
    if (/\bfull[- ]?body|everything|whole body\b/.test(t)) return fromFocus("full");
    if (/\b(?:cardio|conditioning|hiit|endurance)\b/.test(t) && !WORDS.some(([re]) => re.test(t))) return fromFocus("conditioning");
    if (/\bupper(?:[- ]body)?\b/.test(t) && !/\blower\b/.test(t)) return fromFocus("upper");
    if (/\blower(?:[- ]body)?\b/.test(t) && !/\bupper\b/.test(t)) return fromFocus("lower");
    // "push day" / "pull day", not "push-ups" or "pull-ups".
    const push = /\bpush\b(?![- ]?ups?\b)/.test(t), pull = /\bpull\b(?![- ]?ups?\b)/.test(t);
    if (push && !pull) return fromGroups(["chest", "shoulders", "triceps"], "Push");
    if (pull && !push) return fromGroups(["back", "biceps"], "Pull");
    const groups = [];
    for (const [re, g] of WORDS) if (re.test(t) && !groups.includes(g)) groups.push(g);
    // "arms" already covers biceps and triceps when both are named.
    const clean = groups.includes("arms") ? groups.filter(g => !["biceps", "triceps", "forearms"].includes(g)) : groups;
    return clean.length ? fromGroups(clean) : null;
  }
  function fromFocus(focus) {
    const muscles = focus === "upper" ? [...UPPER, ...CORE] : focus === "lower" ? [...LOWER, ...CORE] : null;
    return {focus, groups:[], muscles, label:{upper:"Upper body", lower:"Lower body", full:"Full body", conditioning:"Conditioning & core"}[focus]};
  }
  function fromGroups(groups, label) {
    const keys = groups.filter(g => GROUPS[g]);
    if (!keys.length) return null;
    return {focus:"muscles", groups:keys, muscles:[...new Set(keys.flatMap(g => GROUPS[g]))],
      label:label || keys.map(g => GROUP_LABEL[g]).join(keys.length === 2 ? " & " : ", ").replace(/, ([^,]*)$/, " & $1")};
  }
  const intentFor = (focus, groups = []) => focus === "muscles" ? fromGroups(groups) : fromFocus(focus || "full");

  const PATTERN_CARDIO = new Set(["cardio"]), CONDITIONING_PATTERNS = new Set(["cardio", "core", "flexion", "carry", "plyo", "mobility"]);
  // One exercise against an intent. exercise: catalog entry {n, m (primary muscle), p (pattern)}.
  // Returns null when it fits, or a plain reason when it contradicts the request.
  function check(exercise, intent) {
    if (!exercise) return "isn't in the exercise catalog";
    if (!intent || intent.focus === "full") return null;
    const m = String(exercise.m || "").toLowerCase(), p = exercise.p;
    if (intent.focus === "conditioning") return CONDITIONING_PATTERNS.has(p) ? null : `${exercise.n} is a strength lift, not conditioning or core work`;
    // Program split days may end with core work or a short cardio finisher; a person's own request doesn't.
    if (intent.finisher && (PATTERN_CARDIO.has(p) || m === "cardio" || CORE.includes(m) || p === "mobility")) return null;
    if (PATTERN_CARDIO.has(p) || m === "cardio") return `${exercise.n} is cardio, not ${intent.label.toLowerCase()} work`;
    if (p === "mobility" || m === "mobility") return intent.focus === "muscles" ? `${exercise.n} is mobility work, not ${intent.label.toLowerCase()}` : null;
    if (p === "olympic" || m === "full body") return `${exercise.n} trains the whole body, not only ${intent.label.toLowerCase()}`;
    if (intent.muscles.includes(m)) return null;
    const region = LOWER.includes(m) ? "lower body" : UPPER.includes(m) ? "upper body" : CORE.includes(m) ? "core" : m || "other muscles";
    return `${exercise.n} trains ${m || region} (${region}), which isn't part of ${intent.label.toLowerCase()}`;
  }
  // A whole day. Warm-up items and phase targets are outside the check. Returns {ok, violations:[{index, exId, name, reason}]}.
  function validateDay(day, intent, lookup) {
    const violations = [];
    (day?.items || []).forEach((item, index) => {
      if (item.kind === "warmup") return;
      const x = lookup(item.exId);
      const reason = check(x, intent);
      if (reason) violations.push({index, exId:item.exId, name:x?.n || item.ex || item.exId, reason});
    });
    // A request for named muscles that produced none of them at all is also a failed generation.
    if (!violations.length && intent?.focus === "muscles") {
      const hit = intent.groups.filter(g => (day?.items || []).some(i => GROUPS[g].includes(String(lookup(i.exId)?.m || "").toLowerCase())));
      if (!hit.length) violations.push({index:-1, exId:null, name:"", reason:`nothing for ${intent.label.toLowerCase()} was included`});
    }
    return {ok:!violations.length, violations};
  }
  // Repair: replace each contradicting item with the first candidate that fits the intent, isn't in the day and is the
  // same kind; otherwise drop it. The caller revalidates and refuses an empty or still-invalid day.
  function repairDay(day, intent, {lookup, candidates, makeItem}) {
    const result = validateDay(day, intent, lookup);
    if (result.ok) return {day, replaced:[], dropped:[]};
    const items = day.items.slice(), replaced = [], dropped = [];
    for (const v of result.violations.filter(v => v.index >= 0).sort((a, b) => b.index - a.index)) {
      const used = new Set(items.map(i => i.exId));
      const old = items[v.index], oldX = lookup(old.exId);
      const pick = candidates.find(x => !used.has(x.id) && !check(x, intent) && (x.p === "cardio") === (oldX?.p === "cardio"));
      if (pick) { items[v.index] = {...makeItem(pick), ...(old.group ? {group:old.group} : {})}; replaced.push({from:v.name, to:pick.n}); }
      else { items.splice(v.index, 1); dropped.push(v.name); }
    }
    return {day:{...day, items}, replaced, dropped};
  }
  return {GROUPS, GROUP_LABEL, LOWER, UPPER, CORE, parse, intentFor, fromFocus, fromGroups, check, validateDay, repairDay};
});
