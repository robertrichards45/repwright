// BeyondRep Coach change engine (BR3 Coach-modification directive).
// Pure functions shared by text, guided and live Coach: understand a change request, work out its scope, and build
// a structured proposal from the user's actual records. Nothing here reads storage, calls a network or writes data:
// the app applies an approved proposal through its existing validated compare-and-put functions.
(function (root) {
  "use strict";

  const NUM = {zero:0, one:1, two:2, three:3, four:4, five:5, six:6, seven:7, eight:8, nine:9, ten:10, eleven:11, twelve:12,
    thirteen:13, fourteen:14, fifteen:15, sixteen:16, seventeen:17, eighteen:18, nineteen:19, twenty:20, thirty:30,
    forty:40, fifty:50, sixty:60, ninety:90};
  const ORD = {first:1, "1st":1, second:2, "2nd":2, third:3, "3rd":3, fourth:4, "4th":4, fifth:5, "5th":5, sixth:6, "6th":6,
    last:-1, final:-1};
  const DAYS = ["sunday","monday","tuesday","wednesday","thursday","friday","saturday"];
  const clone = value => JSON.parse(JSON.stringify(value));
  const num = word => { const w = String(word || "").toLowerCase(); return /^\d+(?:\.\d+)?$/.test(w) ? Number(w) : NUM[w] ?? NaN; };
  const hasWeekWord = t => /week/.test(t);
  const hasEveryEach = t => /every|each/.test(t);
  const tailScope = t => hasWeekWord(t) && !hasEveryEach(t) ? "week" : "program";

  // Everyday spelling: "can u", "pls", "wrkout", "prog", curly quotes, extra spaces.
  function normalize(text) {
    return String(text || "").toLowerCase().normalize("NFKC").replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
      .replace(/\bu\b/g, "you").replace(/\bur\b/g, "your").replace(/\bpls|plz\b/g, "please")
      .replace(/\bw(?:or)?ko?u?t(s?)\b/g, "workout$1").replace(/\bwrkout(s?)\b/g, "workout$1").replace(/\bexcercise/g, "exercise")
      .replace(/\bprog\b/g, "program").replace(/\bprogramme/g, "program").replace(/\btmrw|tmr|tomorow\b/g, "tomorrow")
      .replace(/\blbs?\b|\bpounds?\b/g, "lb").replace(/\bkgs?\b|\bkilos?\b|\bkilograms?\b/g, "kg")
      .replace(/[?!.,;]+(?=\s|$)/g, " ").replace(/:(?=\s|$)/g, " :").replace(/\s+/g, " ").trim();
  }

  // A launch is deliberately narrower than a Coach question or workout edit.
  // Accept only the complete imperative with today's or the scheduled workout;
  // do not use the normalizer that could remove an internal clause boundary.
  function workoutStartCommandWords(text,{keepInvitation=false}={}) {
    if(typeof text!=="string"||text.length>120||/[\u0000-\u001f\u007f-\u009f?]/.test(text))return null;
    const words=text.normalize("NFKC").toLowerCase().replace(/[‘’]/g,"'").trim().replace(/\s+/g," ");
    if(words.includes("?"))return null;
    const command=words.replace(/[.!]$/,"")
      .replace(/^(?:(?:hey|ok|okay),? )?coach[:,]? /,"")
      .replace(/^please /,"")
      .replace(/(?:,? please)$/,"");
    return keepInvitation?command:command.replace(/^let's /,"");
  }
  function parseStartTodayWorkout(text) {
    let words=workoutStartCommandWords(text,{keepInvitation:true});
    const skipCheckIn=/ and skip (?:(?:my|the|today's) )?(?:optional )?(?:readiness )?check[ -]?in$/.exec(words||"");
    if(skipCheckIn)words=words.slice(0,skipCheckIn.index);
    words=words?.replace(/ now$/,"");
    const command=words?.replace(/^let's /,"");
    const today=/^let's (?:start|begin) my (?:guided )?workout$/.test(words) ||
      /^(?:start|begin) (?:today's (?:(?:scheduled|guided) )?workout|(?:my|the) (?:(?:scheduled|guided) )?workout (?:for )?today|(?:my|the) scheduled workout|(?:my|the) (?:guided )?workout scheduled for today)$/.test(command);
    return today?(skipCheckIn?{guided:true,skipCheckIn:true}:{guided:true}):null;
  }
  // Reopen an already active workout; never interpret this as starting,
  // restarting, or taking an action on any workout timer.
  function parseResumeActiveWorkout(text) {
    const command=workoutStartCommandWords(text)?.replace(/ now$/,"");
    return /^(?:resume|continue|reopen|go back to|take me back to) (?:my (?:(?:current|active|in-progress) )?|this |the (?:current|active|in-progress) )workout$/.test(command);
  }
  // Clearly intended launches that cannot be safely routed to Today's lane.
  // This is a no-write response, not a date resolver or a fuzzy start intent.
  const otherStartDay=String.raw`(?:tomorrow|yesterday|(?:next|last|this) (?:week|month)|(?:next |last |this )?(?:${DAYS.join("|")})|(?:the )?day (?:after tomorrow|before yesterday)|later today|(?:this|tomorrow|yesterday) (?:morning|afternoon|evening))`;
  const otherStartDate=String.raw`(?:[1-9]\d{3}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])|(?:0?[1-9]|1[0-2])/(?:0?[1-9]|[12]\d|3[01])(?:/[1-9]\d{3})?|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?) (?:[1-9]|[12]\d|3[01])(?:st|nd|rd|th)?(?:,? [1-9]\d{3})?)`;
  const unsupportedTimedStart=new RegExp(String.raw`^(?:${otherStartDay}'s (?:(?:scheduled|guided) )?workout|(?:my |the )?(?:(?:scheduled|guided) )?workout(?: i missed)? (?:(?:scheduled )?for |on )?(?:${otherStartDay}|${otherStartDate})|(?:my |the )?(?:guided )?workout from ${otherStartDay})$`);
  function isUnsupportedWorkoutStart(text) {
    const command=workoutStartCommandWords(text);
    const rest=command?.match(/^(?:start|begin) (.+)$/)?.[1];
    if(!rest||parseStartTodayWorkout(text))return false;
    return unsupportedTimedStart.test(rest)||
      /^(?:(?:a |my |the )?(?:(?:last|previous|next|missed|guided|next scheduled) )?workout(?: i missed)?|(?:(?:a |an |my |the |today's )?(?:blank|unscheduled|unplanned|ad hoc|quick start) workout|a new workout)(?: (?:for )?today)?)$/.test(rest)||
      /^(?:today's (?:(?:scheduled|guided) )?workout|(?:my |the )?(?:(?:scheduled|guided) )?workout today) at (?:[01]?\d|2[0-3])(?::[0-5]\d)?(?: ?[ap]m)?$/.test(rest);
  }

  // Which records the person means. null = unclear (ask, only if the request needs it).
  function scopeOf(text) {
    const t = normalize(text);
    // "Swap bench for dumbbell press on Monday" or "take a set off bench on Monday" plans ahead: an exercise swap, add or removal said as an instruction
    // with only a weekday is about the plan. Past words ("I did", "was", "logged", "last Monday") still mean the log;
    // "the last set" is a set, not a past day.
    const planSwapOnDay = /^(?:please |can you |could you |would you |let's |lets )?(?:swap|switch|replace|substitute|sub|add|remove|drop|take|put|move)\b/.test(t)
      && !/\b(?:yesterday|last(?! (?:sets?|reps?|warm ?ups?|warmups?|exercises?|lifts?)\b)|earlier today|days? ago|previous|past|i did|i logged|i recorded|should have been|was|were|had|did)\b/.test(t);
    if (!planSwapOnDay && /\b(?:yesterday|last (?:workout|session|time)|earlier today|(?:on|last) (?:sun|mon|tues|wednes|thurs|fri|satur)day(?:'s)?(?! workout)|days? ago|previous workout|past workout|i did|i logged|i recorded|should have been|not \d)/.test(t)
      && !/\bnext\b/.test(t)) return "history";
    // "The second set of squats in my latest workout was 225", "in Monday's workout I did 8": a logged workout, said after the lift.
    if (!/\bnext\b/.test(t) && (/\b(?:in|from|during|at) (?:my |the |that )?(?:most recent|latest) (?:workout|session|gym session|training session|lifting session)\b/.test(t)
      || (/\b(?:in|from|during|at) (?:my |the |that )?(?:sun|mon|tues|wednes|thurs|fri|satur)day'?s (?:workout|session)\b/.test(t) && /\b(?:was|were|did|had)\b/.test(t)))) return "history";
    // "Monday's squats were actually front squats": "was actually" says a logged lift, though "Monday's" alone may be the plan.
    if (!/\bnext\b/.test(t) && /\b(?:sun|mon|tues|wednes|thurs|fri|satur)day's [a-z][a-z' -]*? (?:was|were) (?:actually|really) [a-z]/.test(t)) return "history";
    // "Call Monday's workout leg day", "change Monday's workout name to Push Day": only a logged workout has a name to change.
    // A plan word ("in my plan", "every week") makes it the planned day instead.
    if (!/\b(?:(?:in|on|for) (?:my |the |our )?(?:plan|program|schedule|routine|split)|every week|each week|from now on|going forward|for good|permanently)\b/.test(t)
      && /^(?:please |can you |could you )?(?:(?:rename|call|name|retitle|change the (?:name|title) of) (?:my |the |that )?(?:sun|mon|tues|wednes|thurs|fri|satur)day's (?:workout|session)\b|(?:change|set|make) (?:my |the |that )?(?:sun|mon|tues|wednes|thurs|fri|satur)day's (?:workout|session)(?:'s)? (?:name|title) (?:to|as)\b)/.test(t)) return "history";
    if (/\btomorrow\b/.test(t)) return "tomorrow";
    if (/\b(?:next|on) (?:sun|mon|tues|wednes|thurs|fri|satur)day\b|\bon the \d{1,2}(?:st|nd|rd|th)\b/.test(t)) return "date";
    if (/\b(?:this|next|one|that|for (?:the|a)) week\b|\bweek \d+\b|\bweek only\b/.test(t)) return "week";
    if (/\b(?:rest of (?:the|this) (?:phase|block)|this (?:phase|block)|remainder of)\b/.test(t)) return "phase";
    if (/\b(?:permanent(?:ly)?|from now on|every (?:time|workout)|all (?:future|my) workouts|going forward|my (?:whole |entire )?(?:exercise |training |workout |lifting )?(?:program|plan|routine|split|schedule)|in my program|in my plan|the program|the plan|for good)\b/.test(t)) return "program";
    if (/\b(?:right now|this workout|this session|current workout|this exercise|today(?:'s)?|now|someone is using|is taken|is busy)\b/.test(t)) return "current";
    return null;
  }

  // Is this a request to change records at all? Questions about how to train are not.
  const CHANGE_VERB = /\b(?:change|changes|edit|modify|adjust|update|fix|correct|replace|swap|switch|substitute|sub|remove|drop|delete|add|move|shorten|lengthen|make|redesign|rebuild|rework|tweak|cut|reduce|increase|lower|raise)\b/;
  // Asking for advice ("should I change it if my knee hurts?") is a question for Coach, not an instruction to edit.
  const ADVICE = /^(?:what|what's|whats|why|how|when|where|who|which|is|are|does|do|did|should|shall|would it|will it)\b|\bshould i\b|\bis it (?:ok|okay|safe|better)\b/;
  const RECORD_NOUN = /\b(?:plan|program|routine|split|schedule|workout|workouts|session|exercise|exercises|set|sets|reps|weight|day|days|week|phase|training)\b/;
  function intent(text) {
    // If the user's message is a definite modification request, offer guidance on possible next steps in addition to structured intent
    // This is a structured guide, not freeform advice: it enables UI/coach to show suggestions

    const t = normalize(text);
    if (!t) return null;
    if (/^(?:can|could|would|will) (?:you|coach)(?: please)? (?:make )?(?:any )?(?:changes?|edits?|adjustments?) (?:to )?(?:my )?/.test(t) ||
        /^(?:can|could|would|will) (?:you|coach)(?: please)? (?:change|edit|modify|adjust|update|fix|redo|rework|tweak) (?:my|the|this|today's|tomorrow's|yesterday's)\b/.test(t)) {
      return {
        type: "modify",
        scope: scopeOf(t),
        general: true,
        suggestions: [
          "Would you like to adjust exercises, sets, reps, rest time, or swap an exercise?",
          "You can specify exactly what you'd like to change (e.g. 'replace squats with lunges on Monday')."
        ]
      };
    }
    if (/\bi (?:don't|do not|dont) like (?:this|that|the|my)\b.*\b(?:exercise|movement|lift|machine|one)\b|\bi (?:don't|do not|dont) like (?:this|that) (?:exercise|one)\b/.test(t)) {
      return {
        type: "modify",
        scope: scopeOf(t) || "current",
        dislike: true,
        suggestions: [
          "Would you like to swap this exercise for a different one?",
          "You can name a preferred replacement (e.g. 'swap machine press for push-ups')."
        ]
      };
    }
    if (/\b(?:too easy|too hard|too long|too much|not enough|isn't working|is not working|not recovering|recovery isn't|recovery is not)\b/.test(t) && RECORD_NOUN.test(t)) {
      return {
        type: "modify",
        scope: scopeOf(t),
        assessment: true,
        suggestions: [
          "Would you like to adjust the difficulty, the weights, number of sets, or substitute an exercise?",
          "Specify the element you want to change or ask for advice on program adaptation."
        ]
      };
    }
    if (/\breview my (?:notes|feedback)\b.*\b(?:adjust|change)|\b(?:adjust|change)\b.*\bbased on my (?:notes|feedback)\b/.test(t)) {
      return {
        type: "modify",
        scope: scopeOf(t) || "program",
        feedback: true,
        suggestions: [
          "Would you like to focus on a specific note or feedback area?",
          "You can ask to change exercises, increase/decrease challenge, or personalize based on your feedback."
        ]
      };
    }
    if (/\b(?:i want to|i'd like to|i would like to|let's|start) (?:start )?(?:train(?:ing)?|focus(?:ing)?) (?:for|on) /.test(t)) {
      return {
        type: "modify",
        scope: "program",
        goal: true,
        suggestions: [
          "Would you like to change your main goal (e.g. strength, endurance, hypertrophy, fat loss)?",
          "You can specify a new goal and your weekly frequency or preferred style."
        ]
      };
    }
    if (/\bi'?m training for\b|\btraining for (?:a|the|my) /.test(t)) {
      return {
        type: "modify",
        scope: "program",
        goal: true,
        suggestions: [
          "Would you like to update your training plan to better match your event or goal?",
          "You can specify the target event or period so your plan adapts to your needs."
        ]
      };
    }
    if (CHANGE_VERB.test(t) && RECORD_NOUN.test(t) && !ADVICE.test(t))
      return {type:"modify", scope:scopeOf(t)};
    return null;
  }

  // -------- exercise names --------
  const ALIASES = [
    [/^(?:barbell |back )?squats?$/, "back-squat"], [/^barbell back squats?$/, "back-squat"],
    [/^(?:the )?leg press(?:es)?$/, "leg-press-standard-stance"], [/^(?:barbell )?bench(?: press(?:es)?)?$/, "barbell-bench-press"],
    [/^(?:flat )?bench press(?:es)?$/, "barbell-bench-press"], [/^(?:chest |pec |dumbbell )?fl(?:y|ies|yes?)$/, "dumbbell-fly"],
    [/^(?:walking )?lunges?$/, "dumbbell-walking-lunge"],
    [/^(?:lying )?leg curls?$/, "lying-leg-curl-machine"], [/^dumbbell bench(?: press)?$/, "dumbbell-bench-press"],
    [/^(?:rdls?|romanian deadlifts?)$/, "romanian-deadlift-barbell"], [/^deadlifts?$/, "conventional-deadlift"],
    [/^(?:ohp|overhead press|military press|shoulder press)$/, "standing-overhead-press-barbell"],
    [/^hammer curls?$/, "hammer-curl"],
    [/^leg presses?$/, "leg-press-standard-stance"],
    [/^hack squats?$/, "hack-squat-machine"],
    [/^pull ?ups?$/, "pull-up"], [/^chin ?ups?$/, "chin-up"], [/^(?:lat )?pull ?downs?$/, "lat-pulldown-wide-grip"],
    [/^(?:barbell )?rows?$/, "barbell-bent-over-row"], [/^bulgarian(?: split squats?)?$/, "rear-foot-elevated-split-squat-bulgarian"],
    [/^single[- ]leg leg press$/, "single-leg-leg-press"], [/^hack squats?$/, "hack-squat-machine"],
  ];
  // Plural to singular on both sides: "lunges" and "lunge", "presses" and "press", "crunches" and "crunch".
  const stem = word => /(?:ss|us|is)$/.test(word) ? word : /(?:ches|shes|sses|xes|zes)$/.test(word) ? word.slice(0, -2) : word.replace(/s$/, "");
  const tokens = name => normalize(name).replace(/[^a-z0-9 ]/g, " ").split(" ").filter(w => w && !/^(?:the|my|a|an|of|on|with|machine)$/.test(w)).map(stem);
  // Prefer exercises the person already does (context), then the library.
  function matchExercise(name, library, context = []) {
    const t = normalize(name).replace(/^(?:the|my|your) /, "").replace(/ (?:set|sets|exercise)$/, "").trim();
    if (!t) return null;
    // The athlete's own name for an exercise (x.aka) is that exercise, for every tool and command that looks one up.
    const plain = value => normalize(value).replace(/[^a-z0-9]+/g, " ").trim(), own = [plain(t), plain(name)];
    const named = library.find(x => x.aka && own.includes(plain(x.aka)));
    if (named) return named;
    const byId = new Map(library.map(x => [x.id, x]));
    const contextIds = new Set(context);
    for (const [re, id] of ALIASES) if (re.test(t)) {
      // An alias names a movement; if the person's plan holds a variant of it, use theirs.
      const aliased = byId.get(id);
      const variant = aliased && context.map(c => byId.get(c)).find(x => x && x.p === aliased.p && tokens(t).every(w => tokens(x.n).includes(w)));
      if (variant) return variant;
      if (aliased) return aliased;
    }
    const want = tokens(t);
    if (!want.length) return null;
    let best = null, bestScore = 0;
    for (const x of library) {
      const have = tokens(x.n);
      const hits = want.filter(w => have.includes(w)).length;
      if (!hits) continue;
      // "machine" is left out of the match but still counts toward the name's length, so a bare
      // "lateral raises" lands on the plain dumbbell lift instead of the machine version.
      const named = normalize(x.n).replace(/[^a-z0-9 ]/g, " ").split(" ").filter(w => w && !/^(?:the|my|a|an|of|on|with)$/.test(w)).length;
      const machineFits = /\bmachine\b/.test(t) && /\bmachine\b/.test(normalize(x.n)) ? 0.05 : 0;
      const score = hits / want.length + hits / Math.max(have.length, named) / 2 + machineFits + (contextIds.has(x.id) ? 1 : 0) + (x.reference ? -0.2 : 0);
      if (hits === want.length && score > bestScore) { best = x; bestScore = score; }
    }
    return best;
  }

  // -------- past workout corrections --------
  // Opt-in typed command; general History language deliberately remains separate.
  // Explicit replacement destinations are library-wide, not biased toward the old plan.
  // Preserve existing contextual alias behavior for sources and other Coach commands.
  function matchReplacement(name, library, context = []) {
    if (typeof name !== "string" || name.length > 100 || !name.trim()) return null;
    const key = normalize(name);
    const pool = library.some(x => !x.reference) ? library.filter(x => !x.reference) : library;
    if (/^hammer curls?$/.test(key)) {
      const hammer = pool.find(x => x.id === "hammer-curl");
      if (hammer) return hammer;
    }
    if (/^leg presses?$/.test(key)) {
      const legPress = pool.find(x => x.id === "leg-press-standard-stance");
      if (legPress) return legPress;
    }
    if (/^hack squats?$/.test(key)) {
      const hack = pool.find(x => x.id === "hack-squat-machine");
      if (hack) return hack;
    }
    const id = pool.filter(x => x.id === key);
    if (id.length) return id.length === 1 ? id[0] : null;
    const canonical = value => normalize(value).replace(/[^a-z0-9]+/g, " ").trim();
    // The athlete's own name for an exercise (x.aka) counts as its name.
    const exact = pool.filter(x => canonical(x.n) === canonical(key) || (x.aka && canonical(x.aka) === canonical(key)));
    if (exact.length) return exact.length === 1 ? exact[0] : null;
    return matchExercise(name, pool, context) || matchExercise(name, library, context);
  }

  function isExactSidedHistoryLead(text) {
    return typeof text === "string" && /^\s*correct\s+recorded\s+sets?\b/i.test(text);
  }
  function parseExactSidedHistoryCorrection(text) {
    if (typeof text !== "string" || text.length > 240 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(text)) return null;
    const command = /^correct +recorded +set +([1-9]\d?) +(left|right) +of +([\p{L}\p{N}][\p{L}\p{M}\p{N} '’()\-–—&/]{0,79}?) +on +(\d{4}-\d{2}-\d{2}) +to +([1-9]\d{0,2}) +reps? +at +(\d{1,4}(?:\.\d{1,2})?) +(lbs?|pounds?|kgs?|kilos?|kilograms?)(?: +(each|total))?$/iu.exec(text.trim());
    if (!command) return null;
    const [, ordinal, side, exercise, day, reps, weight, unit, basis] = command;
    const [year, month, date] = day.split("-").map(Number);
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if (year < 1 || month < 1 || month > 12 || date < 1 || date > days[month - 1] ||
        +ordinal > 48 || +reps > 200 || +weight <= 0 || +weight > 2000) return null;
    return {day, exercise:exercise.trim(), ordinal:+ordinal, side:/^l/i.test(side) ? "L" : "R", weight:+weight,
      reps:+reps, unit:/^k/i.test(unit) ? "kg" : "lb", basis:basis?.toLowerCase() ?? null};
  }

  // "yesterday on my second bench press set, I did 225 pounds for eight reps, not 205"
  // "Bench yesterday I only did 2 sets", "bench yesterday was 2 sets, not 3": the lift and day come first, so they're
  // put after the count, the way "I only did 2 sets of bench yesterday" is read.
  function setCountAfterLift(t) {
    const N = "one|two|three|four|five|six|seven|eight|\\d{1,2}";
    const DAY = String.raw`(?:yesterday|today|earlier today|this morning|\d+ days? ago|(?:on |last )?(?:sun|mon|tues|wednes|thurs|fri|satur)day)`;
    const m = new RegExp(String.raw`^(?:my |the )?([a-z][a-z'-]*(?: [a-z][a-z'-]*){0,3}?),? (${DAY}),? (?:i (only |actually |really )?did |(?:it )?(?:was|were) (only |actually )?|(should (?:be|have been) )(?:only )?)(${N}) (?:working )?sets?(?:,? not (${N}))?$`).exec(t);
    if (!m || /\b(?:i|it|that|this|workout|session|set|sets|of|for|on|in|was|were)\b/.test(m[1])) return t;
    if (m[7]) return `${m[2]} i did ${m[6]} sets of ${m[1]} not ${m[7]}`;
    // Without the old count, only words that say it was a correction ("only", "actually", "should") read as one.
    return m[3] || m[4] || m[5] ? `i only did ${m[6]} sets of ${m[1]} ${m[2]}` : t;
  }
  const MOD = /^(?:incline|decline|close[- ]grip|wide[- ]grip|paused?|front|sumo|romanian|seated|standing|hammer|reverse|single[- ]arm|one[- ]arm)$/;
  const FELT = /\b(?:heavy|heavier|light|lighter|easy|easier|hard|harder|tough|tougher|good|great|bad|fine|ok|okay|fast|slow|done|finished|skipped|cancell?ed|pr|failure|failed|sloppy|rough|brutal|solid|strong|stronger|weak|painful|sore|short|shorter|long|longer|different|wrong|right|better|worse|best|terrible|awful|awesome|amazing|perfect|nice|more|less|fewer|warm|warm-?ups?|drop|with|on|using|at|for|of|in|too|so|very|not|deload|max|maxed|struggle|grind|breeze|fun|boring|quick|intense|smooth|killer|beast|mess|joke|success|win|lot|bit|tiring|exhausting|my|our|his|her|their|felt|feeling)\b/;
  // "Bench yesterday was actually incline bench", "yesterday's bench was really incline": the wrong lift was logged. Read
  // before "actually" is dropped, since without it "squats yesterday were deep" would read the same way.
  function actualLift(t) {
    const DAY = String.raw`(?:yesterday|today|earlier today|this morning|\d+ days? ago|(?:on |last )?(?:sun|mon|tues|wednes|thurs|fri|satur)day)`;
    const LIFT = String.raw`([a-z][a-z'-]*(?: [a-z][a-z'-]*){0,3}?)`, TO = String.raw`(?:a |an |the )?([a-z][a-z'-]*(?: [a-z][a-z'-]*){0,4})`;
    const m = new RegExp(String.raw`^(?:my |the )?${LIFT},? (${DAY}),? (?:was|were) (?:actually|really) ${TO}$`).exec(t)
      || (m => m && [m[0], m[2], m[1], m[3]])(new RegExp(String.raw`^(${DAY})'s ${LIFT} (?:was|were) (?:actually|really) ${TO}$`).exec(t))
      // "Yesterday the deadlifts were actually RDLs": the day said first.
      || (m => m && [m[0], m[2], m[1], m[3]])(new RegExp(String.raw`^(${DAY}),? (?:my |the )?${LIFT} (?:was|were) (?:actually|really) ${TO}$`).exec(t))
      // "Rename yesterday's bench to incline bench", "change the name of my curls on Monday to hammer curls": a logged lift
      // renamed is the wrong lift logged, so it is swapped for the one named, with its sets kept.
      // "Monday's squats" alone may be the plan's Monday, so only yesterday is read this way.
      || (m => m && [m[0], m[2], m[1], m[3]])(new RegExp(String.raw`^(?:please |can you |could you )?(?:rename|change the name of) (?:my |the )?(yesterday)'s ${LIFT} (?:to|as) ${TO}$`).exec(t))
      || new RegExp(String.raw`^(?:please |can you |could you )?(?:rename|change the name of) (?:my |the )?${LIFT} (?:from |on )?(${DAY}) (?:to|as) ${TO}$`).exec(t);
    if (!m || FELT.test(m[3]) || /\b(?:i|it|that|this|workout|session|set|sets|of|for|on|in|was|were|my|the)\b/.test(m[1])) return t;
    // A weekday is read with "on", as "change squats on monday to front squats".
    if (/^(?:sun|mon|tues|wednes|thurs|fri|satur)day$/.test(m[2])) m[2] = `on ${m[2]}`;
    return `change ${m[1]} ${m[2]} to ${MOD.test(m[3]) ? `${m[3]} ${m[1]}` : m[3]}`;
  }
  // "Make set 2 of bench yesterday 6 reps": "make" with no "to" reads as "set 2 of bench yesterday was 6 reps".
  function makeSetValue(t) {
    const m = /^(?:please )?make ((?:the |my )?(?:(?:last|final|first|second|third|fourth|fifth|sixth|\d{1,2}(?:st|nd|rd|th)) set|set \d{1,2}) (?:of|on|for) .+?) (\d+(?:\.\d+)?(?: ?(?:reps?|lb|lbs|kg|pounds?|kilos?))?(?: (?:for|x) \d+(?: reps?)?)?)$/.exec(t);
    return m ? `${m[1]} was ${m[2]}` : t;
  }
  // "Bench yesterday, remove the last set", "remove set 2 from bench yesterday": a set to delete, said with the lift and
  // day first or joined by "from", is put the way "remove the last set of bench yesterday" is read.
  function removeAfterLift(t) {
    const DAY = String.raw`(?:yesterday|today|earlier today|this morning|\d+ days? ago|(?:on |last )?(?:sun|mon|tues|wednes|thurs|fri|satur)day)`;
    const VERB = "delete|remove|drop|erase|get rid of|take out|take off";
    const SET = String.raw`(?:the |my )?(?:(?:last|final|first|second|third|fourth|fifth|sixth|\d{1,2}(?:st|nd|rd|th)) set|set \d{1,2})`;
    const LIFT = String.raw`([a-z][a-z'-]*(?: [a-z][a-z'-]*){0,3}?)`;
    const bad = lift => /\b(?:i|it|that|this|workout|session|set|sets|of|for|on|in|from|was|were|my|the)\b/.test(lift);
    let m = new RegExp(String.raw`^(?:my |the )?${LIFT},? (${DAY}),? (?:please |can you |could you )?(${VERB}) (${SET})$`).exec(t);
    if (m && !bad(m[1])) return `${m[3]} ${m[4]} of ${m[1]} ${m[2]}`;
    m = new RegExp(String.raw`^(?:please |can you |could you )?(${VERB}) (${SET}) from (?:my |the )?${LIFT} (${DAY})$`).exec(t);
    if (m && !bad(m[3])) return `${m[1]} ${m[2]} of ${m[3]} ${m[4]}`;
    return t;
  }
  // "Bench yesterday, add a set of 6 at 205", "bench yesterday I forgot a set of 6 at 205", "bench yesterday there was a
  // 4th set": the lift and day come first, so they're put after the set, the way an addition is read.
  function addAfterLift(t) {
    t = t.replace(/\bi forgot (?=(?:a|an|one|another|two|three|four|\d+) (?:more |extra )?sets?\b)/, "i forgot to log ");
    const DAY = String.raw`(?:yesterday|today|earlier today|this morning|\d+ days? ago|(?:on |last )?(?:sun|mon|tues|wednes|thurs|fri|satur)day)`;
    const m = new RegExp(String.raw`^(?:my |the )?([a-z][a-z'-]*(?: [a-z][a-z'-]*){0,3}?),? (${DAY}),? (?:(add|log|record|put in)|(i forgot to log|i also did|i did (?:another|one more|an extra|two more|three more|\d+ more))|there (?:was|were) (an?|another|one more|an extra|two more|three more|\d+ more)) (.+)$`).exec(t);
    if (!m || !/\bsets?\b/.test(m[6]) || /\b(?:note|notes|feedback|warm ?-?ups?)\b/.test(m[6]) || /\b(?:i|it|that|this|workout|session|set|sets|of|for|on|in|was|were|add|log)\b/.test(m[1])) return t;
    if (m[3]) return `${m[3]} ${m[6]} to ${m[1]} ${m[2]}`;
    if (m[4]) return `${m[4]} ${m[6]} on ${m[1]} ${m[2]}`;
    return `add ${m[5]} ${m[6]} to ${m[1]} ${m[2]}`;
  }
  // Sets someone did but didn't log, said in everyday words. Returns {exercise, add:{count, reps, weight, unit}} or null.
  function historyAddition(t, WHEN) {
    // "3x12 at 20": a small first number written against the reps is sets × reps, as people write it in a log.
    t = t.replace(/\b([1-9]|10) ?[x×] ?(\d{1,2})\b(?! ?(?:lb|kg|pounds?|kilos?)\b)/g, (m, sets, reps) => Number(reps) >= 1 ? `${sets} sets of ${reps}` : m);
    const unlogged = /\bi (?:forgot to (?:log|add|record|enter)|didn't log|did not log|never logged)\b/.test(t);
    const verb = unlogged || /^(?:please |can you |could you )?(?:add|log|record|put in)\b/.test(t)
      || /\bi also did (?:a|an|one|another|\d+|two|three|four|five|six) (?:more |extra |additional )?sets?\b/.test(t)
      || /\bi also did [a-z][a-z' -]*? (?:a|an|one|two|three|four|five|six|\d+) sets? of\b/.test(t)
      || /\bi did (?:a |an |one |another |\d+ |two |three |four |five )?(?:more|extra|additional|another|other)\b/.test(t)
      || /\b(?:one|an?|another|\d+|two|three|four|five) (?:more|extra|additional) sets?\b|\banother set\b/.test(t);
    if (!verb || !/\bsets?\b/.test(t) || /\b(?:warm ?ups?|drop sets?|tomorrow|next)\b/.test(t)) return null;
    // "Add a fourth set to bench yesterday, 205 for 6": the ordinal says where the new set goes, so it isn't a logged set.
    let nth = null;
    const ordinal = /^(?:please |can you |could you )?(?:add|log|record|put in) an? (second|third|fourth|fifth|sixth|seventh|eighth|2nd|3rd|4th|5th|6th|7th|8th) set\b/.exec(t);
    if (ordinal) { nth = ORD[ordinal[1]] ?? {seventh:7, eighth:8, "7th":7, "8th":8}[ordinal[1]]; t = t.replace(ordinal[0], ordinal[0].replace(/ an? \S+ set$/, " a set")); }
    // "I also did 8 reps at 135 on my last set of bench" names a logged set: that's a correction, not an addition.
    if (!unlogged && /\b(?:first|second|third|fourth|fifth|sixth|1st|2nd|3rd|4th|5th|6th|last|final) set\b|\bset (?:\d+|one|two|three|four|five|six)\b/.test(t)) return null;
    const COUNT = String.raw`(a|an|one|another|two|three|four|five|six|\d+)`;
    const many = new RegExp(String.raw`\b${COUNT} (?:more |extra |additional )?sets?\b`).exec(t) || /\b(?:my )?(?:last|final) set\b/.exec(t);
    const count = !many ? 1 : /^(?:a|an|another)$/.test(many[1] || "") || !many[1] ? 1 : num(many[1]);
    if (!(Number.isInteger(count) && count >= 1)) return null;
    const out = {count, ...(Number.isInteger(nth) ? {nth} : {})};
    const R = String.raw`(\d+|[a-z]+)`, W = String.raw`(\d+(?:\.\d+)?) ?(lb|kg)?`;
    const lift = new RegExp(String.raw`\bsets? of ${R}(?: reps?)? (?:at|with|@) ${W}`).exec(t)
      // "3x5 225": a weight written straight after the reps, as people write it in a log.
      || new RegExp(String.raw`\bsets? of (\d+)(?: reps?)?,? (\d{2,4}(?:\.\d+)?) ?(lb|kg)?(?=,|$| (?:yesterday|today|on |last |this |in |for ))`).exec(t)
      || new RegExp(String.raw`\b${R} reps? (?:at|with|@) ${W}`).exec(t)
      || new RegExp(String.raw`(?:^|, |: | )(\d+) (?:at|@) ${W}`).exec(t);
    const reversed = new RegExp(String.raw`\b(?:at |with )?${W}(?: for | ?[x×] ?)${R}(?: reps?)?\b`).exec(t);
    if (lift && Number.isInteger(num(lift[1]))) { out.reps = num(lift[1]); out.weight = Number(lift[2]); out.unit = lift[3] || null; }
    else if (reversed && Number.isInteger(num(reversed[3]))) { out.weight = Number(reversed[1]); out.unit = reversed[2] || null; out.reps = num(reversed[3]); }
    else {
      const reps = new RegExp(String.raw`\b(?:sets? of |did |got )?${R} reps?\b`).exec(t) || new RegExp(String.raw`\bsets? of (\d+|[a-z]+)\b`).exec(t);
      if (reps && Number.isInteger(num(reps[1]))) out.reps = num(reps[1]);
      const weight = new RegExp(String.raw`\b(?:at|with|@) ${W}`).exec(t);
      if (weight) { out.weight = Number(weight[1]); out.unit = weight[2] || null; }
    }
    // The exercise: "set of bench", "3 sets of 10 curls", "to yesterday's bench", "on squats".
    const STOP = String.raw`(?=,| :| at | with | @ | for | to | from | in | on | i | ${WHEN}\b| \d|$)`;
    const COUNTS = Object.keys(NUM).join("|");
    const NAME = String.raw`(?!(?:x|lb|kg|at|with|for|to|on|from|in|of|reps?|log|add|record|enter|a|an|another|more|extra|${COUNTS})\b)([a-z][a-z' -]*?)`;
    const NOT_NAME = /^(?:it|that|this|workout|session|exercise|reps?|sets?|more|extra|another|one|my|the)$|\bworkout\b|\bsession\b/;
    for (const pattern of [
      String.raw`\bsets? of (?:(?:\d+|${COUNTS}) (?:reps? )?(?:of )?)?(?:my |the |${WHEN}'s )?${NAME}${STOP}`,
      String.raw`\b(?:to|on|for) (?:my |the |${WHEN}'s )?(?!${WHEN}\b)${NAME}${STOP}`,
      // "I also did lateral raises 3 sets of 12 at 20"
      String.raw`\bi also did (?:my |the |some )?(?!${WHEN}\b)${NAME}(?:,? ${WHEN})?,?(?= (?:\d+|${COUNTS}) sets? of\b)`,
      String.raw`(?:^(?:please |can you |could you )?(?:add|log|record|put in)|\bi (?:forgot to (?:log|add|record|enter)|didn't log|did not log|never logged)) (?:my |the |some )?(?!${WHEN}\b)${NAME}${STOP}`]) {
      const name = new RegExp(pattern).exec(t)?.[1]?.replace(/\b(?:reps?|sets?)\b/g, "").replace(/\s+/g, " ").trim();
      if (name && !NOT_NAME.test(name)) { out.exercise = name; break; }
    }
    return {exercise:out.exercise, add:{count:out.count, reps:out.reps ?? null, weight:out.weight ?? null, unit:out.unit ?? null, ...(out.nth ? {nth:out.nth} : {})}};
  }
  // "Yesterday's squats were kg, not lb", "I logged Monday's bench in lb but it was kg", "yesterday's workout should be in kg":
  // the numbers are right and only the unit is wrong. Returns {unitTo, exercise?} or null.
  function historyUnitFix(t, WHEN) {
    if (/\d(?:\.\d+)? ?(?:lb|kg)\b/.test(t) || /\b(?:tomorrow|next|plan|program|settings?|always|from now on)\b/.test(t)) return null;
    const units = t.match(/\b(?:lb|kg)\b/g);
    if (!units) return null;
    let to = null, m;
    if ((m = new RegExp(String.raw`\b(lb|kg)(?: ${WHEN})? not (?:in )?(lb|kg)\b`).exec(t)) && m[1] !== m[2]) to = m[1];
    else if ((m = /\bin (lb|kg) (?:but|when|and|though) (?:it|they|that|those|these|the weights?) (?:was|were|should (?:have been|be)|are|is)(?: actually| really)? (?:in )?(lb|kg)\b/.exec(t)) && m[1] !== m[2]) to = m[2];
    else if (new Set(units).size === 1 && (m = /\b(?:was|were|should (?:have been|be)|is|are|meant)(?: actually| really| all)? (?:in )?(lb|kg)$|\b(?:change|switch|convert|make|set|fix|mark)\b.* (?:to|into|as|in) (lb|kg)$/.exec(t))) to = m[1] || m[2];
    if (!to) return null;
    // One set or one side can't be told apart here, so it isn't widened to the whole exercise.
    if (/\b(?:first|second|third|fourth|fifth|sixth|1st|2nd|3rd|4th|5th|6th|last|final|top|heavy|heaviest) set\b|\bset (?:\d+|one|two|three|four|five|six)\b|\b(?:left|right)\b|\bsides?\b/.test(t))
      return {unitTo:to, scoped:true};
    const NAME = String.raw`([a-z][a-z' -]*?)`;
    const FILLER = /^(?:it|that|this|those|these|they|them|everything|all|weights?|the weights?|sets?|my sets|workout|session|my workout|the workout|lifts?|all of it)$/;
    let exercise = null, whole = false;
    for (const pattern of [
      String.raw`\b${WHEN}'s ${NAME}(?: weights?| sets?)? (?:was|were|should|is|are|in|to|i )`,
      String.raw`^(?:please |can you |could you )?(?:change|switch|convert|make|set|fix|mark) (?:my |the |all )?(?:${WHEN}'s )?${NAME}(?: (?:from|on) ${WHEN}| ${WHEN})? (?:to|into|as|in|from) `,
      String.raw`\blogged (?:my |the |${WHEN}'s )?${NAME}(?: (?:on )?${WHEN})? in `,
      String.raw`^(?:${WHEN},? )?i (?:did|lifted|used) (?:my |the |${WHEN}'s )?${NAME}(?: (?:on )?${WHEN})? in `,
      String.raw`^(?:${WHEN},? )?(?:my |the )?${NAME}(?: (?:from |on )?${WHEN})? (?:was|were|should|is|are) `,
      String.raw`\b(?:for|on) (?:my |the |${WHEN}'s )?(?!${WHEN}\b)${NAME}(?: (?:from |on )?${WHEN})?$`]) {
      const name = new RegExp(pattern).exec(t)?.[1]?.replace(new RegExp(String.raw` (?:from |on )?${WHEN}$`), "").replace(/^(?:my|the) /, "").trim();
      if (name) { exercise = FILLER.test(name) || /\b(?:workout|session|lb|kg)\b/.test(name) ? null : name; whole = !exercise; break; }
    }
    // Only words like "that workout", "everything" or "it" widen the fix to every exercise; an unread name asks instead.
    return {unitTo:to, ...(exercise ? {exercise} : whole ? {} : {askWhich:true})};
  }
  // "All my bench sets yesterday were 10 reps", "change yesterday's bench to 185 for every set": the words that say
  // every logged set of one exercise. Returns the request without them, or null when they aren't there.
  function withoutAllSets(t) {
    const N = String.raw`(?:(?:\d+|two|three|four|five|six|seven|eight|nine|ten) )?(?:working )?`;
    const clean = name => name && name.replace(/^(?:(?:[a-z]+day|today)'s )/, "").trim() || null;
    // "Every set of bench yesterday was 10 reps": the exercise follows the words.
    let m = new RegExp(String.raw`\b(?:all|every|each)(?: one)?(?: of)? (?:the |my |those )?${N}sets? (?:of|for|on) `).exec(t);
    if (m) {
      const rest = t.slice(m.index + m[0].length);
      const name = /^((?:(?:[a-z]+day|today)'s )?[a-z][a-z' -]*?)(?=,| (?:yesterday|today|earlier|this|last|on|were|was|at|for|with|to|not|\d)\b|$)/.exec(rest)?.[1];
      return {text:(t.slice(0, m.index) + rest).replace(/ {2,}/g, " ").trim(), name:clean(name)};
    }
    // "Change yesterday's bench to 185 for all sets": the exercise is already in the rest.
    m = new RegExp(String.raw` (?:for|on|across|in) (?:all|every|each)(?: one)?(?: of)? (?:the |my |those )?${N}sets?\b`).exec(t);
    if (m) return {text:t.replace(m[0], "").replace(/ {2,}/g, " ").trim(), name:null};
    // "All my bench sets yesterday were 10 reps": the exercise sits between the words.
    m = new RegExp(String.raw`\b(?:all|every|each) (?:of )?(my |the |those )?${N}(?!(?:(?:\d+|two|three|four|five|six|seven|eight|nine|ten|working|of|my|the|those) )+sets?\b)((?:(?:[a-z]+day|today)'s )?[a-z][a-z' -]*?) sets?\b`).exec(t);
    if (m) return {text:t.replace(m[0], (m[1] || "") + m[2]).replace(/ {2,}/g, " ").trim(), name:clean(m[2])};
    // "Bench yesterday all sets were 6 reps", "bench yesterday every set 215": the words come after the lift and day,
    // so what follows them is what every set was.
    const DAY = String.raw`(?:(?:on |from )?(?:yesterday|today|earlier today|this morning|\d+ days? ago|(?:last )?(?:sun|mon|tues|wednes|thurs|fri|satur)day) )?`;
    m = new RegExp(String.raw`(?:^| )(?:all|every|each)(?: one)?(?: of)? (?:the |my |those )?${N}sets? (${DAY})(?:(?:were|was|are|is) )?(?:(?:at|@) )?(?=\d|rpe )`).exec(t);
    if (m) return {text:(t.slice(0, m.index) + " " + m[1] + "was " + t.slice(m.index + m[0].length)).replace(/ {2,}/g, " ").trim(), name:null};
    // "My bench sets yesterday were RPE 8": sets said together, with no count or order, are every set.
    m = new RegExp(String.raw`^(?:my |the )(?!(?:\d+|two|three|four|five|last|first|final|working|warm[ -]?ups?|both|those|these|other|remaining|top|back[ -]?off)\b)([a-z][a-z' -]*?) sets (${DAY})(?:were|felt like) (?=rpe (?:10|[1-9](?:\.5)?)$)`).exec(t);
    if (m) return {text:`my ${m[1]} ${m[2]}was ${t.slice(m[0].length)}`.replace(/ {2,}/g, " ").trim(), name:clean(m[1])};
    return null;
  }
  function historySetList(t, WHEN) {
    // A note keeps its own words, even when they list sets (“add a note to bench yesterday: 205x8 215x6”).
    if (/\b(?:note|notes|feedback)\b/.test(t)) return null;
    const UNIT = String.raw`(?: ?(lb|kg|lbs|pounds|kilos))?`, unitOf = u => !u ? null : /^(?:lb|lbs|pounds)$/.test(u) ? "lb" : "kg";
    const PAIR = String.raw`(\d+(?:\.\d+)?)${UNIT} ?(?:x|×|for) ?(\d+)(?: reps?)?`;
    let list = null, unit = null, at = -1;
    const pairs = new RegExp(String.raw`${PAIR}(?:(?: and| then)? ${PAIR})+$`).exec(t);
    if (pairs) {
      at = pairs.index;
      list = [...pairs[0].matchAll(new RegExp(PAIR, "g"))].map(m => ({weight:Number(m[1]), reps:Number(m[3]), unit:unitOf(m[2])}));
      const units = new Set(list.map(v => v.unit).filter(Boolean));
      if (units.size > 1) return null;
      unit = [...units][0] || null;
    } else {
      const same = new RegExp(String.raw`(?:at |with )?(\d+(?:\.\d+)?)${UNIT} (?:for|x) (\d+)((?:(?: and| then)? \d+)+)(?: reps?)?$`).exec(t);
      // "3 sets of 8 at 215", and the gym shorthand "3x8 at 215" (sets × reps, with the weight after "at").
      // "I did 3x8 at 215 on bench yesterday": the lift may follow the sets.
      const count = new RegExp(String.raw`(?:(\d+|two|three|four|five|six|seven|eight|nine|ten) sets? of (\d+)|\b(\d+) ?[x×] ?(\d+))(?: reps?)? (?:at|with|@) (\d+(?:\.\d+)?)${UNIT}(?: (?:on|for) ((?:my |the )?[a-z][a-z' -]*?)(?: (?:on |from )?${WHEN})?)?$`).exec(t);
      const sets = count && num(count[1] || count[3]), reps = count && Number(count[2] || count[4]);
      if (same) {
        at = same.index; unit = unitOf(same[2]);
        list = [Number(same[3]), ...same[4].match(/\d+/g).map(Number)].map(reps => ({weight:Number(same[1]), reps}));
      } else if (count && sets >= 2 && sets <= 12 && reps >= 1 && reps <= 100) {
        at = count.index; unit = unitOf(count[6]);
        list = Array.from({length:sets}, () => ({weight:Number(count[5]), reps}));
        if (count[7]) {
          const lead = t.slice(0, at).replace(new RegExp(String.raw`\b${WHEN}(?:'s)?\b`, "g"), " ").replace(/[,\s]+/g, " ").trim();
          // A day must be named: "I did 3x8 at 215 on bench" with no day may be today's live workout.
          if (!/^i (?:only |just |actually |really )?(?:did|had|logged|lifted|went|got)$/.test(lead) || !new RegExp(String.raw`\b${WHEN}\b`).test(t)) return null;
          const name = count[7].replace(/^(?:my|the) /, "").trim();
          if (!name || /\b(?:workout|session|set|sets|warm[ -]?ups?|rpe|it|that)\b/.test(name)) return null;
          return {exercise:name, setList:list.map(({weight, reps}) => ({weight, reps})), unit};
        }
      }
    }
    if (!list || list.length < 2) return null;
    const name = t.slice(0, at)
      .replace(/^\s*(?:please |can you |could you )?(?:change|set|fix|correct|update|edit|make)\s+/, "")
      .replace(new RegExp(String.raw`\b${WHEN}(?:'s)?\b`, "g"), " ")
      .replace(/^\s*(?:i\s+)?(?:did|logged|had|lifted)?\s*/, "")
      .replace(/^\s*(?:my|the)\s+/, "")
      .replace(/\s+(?:(?:sets?|was|were|is|are|at|with|for|to|should(?:'ve| have)?(?: be(?:en)?)?|actually|really)\s*)+$/, "")
      .replace(/\s+/g, " ").trim();
    if (!name || /\b(?:workout|session|set|sets|warm[ -]?ups?|rpe)\b/.test(name)) return null;
    return {exercise:name, setList:list.map(({weight, reps}) => ({weight, reps})), unit};
  }
  // Gym shorthand for a weight: "2 plates" on a barbell is 225 lb (a 45 lb bar and two 45s a side),
  // and "the 30s" or "25s" means dumbbells of that weight.
  const PLATES = {a:1, one:1, two:2, three:3, four:4, five:5, six:6};
  const PLATE_WORDS = /\b(a|one|two|three|four|five|six|[1-6]) plates?(?: (?:a|each|per) side)?\b(?! ?(?:lb|kg))/g;
  // A leg press, sled or machine is loaded differently, so plates there aren't turned into a barbell weight.
  const onBar = t => !/\b(?:leg press|sled|hack|machine|smith|cable|landmine|t-?bar)\b/.test(t);
  function weightTalk(t) {
    // "Was actually 7 reps", "I only got 6": the filler word doesn't change the number.
    // "Only did 2 sets" stays as it is, because there "only" says some sets were never done.
    t = t.replace(/\b(was|were|is|got|be|been) (?:(?:actually|really|only|just) )+/g, "$1 ").replace(/\b(?:only|just|actually) got\b/g, "got");
    const bar = onBar(t), plated = bar ? t.replace(PLATE_WORDS, (m, n) => `${45 + 90 * (PLATES[n] ?? Number(n))} lb`) : t;
    // "3 plates not 2": the old number is plates too.
    return (bar && plated !== t ? plated.replace(/(\d+ lb),? not (one|two|three|four|five|six|[1-6])\b(?! ?(?:lb|kg|reps?|sets?)\b)/g, (m, now, n) => `${now} not ${45 + 90 * (PLATES[n] ?? Number(n))}`) : plated)
      .replace(/\b(was|were|used|with|did|grabbed) (?:the |a pair of |pair of )?(\d{1,3}(?:\.5)?)s\b/g, (m, verb, w) => `${verb} ${w} lb`);
  }
  // "Bench yesterday was 2 plates": the plate count is kept, so a set logged in kilograms can be read as 20 kg plates on a 20 kg bar.
  // "The last two sets of bench", "sets 2 and 3 of bench", "my last 2 bench sets": a run of sets, not one and not all.
  function pickedSets(t) {
    const N = "one|two|three|four|five|six|[1-6]";
    const n = w => ORD[w] ?? NUM[w] ?? Number(w);
    const rest = (m, pick) => {
      const tail = t.slice(m.index + m[0].length);
      const name = /^((?:(?:[a-z]+day|today)'s )?[a-z][a-z' -]*?)(?=,| (?:yesterday|today|earlier|this|last|on|were|was|should|at|for|with|to|not|\d)\b|$)/.exec(tail)?.[1] || null;
      return {text:(t.slice(0, m.index) + tail).replace(/ {2,}/g, " ").trim(), name, pick};
    };
    let m = new RegExp(String.raw`\b(?:the |my )?(?:last|final) (${N}) sets? (?:of|for|on) (?:my |the )?`).exec(t);
    if (m) return rest(m, {last:n(m[1])});
    // "The first two sets of bench yesterday were 6 reps" is sets 1 to 2.
    m = new RegExp(String.raw`\b(?:the |my )?first (${N}) sets (?:of|for|on) (?:my |the )?`).exec(t);
    // "The first 2 sets … were warm-ups" marks warm-ups, which is read whole below.
    if (m && n(m[1]) >= 2 && !/\bwarm ?-?ups?\b/.test(t)) return rest(m, {from:1, to:n(m[1])});
    m = new RegExp(String.raw`\b(?:the |my )?(?:last|final) (${N}) ([a-z][a-z' -]*?) sets\b`).exec(t);
    if (m) return {text:t.replace(m[0], m[2]).replace(/ {2,}/g, " ").trim(), name:m[2], pick:{last:n(m[1])}};
    m = new RegExp(String.raw`\b(?:the )?sets? (${N}) (?:and|&|to|through|-) (${N}) (?:of|for|on) (?:my |the )?`).exec(t)
      || new RegExp(String.raw`\b(?:the |my )?(first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th) (?:and|&|to|through) (second|third|fourth|fifth|sixth|2nd|3rd|4th|5th|6th) sets? (?:of|for|on) (?:my |the )?`).exec(t);
    if (m) {
      const from = n(m[1]), to = n(m[2]);
      if (Number.isInteger(from) && Number.isInteger(to) && from >= 1 && to > from) return rest(m, {from, to});
    }
    return null;
  }
  // "Bench yesterday I did 8, 8 and 6", "the reps were 8 8 6": the reps of each set in order, with no weight.
  // Returns the words before the list and the reps, or null when the numbers aren't a short list of rep counts.
  function repsList(t) {
    const m = /^(.*?) (?:(?:the |my )?reps (?:were|was) |(?:i )?(?:only |just |actually )?(?:did|got|had|managed|hit) |(?:were|was) |should(?:'ve| have)? (?:been |had )?)(\d{1,2}(?: (?:and |then )?\d{1,2}){1,7})(?: reps?)?(?: (?:at|with|@) (\d+(?:\.\d+)?)(?: ?(lb|kg))?)?$/.exec(t);
    // "I did 8, 8 and 6 on bench yesterday": the list comes first and the lift and day after it.
    const first = !m && /^(?:i )?(?:only |just |actually )?(?:did|got|had|managed|hit) (\d{1,2}(?: (?:and |then )?\d{1,2}){1,7})(?: reps?)? (?:on|for|in) (?:my |the )?([a-z].*)$/.exec(t);
    if (first) {
      const reps = first[1].match(/\d+/g).map(Number);
      return reps.some(n => n < 1 || n > 30) ? null : {lead:first[2].trim(), reps};
    }
    if (!m) return null;
    const reps = m[2].match(/\d+/g).map(Number);
    if (reps.some(n => n < 1 || n > 30)) return null;
    // "… 8, 8 and 6 at 215": one weight for every set.
    const weight = m[3] != null ? Number(m[3]) : null;
    if (weight != null && !(weight > 30 && weight <= 2000)) return null;
    return {lead:m[1].trim(), reps, ...(weight != null ? {weight, unit:m[4] || null} : {})};
  }
  // "Bench yesterday the weights were 205, 215 and 225": each set's weight in order, and the reps stay as logged.
  function weightsList(t) {
    const m = /^(.*?) (?:(?:the |my )?weights? (?:were|was) |(?:i )?(?:only |just |actually )?(?:did|used|lifted|had|went) |(?:were|was) )(\d+(?:\.\d+)?(?: (?:and |then )?\d+(?:\.\d+)?){1,7})(?: ?(lb|kg))?$/.exec(t);
    if (!m) return null;
    const weights = m[2].match(/\d+(?:\.\d+)?/g).map(Number);
    if (weights.some(n => !(n > 30 && n <= 2000))) return null;
    return {lead:m[1].trim(), weights, unit:m[3] || null};
  }
  // "Bench yesterday reps were 8 8 6 and weights 205 215 225", "… I did 8, 8 and 6 at 205, 215 and 225": each set's reps
  // and weight in order. Returns null unless both lists have the same number of sets.
  function pairedLists(t) {
    const R = String.raw`(\d{1,2}(?: (?:and |then )?\d{1,2}){1,7})`, W = String.raw`(\d+(?:\.\d+)?(?: (?:and |then )?\d+(?:\.\d+)?){1,7})`, U = String.raw`(?: ?(lb|kg))?`;
    const LIST = String.raw`(?:the |my )?`, VERB = String.raw`(?: (?:were|was))?`;
    let lead, reps, weights, unit, m;
    if ((m = new RegExp(String.raw`^(.*?) ${LIST}reps${VERB} ${R},? and ${LIST}weights?${VERB} ${W}${U}$`).exec(t))) [, lead, reps, weights, unit] = m;
    else if ((m = new RegExp(String.raw`^(.*?) ${LIST}weights?${VERB} ${W}${U},? and ${LIST}reps${VERB} ${R}$`).exec(t))) [, lead, weights, unit, reps] = m;
    else if ((m = new RegExp(String.raw`^(.*?) (?:i )?(?:only |just |actually )?(?:did|got|had|hit) ${R}(?: reps?)? (?:at|with|@) ${W}${U}$`).exec(t))) [, lead, reps, weights, unit] = m;
    else return null;
    const r = reps.match(/\d+/g).map(Number), w = weights.match(/\d+(?:\.\d+)?/g).map(Number);
    if (r.length !== w.length || r.some(n => n < 1 || n > 30) || w.some(n => !(n > 30 && n <= 2000))) return null;
    return {lead:lead.trim(), sets:r.map((reps, i) => ({weight:w[i], reps})), unit:unit || null};
  }
  // "Move bench from yesterday to today", "bench yesterday was actually on Monday", "I logged bench yesterday but it was today":
  // one lift logged on the wrong day. The planner moves its workout when that lift is the only one in it.
  function liftMove(t) {
    const TARGET = String.raw`(yesterday|today|earlier today|this morning|(\d+|[a-z]+) days? ago|(?:on )?(?:last )?(sun|mon|tues|wednes|thurs|fri|satur)day)`;
    let m, lead;
    if ((m = new RegExp(String.raw`^(?:please |can you |could you )?(?:move|shift|put) (?:my |the )?(.+?) to (?:the )?${TARGET}$`).exec(t))) lead = m[1].replace(/ from (?=\S+)/, " ");
    else if ((m = new RegExp(String.raw`^i (?:logged|put|entered|recorded|saved) (?:my |the )?(.+?),? but it was (?:actually |really )?(?:on |done on )?${TARGET}$`).exec(t))) lead = m[1];
    else if ((m = new RegExp(String.raw`^(?:my |the )?([a-z][a-z' ]*?) (?:was|were) (?:actually |really )?(?:on |done on )?${TARGET},? not (?:on )?(yesterday|today|(?:\d+|[a-z]+) days? ago|(?:last )?(?:sun|mon|tues|wednes|thurs|fri|satur)day)$`).exec(t))) lead = `${m[1]} ${/day$/.test(m[5]) && !/^(?:yester|to)day$/.test(m[5]) ? "on " : ""}${m[5]}`;
    // "I did bench on Tuesday, not Monday": the day it was done comes first, the day it was logged second.
    else if ((m = new RegExp(String.raw`^i (?:actually |really )?(?:did|trained|lifted|hit|ran) (?:my |the )?(?!(?:it|that|this|everything|all|them|those)\b)([a-z][a-z' ]*?) (?:on |done on )?${TARGET},? not (?:on )?(yesterday|today|(?:\d+|[a-z]+) days? ago|(?:last )?(?:sun|mon|tues|wednes|thurs|fri|satur)day)$`).exec(t))) lead = `${m[1]} ${/day$/.test(m[5]) && !/^(?:yester|to)day$/.test(m[5]) ? "on " : ""}${m[5]}`;
    else if ((m = new RegExp(String.raw`^(?:my |the )?(.+?) (?:was|were|happened|should(?:'ve| have)? been|should be) (?:actually |really )?(?:on |done on )?${TARGET}$`).exec(t))) lead = m[1];
    else return null;
    const [, , target, ago, weekday] = m;
    if (/\b(?:workout|workouts|session|sessions|training)\b/.test(lead)) return null;
    const moveTo = weekday && !/\b(?:today|yesterday|ago|morning)\b/.test(target) ? {weekday:DAYS.findIndex(d => d.startsWith(weekday))}
      : /\byesterday\b/.test(target) ? {daysAgo:1} : /\b(?:today|morning)\b/.test(target) ? {daysAgo:0} : {daysAgo:num(ago)};
    if (!(moveTo.weekday >= 0 || Number.isInteger(moveTo.daysAgo) && moveTo.daysAgo >= 0)) return null;
    const lift = repsListLift(lead.trim());
    return lift && lift.exercise && !FELT.test(lift.exercise) ? {...lift, moveTo, moveLift:true} : null;
  }
  // The day and lift in front of a reps list, read the way "bench yesterday all sets were 5 reps" is read.
  function repsListLift(lead) {
    if (!lead || /\d/.test(lead.replace(/\b\d+ days? ago\b/, "")) || /\b(?:set|sets|rpe|note|notes|minutes?|mins?|miles?|km|run|ran|warm[ -]?ups?|and|not)\b/.test(lead)) return null;
    const r = parseHistoryCorrectionWords(`${lead} all sets were 5 reps`);
    if (!r || !r.allSets || r.reps !== 5 || Number.isFinite(r.weight) || r.set != null || r.add || r.setList || r.perSet) return null;
    const {reps, allSets, ...rest} = r;
    return Object.keys(rest).every(k => ["daysAgo", "weekday", "last", "exercise"].includes(k)) ? rest : null;
  }
  // "Set 2 of bench yesterday was 6 reps and set 3 was 5", "… and the third was 5": two sets, each with its own fix.
  // When the second fix can't be read, Coach asks for one set at a time rather than changing only the first.
  function twoSetChanges(t) {
    const SW = "\\d+|one|two|three|four|five|six|first|second|third|fourth|fifth|sixth|1st|2nd|3rd|4th|5th|6th|last|final";
    const m = new RegExp(String.raw`^(.*\b(?:sets? (?:${SW})|(?:${SW}) set)\b.*?),? and (?:then )?(?:the |my )?(?:set (${SW})|(${SW}) (?:one|set)|(first|second|third|fourth|fifth|sixth|1st|2nd|3rd|4th|5th|6th|last|final)(?= (?:was|were|is|should)\b))(?:(?: was| were| is| should(?:'ve| have)? be(?:en)?| to| into)?(?: only| just| actually| really)? (.+))?$`).exec(t);
    if (!m) return null;
    // "Remove set 3 of bench yesterday and set 2": a second set with no fix of its own.
    if (!m[5]) { const f = parseHistoryCorrection(m[1]); return f && f.exercise ? {...["daysAgo", "weekday", "last"].filter(k => k in f).reduce((o, k) => ({...o, [k]:f[k]}), {}), exercise:f.exercise, oneSetAtATime:true} : null; }
    const first = parseHistoryCorrection(m[1]);
    const ok = first && Number.isInteger(first.set) && first.exercise && (Number.isFinite(first.weight) || Number.isInteger(first.reps))
      && Object.keys(first).every(k => ["daysAgo", "weekday", "last", "set", "exercise", "weight", "unit", "reps", "bareWeight"].includes(k));
    if (!first || !first.exercise) return null;
    const day = ["daysAgo", "weekday", "last"].filter(k => k in first).reduce((o, k) => ({...o, [k]:first[k]}), {});
    const ask = {...day, exercise:first.exercise, oneSetAtATime:true};
    if (!ok) return ask;
    const w = m[2] || m[3] || m[4], second = /^(?:last|final)$/.test(w) ? -1 : ORD[w] ?? NUM[w] ?? Number(w);
    const U = String.raw`(?: ?(lb|lbs|pounds?|kg|kgs|kilos?|kilograms?))?`, unitOf = u => !u ? null : /^(?:lb|lbs|pound)/.test(u) ? "lb" : "kg";
    const v = m[5].trim();
    let fix = null, x;
    if ((x = new RegExp(String.raw`^(\d+) reps?(?:,? (?:at|@|with) (\d+(?:\.\d+)?)${U})?$`).exec(v))) fix = {reps:Number(x[1]), ...(x[2] ? {weight:Number(x[2]), unit:unitOf(x[3])} : {})};
    else if ((x = new RegExp(String.raw`^(\d+(?:\.\d+)?)${U}(?: (?:for|x|×) (\d+)(?: reps?)?)?$`).exec(v))) {
      if (x[2] || x[3]) fix = {weight:Number(x[1]), unit:unitOf(x[2]), ...(x[3] ? {reps:Number(x[3])} : {})};
      // A bare number takes the kind of the first fix: "6 reps and set 3 was 5" is 5 reps.
      else if (first.bareWeight) fix = {bare:Number(x[1])};
      else if (Number.isInteger(first.reps) && !Number.isFinite(first.weight)) fix = {reps:Number(x[1])};
      else if (Number.isFinite(first.weight) && !Number.isInteger(first.reps)) fix = {weight:Number(x[1]), unit:first.unit ?? null};
    }
    if (!fix || !Number.isInteger(second)) return ask;
    // "Set 2 was 210 and set 3 was 215": bare numbers are read against each logged set, as for one set.
    if (first.bareWeight && !("bare" in fix)) return ask;
    const a = first.bareWeight ? {set:first.set, bare:first.weight}
      : {set:first.set, ...(Number.isFinite(first.weight) ? {weight:first.weight, unit:first.unit ?? null} : {}), ...(Number.isInteger(first.reps) ? {reps:first.reps} : {})};
    return {...day, exercise:first.exercise, perSet:[a, {set:second, ...fix}]};
  }
  // "Bench yesterday, the last two sets were 6 reps", "yesterday bench sets 2 and 3 were 200":
  // a run of sets named after the lift and day reads as "the last two sets of bench yesterday were …".
  function runAfterLift(t) {
    const N = "one|two|three|four|five|six|[1-6]";
    const DAY = String.raw`(?:yesterday|today|earlier today|this morning|\d+ days? ago|(?:on |last )?(?:sun|mon|tues|wednes|thurs|fri|satur)day)`;
    const m = new RegExp(String.raw`^((?:my |the )?[a-z][a-z' -]*?) ?[,:]? (?:the |my )?((?:last|final|first) (?:${N}) sets|sets (?:${N}) (?:and|&|to|through|-) (?:${N}))(?: (was|were|are|is|should(?:'ve| have)? be(?:en)?))? (.+)$`).exec(t);
    if (!m || /^(?:of|for|on|in|from) /.test(m[4]) || !new RegExp(String.raw`\b${DAY}\b`).test(m[1])) return t;
    if (/\b(?:i|workout|session|sets?|was|were|is|are|should|change|changed|fix|correct|update|edit|make|log|logged|add|remove|delete|drop|swap|move|note|notes|felt)\b/.test(m[1])) return t;
    // "Yesterday bench …" names the day first.
    const lead = new RegExp(String.raw`^(${DAY}) (?:my |the )?(.+)$`).exec(m[1]);
    const lift = lead ? `${lead[2]} ${lead[1]}` : m[1];
    return `the ${m[2]} of ${lift} ${m[3] || "were"} ${m[4]}`;
  }
  // Two sets named after the lift and day: "yesterday's bench, the first set was 215 and the second was 225",
  // "bench yesterday was 215 for the first set and 225 for the second". Both read like
  // "the first set of yesterday's bench was 215 and the second was 225", so no set is dropped.
  function pairAfterLift(t) {
    const O = "first|second|third|fourth|fifth|sixth|1st|2nd|3rd|4th|5th|6th|last|final";
    const DAY = String.raw`(?:yesterday|today|earlier today|this morning|\d+ days? ago|(?:on |last )?(?:sun|mon|tues|wednes|thurs|fri|satur)day)`;
    const V = String.raw`\d[\w .×@]*?`;
    const liftOk = lift => new RegExp(String.raw`\b${DAY}\b`).test(lift) && !/^(?:on|for|in|at|from|during|after|before) /.test(lift)
      && /[a-z]{2}/.test(lift.replace(new RegExp(String.raw`\b${DAY}(?:'s)?\b|\b(?:my|the)\b`, "g"), ""))
      && !/\b(?:i|workout|session|sets?|was|were|is|are|should|change|changed|fix|correct|update|edit|make|log|logged|add|remove|delete|drop|swap|move|note|notes|felt)\b/.test(lift);
    let m = new RegExp(String.raw`^((?:my |the )?[a-z][a-z' -]*?)(?: :)? (?:the |my )?(${O}) set (was|were|is|should(?:'ve| have)? be(?:en)?) (.+)$`).exec(t);
    if (m && liftOk(m[1])) return `the ${m[2]} set of ${m[1]} ${m[3]} ${m[4]}`;
    m = new RegExp(String.raw`^((?:my |the )?[a-z][a-z' -]*?) (was|were) (${V}) (?:for|on) (?:the |my )?(${O}) set,? and (?:then )?(${V}) (?:for|on) (?:the |my )?(${O})(?: set| one)?$`).exec(t);
    if (m && liftOk(m[1])) return `the ${m[4]} set of ${m[1]} was ${m[3]} and the ${m[6]} was ${m[5]}`;
    return t;
  }
  const SWAP_WORDS = /^(?:please |can you |could you )?(?:swap|switch|flip)\b|\b(?:(?:are|were|is|got) (?:in the wrong order|backwards|swapped|switched|mixed up|the wrong way round|out of order))\b/;
  function historySwap(t, WHEN) {
    if (!SWAP_WORDS.test(t)) return null;
    const S = "\\d+|one|two|three|four|five|six|first|second|third|fourth|fifth|sixth|1st|2nd|3rd|4th|5th|6th|last|final";
    const n = w => /^(?:last|final)$/.test(w) ? -1 : ORD[w] ?? NUM[w] ?? Number(w);
    const PAIR = String.raw`(?:(?:the )?sets? (${S}) (?:and|&|with) (?:the )?(?:set )?(${S})(?: set)?|(?:the |my )?(${S}) (?:and|&|with) (?:the )?(${S}) sets|(?:the |my )?(last|final|first) (?:two|2) sets)`;
    const LIFT = String.raw`(?:of|for|on|in) (?:my |the |${WHEN}'s )?([a-z][a-z' -]*?)(?: (?:from |on )?${WHEN})?`;
    const m = new RegExp(String.raw`^(?:please |can you |could you )?(?:swap|switch|flip) ${PAIR} ${LIFT}$`).exec(t)
      || new RegExp(String.raw`^${PAIR} ${LIFT} (?:are|were|is|got) (?:in the wrong order|backwards|swapped|switched|mixed up|the wrong way round|out of order)$`).exec(t);
    if (!m || /\b(?:reps?|sets?|workout|session)\b/.test(m[6])) return null;
    // "The last two sets" are the final pair (-2 is the one before the last); "the first two" are sets 1 and 2.
    const ends = m[5] ? (m[5] === "first" ? [1, 2] : [-2, -1]) : null;
    const a = ends ? ends[0] : n(m[1] ?? m[3]), b = ends ? ends[1] : n(m[2] ?? m[4]);
    return Number.isInteger(a) && Number.isInteger(b) ? {exercise:m[6].trim(), swap:[a, b]} : null;
  }
  // "Set 3 was 225 lb and 6 reps", "set 3 was 6 reps and 225": one set's weight and reps joined by "and" are one change.
  function weightAndReps(t) {
    const W = String.raw`\d+(?:\.\d+)?(?: ?(?:lb|lbs|pounds|kg|kgs|kilos))?`, R = String.raw`\d{1,2} reps?`;
    return t.replace(new RegExp(String.raw`\b(${R}) and (?:at |with )?(${W})(?! ?(?:reps?|sets?|minutes?|mins?|miles?|mi|km|k)\b)(?=$|[ ,.])`), "$1 at $2")
      .replace(new RegExp(String.raw`\b(?<!\d )(${W}) and (?:for )?(${R})\b`), (m, w, r) => /^\d{1,2}$/.test(w) ? m : `${r} at ${w}`)
      // Bare numbers: the small one is the reps and the big one the weight, as for one set.
      .replace(/\b(?:was|were|is|should be|to) (\d+(?:\.\d+)?) and (\d+(?:\.\d+)?)$/, (m, a, b) => {
        const [x, y] = [Number(a), Number(b)], small = v => Number.isInteger(v) && v >= 1 && v <= 30;
        return small(x) && y > 30 ? m.replace(/\d.*$/, `${a} reps at ${b}`) : small(y) && x > 30 ? m.replace(/\d.*$/, `${b} reps at ${a}`) : m;
      });
  }
  // "Bench yesterday I did 215 not 205 on set 2", "bench yesterday last set I did 6", "set 2 of bench yesterday I got 6":
  // what someone did, said after the lift and day, reads as "I did 215 not 205 on set 2 of bench yesterday".
  function didAfterLift(t) {
    const SETREF = String.raw`(?:set (?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)|(?:first|second|third|fourth|fifth|last|final|1st|2nd|3rd|4th|5th) set)`;
    const DAY = String.raw`(?:yesterday|today|earlier today|this morning|\d+ days? ago|(?:on |last )?(?:sun|mon|tues|wednes|thurs|fri|satur)day)`;
    const DID = String.raw`i (?:did|got|hit|lifted|only did|only got|actually did|actually got)`;
    const lift = String.raw`[a-z][a-z'-]*(?: [a-z][a-z'-]*){0,3}?`, ok = n => !/\b(?:i|it|that|this|the|my|workout|session|set|sets|of|for|on|in|was|were|did|got)\b/.test(n);
    let m = new RegExp(String.raw`^(?:on |for )?(?:my |the )?(${lift}) (${DAY}),? (?:(?:on |for |in )?(?:the |my )?(${SETREF}),? )?${DID} (.+?)(?: (?:on|for|in) (?:the |my )?(${SETREF}))?$`).exec(t);
    if (m && ok(m[1]) && !(m[3] && m[5]) && !/\b(?:set|sets|on|for)\b/.test(m[4])) {
      const set = m[3] || m[5];
      return `i did ${m[4]} on ${set ? `the ${set} of ` : ""}${m[1]} ${m[2]}`.replace(/the (set \S+) of/, "$1 of");
    }
    m = new RegExp(String.raw`^(?:on |for )?(?:the |my )?(${SETREF}) of (?:my |the )?(${lift}) (${DAY}),? ${DID} (.+)$`).exec(t);
    if (m && ok(m[2]) && !/\b(?:set|sets|on|for)\b/.test(m[4])) return `i did ${m[4]} on ${/^set /.test(m[1]) ? m[1] : `the ${m[1]}`} of ${m[2]} ${m[3]}`;
    return t;
  }
  // "Delete everything I logged today", "remove the last two things I logged" name no one exercise, so they're no correction.
  function parseHistoryCorrection(text) {
    const r = parseHistoryCorrectionBody(text);
    return r && typeof r.exercise === "string" &&
      MANY_ENTRIES.test(r.exercise) ? null : r;
  }
  // Collective words only: "All Bran" is one food, "all of it" and "everything I logged" are not.
  const MANY_ENTRIES = /^(?:everything|all|both|all of (?:it|them|that|those)|both of (?:them|those|these))$|^(?:everything|all) (?:i|that|we|from)\b|^(?:all|both) (?:of )?(?:my|the|those|these) (?:entries|foods|meals|snacks|things|items|exercises|sets|workouts|lifts)\b|^(?:the )?(?:last|first) (?:\d+|two|three|four|five|few|couple)(?: of)? (?:things|entries|items|foods|meals|snacks|sets|exercises)\b/;
  // "The second set of squats in my last workout", "bench in yesterday's workout": the workout named after the lift is
  // only the day, so it's said the way the readers below read a day, and never becomes part of the exercise's name.
  function workoutAsDay(t) {
    const IN = String.raw`(?:in|from|during|at) (?:my |the |that )?`, KIND = String.raw`(?:workout|session|gym session|training session|lifting session)`;
    return t.replace(new RegExp(String.raw`\b${IN}(?:last|previous|most recent|latest) ${KIND}\b`), "last workout")
      .replace(new RegExp(String.raw`\b${IN}yesterday'?s ${KIND}\b`), "yesterday")
      .replace(new RegExp(String.raw`\b${IN}(sun|mon|tues|wednes|thurs|fri|satur)day'?s ${KIND}\b`), "on $1day");
  }
  // "I forgot squats yesterday, 3 sets of 5 at 225", "forgot to log my curls on Monday 3x10 at 30": sets that were never
  // logged, said without "to log", are read the way "I forgot to log" is, so "forgot" never becomes part of the lift's name.
  function forgotToLog(t) {
    if (!/\bsets?\b|\b\d+ ?[x×] ?\d+\b/.test(t)) return t;
    return t.replace(/^((?:yesterday|today|this morning|(?:on |last )?(?:sun|mon|tues|wednes|thurs|fri|satur)day),? )?(?:i )?forgot (?:to (?:log|add|record|enter) )?(?!(?:to|about|that|it|this|how|what|which|if|whether|my (?:belt|phone|watch|headphones|shoes|straps))\b)(?=[a-z0-9])/, (m, day) => `${day || ""}i forgot to log `);
  }
  // "The last set of squats yesterday was to failure", "I went to failure on my last bench set": a set taken to failure
  // is RPE 10 on the effort scale, so it's read the way "was RPE 10" is.
  function failureAsEffort(t) {
    // A note or feedback keeps the words the person gave it.
    if (/:|\b(?:note|notes|feedback|comment|comments|saying|says)\b/.test(t)) return t;
    const out = t.replace(/ (?:was|were) (?:taken |done |gone |pushed )?(?:to|until|till) failure$| (?:was|were) (?:a |my )?failure sets?$/, " was rpe 10")
      .replace(/^((?:yesterday|today|this morning|(?:on |last )?(?:sun|mon|tues|wednes|thurs|fri|satur)day),? )?i (?:went|took (?:it|that|the set)|pushed (?:it|that|the set)) to failure (?:on|for|in) (?!(?:it|that|this|everything|all|every)\b)([a-z].*)$/,
        (m, day, rest) => `${rest}${day ? " " + day.replace(/,? $/, "") : ""} was rpe 10`);
    return / was rpe 10$/.test(out) ? out : t;
  }
  // "Bench felt easy yesterday", "my knee hurt during squats on Monday", "squats hurt my back yesterday": how a logged lift
  // felt, said in plain words, is a note on that lift. A day must be said, since without one it's about today's workout.
  function feelAsNote(t) {
    if (/:|\d|\b(?:rpe|note|notes|feedback|failure)\b/.test(t)) return t;
    const DAY = String.raw`(?:yesterday|(?:on |last )(?:sun|mon|tues|wednes|thurs|fri|satur)day)`;
    const NAME = String.raw`(?!(?:i|it|that|this|everything|all|them|those|my|the)\b)([a-z][a-z' -]*?)`;
    const said = (name, d1, d2, words) => {
      const day = d1 || d2;
      if (!day || (d1 && d2) || name.split(" ").length > 4 || words.split(" ").length > 6) return t;
      return `note for ${name} ${day}: ${words}`;
    };
    let m = new RegExp(String.raw`^(?:my |the )?${NAME}(?: (${DAY}))? felt ((?:really |very |super |pretty |a (?:bit|little) |kind of |too |way too )?[a-z][a-z' -]*?)(?: (${DAY}))?$`).exec(t);
    const BODY = "(knees?|back|lower back|upper back|shoulders?|elbows?|wrists?|hips?|ankles?|neck|hamstrings?|quads?|calf|calves|groin|chest|biceps?|triceps?|forearms?|glutes?)";
    // "My lower back felt tight after deadlifts" is about the body, which the next reader takes.
    if (m && !/^(?:like|as|the|it|that|good about|bad about)\b/.test(m[3]) && !new RegExp(`^${BODY}$`).test(m[1])) return said(m[1], m[2], m[4], `felt ${m[3]}`);
    const HURT = "(hurt|ached|was sore|felt sore|felt tight|was tight|was bothering me|bothered me|felt off|was off|twinged|was achy|felt achy|popped)";
    m = new RegExp(String.raw`^(?:(${DAY}),? )?my ${BODY} ${HURT} (?:during|on|in|while doing|doing|with|after) (?:my |the )?${NAME}(?: (${DAY}))?$`).exec(t);
    if (m) return said(m[4], m[1], m[5], `${m[2]} ${m[3]}`);
    m = new RegExp(String.raw`^(?:(${DAY}),? )?(?:my |the )?${NAME}(?: (${DAY}))? (hurt|bothered|tweaked|irritated|aggravated) my ${BODY}(?: (${DAY}))?$`).exec(t);
    if (m) { const d = [m[1], m[3], m[6]].filter(Boolean); return d.length === 1 ? said(m[2], d[0], null, `${m[4]} my ${m[5]}`) : t; }
    return t;
  }
  function parseHistoryCorrectionBody(text) {
    if (text != null && forgotToLog(normalize(text)) !== normalize(text)) text = forgotToLog(normalize(text));
    if (text != null && failureAsEffort(normalize(text)) !== normalize(text)) text = failureAsEffort(normalize(text));
    if (text != null && feelAsNote(normalize(text)) !== normalize(text)) text = feelAsNote(normalize(text));
    if (text != null) {
      // Only the request names the workout: a note after a colon keeps the words and capitals the user gave it.
      const raw = String(text), colon = raw.indexOf(":"), head = colon >= 0 ? raw.slice(0, colon) : raw;
      const asked = normalize(head), read = workoutAsDay(asked);
      if (read !== asked && (colon >= 0 || !/\b(?:note|notes|feedback|saying|comment)\b/.test(asked))) text = colon >= 0 ? `${read}:${raw.slice(colon + 1)}` : read;
    }
    {
      // "Bench yesterday I did 8, 8 and 6": every set's reps in order, and the weights stay as logged.
      const moved = text != null ? liftMove(normalize(text)) : null;
      if (moved) return moved;
      const paired = text != null ? pairedLists(normalize(text)) : null, liftP = paired && repsListLift(paired.lead);
      if (liftP && liftP.exercise) return {...liftP, setList:paired.sets, ...(paired.unit ? {unit:paired.unit} : {})};
      const listed = text != null ? repsList(normalize(text)) : null, lift = listed && repsListLift(listed.lead);
      if (lift && lift.exercise) return {...lift, setList:listed.reps.map(reps => ({weight:listed.weight ?? null, reps})), ...(listed.unit ? {unit:listed.unit} : {})};
      const heavy = text != null && !listed ? weightsList(normalize(text)) : null, liftW = heavy && repsListLift(heavy.lead);
      if (liftW && liftW.exercise) return {...liftW, setList:heavy.weights.map(weight => ({weight, reps:null})), ...(heavy.unit ? {unit:heavy.unit} : {})};
    }
    if (text != null && addAfterLift(normalize(text)) !== normalize(text)) text = addAfterLift(normalize(text));
    if (text != null && removeAfterLift(normalize(text)) !== normalize(text)) text = removeAfterLift(normalize(text));
    if (text != null && actualLift(normalize(text)) !== normalize(text)) text = actualLift(normalize(text));
    if (text != null && makeSetValue(normalize(text)) !== normalize(text)) text = makeSetValue(normalize(text));
    if (text != null && setCountAfterLift(normalize(text)) !== normalize(text)) text = setCountAfterLift(normalize(text));
    if (text != null && weightAndReps(normalize(text)) !== normalize(text)) text = weightAndReps(normalize(text));
    if (text != null && didAfterLift(normalize(text)) !== normalize(text)) text = didAfterLift(normalize(text));
    if (text != null && SWAP_WORDS.test(normalize(text))) return parseHistoryCorrectionWords(text);
    // "The middle set of bench yesterday was 6 reps": the planner finds the middle once it sees how many sets there are.
    const middle = text != null && !/ and /.test(normalize(text)) && /\b(?:the |my )?middle set\b/.test(normalize(text));
    if (middle) {
      const r = parseHistoryCorrection(normalize(text).replace(/\b(?:the |my )?middle set\b/, "set 2"));
      return r && r.set === 2 ? {...r, set:"middle"} : null;
    }
    if (text != null && runAfterLift(normalize(text)) !== normalize(text)) text = runAfterLift(normalize(text));
    if (text != null && pairAfterLift(normalize(text)) !== normalize(text)) text = pairAfterLift(normalize(text));
    const two = / and /.test(String(text || "")) ? twoSetChanges(normalize(text)) : null;
    if (two) return two;
    // "Delete the last two sets of bench yesterday" removes sets, so it is read whole below, not as a run of sets to correct.
    const picked = /^(?:please |can you |could you )?(?:delete|remove|drop|erase|get rid of|take (?:off|out)) /.test(normalize(text)) ? null : pickedSets(normalize(text));
    if (picked) {
      // "The last two sets of bench yesterday were 6 and 5" (or "215 and 225"): one value for each picked set, in order.
      const listed = repsList(picked.text), heavy = !listed && weightsList(picked.text), src = listed || heavy, lift = src && repsListLift(src.lead);
      if (lift && (lift.exercise || picked.name)) return {...lift, ...(!lift.exercise ? {exercise:picked.name} : {}), pick:picked.pick,
        pickValues:listed ? listed.reps.map(reps => ({weight:listed.weight ?? null, reps})) : heavy.weights.map(weight => ({weight, reps:null})), ...(src.unit ? {unit:src.unit} : {})};
      let r = parseHistoryCorrectionWords(picked.text);
      // A bare number over 30 for a run of sets is a weight, as it is for one named set.
      const bare = /\b(?:was|were|is|should(?:'ve| have)? be(?:en)?) (\d+(?:\.\d+)?)$/.exec(picked.text);
      if (bare && Number(bare[1]) > 30 && !(Number.isFinite(r?.weight) || Number.isInteger(r?.reps))) {
        const b = parseHistoryCorrectionWords(picked.text + " lb");
        r = b && b.weight === Number(bare[1]) ? {...b, unit:null} : r;
      }
      // "The last two sets of bench yesterday were RPE 9": effort for a run of sets, read as it is for one set.
      if ((!r || !(Number.isFinite(r.weight) || Number.isInteger(r.reps))) && /\brpe\b/.test(picked.text) && !/ and /.test(picked.text)) {
        const e = parseHistoryCorrectionWords(`set 1 of ${picked.text.replace(/\bwere\b/, "was")}`);
        if (e && e.set === 1 && Number.isFinite(e.rpe) && Object.keys(e).every(k => ["daysAgo", "weekday", "last", "set", "exercise", "rpe"].includes(k)))
          r = (({set, ...rest}) => rest)(e);
      }
      if (!r || r.set != null || r.add || r.setList || r.allSets || !(Number.isFinite(r.weight) || Number.isInteger(r.reps) || Number.isFinite(r.rpe))) return null;
      const out = {...r, ...(!r.exercise && picked.name ? {exercise:picked.name} : {}), pick:picked.pick};
      return out.exercise ? out : null;
    }
    {
      const listed = repsList(normalize(text));
      // "Set 3 of bench yesterday was 6 and 9": one set can't show two rep counts, so Coach asks which.
      if (listed && listed.reps.length === 2 && /\bset\b/.test(listed.lead) && !/\bsets\b|\band\b/.test(listed.lead)) {
        const one = parseHistoryCorrectionWords(`${listed.lead} was ${listed.reps[0]} reps`);
        if (one && Number.isInteger(one.set) && one.reps === listed.reps[0]) return {...one, reps:undefined, twoReps:listed.reps};
      }
    }
    let r = parseHistoryCorrectionWords(text); const t = normalize(text);
    // "Bench yesterday set 3 was 6 reps and row set 2 was 9 reps": one exercise is corrected at a time,
    // so the planner says the other one waits instead of quietly leaving it out.
    const andAt = r && r.exercise ? t.lastIndexOf(" and ") : -1;
    if (andAt > 0) {
      const day = /\b(?:yesterday|today|earlier today|this morning|\d+ days? ago|(?:on |last )?(?:sun|mon|tues|wednes|thurs|fri|satur)day)\b/.exec(t);
      const rest = t.slice(andAt + 5).replace(/^(?:the |my |on |for )/, "");
      const other = day && rest.includes(day[0]) && /^[a-z]/.test(rest) ? parseHistoryCorrectionWords(rest)
        : day && /^[a-z]/.test(rest) && !/^(?:set|sets|the|my|last|first|second|third|fourth|fifth|final|all|every|each|both|rpe|reps?|weight)\b/.test(rest)
        ? parseHistoryCorrectionWords(rest.replace(/^([a-z][a-z'-]*(?: [a-z][a-z'-]*){0,3}?) (?=set\b|(?:the |my )?(?:first|second|third|fourth|fifth|last|final) set\b|was\b|were\b|should\b|to\b)/, `$1 ${day[0]} `)) : null;
      const first = other && other.exercise && other.exercise !== r.exercise && !r.exercise.includes(other.exercise) ? parseHistoryCorrectionWords(t.slice(0, andAt)) : null;
      if (first && first.exercise === r.exercise) r = {...first, otherExercise:other.exercise};
    }
    // "I benched 215 for 6 yesterday, not 205 for 7": the old numbers name the set.
    const notPair = r && r.exercise && r.set == null && !r.allSets && !r.setList && !r.perSet && !r.fromSet && !r.add
      ? /\bnot (\d+(?:\.\d+)?)(?: ?(lb|lbs|pounds|kg|kgs|kilos))? ?(?:x|×|for) ?(\d{1,2})\b/.exec(t) : null;
    if (notPair && (Number.isFinite(r.weight) || Number.isInteger(r.reps))) {
      const {was, ...rest} = r;
      r = {...rest, fromSet:{weight:Number(notPair[1]), reps:Number(notPair[3]), unit:!notPair[2] ? null : /^(?:lb|lbs|pounds)$/.test(notPair[2]) ? "lb" : "kg"}};
    }
    const counts = onBar(t) ? [...t.matchAll(PLATE_WORDS)].map(m => PLATES[m[1]] ?? Number(m[1])) : [];
    if (r && counts.length === 1 && r.unit === "lb" && r.weight === 45 + 90 * counts[0]) r.plates = counts[0];
    if (r?.add && counts.length === 1 && r.add.unit === "lb" && r.add.weight === 45 + 90 * counts[0]) r.add.plates = counts[0];
    return r;
  }
  // "Bench yesterday last set 6 reps", "yesterday's bench, set 3: 6 reps", "yesterday bench set 3 was 6 reps":
  // a named set with no verb, or the day before the lift, reads as "bench yesterday, set 3 was 6 reps".
  function setWithoutVerb(t) {
    const SETREF = String.raw`(?:(?:the )?set (?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)|(?:the |my )?(?:first|second|third|fourth|fifth|last|final|1st|2nd|3rd|4th|5th) set)`;
    const DAY = String.raw`(?:yesterday|today|earlier today|this morning|\d+ days? ago|(?:on |last )?(?:sun|mon|tues|wednes|thurs|fri|satur)day)`;
    const lead = new RegExp(String.raw`^(${DAY}) (?:my |the )?([a-z][a-z'-]*(?: [a-z][a-z'-]*){0,3}?) (${SETREF}) `).exec(t);
    if (lead && !/\b(?:i|the|my|workout|session|set|sets|of|for|on|in|was|were)\b/.test(lead[2])) t = `${lead[2]} ${lead[1]} ${lead[3]} ` + t.slice(lead[0].length);
    // "Bench set 3 yesterday …" and "set 3 bench yesterday …": put the set after the lift and day, the way the rest reads it.
    const FIX = String.raw`(?:(?:please |can you |could you )?(?:change|fix|correct|update|edit) )?`;
    const LIFTW = String.raw`[a-z][a-z'-]*(?: [a-z][a-z'-]*){0,3}?`;
    const liftOk = name => !/\b(?:i|it|that|this|the|my|workout|session|set|sets|of|for|on|in|from|was|were|is|did|got|had|have|be|been|should|felt|feel|took|lasted|reps?)\b/.test(name);
    const after = new RegExp(String.raw`^(${FIX})(?:my |the )?(${LIFTW}) (${SETREF}) ((?:on |from )?${DAY})(?= |$)`).exec(t);
    if (after && liftOk(after[2])) t = `${after[1]}${after[2]} ${after[4]} ${after[3]}` + t.slice(after[0].length);
    const before = new RegExp(String.raw`^(${FIX})(${SETREF}) (?:my |the )?(${LIFTW}) ((?:on |from )?${DAY})(?= |$)`).exec(t);
    if (before && liftOk(before[3])) t = `${before[1]}${before[2]} of ${before[3]} ${before[4]}` + t.slice(before[0].length);
    const VAL = String.raw`\d+(?:\.\d+)? ?(?:reps?|lbs?|pounds?|kgs?|kilos?)`;
    const bare = new RegExp(String.raw`^(.*\b${SETREF}\b(?: of [a-z][a-z' -]*?)?(?: ${DAY})?) (?:: )?(${VAL}(?:,? (?:at|@|with|x|for) ${VAL})?(?:,? not \d+(?:\.\d+)?(?: ?(?:reps?|lbs?|pounds?|kgs?|kilos?))?)?)$`).exec(t);
    const VERBW = String.raw`\b(?:was|were|is|are|should|to|did|do|had|got|change|changed|fix|correct|update|edit|make|log|logged|add|remove|delete|swap|move|felt|took|note|notes)\b`;
    if (bare && !new RegExp(VERBW).test(bare[1]))
      t = `${bare[1]} was ${bare[2]}`;
    // "Fix bench yesterday third set 6 reps": a fix word in front, so the value is what it becomes.
    else if (bare) { const fix = new RegExp(String.raw`^${FIX}`).exec(bare[1]); if (fix[0] && !new RegExp(VERBW).test(bare[1].slice(fix[0].length))) t = `${bare[1]} to ${bare[2]}`; }
    return t;
  }
  // "My run yesterday was 25:30", "3 miles in 1:05:00": a stopwatch time, read as minutes (mm:ss, or h:mm:ss).
  // A clock time to move something to ("move my run to 6:30") stays as it is.
  function clockTimes(t) {
    if (/\b(?:move|moved|reschedule|rescheduled|start|started|began)\b/.test(t)) return t;
    return t.replace(/\b((?:was|were|is|took|lasted|to|in|be|been|for|about|around|only|just|actually|really|ran|jogged|walked|biked|cycled|swam|hiked|rowed) )(\d{1,2}):([0-5]\d)(?::([0-5]\d))?(?: ?(?:minutes?|mins?))?(?![\d:])(?! ?(?:am|pm|a m|p m|o'?clock)\b)/g,
      (m, lead, a, b, c) => `${lead}${+(c != null ? Number(a) * 60 + Number(b) + Number(c) / 60 : Number(a) + Number(b) / 60).toFixed(2)} minutes`);
  }
  function parseHistoryCorrectionWords(text) {
    // "Bench yesterday: the last set was 7 reps" reads like "bench yesterday, the last set …"; notes keep their colon.
    const t = setWithoutVerb(weightTalk(clockTimes(normalize(text))).replace(/^((?:(?:on|for) )?(?:(?:my|the) )?(?!.*\b(?:note|notes|feedback)\b)[a-z][a-z' -]*? (?:yesterday|today|earlier today|this morning|\d+ days? ago|(?:on |last )?(?:sun|mon|tues|wednes|thurs|fri|satur)day)) : /, "$1 "));
    if (scopeOf(t) !== "history") return null;
    // "Change the 205x7 on bench yesterday to 205x6", "the 205 for 7 set on bench yesterday should be 205 for 6":
    // the set is named by what was logged, so the planner finds the one set with those numbers.
    const PAIR = String.raw`(\d+(?:\.\d+)?)(?: ?(lb|lbs|pounds|kg|kgs|kilos))? ?(?:x|×|for) ?(\d+)(?: reps?)?`;
    const DAYW = String.raw`(?:on |from )?(?:yesterday|today|earlier today|this morning|\d+ days? ago|(?:last )?(?:sun|mon|tues|wednes|thurs|fri|satur)day)`;
    const named = new RegExp(String.raw`^(?:(?:please |can you |could you )?(?:change|fix|correct|update|edit) )?(?:the |my |that )?${PAIR}(?: set)? (?:on|of|for|in|at) (?:my |the )?([a-z][a-z'-]*(?: [a-z][a-z'-]*){0,3}?) (${DAYW}) (?:to|should be|should have been|was(?: really| actually)?|was supposed to be|is really) (?:a |an )?${PAIR}$`).exec(t);
    if (named && !/\b(?:i|it|that|this|the|my|set|sets|workout|session)\b/.test(named[4])) {
      const unitOf = u => !u ? null : /^(?:lb|lbs|pounds)$/.test(u) ? "lb" : "kg";
      const r = parseHistoryCorrection(`${named[4]} ${named[5]} was ${named[6]}${named[7] ? " " + named[7] : ""} for ${named[8]}`);
      if (r && r.exercise && Number.isFinite(r.weight) && Number.isInteger(r.reps) && r.set == null)
        return {...r, fromSet:{weight:Number(named[1]), reps:Number(named[3]), unit:unitOf(named[2])}};
    }
    // "The 7 on bench yesterday should be a 6", "the set of 7 on bench yesterday was really 6": the set is named by its reps alone.
    const REPS1 = String.raw`(?:set of (\d{1,2})(?: reps?)?|(\d{1,2})(?: ?-? ?reps?)?(?: set)?)`;
    const byRepsAfter = new RegExp(String.raw`^(?:(?:please |can you |could you )?(?:change|fix|correct|update|edit) )?(?:the |my |that )${REPS1} (?:on|of|for|in|at) (?:my |the )?([a-z][a-z'-]*(?: [a-z][a-z'-]*){0,3}?) (${DAYW}) (?:to|should be|should have been|was(?: really| actually)?|was supposed to be|is really) (?:a |an )?(\d{1,2})(?: reps?)?$`).exec(t);
    // "Bench yesterday, the 7 should be a 6": the lift and day come first.
    const liftFirst = new RegExp(String.raw`^(?:(?:please |can you |could you )?(?:change|fix|correct|update|edit) )?(?:my |the |on |for )?([a-z][a-z'-]*(?: [a-z][a-z'-]*){0,3}?) (${DAYW}) (?:the |my |that )${REPS1} (?:to|should be|should have been|was(?: really| actually)?|was supposed to be|is really) (?:a |an )?(\d{1,2})(?: reps?)?$`).exec(t);
    const byReps = byRepsAfter || (liftFirst && [liftFirst[0], liftFirst[3], liftFirst[4], liftFirst[1], liftFirst[2], liftFirst[5]]);
    if (byReps && !/\b(?:i|it|that|this|the|my|set|sets|workout|session)\b/.test(byReps[3])) {
      const from = Number(byReps[1] || byReps[2]), to = Number(byReps[5]);
      const r = from >= 1 && from <= 30 && to >= 1 && to <= 30 ? parseHistoryCorrection(`${byReps[3]} ${byReps[4]} was ${to} reps`) : null;
      if (r && r.exercise && Number.isInteger(r.reps) && !Number.isFinite(r.weight) && r.set == null)
        return {...r, fromSet:{weight:null, reps:from, unit:null}};
    }
    const allSets = withoutAllSets(t);
    if (allSets) {
      let r = parseHistoryCorrection(allSets.text);
      // "All 3 sets of bench yesterday were 185": a bare number may be the weight or the reps, so the planner decides from the log.
      const bare = !r || !(Number.isFinite(r.weight) || Number.isInteger(r.reps)) ? /\b(?:was|were) (\d+(?:\.\d+)?)$/.exec(allSets.text) : null;
      if (bare) {
        const b = parseHistoryCorrection(allSets.text + " lb");
        r = b && b.weight === Number(bare[1]) && b.unit === "lb" && b.reps == null ? (({weight, unit, ...rest}) => ({...rest, bare:Number(bare[1])}))(b) : null;
      }
      // Keep the exercise the person named, even when the shorter wording parses without it.
      // "Every set of bench yesterday was RPE 9": the same effort for each set.
      if (!r && /\brpe\b/.test(allSets.text) && !/^(?:my|the) /.test(allSets.text)) { const e = parseHistoryCorrection("my " + allSets.text); if (e && e.rpe != null && e.exercise) r = e; }
      return r && r.set == null && (Number.isFinite(r.weight) || Number.isInteger(r.reps) || r.bare != null || r.rpe != null && !Number.isFinite(r.weight) && !Number.isInteger(r.reps)) && !r.add && !r.remove
        ? {...r, ...(!r.exercise && allSets.name ? {exercise:allSets.name} : {}), allSets:true} : null;
    }
    // Which day the words name: {daysAgo}, {weekday} or {last}.
    const dayIn = words => {
      const found = {};
      if (/\byesterday\b/.test(words)) found.daysAgo = 1;
      else if (/\b(?:earlier today|this morning)\b/.test(words)) found.daysAgo = 0;
      else { const ago = /\b(\d+|[a-z]+) days? ago\b/.exec(words); if (ago && num(ago[1]) >= 0) found.daysAgo = num(ago[1]); }
      const day = /\b(?:on|last) (sun|mon|tues|wednes|thurs|fri|satur)day\b/.exec(words);
      if (day && found.daysAgo == null) found.weekday = DAYS.findIndex(d => d.startsWith(day[1]));
      if (found.daysAgo == null && found.weekday == null) found.last = true;
      return found;
    };
    // Words that name the day, never part of an exercise name ("set 2 of bench yesterday").
    const WHEN = String.raw`(?:yesterday|today|earlier today|this morning|last (?:workout|session|time)|\d+ days? ago|(?:on |last )?(?:sun|mon|tues|wednes|thurs|fri|satur)day)`;
    // "Add a set of 8 at 135 to yesterday's bench", "I did one more set of bench yesterday, 8 reps at 135",
    // "I forgot to log a set of squats on Monday: 5 reps at 225": a finished set that was never logged.
    const added = historyAddition(t, WHEN);
    if (added) return {...dayIn(t), ...added};
    // "Swap sets 2 and 3 of bench yesterday", "sets 2 and 3 of bench yesterday are in the wrong order": the two sets trade places.
    const swapped = historySwap(t, WHEN);
    if (swapped) return {...dayIn(t), ...swapped};
    const unitFix = historyUnitFix(t, WHEN);
    if (unitFix) return {...dayIn(t), ...unitFix};
    // "Yesterday I only did 3 sets of squats", "I did 3 sets of bench yesterday, not 4": extra sets were logged.
    const CW = String.raw`(\d+|one|two|three|four|five|six|seven|eight|nine|ten)`;
    const fewer = new RegExp(String.raw`^(?:${WHEN},? )?i (only |just )?did (only |just )?${CW} sets? of (?:my |the |${WHEN}'s )?([a-z][a-z' -]*?)(?: (?:on |from )?${WHEN})?(?:,? not ${CW}(?: sets?)?)?(?: ${WHEN})?$`).exec(t);
    if (fewer && (fewer[1] || fewer[2] || fewer[5]) && !/\b(?:reps?|sets?|warm ?ups?)\b/.test(fewer[4])) {
      const keep = num(fewer[3]), was = fewer[5] ? num(fewer[5]) : null;
      if (Number.isInteger(keep) && (was == null || Number.isInteger(was))) return {...dayIn(t), exercise:fewer[4].trim(), keepSets:keep, ...(was != null ? {wasSets:was} : {})};
    }
    // "I stopped bench after 2 sets yesterday", "I only got through 2 sets of squats on Monday": the lift ended early, so the
    // sets after those were logged by mistake.
    {
      const LN = String.raw`(?:my |the |${WHEN}'s )?([a-z][a-z' -]*?)`;
      const early = new RegExp(String.raw`^(?:${WHEN},? )?i (?:only |just )?(?:got through|made it through|managed) (?:only |just )?${CW} sets? of ${LN}(?: (?:on |from )?${WHEN})?$`).exec(t)
        || new RegExp(String.raw`^(?:${WHEN},? )?i only (?:finished|completed) ${CW} sets? of ${LN}(?: (?:on |from )?${WHEN})?$`).exec(t)
        || (m => m && [m[0], m[2], m[1] && !/^(?:it|short|it short)$/.test(m[1]) ? m[1] : m[3]])(new RegExp(String.raw`^(?:${WHEN},? )?i (?:stopped|quit|ended|cut|called)(?: ${LN})?(?: (?:it|short|it short))?(?: (?:on |from )?${WHEN})? (?:after|at) ${CW} sets?(?: of ${LN})?(?: (?:on |from )?${WHEN})?$`).exec(t));
      const name = early?.[2]?.trim();
      if (early && name && (early[0].match(/ of |stopped [a-z]|quit [a-z]|ended [a-z]|cut [a-z]|called [a-z]/)) && !/^(?:it|short|it short|that|this|my|the)$/.test(name)
        && !/\b(?:reps?|sets?|warm ?ups?|workout|session|gym|run|cardio)\b/.test(name)) {
        const keep = num(early[1]);
        if (Number.isInteger(keep) && keep >= 1) return {...dayIn(t), exercise:name, keepSets:keep};
      }
    }
    // "Delete the last two sets of bench yesterday": the extra sets at the end were logged by mistake.
    const dropped = new RegExp(String.raw`^(?:please |can you |could you )?(?:delete|remove|drop|erase|get rid of|take (?:off|out)) (?:the |my )?(last|final|first) ${CW} sets? (?:of|from|for|on|in) (?:my |the |${WHEN}'s )?([a-z][a-z' -]*?)(?: (?:from |on )?${WHEN})?$`).exec(t);
    // "Delete the first two sets of bench yesterday" removes sets from the start instead.
    if (dropped && !/\b(?:reps?|sets?|warm ?ups?|workout|session)\b/.test(dropped[3])) {
      const k = num(dropped[2]);
      if (Number.isInteger(k) && k >= 1) return {...dayIn(t), exercise:dropped[3].trim(), [dropped[1] === "first" ? "dropFirst" : "dropLast"]:k};
    }
    // "Delete yesterday's workout": the whole workout is removed in History, where it can be seen first.
    if (new RegExp(String.raw`^(?:please |can you |could you )?(?:delete|remove|erase|clear|get rid of) (?:my |the |that )?(?:whole |entire )?(?:${WHEN}'s )?(?:whole |entire )?(?:workout|session)(?: (?:from |on )?${WHEN})?$`).test(t))
      return {...dayIn(t), deleteWorkout:true};
    // "Rename yesterday's workout to Push day", "call Monday's workout leg day": only the workout's name changes.
    const rename = new RegExp(String.raw`^(?:please |can you |could you )?(?:rename|call|name|retitle|change the name of|change the title of) (?:my |the |that )?(?:${WHEN}'s )?(?:last |previous )?(?:workout|session)(?: (?:from |on )?${WHEN})?(?: to| as)? "?([^"]+?)"?$`).exec(t)
      || new RegExp(String.raw`^(?:please |can you |could you )?(?:change|set|make) (?:my |the |that )?(?:${WHEN}'s )?(?:last |previous )?(?:workout|session)(?: (?:from |on )?${WHEN})?(?:'s)? (?:name|title) (?:to|as) "?([^"]+?)"?$`).exec(t);
    if (rename) {
      const name = rename[1].trim();
      if (name && name.length <= 60 && /^[a-z0-9][a-z0-9 '&+./-]*$/.test(name) && !new RegExp(String.raw`^(?:${WHEN}|tomorrow|it|that|something else)$`).test(name)) {
        const raw = String(text || "").normalize("NFKC").replace(/[‘’]/g, "'").replace(/["“”]/g, "").replace(/[?!.]+\s*$/, "").trim();
        const at = raw.toLowerCase().lastIndexOf(name);
        const shown = at >= 0 && at + name.length === raw.length ? raw.slice(at) : name;
        const words = t.slice(0, rename.index + rename[0].lastIndexOf(rename[1]));
        // "Call Monday's workout leg day": a bare weekday names the workout here.
        const bare = /\b(sun|mon|tues|wednes|thurs|fri|satur)day's\b/.exec(words), from = dayIn(words);
        return {...(from.last && bare ? {weekday:DAYS.findIndex(d => d.startsWith(bare[1]))} : from), renameTo:/[A-Z]/.test(shown) ? shown : shown[0].toUpperCase() + shown.slice(1)};
      }
    }
    // "I started yesterday's workout at 6:30 am", "change yesterday's workout start time to 18:15": the start time only.
    const CLOCK = String.raw`(\d{1,2})(?::([0-5]\d))? ?(a\.? ?m\.?|p\.? ?m\.?|in the morning|in the afternoon|in the evening|at night)?`;
    const W = String.raw`(?:my |the |that )?(?:${WHEN}'s )?(?:last |previous )?(?:workout|session)(?: ${WHEN})?`;
    const started = new RegExp(String.raw`^(?:${WHEN},? )?i (?:actually |really )?(?:started|began) ${W} at ${CLOCK}(?: ${WHEN})?$`).exec(t)
      || new RegExp(String.raw`^(?:${WHEN},? )?${W} (?:actually |really )?(?:started|began|was) (?:actually |really )?at ${CLOCK}(?: ${WHEN})?$`).exec(t)
      || new RegExp(String.raw`^(?:please |can you |could you )?(?:change|set|fix|correct|update|move) (?:the )?start(?:ing)? time (?:of|for|on) ${W} to ${CLOCK}$`).exec(t)
      || new RegExp(String.raw`^(?:please |can you |could you )?(?:change|set|fix|correct|update|move) ${W}(?:'s)? start(?:ing)? time to ${CLOCK}$`).exec(t);
    if (started) {
      const [, h, m, half] = started, hour = Number(h), minute = m ? Number(m) : 0;
      const pm = half && /^(?:p|in the (?:afternoon|evening)|at night)/.test(half);
      if (half ? hour >= 1 && hour <= 12 : hour <= 23) {
        const startAt = half ? {hour:hour % 12 + (pm ? 12 : 0), minute} : hour >= 13 || hour === 0 || m && /^0/.test(h) ? {hour, minute} : {ask:true};
        return {...dayIn(t), startAt};
      }
    }
    // "Yesterday's workout was actually on Tuesday", "move my last workout to Monday": the whole workout's date.
    const TARGET = String.raw`(yesterday|today|earlier today|this morning|(\d+|[a-z]+) days? ago|(?:on )?(?:last )?(sun|mon|tues|wednes|thurs|fri|satur)day)`;
    const move = new RegExp(String.raw`^(?:please |can you |could you )?(?:move|change|shift|put|fix|correct|update)(?: the (?:date|day) (?:of|for|on))? (?:my |the |that )?(?:${WHEN}'s )?(?:last |previous )?(?:workout|session)(?: (?:from )?${WHEN})?(?:'s (?:date|day))? to (?:the )?${TARGET}()$`).exec(t)
      || new RegExp(String.raw`\b(?:workout|session)(?: ${WHEN})? (?:was|happened)(?: actually| really)?(?: on)? ${TARGET}(?:,? not (${WHEN}))?$`).exec(t);
    if (move) {
      const [whole, target, ago, weekday, not] = move;
      const moveTo = weekday && !/\b(?:today|yesterday|ago|morning)\b/.test(target) ? {weekday:DAYS.findIndex(d => d.startsWith(weekday))}
        : /\byesterday\b/.test(target) ? {daysAgo:1} : /\b(?:today|morning)\b/.test(target) ? {daysAgo:0} : {daysAgo:num(ago)};
      if (moveTo.weekday >= 0 || Number.isInteger(moveTo.daysAgo) && moveTo.daysAgo >= 0) {
        const words = not || t.slice(0, move.index + whole.lastIndexOf(target));
        // "Move Monday's workout to yesterday", "move my workout from Monday to yesterday": a bare weekday names the source here.
        const bare = /\b(sun|mon|tues|wednes|thurs|fri|satur)day(?:'s)?\b/.exec(words), from = dayIn(words);
        return {...(from.last && bare ? {weekday:DAYS.findIndex(d => d.startsWith(bare[1]))} : from), moveTo};
      }
    }
    // "Yesterday's bench was with dumbbells", "I used the smith machine for squats on Monday": the same lift, other equipment.
    const EQ = String.raw`(?:a |an |the )?(dumbbells?|dbs?|barbell|cables?|cable machine|smith(?: machine)?|machines?|kettlebells?|ez ?bar)`;
    const NOT = String.raw`(?:,? not (?:with |on |using )?(?:a |an |the )?(?:dumbbells?|barbell|cables?|smith(?: machine)?|machines?|kettlebells?|ez ?bar))?`;
    const LIFT = String.raw`([a-z][a-z' -]*?)`;
    const gear = (m => m && [m[1], m[2]])(new RegExp(String.raw`^(?:${WHEN},? )?(?:my |the )?(?:${WHEN}'s )?${LIFT}(?: (?:from |on )?${WHEN})? (?:was|were) (?:actually |really |all |done )*(?:with|on|using) ${EQ}(?: ${WHEN})?${NOT}$`).exec(t))
      || (m => m && [m[1], m[2]])(new RegExp(String.raw`^(?:${WHEN},? )?i (?:actually |really )?(?:did|used to do|was doing) (?:my |the )?${LIFT} (?:with|on|using) ${EQ}(?: ${WHEN})?${NOT}(?: ${WHEN})?$`).exec(t))
      || (m => m && [m[2], m[1]])(new RegExp(String.raw`^(?:${WHEN},? )?i (?:actually |really )?used ${EQ} (?:for|on) (?:my |the )?(?:${WHEN}'s )?${LIFT}(?: (?:on |from )?${WHEN})?${NOT}$`).exec(t));
    if (gear) {
      const name = gear[0].replace(/^(?:my|the) /, "").replace(new RegExp(String.raw` ${WHEN}$`), "").trim(), word = gear[1];
      const equipment = /^(?:dumbbells?|dbs?)$/.test(word) ? "db" : word === "barbell" ? "bb" : /^cable/.test(word) ? "cb" : /^smith/.test(word) ? "sm"
        : /^machine/.test(word) ? "mc" : /^kettlebell/.test(word) ? "kb" : "ez";
      if (name && !new RegExp(String.raw`\b(?:workout|session|it|that|this|set|sets|reps?|weight|lb|kg|${WHEN})\b`).test(name))
        return {...dayIn(t), replaceFrom:name, equipment};
    }
    // "Yesterday I did hammer curls, not barbell curls", "change yesterday's bench to incline bench press",
    // "the curls I logged yesterday were hammer curls": the wrong exercise was logged.
    const NAME = String.raw`([a-z][a-z' -]*?)`, A = String.raw`(?:the |a |an |my )?`;
    const swap = (m => m && [m[1], m[2]])(new RegExp(String.raw`^(?:please |can you |could you )?(?:replace|swap|switch|change) ${A}${NAME} (?:with|for|to) ${A}${NAME} (?:in|on|from) (?:my |the )?(?:${WHEN}(?:'s)?(?: workout| session)?|(?:last|previous) (?:workout|session))$`).exec(t))
      || (m => m && [m[1], m[2]])(new RegExp(String.raw`^(?:${WHEN},? )?i (?:actually |really )?(?:did|used|was doing) ${A}${NAME},? (?:not|instead of) ${A}${NAME}(?: ${WHEN})?$`).exec(t))?.reverse()
      // "It was squats not deadlifts yesterday": never a word about how it went.
      || (m => m && !FELT.test(m[1]) && !FELT.test(m[2]) ? [m[1], m[2]] : null)(new RegExp(String.raw`^(?:${WHEN},? )?it (?:was|were) (?:actually |really )?${A}${NAME},? not ${A}${NAME}(?: ${WHEN})?$`).exec(t))?.reverse()
      || (m => m && [m[1], m[2]])(new RegExp(String.raw`^(?:please |can you |could you )?(?:change|swap|replace|switch) (?:my |the )?(?:${WHEN}'s )?${NAME}(?: (?:from|in|on) (?:my |the )?(?:${WHEN}(?:'s)?(?: workout| session)?|(?:last|previous) (?:workout|session)))?(?: ${WHEN})? (?:to|with|for) ${A}${NAME}$`).exec(t))
      || (m => m && [m[1], m[2]])(new RegExp(String.raw`^${A}${NAME} i (?:logged|did|recorded)(?: ${WHEN})? (?:was|were) (?:actually |really )?${A}${NAME}$`).exec(t))
      // "Bench yesterday should have been incline bench", "yesterday's squats should have been front squats": never a word about how it
      // went; "was actually incline bench" is put this way by `actualLift` before "actually" is dropped.
      || (m => m && !FELT.test(m[2]) && [m[1], MOD.test(m[2]) ? `${m[2]} ${m[1].replace(/^(?:my|the) /, "").replace(new RegExp(String.raw` ${WHEN}$`), "").trim()}` : m[2]])(
        new RegExp(String.raw`^(?:${WHEN},? )?(?:my |the )?(?:${WHEN}'s )?${NAME}(?: (?:from |on )?${WHEN})?,? should (?:have been|be) ${A}${NAME}$`).exec(t));
    if (swap) {
      const tidy = name => name.replace(/^(?:my|the) /, "").replace(new RegExp(String.raw` ${WHEN}$`), "").trim();
      const [from, to] = swap.map(tidy);
      const notAName = new RegExp(String.raw`\b(?:workout|session|it|that|this|date|day|time|set|sets|reps?|weight|lb|kg|${WHEN})\b`);
      if (from && to && from !== to && !notAName.test(from) && !notAName.test(to))
        return {...dayIn(t), replaceFrom:from, replaceWith:to};
    }
    // "My bench sets yesterday were 205x8 215x6 225x4", "yesterday I did bench at 205 for 8, 8 and 7",
    // "bench yesterday was 3 sets of 8 at 205": every set of one lift, given in full.
    const listed = historySetList(t, WHEN);
    if (listed) return {...dayIn(t), ...listed};
    const out = dayIn(t);
    const ORDS = "first|second|third|fourth|fifth|sixth|1st|2nd|3rd|4th|5th|6th|last|final";
    const SETN = String.raw`\d+|one|two|three|four|five|six`;
    const stop = String.raw`(?:,| i | it | was | were | should| to | from | took | lasted | ${WHEN}\b|$)`;
    // "Change bench yesterday set 2 to 6 reps": a fix word in front isn't part of the lift's name.
    const FIXV = String.raw`(?:(?:please |can you |could you )?(?:change|fix|correct|update|edit) )?`;
    const setWord = new RegExp(String.raw`\b(${ORDS}) set (?:of|on|for) (?:my |the |${WHEN}'s )?([a-z][a-z' -]*?)${stop}`).exec(t)
      || new RegExp(String.raw`\b(${ORDS}) ([a-z][a-z' -]*?) set\b`).exec(t)
      || new RegExp(String.raw`\bset (${SETN}) (?:of|on|for) (?:my |the |${WHEN}'s )?([a-z][a-z' -]*?)${stop}`).exec(t)
      || (x => x && [x[0], x[2], x[1]])(new RegExp(String.raw`\b(?:${WHEN}'s |my |the )([a-z][a-z' -]*?) set (${SETN})\b`).exec(t))
      // "Bench yesterday set 2 should be 210", "my squat on monday, set three was 230"
      || (x => x && [x[0], x[2], x[1]])(new RegExp(String.raw`^${FIXV}(?:on |for )?(?:(?:my|the) )?(?!(?:i|it|that|this) )([a-z][a-z' -]*?) (?:on |from )?${WHEN},? (?:on )?(?:the )?set (${SETN})\b`).exec(t))
      || (x => x && [x[0], x[2], x[1]])(new RegExp(String.raw`^${FIXV}(?:on |for )?(?:(?:my|the) )?(?!(?:i|it|that|this) )([a-z][a-z' -]*?) (?:on |from )?${WHEN},? (?:on )?(?:the |my )?(${ORDS}) set\b`).exec(t));
    const clean = name => name.replace(/^(?:my|the) /, "").replace(new RegExp(String.raw` ${WHEN}$`), "").trim();
    if (setWord) { out.set = ORD[setWord[1]] ?? num(setWord[1]); out.exercise = clean(setWord[2]); }
    else {
      const on = new RegExp(String.raw`\b(?:on|for) (?!(?:(?:the|my) )?(?:${ORDS}) set\b)(?:my |the |${WHEN}'s )?(?!${WHEN}\b)([a-z][a-z' -]*?)${stop}`).exec(t)
        // "Yesterday's bench was 215", "change Monday's squats to 225"
        || new RegExp(String.raw`\b${WHEN}'s (?:workout )?([a-z][a-z' -]*?)(?: set (?=\d)|${stop})`).exec(t)
        || new RegExp(String.raw`\b(?:change|fix|correct|update|edit) (?:my |the )?([a-z][a-z' -]*?) (?:from ${WHEN}|${WHEN}) `).exec(t)
        // "My squat yesterday was 225 for 5", "my bench on Monday was 215, not 205"
        || new RegExp(String.raw`^(?:${WHEN},? )?(?:my|the) ([a-z][a-z' -]*?) (?:(?:on |from )?${WHEN} )?(?:was|were|felt|should|took|lasted)\b`).exec(t)
        // "Bench yesterday should be 205 for 8", "squat yesterday 225x5"
        || new RegExp(String.raw`^(?!(?:i|my|the|it|that|this) )([a-z][a-z' -]*?) (?:on |from )?${WHEN} (?:was |were |is |should (?:have )?be(?:en)? )?(?=\d)`).exec(t)
        // "Bench yesterday was RPE 9", "yesterday bench was RPE 9": how hard the lift felt, said with no "my".
        || new RegExp(String.raw`^(?:${WHEN},? )?(?!(?:i|my|the|it|that|this|everything|all|${WHEN})\b)([a-z][a-z' -]*?) (?:(?:on |from )?${WHEN} )?(?:was|were|felt like) (?=rpe (?:10|[1-9](?:\.5)?)$)`).exec(t);
      if (on && !/^(?:it|that|this|workout|session|set|sets|last (?:workout|session|time))$/.test(clean(on[1])) && !/\b(?:sets?|warm[ -]?ups?)\b/.test(clean(on[1]))) out.exercise = clean(on[1]).replace(/ (?:average |avg )?(?:heart rate|hr|bpm|distance|pace|speed|time|weight|reps?|load)$/, "");
    }
    // "Yesterday I benched 215 for 7 on the last set": the set is named after the numbers.
    if (!setWord) { const trailing = new RegExp(String.raw`\b(?:on|for|in) (?:the|my) (${ORDS}) set$`).exec(t); if (trailing) out.set = ORD[trailing[1]]; }
    // "On bench yesterday the second set was 210": the set is named before what it was.
    if (!setWord && !out.set) { const named = new RegExp(String.raw`\b(?:the|my) (${ORDS}) set (?:${WHEN} )?(?=was |were |is |should )`).exec(t); if (named) out.set = ORD[named[1]]; }
    // "I benched 215", "I squatted 225 for 5 yesterday": the verb names the lift.
    const VERBS = {benched:"bench", squatted:"squat", deadlifted:"deadlift", curled:"curl", rowed:"row", "overhead pressed":"overhead press"};
    const verb = /\bi (benched|squatted|deadlifted|curled|rowed|overhead pressed)\b/.exec(t);
    if (verb && !out.exercise) out.exercise = VERBS[verb[1]];
    const lift = /\b(\d+(?:\.\d+)?) ?(lb|kg)? (?:for|x) (\d+|[a-z]+)(?: reps?)?\b/.exec(t) || /\b(\d+|[a-z]+) reps? (?:at|with) (\d+(?:\.\d+)?) ?(lb|kg)?\b/.exec(t)
      // "225x5": written together, read as weight × reps only when the first number can't be a set count.
      || (m => m && (m[2] || Number(m[1]) > 12) && !/\b(?:note|notes|feedback)\b/.test(t) ? m : null)(/\b(\d+(?:\.\d+)?)(lb|kg)?[x×](\d+)\b(?! ?(?:at|with|@)\b)/.exec(t));
    if (lift) {
      if (/reps? (?:at|with)/.test(lift[0])) { out.reps = num(lift[1]); out.weight = Number(lift[2]); out.unit = lift[3] || null; }
      else { out.weight = Number(lift[1]); out.unit = lift[2] || null; out.reps = num(lift[3]); }
    } else {
      const w = /\b(?:did|was|were|lifted|used) (\d+(?:\.\d+)?) ?(lb|kg)\b/.exec(t)
        // A bare number is a weight only when the sentence says so: "was 215 not 205", "change … to 215", "did 210 on bench".
        || /\b(?:was|were) (\d+(?:\.\d+)?) ?(lb|kg)? not \d/.exec(t)
        || /\b(?:change|fix|correct|update|edit) .+? (?:from \d+(?:\.\d+)? ?(?:lb|kg)? )?to (\d+(?:\.\d+)?) ?(lb|kg)?$/.exec(t)
        || /\b(?:did|lifted|used) (\d+(?:\.\d+)?) ?(lb|kg)?(?: not \d+(?:\.\d+)? ?(?:lb|kg)?)? (?:on|for) (?!\d)/.exec(t)
        || (verb ? new RegExp(String.raw`\bi ${verb[1]} (\d+(?:\.\d+)?) ?(lb|kg)?\b`).exec(t) : null);
      if (w && Number(w[1]) >= 1 && !/\breps?\b/.test(t.slice(w.index, w.index + w[0].length + 6))) {
        out.weight = Number(w[1]); out.unit = w[2] || null;
        // "Set 3 of bench was 6 not 7": a bare number after "was" or "to" may be the reps, so the planner checks the logged set.
        if (!w[2] && out.set && /^(?:was|were|did|change|fix|correct|update|edit)\b/.test(w[0])) out.bareWeight = true;
      }
      // With one set named, "set 2 should be 210" or "the second set was 225 lb" gives its weight;
      // a small bare number could be reps, so it stays unread.
      else if (out.set) {
        const said = /\b(?:was|were|is|should(?:'ve| have)? be(?:en)?) (\d+(?:\.\d+)?) ?(lb|kg)?\b(?! ?(?:reps?|x|times|for|not)\b)/.exec(t);
        if (said && (said[2] || Number(said[1]) > 30)) { out.weight = Number(said[1]); out.unit = said[2] || null; if (!said[2]) out.bareWeight = true; }
        // "My last bench set yesterday was only 6": a small bare number; the planner reads it against that set.
        else if (said && Number(said[1]) >= 1) { out.weight = Number(said[1]); out.unit = null; out.bareWeight = true; }
      }
      const r = /\b(?:did|got|was|were|is|to|should(?:'ve| have)? be(?:en)?) (\d+|[a-z]+) reps?\b/.exec(t); if (r) out.reps = num(r[1]);
      // "I got 6 on my last set of bench": with one set named, a small number someone got is its reps.
      else if (out.set && out.reps == null) { const got = /\bi got (\d{1,2})\b(?! ?(?:lb|kg|sets?|x)\b)/.exec(t); if (got && Number(got[1]) >= 1 && Number(got[1]) <= 30) out.reps = Number(got[1]); }
    }
    const was = /\bnot (\d+(?:\.\d+)?)\b/.exec(t); if (was) out.was = Number(was[1]);
    // "My last bench set yesterday was RPE 9": how hard a logged set felt, on the 1–10 effort scale.
    const effort = /\brpe(?: of| was| at| =| is)? (10|[1-9](?:\.5)?)\b/.exec(t) || /\b(10|[1-9](?:\.5)?) rpe\b/.exec(t);
    if (effort) out.rpe = Number(effort[1]);
    // "Yesterday's workout took 45 minutes", "my last session was an hour and 10 minutes, not 2 hours": the whole workout's length.
    const lengthWords = String.raw`(an hour and a half|half an hour|an hour(?: and (\d+) ?(?:minutes?|mins?))?|(\d+(?:\.\d+)?) ?(?:hours?|hrs?)(?: and)?(?: (\d+) ?(?:minutes?|mins?))?|(\d+(?:\.\d+)?) ?(?:minutes?|mins?))`;
    const length = new RegExp(String.raw`\b(?:workout|session|training|gym session)(?: time| length| duration)?(?: ${WHEN})? (?:was|took|lasted|went|ran)(?: for)?(?: about| around| only| just)? ${lengthWords}`).exec(t)
      || new RegExp(String.raw`\b(?:change|fix|correct|update|set|make) (?:my |the )?(?:${WHEN}'s )?(?:workout|session)(?: time| length| duration)?(?: ${WHEN})? to ${lengthWords}`).exec(t)
      || new RegExp(String.raw`\b(?:change|fix|correct|update|set|make) the (?:duration|length) of (?:my |the )?(?:${WHEN}'s )?(?:workout|session)(?: ${WHEN})? to ${lengthWords}`).exec(t);
    if (length) {
      const [, words, anHourPlus, hours, hourMinutes, minutes] = length;
      const total = words === "an hour and a half" ? 90 : words === "half an hour" ? 30 : /^an hour/.test(words) ? 60 + (Number(anHourPlus) || 0)
        : hours != null ? Math.round(Number(hours) * 60) + (Number(hourMinutes) || 0) : Number(minutes);
      if (Number.isFinite(total)) { out.durationMin = total; delete out.was; delete out.exercise; }
    }
    // "My run yesterday was 25 minutes", "change the treadmill yesterday to 25 minutes, not 20": one cardio exercise's time.
    // "I ran 25 minutes yesterday": the verb says it was cardio, so the planner picks that workout's cardio entry.
    else if (out.exercise && !/\b(?:rest|breaks?|pause)\b/.test(out.exercise) || !out.exercise && !out.set && /\bi (?:ran|jogged|walked|biked|cycled|swam|hiked)\b/.test(t)) {
      const time = new RegExp(String.raw`\b(?:was|were|is|took|lasted|to|should(?:'ve| have)? be(?:en)?|i (?:ran|jogged|walked|biked|cycled|swam|hiked))(?: for)?(?: about| around| only| just| actually| really)? ${lengthWords}(?! ?(?:pace|per|rest|break)\b)`).exec(t);
      if (time) {
        const [, words, anHourPlus, hours, hourMinutes, minutes] = time;
        const total = words === "an hour and a half" ? 90 : words === "half an hour" ? 30 : /^an hour/.test(words) ? 60 + (Number(anHourPlus) || 0)
          : hours != null ? Math.round(Number(hours) * 60) + (Number(hourMinutes) || 0) : Number(minutes);
        if (Number.isFinite(total)) { out.cardioMin = total; delete out.weight; delete out.unit; delete out.reps; }
      }
    }
    // "My run yesterday was 3 miles in 25 minutes", "a 5k in 28 minutes": the distance and the time together.
    const paced = (out.exercise || /\bi (?:ran|jogged|walked|biked|cycled|swam|hiked)\b/.test(t)) && !Number.isFinite(out.durationMin)
      ? new RegExp(String.raw`\b(\d+(?:\.\d+)?) ?(miles?|mi|km|kilometers?|k)\b in ${lengthWords}(?! ?(?:pace|per)\b)`).exec(t) : null;
    if (paced) {
      const [, , , words, anHourPlus, hours, hourMinutes, minutes] = paced;
      const total = words === "an hour and a half" ? 90 : words === "half an hour" ? 30 : /^an hour/.test(words) ? 60 + (Number(anHourPlus) || 0)
        : hours != null ? Math.round(Number(hours) * 60) + (Number(hourMinutes) || 0) : Number(minutes);
      if (Number.isFinite(total)) { out.cardioMin = total; delete out.weight; delete out.unit; delete out.reps; }
    }
    // "5k" is how a run's distance is usually said.
    const dist = paced || /\b(\d+(?:\.\d+)?) ?(miles?|mi|km|kilometers?|meters?|m|k)\b(?! ?(?:in|per|lb|kg|reps?|calories|cal|steps)\b)/.exec(t);
    if (dist && !/\breps?\b/.test(t) && !(dist[2] === "k" && !out.exercise && !/\bi (?:ran|jogged|walked|biked|cycled|swam|hiked)\b/.test(t)))
      { out.distance = Number(dist[1]); out.distanceUnit = /^mi/.test(dist[2]) ? "mi" : /^k/.test(dist[2]) ? "km" : "m"; }
    // "My heart rate on the run yesterday was 150": the exercise and the day can sit between the words and the number.
    const hr = /\b(?:heart rate|hr|bpm)\D{0,40}(\d{2,3})\b|\b(\d{2,3}) ?bpm\b/.exec(t);
    if (hr) out.heartRate = Number(hr[1] || hr[2]);
    // "Note for bench set 2 yesterday: …", "note on set 2 of bench yesterday: …"
    const feel = (m => m && [m[0], m[2], m[1] || m[3], m[4]])(/\b(?:add (?:a )?(?:note|feedback)|note|feedback)(?: to| for| on)? (?:yesterday's |my |the )?(?:set (\d+) of (?:yesterday's |my |the )?)?(?:([a-z][a-z -]+?)(?: set (\d+))?)?(?: (?:yesterday|today|(?:on|from|last) (?:sun|mon|tues|wednes|thurs|fri|satur)day))?(?: :| that | - )(.+)$/.exec(t));
    const measurements=Number.isFinite(out.weight)||Number.isInteger(out.reps)||Number.isFinite(out.distance)||Number.isFinite(out.heartRate)||Number.isFinite(out.durationMin)||Number.isFinite(out.cardioMin);
    if (feel) {
      out.feedback=feel[3].trim();
      // A named note in the request wins over words such as "on the
      // right side" inside that note, never over explicit numbered data.
      // "Add a note to bench yesterday: …": the day belongs to the workout, not the exercise name.
      const named=feel[1]&&!/^(?:(?:last|previous) )?(?:workout|session)\b/.test(feel[1])?feel[1].replace(/ (?:(?:on|from|last) (?:sun|mon|tues|wednes|thurs|fri|satur)day|yesterday|today)$/,""):feel[1];
      if(named&&(!out.exercise||!measurements&&!setWord))out.exercise=named;
      if(feel[2])out.set=Number(feel[2]);
      // "Add a note to yesterday's workout: slept badly": the note is for the whole workout, not an exercise.
      if(!measurements&&!out.set&&/^(?:(?:last|previous) )?(?:workout|session)(?: (?:on|from) (?:sun|mon|tues|wednes|thurs|fri|satur)day| yesterday| today)?$/.test(out.exercise||"")){const said=/\b(?:note|feedback)\b.*?(?:\s*:|\s+that|\s+-)\s+(.+)$/i.exec(String(text).trim());out.workoutNote=said&&normalize(said[1])===out.feedback?said[1].trim():out.feedback;delete out.feedback;delete out.exercise;}
    }
    // "My first bench set yesterday was a warm-up", "the first 2 sets of squats on Monday were warm-ups": working sets that were really warm-ups.
    const WU = String.raw`warm[ -]?ups?(?: sets?)?`;
    if (!measurements && !out.feedback && !out.workoutNote && new RegExp(String.raw`\b${WU}\b`).test(t) && !new RegExp(String.raw`(?:\bnot|n't|\bnever)\b.*\b${WU}`).test(t)
        && (new RegExp(String.raw`\b(?:was|were|is|are|as|be|been) (?:(?:a|an|my|just|only|actually|really|all|both) )*${WU}\b`).test(t))) {
      const many = new RegExp(String.raw`\bfirst ${CW} sets (?:of|on|for) (?:my |the |${WHEN}'s )?([a-z][a-z' -]*?)${stop}`).exec(t)
        || new RegExp(String.raw`\bfirst ${CW} ([a-z][a-z' -]*?) sets\b`).exec(t);
      const tidy = name => clean(name.replace(new RegExp(String.raw` as (?:a |an )?${WU}.*$`), ""));
      const exercise = many ? tidy(many[2]) : out.exercise ? tidy(out.exercise) : "";
      const count = many ? num(many[1]) : null;
      if (exercise && !new RegExp(String.raw`\b(?:workout|session|set|sets|${WU})\b`).test(exercise) && (many ? Number.isInteger(count) && count >= 1 : out.set))
        return {...dayIn(t), exercise, ...(many ? {warmupSets:count} : {warmupSet:out.set})};
    }
    // "My first bench set yesterday wasn't a warm-up", "the warm-up set of squats yesterday was a working set": a warm-up that should count.
    if (!measurements && !out.feedback && !out.workoutNote && new RegExp(String.raw`\b${WU}\b`).test(t)
        && (new RegExp(String.raw`\b(?:wasn't|was not|weren't|were not|isn't|is not) (?:(?:a|an|really|actually|just) )*${WU}\b`).test(t)
          || /\b(?:was|were|is|should (?:be|count as)|counts? as) (?:(?:actually|really|a|an) )*working sets?\b/.test(t))) {
      const named = new RegExp(String.raw`\b${WU} (?:of|on|for) (?:my |the |${WHEN}'s )?([a-z][a-z' -]*?)${stop}`).exec(t)
        || new RegExp(String.raw`\b(?:my |the |${WHEN}'s )([a-z][a-z' -]*?) ${WU}\b`).exec(t);
      const tidy = name => clean(name.replace(new RegExp(String.raw`(?: ${WU}| (?:was|is|wasn't|should).*)$`), ""));
      const exercise = out.exercise ? tidy(out.exercise) : named ? tidy(named[1]) : "";
      if (exercise && !new RegExp(String.raw`\b(?:workout|session|set|sets|working|${WU})\b`).test(exercise) && out.set !== -1)
        return {...dayIn(t), exercise, toWorking:true, ...(out.set ? {set:out.set} : {})};
    }
    // "The last set of bench yesterday was a drop set": a working set that was really a drop set.
    if (!measurements && !out.feedback && !out.workoutNote && out.set && out.exercise
        && /\b(?:was|were|is|should (?:be|count as)|counts? as) (?:(?:actually|really|a|an|just) )*drop[ -]?sets?\b/.test(t)
        && !/(?:\bnot|n't|\bnever)\b.*\bdrop[ -]?sets?\b/.test(t)) {
      const exercise = clean(out.exercise.replace(/ (?:was|were|is|should|counts?)\b.*$/, ""));
      if (exercise && !/\b(?:workout|session|set|sets|drop)\b/.test(exercise)) return {...dayIn(t), exercise, dropSet:true, set:out.set};
    }
    const sided=/\b(?:left|right)[ -](?:side|arm|leg)\b|\bon (?:the |my )?(?:left|right)\b|\bset \d+\s*(?:l|r)\b|\bset \d+ (?:left|right)\b|\b(?:left|right) (?:set|side of set) \d+\b/.test(t);
    if(sided&&(measurements||out.set))out.sidedTarget=true;
    // "Delete the last set of bench from yesterday", "I didn't do the third set of squats on Monday": a logged set that shouldn't be there.
    if (!measurements && !out.feedback && out.set && out.exercise &&
        (/^(?:please |can you |could you )?(?:delete|remove|drop|erase|get rid of|take out|take off)\b/.test(t) || /\bi (?:didn't|did not|never) (?:do|finish|complete)\b|^(?:(?:on )?[a-z' ]+,? )?i (?:actually )?skipped\b/.test(t)))
      out.remove = true;
    // "Remove curls from yesterday's workout", "delete yesterday's curls", "I didn't do face pulls yesterday": a whole logged exercise.
    if (!measurements && !out.feedback && !out.set && !setWord) {
      const verb = new RegExp(String.raw`^(?:please |can you |could you )?(?:delete|remove|drop|erase|get rid of|take out|take off) (?:my |the |${WHEN}'s )?(?!(?:it|that|this|workout|session|set|sets)\b)([a-z][a-z' -]*?)(?: (?:from|in|on) (?:my |the )?(?:${WHEN}(?:'s)?(?: workout| session)?|(?:last|previous|past) (?:workout|session))| ${WHEN})?$`).exec(t)
        || new RegExp(String.raw`^(?:(?:on )?${WHEN},? )?i (?:didn't|did not|never) (?:do|did|finish|complete) (?:any |the |my )?(?!(?:it|that|this|set|sets|workout|workouts|session|much|anything|everything|all|well|enough|great|good|my|the|any)\b)([a-z][a-z' -]*?)(?: (?:in|on|during) (?:my |the )?(?:${WHEN}(?:'s)?(?: workout| session)?|(?:last|previous) (?:workout|session))| ${WHEN})?$`).exec(t)
        // "I skipped face pulls yesterday": logged, but never done.
        || new RegExp(String.raw`^(?:(?:on )?${WHEN},? )?i (?:actually )?skipped (?:the |my )?(?!(?:it|that|this|set|sets|workout|workouts|session|sessions|gym|today|yesterday|breakfast|lunch|dinner|a|my|the)\b)([a-z][a-z' -]*?)(?: (?:in|on|during) (?:my |the )?(?:${WHEN}(?:'s)?(?: workout| session)?|(?:last|previous) (?:workout|session))| ${WHEN})?$`).exec(t);
      if (verb && clean(verb[1]) && !/\bset\b/.test(verb[1]) && !(/\bskipped\b/.test(t) && /\b(?:day|days|rest|class|run)\b/.test(verb[1]))) { out.exercise = clean(verb[1]); out.removeExercise = true; }
    }
    return measurements||out.feedback||out.workoutNote||out.remove||out.removeExercise||out.rpe!=null&&out.exercise?out:null;
  }

  const localDay = ms => { const d = new Date(ms); return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); };
  function sessionForDay(sessions, request, now) {
    const done = (sessions || []).filter(s => s && !s.completionOnly && Number.isFinite(s.start)).sort((a, b) => b.start - a.start);
    if (request.last) return done.filter(s => s.start <= now);
    const target = new Date(now);
    if (request.daysAgo != null) target.setDate(target.getDate() - request.daysAgo);
    else { const back = (target.getDay() - request.weekday + 7) % 7 || 7; target.setDate(target.getDate() - back); }
    return done.filter(s => localDay(s.start) === localDay(target.getTime()));
  }
  // The library exercise for the same movement with other equipment: same pattern and main muscle, the
  // closest name once equipment words are set aside, and only when one is clearly closest.
  const GEAR_WORDS = /^(?:barbell|dumbbell|db|bb|cable|smith|kettlebell|kb|ez|bar)$/;
  const gearCodes = x => String(x?.e || "").split("|").flatMap(alt => alt.split("+"));
  function equipmentVariant(from, code, library) {
    if (!from || from.p === "cardio") return null;
    if (gearCodes(from).includes(code) && !(code === "mc" && /\b(?:smith)\b/i.test(from.n))) return "same";
    const bare = name => tokens(name).filter(w => !GEAR_WORDS.test(w));
    const want = bare(from.n);
    if (!want.length) return null;
    const scored = library.filter(x => x.id !== from.id && x.p === from.p && x.m === from.m && gearCodes(x).includes(code) && !x.reference).map(x => {
      const have = bare(x.n), hits = want.filter(w => have.includes(w)).length;
      return {x, hits, score:hits / want.length + (have.length ? hits / have.length / 2 : 0)};
    }).filter(r => r.hits / want.length >= 0.5).sort((a, b) => b.score - a.score);
    return scored.length && (scored.length === 1 || scored[0].score > scored[1].score) ? scored[0].x : null;
  }
  const workingSets = exercise => (exercise.sets || []).map((set, index) => ({set, index})).filter(({set}) => set.done && set.t !== "w");

  // A copy of a workout moved by delta ms: its start and end, and every time inside it that falls during the workout.
  const TIME_KEYS = new Set(["at", "start", "end", "startedAt", "endedAt", "startAt", "endAt", "doneAt"]);
  function shiftSessionTime(session, delta) {
    const lo = session.start - 6 * 3600000, hi = Math.max(session.start, session.end || 0) + 6 * 3600000;
    const walk = value => {
      if (Array.isArray(value)) return value.map(walk);
      if (!value || typeof value !== "object") return value;
      return Object.fromEntries(Object.entries(value).map(([key, v]) =>
        [key, TIME_KEYS.has(key) && Number.isFinite(v) && v >= lo && v <= hi ? v + delta : walk(v)]));
    };
    const next = walk(session);
    next.start = session.start + delta;
    if (Number.isFinite(session.end)) next.end = session.end + delta;
    // A workout entered by date only shows and counts by the calendar date it was entered with.
    const entered = session.dateOnly === true && /^(\d{4})-(\d{2})-(\d{2})$/.exec(session.recordedDate || "");
    if (entered) next.recordedDate = new Date(Date.UTC(+entered[1], entered[2] - 1, +entered[3] + Math.round(delta / 86400000))).toISOString().slice(0, 10);
    return next;
  }
  const sidedHistoryRefusal=()=>({
    invalid:"Open the workout in History and choose the exact left or right row. No set was changed.",
    historyCorrectionNoWrite:true
  });
  // Find the record and build a correction proposal. Returns {proposal} or {question} (never guesses between matches).
  function planHistoryCorrection(sessions, request, library, now = Date.now(), verifiedSparseLabels) {
    const plan = planOneHistoryCorrection(sessions, request, library, now, verifiedSparseLabels);
    if (request?.otherExercise && plan?.proposal?.confirm)
      plan.proposal.confirm += ` After this, tell me the ${request.otherExercise} change on its own.`;
    return plan;
  }
  function planOneHistoryCorrection(sessions, request, library, now = Date.now(), verifiedSparseLabels) {
    if (!request) return {question:"Which workout, exercise and set should I correct?"};
    if (request.sidedTarget) return sidedHistoryRefusal();
    const candidates = sessionForDay(sessions, request, now);
    if (!candidates.length) return {question: request.last ? "I couldn’t find a completed workout to correct." : "I couldn’t find a completed workout on that day. Which date was it?"};
    const pool = request.last ? candidates.slice(0, 1) : candidates;
    if (request.renameTo) {
      const stop = text => ({invalid:`${text} Nothing changed.`, historyCorrectionNoWrite:true});
      if (pool.length > 1) return stop(`You logged ${pool.length} workouts that day. Open History to rename the right one.`);
      const session = pool[0];
      if (!["repwright", "past-workout"].includes(session.source)) return stop("That workout came from another app, so it keeps that app’s name.");
      const before = String(session.name || "Workout"), name = request.renameTo;
      if (before.toLowerCase() === name.toLowerCase()) return stop(`That workout is already called “${before}”.`);
      const date = new Date(session.start);
      const when = request.daysAgo === 1 ? "yesterday’s" : request.daysAgo === 0 ? "today’s" : request.last ? "your last" : `${date.toLocaleDateString(undefined, {weekday:"long"})}’s`;
      return {proposal:{kind:"history", op:"history_rename", sessionId:session.id, sessionStart:session.start, name, before,
        expected:JSON.stringify(session), scope:"history", scopeLabel:`${before} · ${date.toDateString()}`,
        title:`Rename ${when} workout`, rows:[{label:"Name", before, after:name}],
        reason:"Only the name changes. Sets, volume, records and your plan stay the same.", major:false,
        confirm:`I found ${when} workout, called “${before}”. I’ll rename it “${name}” and leave everything else as logged. Is that right?`}};
    }
    if (request.workoutNote != null) {
      const stop = text => ({invalid:`${text} Nothing changed.`, historyCorrectionNoWrite:true});
      if (pool.length > 1) return stop(`You logged ${pool.length} workouts that day. Open History to add the note to the right one.`);
      const session = pool[0];
      if (!["repwright", "past-workout"].includes(session.source)) return stop("That workout came from another app, so add the note in History.");
      const note = String(request.workoutNote).trim(), before = typeof session.workoutNote === "string" ? session.workoutNote.trim() : "";
      if (!note) return stop("Tell me what the note should say, like “add a note to yesterday’s workout: slept badly”.");
      const after = before ? `${before}\n${note}` : note;
      if (after.length > 4000) return stop("Workout notes hold up to 4000 characters. Open History to shorten them.");
      if (before.split("\n").includes(note)) return stop(`That workout’s notes already say “${note}”.`);
      const date = new Date(session.start), name = session.name || "workout";
      const when = request.daysAgo === 1 ? "yesterday’s" : request.daysAgo === 0 ? "today’s" : request.last ? "your last" : `${date.toLocaleDateString(undefined, {weekday:"long"})}’s`;
      return {proposal:{kind:"history", op:"history_note", sessionId:session.id, sessionStart:session.start, note, before, after,
        expected:JSON.stringify(session), scope:"history", scopeLabel:`${session.name || "Workout"} · ${date.toDateString()}`,
        title:`Add a note to ${when} ${name}`, rows:[{label:"Workout notes", before:before || "none", after}],
        reason:"Only the workout notes change. Sets, volume, records and your plan stay the same.", major:false,
        confirm:`I found ${when} ${name}. I’ll add “${note}” to its workout notes${before ? ", after the note already there" : ""}. Is that right?`}};
    }
    if (request.startAt) {
      const stop = text => ({invalid:`${text} Nothing changed.`, historyCorrectionNoWrite:true});
      if (request.startAt.ask) return stop("Tell me the start time with am or pm, like “6:30 am”.");
      if (pool.length > 1) return stop(`You logged ${pool.length} workouts that day. Open History to change the right one’s start time.`);
      const session = pool[0];
      if (!["repwright", "past-workout"].includes(session.source)) return stop("That workout came from another app, so its time stays as that app recorded it.");
      if (session.dateOnly === true) return stop("That workout was entered by date only, so it has no start time to change. Open it in History to add one.");
      const from = new Date(session.start);
      const to = new Date(from.getFullYear(), from.getMonth(), from.getDate(), request.startAt.hour, request.startAt.minute);
      const clock = d => d.toLocaleTimeString(undefined, {hour:"numeric", minute:"2-digit"});
      if (to.getHours() === from.getHours() && to.getMinutes() === from.getMinutes()) return stop(`That workout already starts at ${clock(from)}.`);
      const length = session.end > session.start ? session.end - session.start : 0;
      if (to.getTime() + length > now) return stop("That would put the workout in the future, so I left its time as it is.");
      const when = request.daysAgo === 1 ? "yesterday’s" : request.daysAgo === 0 ? "today’s" : request.last ? "your last" : `${from.toLocaleDateString(undefined, {weekday:"long"})}’s`;
      const name = session.name || "workout";
      return {proposal:{kind:"history", op:"history_start", sessionId:session.id, sessionStart:session.start, delta:to.getTime() - session.start,
        expected:JSON.stringify(session), scope:"history", scopeLabel:`${session.name || "Workout"} · ${from.toDateString()}`,
        title:`Change ${when} ${name} start to ${clock(to)}`,
        rows:[{label:"Start", before:clock(from), after:clock(to)}],
        reason:"The workout keeps its day, length and sets; set times move with it. Your plan stays the same.", major:false,
        confirm:`I found ${when} ${name}, started at ${clock(from)}. I’ll change the start to ${clock(to)} and move its set times with it, so it keeps its length. Is that right?`}};
    }
    if (request.moveTo) {
      const stop = text => ({invalid:`${text} Nothing changed.`, historyCorrectionNoWrite:true});
      let lift = null, holding = pool;
      // "Move bench from yesterday to today": only a workout that holds that lift alone can move without splitting it.
      if (request.moveLift) {
        const want = matchExercise(request.exercise, library, pool.flatMap(s => s.exercises.map(e => e.exId)));
        holding = want ? pool.filter(s => s.exercises.some(e => !e.skipped && e.exId === want.id)) : [];
        if (!holding.length) return stop(`I couldn’t find ${want ? want.n : request.exercise} in that workout.`);
        if (holding.length > 1) return stop(`More than one workout that day has ${want.n}. Open History to move the right one.`);
        lift = holding[0].exercises.find(e => !e.skipped && e.exId === want.id);
        const others = holding[0].exercises.filter(e => !e.skipped && e.exId !== want.id).length;
        if (others) return stop(`${lift.name} shares that workout with ${others === 1 ? "1 other exercise" : `${others} other exercises`}, and I can only move a whole workout. Ask me to move the whole workout if all of it belongs on the other day.`);
      }
      if (holding.length > 1) return stop(`You logged ${holding.length} workouts that day. Open History to move the right one.`);
      const session = holding[0];
      if (!["repwright", "past-workout"].includes(session.source)) return stop("That workout came from another app, so its date stays as that app recorded it.");
      const target = new Date(now);
      if (request.moveTo.daysAgo != null) target.setDate(target.getDate() - request.moveTo.daysAgo);
      else { const back = (target.getDay() - request.moveTo.weekday + 7) % 7 || 7; target.setDate(target.getDate() - back); }
      const from = new Date(session.start);
      const to = new Date(target.getFullYear(), target.getMonth(), target.getDate(), from.getHours(), from.getMinutes(), from.getSeconds(), from.getMilliseconds());
      const show = d => d.toLocaleDateString(undefined, {weekday:"long", month:"long", day:"numeric"});
      if (localDay(to.getTime()) === localDay(session.start)) return stop(`That workout is already on ${show(from)}.`);
      if (now - to.getTime() > 366 * 86400000) return stop("I can move a workout up to a year back.");
      const length = session.end > session.start ? session.end - session.start : 0;
      if (to.getTime() + length > now) return stop("That would put the workout in the future, so I left it where it is.");
      const when = request.daysAgo === 1 ? "yesterday’s" : request.daysAgo === 0 ? "today’s" : request.last ? "your last" : `${show(from).split(",")[0]}’s`;
      const name = session.name || "workout";
      return {proposal:{kind:"history", op:"history_move", sessionId:session.id, sessionStart:session.start, delta:to.getTime() - session.start,
        expected:JSON.stringify(session), scope:"history", scopeLabel:`${session.name || "Workout"} · ${from.toDateString()}`,
        title:`Move ${when} ${name} to ${show(to)}`,
        rows:[{label:"Date", before:show(from), after:show(to)}],
        reason:"The workout keeps its sets and time of day. Records are recalculated in date order; your plan stays the same.", major:false,
        confirm:lift ? `I found ${lift.name}, the only exercise in ${when} ${name}, on ${show(from)}. I’ll move that workout to ${show(to)} at the same time of day and recalculate your records. Is that right?`
          : `I found ${when} ${name} on ${show(from)}. I’ll move it to ${show(to)} at the same time of day and recalculate your records. Is that right?`}};
    }
    if (Number.isFinite(request.durationMin)) {
      const stop = text => ({invalid:`${text} Nothing changed.`, historyCorrectionNoWrite:true});
      if (pool.length > 1) return stop(`You logged ${pool.length} workouts that day. Open History to change the right one’s time.`);
      const session = pool[0], minutes = request.durationMin;
      if (!["repwright", "past-workout"].includes(session.source)) return stop("That workout came from another app, so its time stays as that app recorded it.");
      if (!(Number.isInteger(minutes) && minutes >= 1 && minutes <= 600)) return stop("A workout’s time needs to be between 1 minute and 10 hours, in whole minutes.");
      const show = m => m >= 60 ? `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`;
      const before = session.end > session.start ? Math.round((session.end - session.start) / 60000) : null;
      if (before === minutes) return stop(`That workout already shows ${show(minutes)}.`);
      const lastAt = Math.max(-Infinity, ...(session.exercises || []).flatMap(e => (e.sets || []).map(z => z.at)).filter(Number.isFinite));
      if (lastAt > session.start + minutes * 60000)
        return stop(`Your last set was logged ${show(Math.ceil((lastAt - session.start) / 60000))} in, so the time can’t be shorter than that.`);
      const date = new Date(session.start);
      const when = request.daysAgo === 1 ? "yesterday’s" : request.daysAgo === 0 ? "today’s" : `${date.toLocaleDateString(undefined, {weekday:"long"})}’s`;
      const name = session.name || "workout";
      return {proposal:{kind:"history", op:"history_duration", sessionId:session.id, sessionStart:session.start, minutes,
        expected:JSON.stringify(session), scope:"history", scopeLabel:`${session.name || "Workout"} · ${date.toDateString()}`,
        title:`Change ${when} ${name} time to ${show(minutes)}`,
        rows:[{label:"Workout time", before:before == null ? "not recorded" : show(before), after:show(minutes)}],
        reason:"Only the recorded time changes. Sets, volume, records and your plan stay the same.", major:false,
        confirm:`I found ${when} ${name}. It shows ${before == null ? "no recorded time" : show(before)}. I’ll change it to ${show(minutes)}. Is that right?`}};
    }
    const context = pool.flatMap(s => s.exercises.map(e => e.exId));
    // "Rows" in a workout with both bent-over and cable rows: ask rather than pick one.
    const twoFit = name => {
      const want = name ? tokens(name) : [];
      if (!want.length) return null;
      const names = [...new Set(pool.flatMap(s => s.exercises.filter(e => !e.skipped).map(e => e.name)).filter(Boolean))];
      const fits = names.filter(n => want.every(w => tokens(n).includes(w)));
      if (fits.length < 2 || fits.some(n => tokens(n).length === want.length)) return null;
      const list = fits.slice(0, 4);
      return {question:`That workout has ${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}. Which one do you mean?`};
    };
    if (request.replaceWith || request.equipment) {
      const stop = text => ({invalid:`${text} Nothing changed.`, historyCorrectionNoWrite:true});
      const unclear = twoFit(request.replaceFrom); if (unclear) return unclear;
      const from = matchExercise(request.replaceFrom, library, context);
      const found = from ? pool.flatMap(session => session.exercises.flatMap((exercise, ei) =>
        !exercise.skipped && exercise.exId === from.id ? [{session, exercise, ei}] : [])) : [];
      if (!found.length) return stop(`I couldn’t find ${from ? from.n : request.replaceFrom} in that workout.`);
      if (found.length > 1) return stop(`More than one logged ${found[0].exercise.name} matches that day. Open the workout in History to change the right one.`);
      const {session, exercise, ei} = found[0];
      const gearWord = {db:"dumbbell", bb:"barbell", cb:"cable", sm:"Smith machine", mc:"machine", kb:"kettlebell", ez:"EZ-bar"}[request.equipment];
      const to = request.equipment ? equipmentVariant(library.find(x => x.id === exercise.exId) || from, request.equipment, library) : matchExercise(request.replaceWith, library);
      if (request.equipment && to === "same") return stop(`${exercise.name} is already logged as a ${gearWord} exercise.`);
      if (request.equipment && !to) return stop(`I couldn’t find one ${gearWord} version of ${exercise.name} in the exercise list. Tell me the exact exercise, like “yesterday I did dumbbell bench press, not barbell bench press”.`);
      if (!to) return stop(`I couldn’t match “${request.replaceWith}” to an exercise.`);
      if (to.id === exercise.exId) return stop(`That workout already shows ${to.n}.`);
      if (!["repwright", "past-workout"].includes(session.source)) return stop("That workout came from another app, so it stays as that app recorded it.");
      if (exercise.kind !== "strength" || to.p === "cardio") return stop(`Open that workout in History to change ${exercise.name}.`);
      if (exercise.sides || exercise.timed || exercise.assisted || exercise.group)
        return stop(`${exercise.name} has side-by-side, timed, assisted or grouped sets, so open the workout in History to change it.`);
      if (session.exercises.some(e => e.exId === to.id)) return stop(`That workout already has ${to.n}. Open it in History to combine them.`);
      const date = new Date(session.start);
      const when = request.daysAgo === 1 ? "yesterday’s" : request.daysAgo === 0 ? "today’s" : request.last ? "your last" : `${date.toLocaleDateString(undefined, {weekday:"long"})}’s`;
      const count = workingSets(exercise).length;
      return {proposal:{kind:"history", op:"history_replace_exercise", sessionId:session.id, sessionStart:session.start, exerciseIndex:ei,
        fromId:exercise.exId, toId:to.id, toName:to.n, exerciseName:exercise.name,
        expected:JSON.stringify(session), scope:"history", scopeLabel:`${session.name || "Workout"} · ${date.toDateString()}`,
        title:`Change ${exercise.name} to ${to.n} in ${when} workout`,
        rows:[{label:"Exercise", before:exercise.name, after:to.n}],
        reason:"The weights and reps stay as logged. Records for both exercises are recalculated; your plan stays the same.", major:false,
        confirm:`I found ${exercise.name} in ${when} workout with ${count} logged set${count === 1 ? "" : "s"}. I’ll change it to ${to.n} and keep the weights and reps as logged. Is that right?`}};
    }
    const unclear = twoFit(request.exercise); if (unclear) return unclear;
    const want = request.exercise ? matchExercise(request.exercise, library, context) : null;
    if(request.exercise&&!want)return {invalid:"I couldn’t match the exercise you named. Open History and choose the exact exercise and set. No set was changed.",historyCorrectionNoWrite:true};
    const matches = [];
    for (const session of pool) for (const [ei, exercise] of session.exercises.entries()) {
      if (exercise.skipped) continue;
      if (want ? exercise.exId === want.id : true) matches.push({session, exercise, ei});
    }
    if (request.deleteWorkout) return {invalid:"To delete a whole workout, open it in History, where you can see it before it goes. Nothing changed.", historyCorrectionNoWrite:true};
    if (request.unitTo) {
      const stop = text => ({invalid:`${text} Nothing changed.`, historyCorrectionNoWrite:true});
      const to = request.unitTo, from = to === "kg" ? "lb" : "kg", word = u => u === "kg" ? "kilograms" : "pounds";
      if (request.scoped) return stop("I can change the unit for a whole exercise or workout. To fix one set or one side, open the workout in History.");
      if (request.askWhich) return {question:`Which exercise was logged in the wrong unit, or was it the whole workout?`};
      if (pool.length > 1) return stop(`You logged ${pool.length} workouts that day. Open History to fix the right one.`);
      const session = pool[0];
      if (!["repwright", "past-workout"].includes(session.source)) return stop("That workout came from another app, so it stays as that app recorded it.");
      const picked = matches.filter(m => m.session === session && m.exercise.kind === "strength");
      if (want && !picked.length) return {question:`I couldn’t find ${want.n} in that workout. Which exercise was it?`};
      const weighted = z => z && ["number", "string"].includes(typeof z.w) && Number(z.w) > 0;
      const changes = [], rows = [];
      let sample = null;
      for (const {exercise, ei} of picked) {
        const sets = exercise.sets || [];
        if (sets.some(z => weighted(z) && !["lb", "kg"].includes(z.u))) return stop(`Some ${exercise.name} sets don’t say which unit they’re in, so open the workout in History to fix them.`);
        const hit = sets.map((z, si) => ({z, si})).filter(({z}) => weighted(z) && z.u === from);
        if (!hit.length) continue;
        for (const {si} of hit) changes.push({ei, si});
        sample = sample || hit[0].z;
        rows.push({label:exercise.name, before:`${hit.length} ${hit.length === 1 ? "set" : "sets"} in ${from}`, after:`same numbers in ${to}`});
      }
      const name = want ? picked[0].exercise.name : "That workout";
      if (!changes.length) return stop(`${name} is already logged in ${to}.`);
      if (rows.length > 8) return stop("That workout has too many exercises to change at once. Open it in History.");
      const date = new Date(session.start), n = changes.length;
      const when = request.daysAgo === 1 ? "yesterday’s" : request.daysAgo === 0 ? "today’s" : request.last ? "your last" : `${date.toLocaleDateString(undefined, {weekday:"long"})}’s`;
      const example = `${sample.w} ${from} × ${sample.r}`, after = `${sample.w} ${to} × ${sample.r}`;
      const what = rows.length === 1 ? `${when} ${rows[0].label}` : `${when} ${session.name || "workout"}`;
      return {proposal:{kind:"history", op:"history_unit", sessionId:session.id, sessionStart:session.start, changes, from, to,
        expected:JSON.stringify(session), scope:"history", scopeLabel:`${session.name || "Workout"} · ${date.toDateString()}`,
        exerciseName:rows.length === 1 ? rows[0].label : null,
        title:`Change ${what} from ${from} to ${to}`, rows,
        reason:"Only the unit changes; the numbers and reps stay as logged. Volume and personal records are recalculated. Your plan doesn’t change.", major:false,
        confirm:rows.length === 1
          ? `I found ${what} with ${n} ${n === 1 ? "set" : "sets"} logged in ${word(from)}. I’ll change ${n === 1 ? "it" : "them"} to ${word(to)} and keep the numbers, so ${example} becomes ${after}. Is that right?`
          : `I found ${what}: ${n} sets across ${rows.length} exercises were logged in ${word(from)}. I’ll change them to ${word(to)} and keep the numbers, so ${example} becomes ${after}. Is that right?`}};
    }
    if (request.add) {
      const stop = text => ({invalid:`${text} Nothing was added.`, historyCorrectionNoWrite:true});
      let {count, reps, weight, unit} = request.add;
      if (!want) return stop("Name the exercise, like “add a set of 8 at 135 to yesterday’s bench”.");
      const found = matches.filter(m => m.exercise.kind === "strength");
      if (!found.length) {
        // An exercise done but never logged: added as a new entry, after the logged ones, in the one workout that day.
        if (pool.length > 1) return stop(`You logged ${pool.length} workouts that day. Open History to add ${want.n} to the right one.`);
        const session = pool[0];
        if (!["repwright", "past-workout"].includes(session.source)) return stop("That workout came from another app, so it stays as that app recorded it.");
        if (matches.some(m => m.exercise.exId === want.id)) return stop(`Open that workout in History to add to ${want.n}.`);
        if (Number.isInteger(request.add.nth) && request.add.nth > 1) return stop(`${want.n} isn’t logged in that workout yet, so a new set would be set 1. Say how many sets to add, like “add ${want.n} to that workout, 3 sets of 8 at 135”.`);
        if (!(count >= 1 && count <= 10)) return stop("I can add from 1 to 10 sets at a time.");
        if (!(Number.isInteger(reps) && reps >= 1 && reps <= 100)) return stop(`Tell me the sets and reps too, like “add ${want.n} to that workout, 3 sets of 8 at 135”.`);
        if (weight != null && !(weight > 0 && weight <= 2000)) return stop("That weight doesn’t look right.");
        const date = new Date(session.start);
        const when = request.daysAgo === 1 ? "yesterday’s" : request.daysAgo === 0 ? "today’s" : request.last ? "your last" : `${date.toLocaleDateString(undefined, {weekday:"long"})}’s`;
        return {proposal:{kind:"history", op:"history_add_exercise", sessionId:session.id, sessionStart:session.start, exerciseId:want.id,
          exerciseName:want.n, expected:JSON.stringify(session), scope:"history", scopeLabel:`${session.name || "Workout"} · ${date.toDateString()}`,
          count, reps, weight, unit, when, workoutName:session.name || "workout", others:(session.exercises || []).length,
          title:`Add ${want.n} to ${when} workout`,
          rows:[{label:want.n, before:"not logged", after:`${count} ${count === 1 ? "set" : "sets"}`}],
          reason:"The new sets count as finished. Volume and personal records are recalculated; the other exercises and your plan stay the same.", major:false}};
      }
      if (found.length > 1) return stop(`More than one logged ${found[0].exercise.name} matches that day. Open the workout in History to add the set to the right one.`);
      const {session, exercise, ei} = found[0];
      if (!["repwright", "past-workout"].includes(session.source)) return stop("That workout came from another app, so it stays as that app recorded it.");
      if (exercise.sides || exercise.timed || exercise.assisted || exercise.group || (exercise.sets || []).some(z => z?.side != null || Object.hasOwn(z || {}, "recordedPosition")))
        return stop(`${exercise.name} has side-by-side, timed, assisted or grouped sets, so open the workout in History to add one.`);
      if (!(count >= 1 && count <= 10)) return stop("I can add from 1 to 10 sets at a time.");
      if (!(Number.isInteger(reps) && reps >= 1 && reps <= 100)) return stop(`Tell me the reps too, like “add a set of 8 at 135 to ${exercise.name}”.`);
      const logged = workingSets(exercise), last = logged.at(-1)?.set;
      // "Add a fourth set": new sets go after the logged ones, so the number has to be the next one.
      if (Number.isInteger(request.add.nth) && request.add.nth !== logged.length + 1)
        return stop(`${exercise.name} has ${logged.length} logged ${logged.length === 1 ? "set" : "sets"} that day, so a new set would be set ${logged.length + 1}. To change set ${request.add.nth}, say what it should be, like “set ${Math.min(request.add.nth, logged.length) || 1} was ${reps ?? 8} reps”.`);
      const weighted = logged.some(({set}) => Number(set.w) > 0);
      const loggedUnit = last?.u || null;
      if (request.add.plates && unit === "lb" && loggedUnit === "kg") { weight = 20 + 40 * request.add.plates; unit = "kg"; }
      if (weight == null && weighted) return stop(`Tell me the weight too, like “add a set of ${reps} at ${last.w} to ${exercise.name}”.`);
      if (weight != null && !(weight > 0 && weight <= 2000)) return stop("That weight doesn’t look right.");
      if (weight != null && !weighted && logged.length) return stop(`${exercise.name} was logged without weight, so open the workout in History to add a weighted set.`);
      if (unit && loggedUnit && unit !== loggedUnit) return stop(`${exercise.name} was logged in ${loggedUnit === "kg" ? "kilograms" : "pounds"}. Say the weight in ${loggedUnit === "kg" ? "kilograms" : "pounds"}.`);
      const useUnit = unit || loggedUnit || null;
      const date = new Date(session.start);
      const when = request.daysAgo === 1 ? "yesterday’s" : request.daysAgo === 0 ? "today’s" : request.last ? "your last" : `${date.toLocaleDateString(undefined, {weekday:"long"})}’s`;
      const shown = weight == null ? `${reps} reps` : `${weight}${useUnit ? " " + useUnit : ""} × ${reps}`;
      const label = count === 1 ? "1 set" : `${count} sets`;
      const n = logged.length;
      return {proposal:{kind:"history", op:"history_add_sets", sessionId:session.id, sessionStart:session.start, exerciseIndex:ei, exerciseId:exercise.exId,
        exerciseName:exercise.name, expected:JSON.stringify(session), scope:"history", scopeLabel:`${session.name || "Workout"} · ${date.toDateString()}`,
        count, reps, weight, unit:useUnit, shown, total:n + count,
        title:`Add ${label} to ${when} ${exercise.name}`,
        rows:[{label:exercise.name, before:`${n} logged ${n === 1 ? "set" : "sets"}`, after:`${n + count} logged sets, adding ${count === 1 ? "" : count + " × "}${shown}`}],
        reason:"The new sets count as finished. Volume and personal records are recalculated; your plan stays the same.", major:false,
        confirm:`I found ${exercise.name} in ${when} workout with ${n} logged ${n === 1 ? "set" : "sets"}. I’ll add ${count === 1 ? "a set" : count + " sets"} of ${shown} after them. Is that right?`}};
    }
    if (request.removeExercise) {
      if (!matches.length) return {question: want ? `I couldn’t find ${want.n} in that workout. Which exercise was it?` : "Which exercise should I remove?"};
      if (matches.length > 1) return {invalid:`More than one logged ${matches[0].exercise.name} matches that day. Open the workout in History and remove the right one. No exercise was removed.`, historyCorrectionNoWrite:true};
      const {session, exercise, ei} = matches[0];
      const stop = text => ({invalid:`${text} No exercise was removed.`, historyCorrectionNoWrite:true});
      if (exercise.kind !== "strength") return stop(`Open that workout in History to remove ${exercise.name}.`);
      if (session.exercises.length < 2) return stop(`${exercise.name} is the only exercise in that workout, so I kept it. Delete the whole workout in History instead.`);
      if (exercise.feedback?.effort === "pain" || (exercise.sets || []).some(z => z?.feedback?.effort === "pain"))
        return stop(`${exercise.name} has pain feedback saved, so I kept it. Open the workout in History if you still want to remove it.`);
      const n = workingSets(exercise).length, others = session.exercises.length - 1, date = new Date(session.start);
      const when = request.daysAgo === 1 ? "yesterday’s" : request.daysAgo === 0 ? "today’s" : `${date.toLocaleDateString(undefined, {weekday:"long"})}’s`;
      const logged = `${n} logged ${n === 1 ? "set" : "sets"}`;
      return {proposal:{kind:"history", sessionId:session.id, sessionStart:session.start, exerciseIndex:ei, exerciseId:exercise.exId,
        exerciseName:exercise.name, expected:JSON.stringify(session), scope:"history", scopeLabel:`${session.name || "Workout"} · ${date.toDateString()}`,
        op:"history_remove_exercise", title:`Remove ${exercise.name} from ${when} workout`,
        rows:[{label:exercise.name, before:logged, after:"removed"}],
        reason:"Volume and personal records are recalculated. The other exercises and your plan don’t change.", major:false,
        confirm:`I found ${exercise.name} in ${when} workout with ${logged}. I’ll remove it from the record, and the other ${others === 1 ? "exercise stays" : others + " exercises stay"}. Is that right?`}};
    }
    const cardioAsk = Number.isFinite(request.distance) || Number.isFinite(request.heartRate) || Number.isFinite(request.cardioMin);
    const relevant = cardioAsk ? matches.filter(m => m.exercise.kind === "cardio") : matches.filter(m => request.feedback && !Number.isFinite(request.weight) && !Number.isInteger(request.reps) ? true : m.exercise.kind === "strength");
    if (!relevant.length && Number.isFinite(request.cardioMin) && !Number.isFinite(request.distance) && !Number.isFinite(request.heartRate) && matches.some(m => m.exercise.kind === "strength"))
      return {invalid:`${matches.find(m => m.exercise.kind === "strength").exercise.name} is logged as sets and reps, so it has no time to change. Nothing changed.`};
    if (!relevant.length) return {question: want ? `I couldn’t find ${want.n} in that workout. Which exercise was it?` : "Which exercise should I correct?"};
    const wholeExerciseFeedback=request.feedback&&!request.set&&!Number.isFinite(request.weight)&&!Number.isInteger(request.reps)&&!cardioAsk;
    const hasPositions=exercise=>exercise.sets?.some(row=>row&&Object.hasOwn(row,"recordedPosition"));
    if(relevant.length>1&&!wholeExerciseFeedback&&relevant.some(entry=>hasPositions(entry.exercise)))
      return {invalid:"More than one exercise could have that saved set or round. Open History and choose the exact row. No set was changed.",historyCorrectionNoWrite:true};
    if (relevant.length > 1 && !(cardioAsk && relevant.length === relevant.filter(m => m.exercise.exId === relevant[0].exercise.exId).length && pool.length === 1))
      return {question:`That workout has ${relevant.length} matching exercises. Which one: ${[...new Set(relevant.map(m => m.exercise.name))].slice(0, 4).join(", ")}?`};
    const {session, exercise, ei} = relevant[0];
    // A member sees paired labels (1L/1R) and completed rows can be sparse.
    // The ordinal of the next array entry is not the set number or side.
    if(!wholeExerciseFeedback && (exercise.sides===true||exercise.sets?.some(row=>row?.side!=null)))
      return sidedHistoryRefusal();
    const sets = workingSets(exercise);
    if (request.twoReps) {
      const [a, b] = request.twoReps;
      return {question:`Set ${request.set} of ${exercise.name} can show one rep count. Was it ${a} reps or ${b}? If those were two different sets, name each one.`};
    }
    // "The middle set" is set 2 of 3; with an even count there is no middle, so Coach asks.
    if (request.set === "middle") {
      if (sets.length < 3 || sets.length % 2 === 0) return {question:`${exercise.name} has ${sets.length} logged ${sets.length === 1 ? "set" : "sets"}, so there isn’t one middle set. Which set do you mean, like “set 2”?`};
      request = {...request, set:(sets.length + 1) / 2};
    }
    // In a kilogram gym "2 plates" means a 20 kg bar with two 20 kg plates a side.
    if (request.plates && request.unit === "lb" && sets.length && sets.every(({set}) => set?.u === "kg")) {
      const wasPlates = request.was != null && Number.isInteger((request.was - 45) / 90) && request.was > 45 ? (request.was - 45) / 90 : null;
      request = {...request, weight: 20 + 40 * request.plates, unit: "kg", ...(wasPlates ? {was: 20 + 40 * wasPlates} : {})};
    }
    const sparse=hasPositions(exercise);
    let exactSparseTarget = null;
    if (sparse && !wholeExerciseFeedback) {
      const labels = verifiedSparseLabels?.(exercise);
      const candidate = Array.isArray(labels) && labels.length === exercise.sets.length && labels.every(label => typeof label === "string");
      if (candidate) {
        const requested = Number.isSafeInteger(request.set) && request.set > 0 ? String(request.set) : null;
        const matching = requested ? sets.filter(({index}) => labels[index] === requested) : [];
        const target = requested ? (matching.length === 1 ? matching[0] : null)
          : request.set === -1 ? sets.at(-1)
          : request.set == null && sets.length === 1 ? sets[0] : null;
        const label = target && labels[target.index];
        if (label && /^[1-9]\d*$/.test(label) && target.set.t === "n" &&
            labels.filter(value => value === label).length === 1) exactSparseTarget = {...target, label};
      }
      if (!exactSparseTarget) return {
        invalid:"I couldn’t verify that exact recorded set or round. Open the workout in History and choose its saved row. No set was changed.",
        historyCorrectionNoWrite:true
      };
    }
    const date = new Date(session.start);
    const when = request.daysAgo === 1 ? "yesterday’s" : request.daysAgo === 0 ? "today’s" : `${date.toLocaleDateString(undefined, {weekday:"long"})}’s`;
    const base = {kind:"history", sessionId:session.id, sessionStart:session.start, exerciseIndex:ei, exerciseId:exercise.exId,
      exerciseName:exercise.name, expected:JSON.stringify(session), scope:"history", scopeLabel:`${session.name || "Workout"} · ${date.toDateString()}`};
    // "Swap sets 2 and 3 of bench yesterday": the two logged sets trade places, nothing else changes.
    if (request.swap) {
      const stop = text => ({invalid:`${text} Nothing changed.`, historyCorrectionNoWrite:true});
      if (sparse || cardioAsk) return stop("I couldn’t verify those recorded sets. Open the workout in History and reorder them there.");
      const [a, b] = request.swap.map(k => k < 0 ? sets.length + 1 + k : k).sort((x, y) => x - y);
      if (!(a >= 1 && b <= sets.length && a < b)) return {question:`${exercise.name} has ${sets.length} logged ${sets.length === 1 ? "set" : "sets"} that day. Which two sets should trade places?`};
      const show = set => set.t === "n" || set.w != null ? `${set.w} ${set.u} × ${set.r}` : `${set.r || ""}`.trim() || "logged";
      const A = sets[a - 1], B = sets[b - 1];
      if (show(A.set) === show(B.set) && String(A.set.rpe ?? "") === String(B.set.rpe ?? "") && A.set.t === B.set.t) return stop(`Sets ${a} and ${b} of ${exercise.name} show the same thing (${show(A.set)}).`);
      return {proposal:{...base, op:"history_swap_sets", setIndexes:[A.index, B.index], picked:`sets ${a} and ${b}`,
        title:`Swap sets ${a} and ${b} of ${when} ${exercise.name}`,
        rows:[{label:`Set ${a}`, before:show(A.set), after:show(B.set)}, {label:`Set ${b}`, before:show(B.set), after:show(A.set)}],
        reason:"Only the order changes. Volume and records stay the same, and your plan doesn’t change.", major:false,
        confirm:`I found ${when} ${exercise.name}. I’ll swap sets ${a} and ${b}, so set ${a} shows ${show(B.set)} and set ${b} shows ${show(A.set)}. Is that right?`}};
    }
    // "The last two sets of bench yesterday were 6 reps", "sets 2 and 3 of bench were 195": only those sets change.
    if (request.pick) {
      const stop = text => ({invalid:`${text} Nothing changed.`, historyCorrectionNoWrite:true});
      const effortOnly = request.rpe != null && !Number.isFinite(request.weight) && !Number.isInteger(request.reps);
      if (cardioAsk || request.feedback || request.rpe != null && !effortOnly || request.remove) return {question:"Tell me one set at a time for that, like “set 2 of bench yesterday”."};
      if (sparse || !sets.length || !sets.every(({set}) => set.t === "n")) return stop("I couldn’t verify those recorded sets. Open the workout in History and correct the sets there.");
      const {from, to, last} = request.pick;
      const start = last ? sets.length - last + 1 : from, end = last ? sets.length : to;
      if (!(start >= 1 && end <= sets.length && start < end))
        return {question:`${exercise.name} has ${sets.length} logged ${sets.length === 1 ? "set" : "sets"} ${when === "your last" ? "in your last workout" : "that day"}. Which sets should I correct?`};
      const chosen = sets.slice(start - 1, end), unit0 = chosen[0].set.u;
      if (effortOnly) {
        const value = String(request.rpe), names = end - start === 1 ? `sets ${start} and ${end}` : `sets ${start}–${end}`;
        const had = set => set.rpe !== "" && set.rpe != null ? String(set.rpe) : "not recorded", show = ({set}) => `${set.w} ${set.u} × ${set.r}`;
        if (chosen.every(({set}) => Number(set.rpe) === request.rpe)) return stop(`Sets ${start}–${end} of ${exercise.name} already show RPE ${value}.`);
        return {proposal:{...base, op:"history_set_rpe", setIndexes:chosen.map(({index}) => index), rpe:value, picked:names,
          title:`Record effort for ${names} of ${when} ${exercise.name}`,
          rows:chosen.map(({set}, i) => ({label:`Set ${start + i} RPE`, before:had(set), after:value})),
          reason:"Coach uses how hard your sets felt when it suggests your next weights. Weights, reps and records stay as logged.", major:false,
          confirm:`I found ${when} ${exercise.name}. I’ll record RPE ${value} for ${names} (${chosen.map(show).join(", ")}). Is that right?`}};
      }
      if (!chosen.every(({set}) => set.u === unit0)) return stop(`Those sets of ${exercise.name} are in more than one unit. Open the workout in History and correct them there.`);
      if (Array.isArray(request.pickValues)) {
        const list = request.pickValues, names = end - start === 1 ? `sets ${start} and ${end}` : `sets ${start}–${end}`;
        const noWeights = list.every(v => v.weight == null), noReps = list.every(v => v.reps == null), kind = noWeights ? "rep counts" : noReps ? "weights" : "values";
        if (list.length !== chosen.length)
          return {question:`You named ${chosen.length} sets and gave ${list.length} ${kind}. Tell me each set on its own, like “set ${start} was ${list[0].reps ?? list[0].weight} and set ${start + 1} was ${(list[1] ?? list[0]).reps ?? (list[1] ?? list[0]).weight}”.`};
        if (!noWeights && request.unit && request.unit !== unit0) return {question:`Those sets were logged in ${unit0}. Give the corrected weights in ${unit0}.`};
        if (list.some(v => v.weight != null && !(v.weight > 0 && v.weight <= 2000))) return {invalid:"Corrections need a weight above 0 (up to 2000) and 1–200 whole reps."};
        const fixed = chosen.map((row, i) => ({row, w:list[i].weight ?? Number(row.set.w), r:list[i].reps ?? Number(row.set.r)}));
        const shown = ({set}) => `${set.w} ${set.u} × ${set.r}`, after = p => `${p.w} ${unit0} × ${p.r}`;
        if (fixed.every(p => shown(p.row) === after(p))) return stop(`${names[0].toUpperCase() + names.slice(1)} of ${exercise.name} already show that.`);
        const say = noWeights ? fixed.map((p, i) => `set ${start + i} to ${p.r} reps`).join(" and ") + ", and keep the weights"
          : noReps ? fixed.map((p, i) => `set ${start + i} to ${p.w} ${unit0}`).join(" and ") + ", and keep the reps"
          : fixed.map((p, i) => `set ${start + i} to ${after(p)}`).join(" and ");
        return {proposal:{...base, op:"history_strength_sets", setIndexes:chosen.map(({index}) => index), weight:null, reps:null, unit:unit0, picked:names,
          values:fixed.map(p => ({w:p.w, r:p.r})),
          title:`Correct ${when} ${exercise.name}, ${names}`,
          rows:fixed.map((p, i) => ({label:`Set ${start + i}`, before:shown(p.row), after:after(p)})),
          reason:"Volume and personal records are recalculated. Your other sets and future plan targets don’t change.", major:false,
          confirm:`I found ${when} ${exercise.name} with ${sets.length} logged sets (${sets.map(shown).join(", ")}). I’ll change ${say}. Is that right?`,
          label:`Sets ${start}–${end}`}};
      }
      const weight = Number.isFinite(request.weight) ? request.weight : null, reps = Number.isInteger(request.reps) ? request.reps : null;
      if (weight == null && reps == null) return {question:"What should those sets show? Say the weight, the reps, or both."};
      if (weight != null && !(weight > 0 && weight <= 2000) || reps != null && !(reps >= 1 && reps <= 200)) return {invalid:"Corrections need a weight above 0 (up to 2000) and 1–200 whole reps."};
      if (weight != null && request.unit && request.unit !== unit0) return {question:`Those sets were logged in ${unit0}. Give the corrected weight in ${unit0}.`};
      const shown = ({set}) => `${set.w} ${set.u} × ${set.r}`, after = ({set}) => `${weight ?? set.w} ${set.u} × ${reps ?? set.r}`;
      if (chosen.every(row => shown(row) === after(row))) return stop(`Sets ${start}–${end} of ${exercise.name} already show that.`);
      const names = end - start === 1 ? `sets ${start} and ${end}` : `sets ${start}–${end}`;
      const what = weight != null && reps != null ? `${weight} ${unit0} × ${reps}` : weight != null ? `${weight} ${unit0} and keep the reps` : `${reps} reps and keep the weights`;
      return {proposal:{...base, op:"history_strength_sets", setIndexes:chosen.map(({index}) => index), weight, reps, unit:unit0, picked:names,
        title:`Correct ${when} ${exercise.name}, ${names}`,
        rows:chosen.map((row, i) => ({label:`Set ${start + i}`, before:shown(row), after:after(row)})),
        reason:"Volume and personal records are recalculated. Your other sets and future plan targets don’t change.", major:false,
        confirm:`I found ${when} ${exercise.name} with ${sets.length} logged sets (${sets.map(shown).join(", ")}). I’ll change ${names} to ${what}. Is that right?`,
        label:`Sets ${start}–${end}`}};
    }
    // "Set 2 was 6 reps and set 3 was 5": each named set gets its own fix, reviewed together.
    if (request.perSet || request.oneSetAtATime) {
      const stop = text => ({invalid:`${text} Nothing changed.`, historyCorrectionNoWrite:true});
      if (request.oneSetAtATime || cardioAsk) return {question:"Tell me one set at a time for that, like “set 2 of bench yesterday was 6 reps”."};
      if (sparse || !sets.length || !sets.every(({set}) => set.t === "n")) return stop("I couldn’t verify those recorded sets. Open the workout in History and correct the sets there.");
      const picks = request.perSet.map(p => ({...p, n:p.set === -1 ? sets.length : p.set})).sort((x, y) => x.n - y.n);
      if (picks.some(p => !(p.n >= 1 && p.n <= sets.length)) || picks[0].n === picks[1].n)
        return {question:`${exercise.name} has ${sets.length} logged ${sets.length === 1 ? "set" : "sets"} that day. Which sets should I correct?`};
      const chosen = picks.map(p => ({...p, row:sets[p.n - 1]})), unit0 = chosen[0].row.set.u;
      for (const p of chosen) {
        if (p.bare == null) continue;
        // The same reading as one set: a small whole number well under the weight is reps; near the weight it is the weight.
        const n = p.bare, w = Number(p.row.set.w);
        const asReps = Number.isInteger(n) && n >= 1 && n <= 30 && n < w / 2, asWeight = w > 0 && n >= w / 2 && n <= w * 2;
        if (asReps === asWeight) return {question:`Is ${n} the weight or the reps for set ${p.n}? Say “${n} ${unit0}” or “${n} reps”.`};
        if (asReps) p.reps = n; else p.weight = n;
      }
      if (!chosen.every(({row}) => row.set.u === unit0)) return stop(`Those sets of ${exercise.name} are in more than one unit. Open the workout in History and correct them there.`);
      if (chosen.some(p => Number.isFinite(p.weight) && p.unit && p.unit !== unit0)) return {question:`Those sets were logged in ${unit0}. Give the corrected weights in ${unit0}.`};
      if (chosen.some(p => Number.isFinite(p.weight) && !(p.weight > 0 && p.weight <= 2000) || Number.isInteger(p.reps) && !(p.reps >= 1 && p.reps <= 200)))
        return {invalid:"Corrections need a weight above 0 (up to 2000) and 1–200 whole reps."};
      const shown = ({set}) => `${set.w} ${set.u} × ${set.r}`;
      const fixed = chosen.map(p => ({...p, w:Number.isFinite(p.weight) ? p.weight : Number(p.row.set.w), r:Number.isInteger(p.reps) ? p.reps : Number(p.row.set.r)}));
      const after = p => `${p.w} ${unit0} × ${p.r}`;
      if (fixed.every(p => shown(p.row) === after(p))) return stop(`Sets ${fixed[0].n} and ${fixed[1].n} of ${exercise.name} already show that.`);
      const names = `sets ${fixed[0].n} and ${fixed[1].n}`;
      return {proposal:{...base, op:"history_strength_sets", setIndexes:fixed.map(p => p.row.index), weight:null, reps:null, unit:unit0, picked:names,
        values:fixed.map(p => ({w:p.w, r:p.r})),
        title:`Correct ${when} ${exercise.name}, ${names}`,
        rows:fixed.map(p => ({label:`Set ${p.n}`, before:shown(p.row), after:after(p)})),
        reason:"Volume and personal records are recalculated. Your other sets and future plan targets don’t change.", major:false,
        confirm:`I found ${when} ${exercise.name}. I’ll change ${fixed.map(p => `set ${p.n} from ${shown(p.row)} to ${after(p)}`).join(" and ")}. Is that right?`,
        label:`Sets ${fixed[0].n} and ${fixed[1].n}`}};
    }
    if (request.feedback && !Number.isFinite(request.weight) && !Number.isInteger(request.reps) && !cardioAsk) {
      const target = exactSparseTarget || (request.set ? sets[request.set === -1 ? sets.length - 1 : request.set - 1] : null);
      if (request.set && !target) return {question:`${exercise.name} only has ${sets.length} logged ${sets.length === 1 ? "set" : "sets"}. Which set should the note go on?`};
      return {proposal:{...base, op:"history_feedback", setIndex:target ? target.index : null, value:request.feedback.slice(0, 300),
        title:`Save feedback on ${when} ${exercise.name}`, rows:[{label:target ? `Set ${exactSparseTarget?.label ?? (request.set === -1 ? sets.length : request.set)} feedback` : "Exercise feedback",
          before:(target ? target.set.feedback?.note : exercise.feedback?.note) || "none", after:request.feedback.slice(0, 300)}],
        reason:"So Coach can use it when planning your next sessions.", major:false}};
    }
    if (request.toWorking) {
      const stop = text => ({invalid:`${text} Nothing changed.`, historyCorrectionNoWrite:true});
      if (sparse) return stop("I couldn’t verify those recorded sets. Open the workout in History and change the set type there.");
      const done = (exercise.sets || []).map((set, index) => ({set, index})).filter(({set}) => set.done);
      const warm = done.filter(({set}) => set.t === "w");
      if (!warm.length) return stop(`${when[0].toUpperCase() + when.slice(1)} ${exercise.name} has no warm-up sets logged.`);
      const target = request.set ? done[request.set - 1] : warm.length === 1 ? warm[0] : null;
      if (!target) return {question:request.set ? `${exercise.name} only has ${done.length} logged sets. Which warm-up should count?` : `${exercise.name} has ${warm.length} warm-ups logged. Which one should count as a working set, like “the first set”?`};
      if (target.set.t !== "w") return stop(`Set ${request.set} of ${exercise.name} is already a working set.`);
      const {set} = target, w = Number(set.w), r = Number(set.r);
      if (!Number.isInteger(r) || r < 1 || set.w !== "" && set.w != null && !(w > 0 && ["lb", "kg"].includes(set.u)))
        return stop(`That warm-up doesn’t have weight and reps I can count. Open the workout in History to fix it.`);
      const shown = set.w !== "" && set.w != null ? `${set.w} ${set.u} × ${set.r}` : `${set.r} reps`, n = done.indexOf(target) + 1;
      return {proposal:{...base, op:"history_set_working", setIndex:target.index,
        title:`Count set ${n} of ${when} ${exercise.name} as a working set`,
        rows:[{label:`Set ${n}`, before:`${shown}, warm-up`, after:"working set"}],
        reason:"Working sets count toward volume and personal records, so both are recalculated. Your plan doesn’t change.", major:false,
        confirm:`I found ${when} ${exercise.name}. I’ll count the warm-up (${shown}) as a working set, so it adds to volume and records. Is that right?`}};
    }
    if (request.dropSet) {
      const stop = text => ({invalid:`${text} Nothing changed.`, historyCorrectionNoWrite:true});
      if (sparse) return stop("I couldn’t verify those recorded sets. Open the workout in History and change the set type there.");
      if (sets.length < 2) return stop(`${when[0].toUpperCase() + when.slice(1)} ${exercise.name} has only ${sets.length === 1 ? "one working set" : "no working sets"}, and a drop set follows a heavier set.`);
      const index = request.set === -1 ? sets.length - 1 : request.set - 1, target = sets[index];
      if (!target) return {question:`${exercise.name} only has ${sets.length} working sets. Which one was the drop set?`};
      if (index === 0) return stop("A drop set comes after a heavier set, so the first working set can’t be one.");
      if (target.set.t === "d") return stop(`Set ${index + 1} of ${exercise.name} is already a drop set.`);
      if (target.set.t !== "n") return stop(`Set ${index + 1} of ${exercise.name} has a different set type. Open the workout in History to change it.`);
      const set = target.set, shown = set.w !== "" && set.w != null ? `${set.w} ${set.u} × ${set.r}` : `${set.r} reps`, n = index + 1;
      return {proposal:{...base, op:"history_set_drop", setIndex:target.index,
        title:`Mark set ${n} of ${when} ${exercise.name} as a drop set`,
        rows:[{label:`Set ${n}`, before:`${shown}, working set`, after:"drop set"}],
        reason:"Weights, reps and volume stay as logged. Coach stops reading the set as a regular working set.", major:false,
        confirm:`I found ${when} ${exercise.name}. I’ll mark set ${n} (${shown}) as a drop set. Is that right?`}};
    }
    if (!sets.length) return {question:`${exercise.name} has no completed sets to correct.`};
    if (request.rpe != null && !Number.isFinite(request.weight) && !Number.isInteger(request.reps) && !cardioAsk && !request.feedback) {
      const value = String(request.rpe), shown = set => set.w !== "" && set.w != null ? `${set.w} ${set.u} × ${set.r}` : `${set.r || ""}`.trim() || "logged";
      const had = set => set.rpe !== "" && set.rpe != null ? String(set.rpe) : "not recorded";
      if (request.allSets && request.set == null) {
        if (sparse) return {invalid:"I couldn’t verify every recorded set. Open the workout in History and record the effort there. Nothing changed.", historyCorrectionNoWrite:true};
        if (sets.every(({set}) => Number(set.rpe) === request.rpe)) return {invalid:`Every set of ${exercise.name} already shows RPE ${value}. Nothing changed.`, historyCorrectionNoWrite:true};
        return {proposal:{...base, op:"history_set_rpe", setIndexes:sets.map(({index}) => index), rpe:value,
          title:`Record effort for all ${sets.length} sets of ${when} ${exercise.name}`,
          rows:sets.map(({set}, i) => ({label:`Set ${i + 1} RPE`, before:had(set), after:value})),
          reason:"Coach uses how hard your sets felt when it suggests your next weights. Weights, reps and records stay as logged.", major:false,
          confirm:`I found ${when} ${exercise.name} with ${sets.length} logged ${sets.length === 1 ? "set" : "sets"}. I’ll record RPE ${value} for every set. Is that right?`}};
      }
      const index = request.set === -1 ? sets.length - 1 : request.set ? request.set - 1 : sets.length === 1 ? 0 : null;
      const target = exactSparseTarget || (index == null ? null : sets[index]);
      if (!target) return {question:index == null ? `${exercise.name} has ${sets.length} logged sets. Which set was RPE ${value}, or was it every set?` : `${exercise.name} only has ${sets.length} logged ${sets.length === 1 ? "set" : "sets"}. Which set was RPE ${value}?`};
      const set = target.set, n = exactSparseTarget?.label ?? index + 1;
      if (Number(set.rpe) === request.rpe) return {invalid:`Set ${n} of ${exercise.name} already shows RPE ${value}. Nothing changed.`, historyCorrectionNoWrite:true};
      return {proposal:{...base, op:"history_set_rpe", setIndexes:[target.index], rpe:value,
        title:`Record effort for set ${n} of ${when} ${exercise.name}`,
        rows:[{label:`Set ${n} RPE`, before:had(set), after:value}],
        reason:"Coach uses how hard your sets felt when it suggests your next weights. Weights, reps and records stay as logged.", major:false,
        confirm:`I found ${when} ${exercise.name}. I’ll record RPE ${value} for set ${n} (${shown(set)}). Is that right?`}};
    }
    if (request.warmupSet != null || Number.isInteger(request.warmupSets)) {
      const stop = text => ({invalid:`${text} Nothing changed.`, historyCorrectionNoWrite:true});
      if (sparse) return stop("I couldn’t verify those recorded sets. Open the workout in History and change the set type there.");
      const n = sets.length, k = Number.isInteger(request.warmupSets) ? request.warmupSets : request.warmupSet === 1 ? 1 : null;
      const said = `${exercise.name.toLowerCase()} ${request.daysAgo === 1 ? "yesterday" : request.daysAgo === 0 ? "today" : `on ${new Date(session.start).toLocaleDateString(undefined, {weekday:"long"})}`}`;
      if (k == null) return {question:request.warmupSet > 1 && request.warmupSet < n
        ? `Warm-ups come before your working sets. Were sets 1–${request.warmupSet} of ${exercise.name} all warm-ups? Say “the first ${request.warmupSet} sets of ${said} were warm-ups”.`
        : `Which sets of ${exercise.name} were warm-ups? Say “the first set of ${said} was a warm-up” or “the first 2 sets of ${said} were warm-ups”.`};
      if (k >= n) return stop(`${exercise.name} shows ${n} working ${n === 1 ? "set" : "sets"} that day, so that would leave none. Tell me which sets were warm-ups and keep at least one working set.`);
      const gone = sets.slice(0, k);
      if (!gone.every(({set}) => set.t === "n")) return stop(`One of those sets of ${exercise.name} isn’t a plain working set. Open the workout in History and change the set type there.`);
      const show = ({set}) => `${set.w} ${set.u} × ${set.r}`, rest = n - k;
      const which = k === 1 ? `set 1 (${show(gone[0])})` : `the first ${k} sets (${gone.map(show).join(", ")})`;
      return {proposal:{...base, op:"history_set_warmup", setIndexes:gone.map(({index}) => index),
        title:`Mark ${k === 1 ? "set 1" : `sets 1–${k}`} of ${when} ${exercise.name} as ${k === 1 ? "a warm-up" : "warm-ups"}`,
        rows:gone.map((row, i) => ({label:`Set ${i + 1}`, before:`${show(row)}, working`, after:"warm-up"})),
        reason:"Warm-ups don’t count toward volume or personal records, so both are recalculated. Your plan doesn’t change.", major:false,
        confirm:`I found ${when} ${exercise.name} with ${n} working sets. I’ll mark ${which} as ${k === 1 ? "a warm-up" : "warm-ups"}, so ${rest} working ${rest === 1 ? "set stays" : "sets stay"}. Is that right?`}};
    }
    if (Number.isInteger(request.keepSets) || Number.isInteger(request.dropLast) || Number.isInteger(request.dropFirst)) {
      const stop = text => ({invalid:`${text} Nothing changed.`, historyCorrectionNoWrite:true});
      if (sparse) return stop("I couldn’t verify those recorded sets. Open the workout in History and remove the extra rows there.");
      const first = Number.isInteger(request.dropFirst);
      const n = sets.length, keep = first ? n - request.dropFirst : Number.isInteger(request.dropLast) ? n - request.dropLast : request.keepSets;
      if (request.wasSets != null && request.wasSets !== n) return stop(`${exercise.name} shows ${n} logged ${n === 1 ? "set" : "sets"} that day, not ${request.wasSets}. Tell me which set to remove.`);
      if (keep === n) return stop(`${exercise.name} already shows ${n} logged ${n === 1 ? "set" : "sets"}.`);
      if (keep > n) return stop(`${exercise.name} shows ${n} logged ${n === 1 ? "set" : "sets"}. To add the missing ones, tell me the reps and weight, like “add a set of 8 at 135 to ${when} ${exercise.name.toLowerCase()}”.`);
      if (keep < 1) return stop(`To take ${exercise.name} out completely, say “remove ${exercise.name.toLowerCase()} from ${when} workout”.`);
      const gone = first ? sets.slice(0, n - keep) : sets.slice(keep), k = gone.length, from = first ? 0 : keep;
      const show = set => set.t === "n" ? `${set.w} ${set.u} × ${set.r}` : `${set.r || ""}`.trim() || "logged";
      return {proposal:{...base, op:"history_trim_sets", setIndexes:gone.map(({index}) => index), keep,
        title:`Keep ${keep} ${keep === 1 ? "set" : "sets"} of ${when} ${exercise.name}`,
        rows:gone.map(({set}, i) => ({label:`Set ${from + i + 1}`, before:show(set), after:"removed"})),
        reason:`Volume and personal records are recalculated. Your ${first ? "later" : "first"} sets and future plan targets don’t change.`, major:false,
        confirm:`I found ${when} ${exercise.name} with ${n} logged sets. I’ll remove the ${first ? "first" : "last"} ${k === 1 ? "one" : k} (${gone.map(({set}) => show(set)).join(", ")}), so ${keep} ${keep === 1 ? "set stays" : "sets stay"}. Is that right?`}};
    }
    if (request.remove) {
      if (sparse) return {invalid:"I couldn’t verify that exact recorded set. Open the workout in History and choose its saved row. No set was changed.", historyCorrectionNoWrite:true};
      const target = sets[request.set === -1 ? sets.length - 1 : request.set - 1];
      if (!target) return {question:`${exercise.name} only has ${sets.length} logged ${sets.length === 1 ? "set" : "sets"}. Which set should I remove?`};
      if (sets.length === 1) return {invalid:`That’s the only logged set of ${exercise.name}, so I kept it. Correct its weight or reps instead. No set was changed.`};
      const n = request.set === -1 ? sets.length : request.set, set = target.set;
      const shown = set.t === "n" ? `${set.w} ${set.u} × ${set.r}` : `${set.r || ""}`.trim() || "logged";
      return {proposal:{...base, op:"history_remove_set", setIndex:target.index, title:`Remove set ${n} from ${when} ${exercise.name}`,
        rows:[{label:`Set ${n}`, before:shown, after:"removed"}],
        reason:"Volume and personal records are recalculated. Your other sets and future plan targets don’t change.", major:false,
        confirm:`I found ${when} ${exercise.name}. Set ${n} shows ${shown.replace(" × ", " for ")} reps. I’ll remove that set from the record, and your other ${sets.length - 1 === 1 ? "set stays" : sets.length - 1 + " sets stay"}. Is that right?`}};
    }
    // "All my bench sets yesterday were 10 reps": the person named every set, so each one gets the new weight or reps.
    if (Array.isArray(request.setList) && !cardioAsk) {
      const stop = text => ({invalid:`${text} Nothing changed.`, historyCorrectionNoWrite:true});
      if (sparse || !sets.every(({set}) => set.t === "n")) return stop("I couldn’t verify every recorded set. Open the workout in History and correct the sets there.");
      const unit0 = sets[0].set.u;
      if (!sets.every(({set}) => set.u === unit0)) return stop(`${exercise.name} has sets in more than one unit. Open the workout in History and correct the sets there.`);
      if (request.unit && request.unit !== unit0) return {question:`Those sets were logged in ${unit0}. Give the corrected weights in ${unit0}.`};
      const noWeights = request.setList.every(({weight}) => weight == null), noReps = request.setList.every(({reps}) => reps == null);
      if (request.setList.some(({weight, reps}) => !(weight == null || weight > 0 && weight <= 2000) || !(reps == null || Number.isInteger(reps) && reps >= 1 && reps <= 200)))
        return {invalid:"Corrections need a weight above 0 (up to 2000) and 1–200 whole reps."};
      const shown = ({set}) => `${set.w} ${set.u} × ${set.r}`, logged = sets.map(shown).join(", ");
      if (request.setList.length !== sets.length)
        return stop(`${when[0].toUpperCase() + when.slice(1)} ${exercise.name} shows ${sets.length} logged ${sets.length === 1 ? "set" : "sets"} (${logged}), and you gave ${request.setList.length}. Add or remove a set first, then give me the numbers again.`);
      if (noWeights && noReps || request.setList.some(({weight}) => weight == null) && !noWeights || request.setList.some(({reps}) => reps == null) && !noReps)
        return {question:"Give the weight and reps for every set, or only the reps, or only the weights."};
      // A list of reps alone ("I did 8, 8 and 6") keeps each set's weight, and a list of weights keeps each set's reps.
      const list = request.setList.map(({weight, reps}, i) => ({weight:weight ?? Number(sets[i].set.w), reps:reps ?? Number(sets[i].set.r)}));
      const after = list.map(({weight, reps}) => `${weight} ${unit0} × ${reps}`);
      if (sets.every((row, i) => Number(row.set.w) === list[i].weight && Number(row.set.r) === list[i].reps))
        return stop(`${exercise.name} already shows ${after.join(", ")}.`);
      return {proposal:{...base, op:"history_strength_sets", setIndexes:sets.map(({index}) => index), weight:null, reps:null, unit:unit0,
        values:list.map(({weight, reps}) => ({w:weight, r:reps})),
        title:`Correct ${when} ${exercise.name}, all ${sets.length} sets`,
        rows:sets.map((row, i) => ({label:`Set ${i + 1}`, before:shown(row), after:after[i]})),
        reason:"Volume and personal records are recalculated. Future plan targets don’t change.", major:false,
        confirm:`I found ${when} ${exercise.name} logged as ${logged}. I’ll change it to ${after.join(", ")}. Is that right?`, label:`Sets 1–${sets.length}`}};
    }
    if (request.allSets && request.set == null && !cardioAsk) {
      const stop = text => ({invalid:`${text} Nothing changed.`, historyCorrectionNoWrite:true});
      if (sparse || !sets.every(({set}) => set.t === "n")) return stop("I couldn’t verify every recorded set. Open the workout in History and correct the sets there.");
      const unit0 = sets[0].set.u;
      if (!sets.every(({set}) => set.u === unit0)) return stop(`${exercise.name} has sets in more than one unit. Open the workout in History and correct the sets there.`);
      let weight = Number.isFinite(request.weight) ? request.weight : null, reps = Number.isInteger(request.reps) ? request.reps : null;
      if (request.bare != null && weight == null && reps == null) {
        // Read a bare number as the weight or the reps only when the logged sets make it plain; otherwise ask.
        const n = request.bare, ws = sets.map(({set}) => Number(set.w)), rs = sets.map(({set}) => Number(set.r));
        const weighted = ws.every(w => w > 0), maxReps = Math.max(...rs);
        const asWeight = weighted && n >= Math.min(...ws) / 2 && n <= Math.max(...ws) * 2 && n > maxReps * 3;
        const asReps = Number.isInteger(n) && n >= 1 && n <= Math.max(maxReps * 3, 30) && (!weighted || n < Math.min(...ws) / 2);
        if (asWeight === asReps) return {question:`Is ${n} the weight or the reps? Say “${n} ${unit0}” or “${n} reps”.`};
        if (asWeight) weight = n; else reps = n;
      }
      if (weight != null && !(weight > 0 && weight <= 2000) || reps != null && !(reps >= 1 && reps <= 200)) return {invalid:"Corrections need a weight above 0 (up to 2000) and 1–200 whole reps."};
      if (weight != null && request.unit && request.unit !== unit0) return {question:`Those sets were logged in ${unit0}. Give the corrected weight in ${unit0}.`};
      const shown = ({set}) => `${set.w} ${set.u} × ${set.r}`, after = ({set}) => `${weight ?? set.w} ${set.u} × ${reps ?? set.r}`;
      if (request.was != null && !sets.some(({set}) => Number(weight == null ? set.r : set.w) === request.was))
        return stop(`${when[0].toUpperCase() + when.slice(1)} ${exercise.name} shows ${sets.map(shown).join(", ")}, so none of the sets were ${request.was}${weight == null ? " reps" : ""}.`);
      if (sets.every(row => shown(row) === after(row))) return stop(`Every set of ${exercise.name} already shows ${weight == null ? `${reps} reps` : reps == null ? `${weight} ${unit0}` : `${weight} ${unit0} × ${reps}`}.`);
      const what = weight != null && reps != null ? `${weight} ${unit0} × ${reps}` : weight != null ? `${weight} ${unit0} and keep the reps` : `${reps} reps and keep the weights`;
      return {proposal:{...base, op:"history_strength_sets", setIndexes:sets.map(({index}) => index), weight, reps, unit:unit0,
        title:`Correct ${when} ${exercise.name}, all ${sets.length} sets`,
        rows:sets.map((row, i) => ({label:`Set ${i + 1}`, before:shown(row), after:after(row)})),
        reason:"Volume and personal records are recalculated. Future plan targets don’t change.", major:false,
        confirm:`I found ${when} ${exercise.name} with ${sets.length} logged ${sets.length === 1 ? "set" : "sets"} (${sets.map(shown).join(", ")}). I’ll change every set to ${what}. Is that right?`, label:`Sets 1–${sets.length}`}};
    }
    // "Yesterday's bench was 215, not 205": every working set had the same weight, so the new weight is for all of them.
    const first = sets[0]?.set;
    if (request.set == null && !sparse && !cardioAsk && sets.length > 1 && Number.isFinite(request.weight) && !Number.isInteger(request.reps)
        && sets.every(({set}) => set.t === "n" && set.u === first.u && Number(set.w) === Number(first.w))
        && (request.was == null || request.was === Number(first.w))) {
      const unit = request.unit || first.u || "lb", weight = request.weight;
      if (!(weight > 0 && weight <= 2000)) return {invalid:"Corrections need a weight above 0 (up to 2000) and 1–200 whole reps."};
      if (unit !== first.u) return {question:`Those sets were logged in ${first.u}. Give the corrected weight in ${first.u}.`};
      if (weight === Number(first.w)) return {invalid:`Every set already shows ${first.w} ${first.u}.`};
      const label = `Sets 1–${sets.length}`, word = unit === "lb" ? "pounds" : "kilograms";
      return {proposal:{...base, op:"history_strength_sets", setIndexes:sets.map(({index}) => index), weight, unit,
        title:`Correct ${when} ${exercise.name}, all ${sets.length} sets`,
        rows:sets.map(({set}, i) => ({label:`Set ${i + 1}`, before:`${set.w} ${set.u} × ${set.r}`, after:`${weight} ${unit} × ${set.r}`})),
        reason:"Only the weight changes; your reps stay as logged. Volume and personal records are recalculated. Future plan targets don’t change.", major:false,
        confirm:`I found ${when} ${exercise.name}. All ${sets.length} sets were logged at ${first.w} ${word}. I’ll change them to ${weight} ${word} and keep the reps. Is that right?`, label}};
    }
    // "Change the 205x7 on bench yesterday to 205x6": the set is the one logged with those numbers.
    if (request.fromSet && request.set == null) {
      const {weight:fw, reps:fr, unit:fu} = request.fromSet, shownSet = ({set}) => `${set.w} ${set.u} × ${set.r}`;
      const hits = sets.map((row, i) => ({...row, n:i + 1})).filter(({set}) => (fw == null || Number(set?.w) === fw) && Number(set?.r) === fr && (!fu || set.u === fu));
      const said = fw == null ? `${fr} ${fr === 1 ? "rep" : "reps"}` : `${fw}${fu ? " " + fu : ""} × ${fr}`;
      if (!hits.length) return {invalid:`${when[0].toUpperCase() + when.slice(1)} ${exercise.name} shows ${sets.map(shownSet).join(", ")}, so no set was ${said}. Nothing changed.`, historyCorrectionNoWrite:true};
      if (hits.length > 1) {
        const ns = hits.map(h => h.n), list = ns.length === 2 ? ns.join(" and ") : `${ns.slice(0, -1).join(", ")} and ${ns.at(-1)}`;
        return {question:`Sets ${list} of ${when} ${exercise.name} were ${ns.length === 2 ? "both" : "all"} ${said}. Which set should I correct?`};
      }
      request = {...request, set:hits[0].n};
    }
    const index = request.set === -1 ? sets.length - 1 : request.set ? request.set - 1 : sets.length === 1 ? 0 : null;
    if (index == null && !exactSparseTarget) return {question:`${exercise.name} has ${sets.length} logged sets. Which set should I correct?`};
    const target = exactSparseTarget || sets[index];
    if (!target) return {question:`${exercise.name} only has ${sets.length} logged ${sets.length === 1 ? "set" : "sets"}. Which set should I correct?`};
    const set = target.set;
    if (cardioAsk) {
      const scopeRow = exactSparseTarget ? `${set.interval ? "Round" : "Set"} ${exactSparseTarget.label}` : null;
      const rows = [], changes = {};
      if (Number.isFinite(request.distance)) {
        if (!(request.distance > 0 && request.distance <= 500)) return {invalid:"That distance isn’t realistic. Check the number."};
        changes.distance = {value:request.distance, unit:request.distanceUnit};
        rows.push({label:"Distance", before:set.dist ? String(set.dist) : "not recorded", after:`${request.distance} ${request.distanceUnit}`});
      }
      if (Number.isFinite(request.cardioMin)) {
        if (set.interval) return {question:`${exercise.name} was timed in rounds, so its time comes from each round. Open it in History to change a round.`};
        if (!(request.cardioMin >= 1 && request.cardioMin <= 600 && Number.isInteger(request.cardioMin * 2))) return {invalid:"A cardio time needs to be between 1 minute and 10 hours, in whole or half minutes."};
        const shown = Number(set.min) > 0 ? Math.round(Number(set.min) * 100) / 100 : null;
        if (request.was != null && shown != null && Math.round(shown) !== request.was && !Number.isFinite(request.distance))
          return {question:`${when[0].toUpperCase() + when.slice(1)} ${exercise.name} shows ${shown} min, not ${request.was}. Should it be ${request.cardioMin} min?`};
        if (shown === request.cardioMin) return {invalid:`${exercise.name} already shows ${shown} min.`};
        changes.minutes = request.cardioMin;
        const clock = m => m >= 60 ? `${Math.floor(m / 60)} hr${m % 60 ? ` ${Math.round(m % 60 * 100) / 100} min` : ""}` : `${m} min`;
        rows.push({label:"Time", before:shown != null ? clock(shown) : "not recorded", after:clock(request.cardioMin)});
      }
      if (Number.isFinite(request.heartRate)) {
        if (!(request.heartRate >= 30 && request.heartRate <= 240)) return {invalid:"Heart rate must be between 30 and 240 bpm."};
        changes.heartRate = request.heartRate;
        rows.push({label:"Average heart rate", before:set.hr ? `${set.hr} bpm` : "not recorded", after:`${request.heartRate} bpm`});
      }
      return {proposal:{...base, op:"history_cardio", setIndex:target.index, changes, title:`Correct ${when} ${exercise.name}${scopeRow ? ", " + scopeRow.toLowerCase() : ""}`, rows,
        reason:"Corrects the logged reading. Plans and future targets don’t change.", major:false,
        confirm:`I found ${when} ${exercise.name}${scopeRow ? ", " + scopeRow.toLowerCase() : ""}. I’ll change ${rows.map(r => `${r.label.toLowerCase()} from ${r.before} to ${r.after}`).join(" and ")}. Is that right?`}};
    }
    // A bare number for one set: reps when it matches how the set reads, the weight when it's near the logged weight.
    if (request.bareWeight && !Number.isInteger(request.reps) && Number.isFinite(request.weight)) {
      const n = request.weight, w = Number(set.w), r = Number(set.r);
      let asReps;
      if (request.was != null && request.was === r && request.was !== w) asReps = true;
      else if (request.was != null && request.was === w && request.was !== r) asReps = false;
      else {
        const reps = Number.isInteger(n) && n >= 1 && n <= 30 && !(w > 0 && n >= w / 2), weight = w > 0 && n >= w / 2 && n <= w * 2;
        if (reps === weight) return {question:`Is ${n} the weight or the reps for that set? Say “${n} ${set.u || "lb"}” or “${n} reps”.`};
        asReps = reps;
      }
      if (asReps) { const {weight, unit, bareWeight, ...rest} = request; request = {...rest, reps:n}; }
    }
    const unit = request.unit || set.u || "lb";
    const weight = Number.isFinite(request.weight) ? request.weight : Number(set.w);
    const reps = Number.isInteger(request.reps) ? request.reps : Number(set.r);
    if (!(weight > 0 && weight <= 2000) || !(Number.isInteger(reps) && reps >= 1 && reps <= 200))
      return {invalid:"Corrections need a weight above 0 (up to 2000) and 1–200 whole reps."};
    if (unit !== set.u) return {question:`That set was logged in ${set.u}. Give the corrected weight in ${set.u}.`};
    const ordinal = exactSparseTarget?.label ?? index + 1;
    if (weight === Number(set.w) && reps === Number(set.r)) return {invalid:`Set ${ordinal} already shows ${set.w} ${set.u} for ${set.r} reps.`};
    const label = `Set ${ordinal}`;
    return {proposal:{...base, op:"history_strength", setIndex:target.index, weight, reps, unit,
      title:`Correct ${when} ${exercise.name}, ${label.toLowerCase()}`,
      rows:[{label, before:`${set.w} ${set.u} × ${set.r}`, after:`${weight} ${unit} × ${reps}`}],
      reason:"Volume and personal records are recalculated. Future plan targets don’t change.", major:false,
      confirm:`I found ${when} ${exercise.name}. You recorded ${set.r} reps at ${set.w} ${set.u === "lb" ? "pounds" : "kilograms"} for set ${ordinal}. I’ll correct that to ${reps} reps at ${weight} ${unit === "lb" ? "pounds" : "kilograms"}. Is that right?`}};
  }

  // -------- program changes --------
  // Weeks a scope touches. Splits phases so weeks outside the range keep their exact templates.
  /* Did the athlete really agree to this change? The model copies their words; the app checks that those words are in
     their latest message, aren't a question, and that Coach had already talked about these exercises (or days) before
     it. Otherwise the change is still offered, with its review card. talk: [{role, content}], oldest first. */
  const NOUN_ENDINGS = [["ies", "y"], ["yes", "y"], ["sses", "ss"], ["ches", "ch"], ["ss", "ss"], ["s", ""]];
  const singular = w => { const [end, to] = NOUN_ENDINGS.find(([e]) => w.length > e.length + 1 && w.endsWith(e)) || ["", ""]; return end ? w.slice(0, -end.length) + to : w; };
  // planned: names already in their plan. newDay: the call only fills a weekday the plan doesn't use yet.
  function agreementHolds(words, call, talk, {theirPick = false, planned = [], newDay = false} = {}) {
    const flat = t => normalize(String(t || "").replace(/[’‘]/g, "'")).replace(/[^\p{L}\p{N}' ]/gu, " ").replace(/\s+/g, " ").trim(), split = t => flat(t).split(" ").map(singular);
    const said = flat(words), list = (talk || []).filter(m => m?.content), at = list.findLastIndex(m => m.role === "user");
    if (said.length < 2 || String(words).includes("?") || at < 1 || !` ${flat(list[at].content)} `.includes(` ${said} `)) return false;
    const coachSaid = new Set(list.slice(Math.max(0, at - 8), at).filter(m => m.role === "assistant").flatMap(m => split(m.content)));
    if (!coachSaid.size) return false;
    const discussed = name => { const parts = split(name).filter(w => w.length > 2); return parts.length > 0 && parts.filter(w => coachSaid.has(w)).length * 2 >= parts.length; };
    // They named it themselves ("no, lunges"): the exercise's own noun is in their message.
    const theirs = new Set(split(list[at].content));
    const settled = name => discussed(name) || theirs.has(split(String(name).split(/[(—]/)[0]).at(-1));
    const moves = [...(call?.operations || []), ...(call?.days || []).flatMap(d => d?.items || []), ...(call?.exercises || [])].filter(x => x && typeof x === "object");
    const held = new Set(planned.map(flat));
    const fresh = moves.filter(x => x.to || !["remove", "prescribe", "order", "move", "update"].includes(x.op)).map(x => x.to || x.exercise || x.name).filter(n => typeof n === "string" && !held.has(flat(n)));
    // They left the choice to Coach after talking ("the one you'd pick"): up to two new exercises, named in the saved message, with Undo.
    // The same goes for one day they told Coach to fill, and for a week laid out in full with a detail or two filled in.
    const known = fresh.filter(settled).length, days = new Set([...(call?.days || []).map(d => d?.day), ...(call?.operations || []).map(o => o?.day)].filter(Boolean)).size;
    if (fresh.length) return known === fresh.length || fresh.length >= 5 && known >= fresh.length * 0.8 || days === 1 && newDay && fresh.length <= 8 || theirPick && (fresh.length <= 2 || days === 1 && fresh.length <= 8);
    const about = [...moves.map(x => x.exercise || x.name || x.from), ...(call?.days || []).map(d => typeof d === "string" ? d : d?.day), call?.fromDay, call?.toDay, String(call?.action || "").split("_")[0]].filter(n => typeof n === "string" && n);
    // Something already in the plan ("rest longer on bench", "take squats out"): any word of its name in the talk is enough.
    const mentioned = name => settled(name) || split(name).some(w => w.length > 2 && (coachSaid.has(w) || theirs.has(w)));
    return call ? about.some(mentioned) || (call.days || []).length > 0 && planned.some(mentioned) : true;
  }
  function weekRange(program, scope, currentWeek, week) {
    const total = program.weeksTotal || Math.max(...program.blocks.flatMap(b => b.weeks));
    if (scope === "week" || scope === "tomorrow" || scope === "date") return [week, week];
    if (scope === "phase") {
      const block = program.blocks.find(b => b.weeks.includes(currentWeek));
      if (!block) return [currentWeek, currentWeek];
      // A one-week edit or a deload week splits a phase into pieces with the same name; the phase runs on
      // through them until a differently named phase starts.
      const order = [...program.blocks].sort((x, y) => Math.min(...x.weeks) - Math.min(...y.weeks));
      let end = Math.max(...block.weeks);
      for (const next of order.slice(order.indexOf(block) + 1)) {
        if (Math.min(...next.weeks) !== end + 1) break;
        const same = next.name === block.name, deload = /deload/i.test(next.name || "") && !/deload/i.test(block.name || "");
        if (!same && !deload) break;
        if (deload && !order.slice(order.indexOf(next) + 1).some(b => Math.min(...b.weeks) === Math.max(...next.weeks) + 1 && b.name === block.name)) break;
        end = Math.max(...next.weeks);
      }
      return [currentWeek, end];
    }
    return [currentWeek, total];
  }
  function isolateWeeks(program, from, to) {
    const blocks = [];
    for (const block of program.blocks) {
      const groups = [block.weeks.filter(w => w < from), block.weeks.filter(w => w >= from && w <= to), block.weeks.filter(w => w > to)];
      groups.forEach((weeks, g) => { if (weeks.length) blocks.push({...clone(block), weeks, _target:g === 1}); });
    }
    return blocks;
  }
  const finish = blocks => blocks.map(b => { const {_target, ...rest} = b; return rest; });
  function parseFuturePhaseTarget(raw){
    const t=normalize(raw).replace(/^(?:(?:hey |ok |okay )?coach[:,]? )?(?:(?:can|could|would) you )?(?:please )?/,"");
    const day="("+DAYS.join("|")+")", phase="(warm[ -]?up|cool[ -]?down)", minutes="(\\d+(?:\\.\\d+)?|[a-z]+)";
    const suffix=' min(?:ute)?s? (?:going forward|moving forward|from now on)$';
    const a=new RegExp("^set "+day+"'s "+phase+" (?:timer )?target to "+minutes+suffix).exec(t)
      ||new RegExp("^change "+day+"'s "+phase+" (?:timer )?target to "+minutes+suffix).exec(t);
    const b=!a&&new RegExp("^(?:set|change) (?:every |all )?future "+day+"(?:'s)? "+phase+" (?:timer )?target to "+minutes+" min(?:ute)?s?$").exec(t);
    const hit=a||b;
    if(!hit)return null;
    const value=num(hit[3]);
    return {weekday:DAYS.indexOf(hit[1]),phase:hit[2].startsWith("warm")?"warmup":"cooldown",
      minutes:Number.isFinite(value)?value:null,invalid:!Number.isInteger(value)||value<1||value>15};
  }
  function planFuturePhaseTarget(program,{weekday,phase,minutes,firstWeek,activity,activityLabel,routine,readRoutine,routineText}){
    const steps=routine!==undefined,movement=activity!==undefined,field=steps?"phaseRoutines":movement?"phaseActivities":"phaseTargets";
    const selected=steps?routine:movement?activity:minutes, validActivity=id=>CARDIO_SPLIT_NAMES.slice(0,3).some(x=>x[1]===id);
    const numeric=n=>Number.isInteger(n)&&n>=1&&n<=15;
    const clean=n=>{
      if(!steps)return (movement?validActivity(n):numeric(n))?n:null;
      if(typeof readRoutine!=="function"||!Array.isArray(n)||n.some(row=>!row))return null;
      try{return readRoutine(phase,n);}catch{return null;}
    };
    const wanted=clean(selected);
    if(!Number.isInteger(weekday)||weekday<0||weekday>6||!["warmup","cooldown"].includes(phase)||
       !wanted||!Number.isInteger(firstWeek)||firstWeek<1)
      return {invalid:steps?"Choose one weekday and two or three different activities with exact whole minutes.":movement?"Choose one weekday and one of the supported opening activities.":"Choose one weekday and a whole number from 1 to 15 minutes."};
    const total=program?.weeksTotal;
    if(!Number.isInteger(total)||firstWeek>total||!Array.isArray(program?.blocks))
      return {invalid:"This program has no future workouts to edit. Nothing changed."};
    const blocks=isolateWeeks(program,firstWeek,total), rows=[];
    const display=n=>steps?(routineText?.(n)||"Coach suggestion"):movement?(activityLabel?.(n)||n||"Coach suggestion"):(n?`${n} min`:"No saved target");
    let count=0;
    for(const b of blocks.filter(x=>x._target)){
      const matches=b.days.filter(d=>d.dow===weekday);
      if(matches.length!==1||!Array.isArray(matches[0].items)||!matches[0].items.some(item=>item&&item.kind!=="rest"&&item.kind!=="warmup"))continue;
      const day=matches[0], current=day[field]?.version===1?day[field]:{};
      const before=clean(current[phase]);
      if(steps?JSON.stringify(before)===JSON.stringify(wanted):before===wanted)continue;
      day[field]=steps?{...current,version:1,[phase]:wanted}:{version:1,warmup:clean(current.warmup),cooldown:clean(current.cooldown),[phase]:wanted};
      count+=b.weeks.length;
      if(rows.length<6)rows.push({label:day.name||"Workout day",before:display(before),after:display(wanted)});
    }
    if(!count)return {invalid:"There’s no future workout on that weekday with a different phase setting. Nothing changed."};
    return {count,rows,next:{...program,blocks:finish(blocks)}};
  }
  function planFuturePhaseRoutineBundle(program,{weekday,firstWeek,routines,readRoutine,routineText}={}){
    const phases=["warmup","cooldown"];
    const clean=(phase,rows)=>{
      if(!Array.isArray(rows)||rows.some(row=>!row)||typeof readRoutine!=="function")return null;
      try{return readRoutine(phase,rows);}catch{return null;}
    };
    const wanted=Object.fromEntries(phases.map(phase=>[phase,clean(phase,routines?.[phase])]));
    if(!Number.isInteger(weekday)||weekday<0||weekday>6||!Number.isInteger(firstWeek)||firstWeek<1||
       phases.some(phase=>!wanted[phase]))
      return {invalid:"Choose one weekday and two or three different activities with exact whole minutes for each sequence. Nothing changed."};
    const total=program?.weeksTotal;
    if(!Number.isInteger(total)||firstWeek>total||!Array.isArray(program?.blocks)||program.blocks.some(block=>!Array.isArray(block?.weeks)))
      return {invalid:"This program has no future workouts to edit. Nothing changed."};
    const groups=program.blocks.map(block=>({original:block, split:isolateWeeks({blocks:[block]},firstWeek,total)}));
    const blocks=groups.flatMap(group=>group.split),changed=new Set(),rows=[],weeks=new Set();
    // Each future occurrence must resolve to one block and one eligible day.
    const occurrences=new Map();
    for(const block of blocks.filter(block=>block._target))
      for(const week of block.weeks)occurrences.set(week,(occurrences.get(week)||0)+1);
    if([...occurrences].some(([week,count])=>!Number.isInteger(week)||count!==1))
      return {invalid:"Some future workouts overlap in your saved plan. I didn’t change either sequence."};
    const display=value=>routineText?.(value)||"Coach suggestion";
    for(const block of blocks.filter(block=>block._target)){
      const matches=Array.isArray(block.days)?block.days.filter(day=>day?.dow===weekday):[];
      if(matches.length>1)return {invalid:"More than one workout uses that weekday in a future week. I didn’t change either sequence."};
      if(matches.length!==1||!Array.isArray(matches[0].items)||
         !matches[0].items.some(item=>item&&item.kind!=="rest"&&item.kind!=="warmup"))continue;
      const day=matches[0], current=day.phaseRoutines?.version===1?day.phaseRoutines:{};
      const before=Object.fromEntries(phases.map(phase=>[phase,clean(phase,current[phase])]));
      if(phases.every(phase=>JSON.stringify(before[phase])===JSON.stringify(wanted[phase])))continue;
      day.phaseRoutines={...current,version:1,...clone(wanted)};
      changed.add(block);
      for(const week of block.weeks)weeks.add(week);
      if(rows.length<6)for(const phase of phases)rows.push({
        label:`${day.name||"Workout day"} · ${phase==="warmup"?"Warm-up":"Cool-down"}`,
        before:display(before[phase]),after:display(wanted[phase])
      });
    }
    if(!weeks.size)return {invalid:"There’s no future workout on that weekday with different phase sequences. Nothing changed."};
    return {count:weeks.size,rows,next:{...program,blocks:groups.flatMap(({original,split})=>split.some(block=>changed.has(block))?finish(split):[clone(original)])},weeks:[...weeks].sort((a,b)=>a-b)};
  }
  const itemName = (item, library) => item.ex || library.find(x => x.id === item.exId)?.n || item.exId;

  // Replace one exercise. Sets and reps carry over; the old load does not (different movement, different strength).
  // Two exercise names share a real word ("Back squat" / "Dumbbell split squat"), ignoring equipment words.
  function sharesNameWord(a, b) {
    const words = n => new Set(String(n || "").toLowerCase().split(/[^a-z]+/).map(w => w.replace(/s$/, ""))
      .filter(w => w.length >= 4 && !["barbell", "dumbbell", "cable", "machine", "kettlebell", "single", "seated", "standing"].includes(w)));
    const x = words(a);
    return [...words(b)].some(w => x.has(w));
  }
  function planReplace(program, {fromId, toId, scope, currentWeek, week = currentWeek, dow = null, validateMovement,
    conversion = null}, library) {
    const to = library.find(x => x.id === toId), from = library.find(x => x.id === fromId);
    if (!to || !from) return {invalid:"I couldn’t find that exercise in the library."};
    if (fromId === toId) return {invalid:`Your plan already uses ${to.n}.`};
    const fromCardio = from.p === "cardio", toCardio = to.p === "cardio";
    if (fromCardio !== toCardio) {
      if (toCardio && !(Number.isInteger(conversion?.minutes) && conversion.minutes >= 1 && conversion.minutes <= 180))
        return {invalid:"A strength-to-cardio replacement needs an explicit cardio duration from 1 to 180 minutes."};
      if (!toCardio && !(Number.isInteger(conversion?.sets) && conversion.sets >= 1 && conversion.sets <= 10 &&
          /^\d{1,2}(?:\s*[-–]\s*\d{1,2})?$/.test(String(conversion?.reps || "")) &&
          String(conversion.reps).split(/[-–]/).every(value => Number(value) >= 1 && Number(value) <= 50)))
        return {invalid:"A cardio-to-strength replacement needs explicit sets (1–10) and reps (1–50)."};
    }
    const [a, b] = weekRange(program, scope, currentWeek, week);
    const blocks = isolateWeeks(program, a, b), rows = [];
    let count = 0;
    for (const block of blocks.filter(x => x._target)) for (const day of block.days) {
      if (dow != null && day.dow !== dow) continue;
      for (const item of [...day.items]) {
        if (item.exId !== fromId) continue;
        const concern = validateMovement?.({exercise:to, day, operation:"replace", from});
        if (concern) return {invalid:String(concern)};
        count++;
        if (day.items.some(other => other !== item && other.exId === toId)) {
          // The day already has the new exercise: drop the old one instead of doubling the new one.
          day.items.splice(day.items.indexOf(item), 1);
          if (rows.length < 6) rows.push({label:`${day.name} · week${block.weeks.length > 1 ? "s" : ""} ${block.weeks[0]}${block.weeks.length > 1 ? "–" + block.weeks.at(-1) : ""}`,
            before:`${itemName(item, library)} ${item.sets}×${item.reps}`, after:`removed (this day already has ${to.n})`});
          continue;
        }
        const before = `${itemName(item, library)} ${item.sets}×${item.reps}${item.load ? " · " + item.load : ""}`;
        const oldRows = fromCardio ? null : activeSetTargets(item);
        const workingSets = oldRows?.filter(row => row.t !== "w").length;
        if (fromCardio !== toCardio) {
          item.kind = toCardio ? "cardio" : "acc";
          item.setTargets = undefined;
          item.tempo = undefined;
          item.load = "";
          if (toCardio) {
            item.sets = 1;
            item.reps = `${conversion.minutes} min`;
            item.rest = 0;
            item.load = "";
          } else {
            item.sets = conversion.sets;
            item.reps = String(conversion.reps);
            item.rest = Number.isInteger(conversion.rest) && conversion.rest >= 15 && conversion.rest <= 600 ? conversion.rest : 90;
          }
        } else if (workingSets) item.sets = workingSets;
        delete item.setTargets;
        item.exId = to.id; item.ex = to.n;
        if (fromCardio === toCardio) item.load = "";
        item.note = toCardio
          ? fromCardio
            ? `Replaced ${from.n}: keep the planned duration and use a comfortable effort on the new equipment.`
            : `Replaced ${from.n}: use a comfortable effort for ${conversion.minutes} minutes.`
          : `Replaced ${from.n}: find a starting weight that leaves 2–3 reps in reserve.`;
        if (rows.length < 6) rows.push({label:`${day.name} · week${block.weeks.length > 1 ? "s" : ""} ${block.weeks[0]}${block.weeks.length > 1 ? "–" + block.weeks.at(-1) : ""}`,
          before, after:`${to.n} ${item.sets}×${item.reps} · start by feel`});
      }
    }
    if (!count) {
      // Point to the plan's own lift with the same movement pattern ("squats" when the plan has split squats), so
      // the answer is a question, not a dead end (run 10, c016). Matched on library data, not on wording.
      const same = [...new Set(program.blocks.flatMap(bl => (bl.days || []).flatMap(d => (d.items || [])
        .map(i => library.find(x => x.id === i.exId)).filter(x => x && x.id !== from.id && x.p !== "cardio" && (from.p && x.p === from.p ||
          from.m && x.m === from.m && sharesNameWord(from.n, x.n))).map(x => x.n))))];
      const hint = same.length ? ` Did you mean ${same.slice(0, 2).join(" or ")}?` : "";
      return {invalid:`${from.n} isn’t in ${scope === "program" ? "the rest of your program" : "that part of your plan"}.${hint}`};
    }
    return {next:{...clone(program), blocks:finish(blocks)}, rows, count, weeks:[a, b]};
  }

  // A machine or rack that can't load what the plan asks. The cap is equipment, not the person's strength.
  const e1rm = (w, r) => w * (1 + r / 30);
  function planEquipmentCap({exercise, weight, reps, sets, unit, cap, goal = "strength"}, library, available = null) {
    if (!(cap > 0) || !(weight > 0)) return {invalid:"Give the equipment maximum and the planned weight."};
    if (weight <= cap) return {fits:true};
    const ok = x => !available || !x.e || x.e.split("|").some(alt => alt.split("+").every(k => k === "bw" || available.includes(k)));
    const options = [];
    const goalWord = goal === "size" ? "muscle size" : goal === "endurance" ? "endurance" : "strength";
    // Option: single-limb version on the same equipment — the cap now loads one side.
    const unilateral = library.find(x => x.id !== exercise.id && x.p === exercise.p && /single[- ](?:leg|arm)|one[- ]arm/i.test(x.n) && ok(x))
      || library.find(x => x.id !== exercise.id && (exercise.p === "legpress" || exercise.p === "squat") && x.p === "lunge" && ok(x) && /split squat/i.test(x.n));
    if (unilateral) {
      const perSide = Math.min(cap, Math.round(weight / 2 / 5) * 5 + 5 * Math.round(weight / 100));
      options.push({id:"unilateral", exerciseId:unilateral.id, exerciseName:unilateral.n, sets, reps:`${reps} each side`, weight:Math.min(perSide, cap), unit,
        summary:`${unilateral.n}: ${sets}×${reps} each side, about ${Math.min(perSide, cap)} ${unit} per side`,
        why:perSide>weight/2?`The suggested per-side load is above half of ${weight} ${unit}, but machine loading and effort aren’t directly equivalent. Start with a controllable load within the ${cap} ${unit} limit.`:
          `Training one side at a time is another way to use this machine. The ${cap} ${unit} limit may not feel like your usual bilateral load. Use a controllable starting weight; the limit isn’t a target.`});
    }
    // Option: same machine at the cap with more reps, a slower lowering and longer rest.
    const needed = Math.ceil(30 * (e1rm(weight, reps) / cap - 1));
    const capped = Math.min(Math.max(needed, reps + 2), 15);
    const exact = needed <= 15;
    options.push({id:"reps", exerciseId:exercise.id, exerciseName:exercise.n, sets, reps:`${capped}`, weight:cap, unit, tempo:"3-second lowering", rest:120,
      summary:`${exercise.n}: ${sets}×${capped} at ${cap} ${unit}, 3-second lowering, 2 min rest`,
      why:exact ? `${cap} ${unit} for ${capped} reps is a similar effort to ${weight} ${unit} for ${reps}.`
        : `This is still hard work, but ${cap} ${unit} for ${capped} reps is not the same heavy ${goalWord} stimulus as ${weight} ${unit} for ${reps}.`});
    const recommended = goal === "strength" && unilateral ? "unilateral" : "reps";
    options.sort((x, y) => Number(y.id === recommended) - Number(x.id === recommended));
    return {options, recommended,
      note:`I’ll treat ${cap} ${unit} as this gym’s ${exercise.n} limit, not your strength limit. A better-equipped gym keeps your normal targets.`};
  }

  function cardioSeconds(reps) {
    reps = String(reps || "").trim();
    const clock = reps.match(/^(\d+):([0-5]\d)(?=\s|$)/);
    const duration = reps.match(/^(\d+(?:\.\d+)?)\s*[-–]?\s*(seconds?|secs?|s|minutes?|mins?|m)\b/i);
    const seconds = clock ? Number(clock[1]) * 60 + Number(clock[2]) : duration &&
      Math.round(Number(duration[1]) * (/^m/i.test(duration[2]) ? 60 : 1));
    return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : 0;
  }
  function cardioInterval(target) {
    // A cardio station in a circuit is one round at a time: its rest is the circuit's, not recovery between intervals.
    if (target?.group || target?.station) return null;
    const work = cardioSeconds(target?.reps);
    const recovery = Number(target?.rest);
    if (work && Number.isSafeInteger(recovery) && recovery > 0) {
      return {work, recovery};
    }
    return null;
  }

  const nodePhases=typeof module==="object"&&module.exports?require("./workout-phases.js"):null;
  const routineMinutes=rows=>rows?.reduce((sum,row)=>sum+row.minutes,0)||0;
  function plannedPhaseMinutes(day){
    const phases=nodePhases||root.RWWorkoutPhases;
    const targets=phases?.scheduledTargets(day), routines=phases?.scheduledRoutines(day);
    const authored=phases?.scheduledWarmup(day)?.steps||[];
    const written=authored.reduce((sum,row)=>sum+cardioSeconds(row.duration)/60,0);
    const warmup=Math.max(targets?.warmup||0,routineMinutes(routines?.warmup),
      written||((day?.items||[]).some(item=>item?.kind==="warmup")?10:0));
    const cooldown=Math.max(targets?.cooldown||0,routineMinutes(routines?.cooldown));
    const betweenLifts=(day?.items||[]).reduce((sum,item)=>{
      const steps=phases?.scheduledExercisePhaseRoutines(item);
      return sum+routineMinutes(steps?.warmup)+routineMinutes(steps?.cooldown);
    },0);
    return warmup+cooldown+betweenLifts;
  }
  function estimateDayMinutes(day,{includePhases=true}={}) {
    let total=0,lastRest=0;
    for(const item of day?.items||[]){
      if(!item||item.kind==="warmup"||item.kind==="rest")continue;
      const sets=Number(item.sets)>0?Number(item.sets):3;
      total+=1.5;
      if(item.kind==="cardio"){
        const seconds=cardioSeconds(item.reps);
        const interval=cardioInterval(item);
        total+=sets*(seconds?(seconds+(interval?.recovery||(item.group?Number(item.rest)||0:0)))/60:1.5);
      }else{
        lastRest=(item.rest==null||item.rest===""?90:Math.max(0,Number(item.rest)||0))/60;
        total+=sets*(.75+lastRest);
      }
    }
    return Math.ceil(total-lastRest+(includePhases?plannedPhaseMinutes(day):0));
  }

  const mainPatterns=new Set(["squat","legpress","hpush","hpull","hrow","hinge","vpush","vpull"]);
  function protectedTimeRows(day,library){
    const primary=day.items.filter(item=>item.kind==="main");
    if(!primary.length){
      const strength=day.items.filter(item=>item.kind==="strength");
      const first=strength.find(item=>mainPatterns.has(library.find(row=>row.id===item.exId)?.p))||strength[0];
      if(first)primary.push(first);
    }
    return new Set([...primary,...day.items.filter(item=>item.kind==="warmup"||item.kind==="rest"||item.group||item.setTargets)]);
  }
  function planShorten(program, {minutes, scope = "program", currentWeek, week = currentWeek, dow = null}, library) {
    if (!(minutes >= 15 && minutes <= 240)) return {invalid:"Give a time between 15 minutes and 4 hours."};
    const [a, b] = weekRange(program, scope, currentWeek, week);
    const blocks = isolateWeeks(program, a, b), rows = [];
    for (const block of blocks.filter(x => x._target)) for (const day of block.days) {
      if (dow != null && day.dow !== dow) continue;
      const before = estimateDayMinutes(day);
      if (before <= minutes) continue;
      const trimmed = [];
      // Keep primary lifts, grouped work and authored per-set prescriptions intact.
      const protectedRows=protectedTimeRows(day,library);
      const accessories=day.items.filter(item=>!protectedRows.has(item)).reverse();
      // A maximum duration is a constraint, not a request to throw away useful
      // work. Reclaim avoidable transition time before reducing volume: long
      // accessory rests are the least costly place to make a session fit, while
      // primary-lift recovery remains protected below.
      for (const item of accessories) {
        if (item.kind !== "cardio" && !item.group && Number(item.rest) > 90) {
          item.rest = 90;
          trimmed.push(`${itemName(item, library)} rest to 90s`);
        }
      }
      for (const item of accessories) {
        while (estimateDayMinutes(day) > minutes && Number(item.sets) > 2) { item.sets = Number(item.sets) - 1; trimmed.push(`${itemName(item, library)} to ${item.sets} sets`); }
      }
      for (const item of accessories) {
        if (estimateDayMinutes(day) <= minutes) break;
        if(item.kind==="cardio"&&Number(item.sets)===1&&!cardioInterval(item)&&/^\d+\s*min/i.test(String(item.reps))){
          const m = Number(/^(\d+)/.exec(item.reps)[1]), cut = Math.max(10, m - (estimateDayMinutes(day) - minutes));
          if (cut < m) { item.reps = `${cut} min`; trimmed.push(`${itemName(item, library)} to ${cut} min`); continue; }
        }
        if(day.items.filter(row=>row.kind!=="warmup"&&row.kind!=="rest").length===1)break;
        day.items.splice(day.items.indexOf(item), 1); trimmed.push(`remove ${itemName(item, library)}`);
      }
      for (const item of day.items) if (item.kind === "main" && !item.group && !item.setTargets && estimateDayMinutes(day) > minutes && Number(item.rest) > 150) { item.rest = 150; trimmed.push(`${itemName(item, library)} rest to 2.5 min`); }
      const after=estimateDayMinutes(day);
      if(after>minutes)return {invalid:`${day.name} still takes about ${after} minutes with the main work and saved phase times. Choose more than ${minutes} minutes or review the workout in Plans.`};
      if (trimmed.length && rows.length < 8) rows.push({label:`${day.name} (weeks ${block.weeks[0]}–${block.weeks.at(-1)})`, before:`about ${before} min`,
        after:`about ${after} min: ${[...new Set(trimmed)].slice(0, 4).join(", ")}`});
    }
    if (!rows.length) return {invalid:`Your planned workouts already fit in about ${minutes} minutes.`};
    return {next:{...clone(program), blocks:finish(blocks)}, rows, weeks:[a, b]};
  }

  // "Change my five-day program to four days": drop the lightest day and move its main lifts to the lightest remaining days.
  function planDays(program, {days, currentWeek}, library) {
    if (!(Number.isInteger(days) && days >= 1 && days <= 7)) return {invalid:"Choose between 1 and 7 training days."};
    const [a, b] = weekRange(program, "program", currentWeek, currentWeek);
    const blocks = isolateWeeks(program, a, b), rows = [];
    for (const block of blocks.filter(x => x._target)) {
      const workDays = block.days.filter(d => d.items.some(i => i.kind !== "warmup"));
      if (workDays.length <= days) continue;
      while (block.days.filter(d => d.items.some(i => i.kind !== "warmup")).length > days) {
        const live = block.days.filter(d => d.items.some(i => i.kind !== "warmup"));
        const weight = d => d.items.filter(i => i.kind === "main").length * 3 + d.items.length;
        const drop = live.reduce((x, y) => weight(y) < weight(x) ? y : x);
        const keep = live.filter(d => d !== drop);
        const moved = [];
        for (const item of drop.items.filter(i => i.kind === "main" || i.kind === "cardio")) {
          const host = keep.reduce((x, y) => estimateDayMinutes(y) < estimateDayMinutes(x) ? y : x);
          if (host.items.some(i => i.exId === item.exId)) continue;
          host.items.push({...clone(item), note:[item.note, `Moved from ${drop.name}.`].filter(Boolean).join(" ")});
          moved.push(`${itemName(item, library)} → ${host.name}`);
        }
        block.days.splice(block.days.indexOf(drop), 1);
        rows.push({label:`${block.name} (weeks ${block.weeks[0]}–${block.weeks.at(-1)})`, before:`${live.length} days incl. ${drop.name} (${DAYS[drop.dow].slice(0, 3)})`,
          after:`${live.length - 1} ${live.length - 1 === 1 ? "day" : "days"}${moved.length ? "; " + moved.join(", ") : "; its accessories are dropped"}`});
      }
    }
    if (!rows.length) return {invalid:`Your plan already has ${days} or fewer training days a week.`};
    return {next:{...clone(program), blocks:finish(blocks)}, rows, weeks:[a, b]};
  }

  // Change how an exercise is prescribed (load, sets, reps, rest, tempo note) within a scope.
  function planPrescription(program, {exId, changes, scope = "program", currentWeek, week = currentWeek, dow = null, occurrence = null, day:wantDay = null}, library) {
    const allowed = {};
    if (changes.sets != null) { const n = Number(changes.sets), top = changes.intervalRounds ? 60 : 10; if (!(Number.isInteger(n) && n >= 1 && n <= top)) return {invalid:changes.intervalRounds ? "Interval rounds must be 1–60." : "Sets must be 1–10."}; allowed.sets = n; }
    if (changes.reps != null) { const r = String(changes.reps).trim(); if (!(changes.intervalRounds && r === `${Number.parseInt(r, 10)} s hard`) && !/^\d{1,3}(?:\s*[-–]\s*\d{1,3})?(?: each side| min| sec)?$/.test(r)) return {invalid:"Reps must look like 8, 8-10 or 20 min."}; allowed.reps = r; }
    if (changes.rest != null) { const s = Number(changes.rest); if (!(s >= 0 && s <= 600)) return {invalid:"Rest must be 0–600 seconds."}; allowed.rest = s; }
    if (changes.load != null) {
      const l = String(changes.load).trim();
      if (l && !/^(?:\d{1,4}(?:\.\d{1,2})? ?(?:lb|kg)|rpe ?\d(?:\.5)?|\d{1,3} ?% ?(?:1rm|e1rm)?|bodyweight)$/i.test(l)) return {invalid:"Load must be a weight like 185 lb, RPE 8 or 75%."};
      if (/^(\d+(?:\.\d+)?) ?(lb|kg)$/i.test(l) && Number(/^\d+(?:\.\d+)?/.exec(l)[0]) > 2000) return {invalid:"That weight is not realistic."};
      allowed.load = l;
    }
    if (changes.note != null) allowed.note = String(changes.note).replace(/[\p{Cc}<>]/gu, "").slice(0, 160);
    if (!Object.keys(allowed).length) return {invalid:"Nothing to change."};
    const [a, b] = weekRange(program, scope, currentWeek, week);
    const blocks = isolateWeeks(program, a, b), rows = [];
    let count = 0;
    for (const block of blocks.filter(x => x._target)) for (const day of block.days) {
      if (!dayMatches(day, dow, wantDay)) continue;
      // One copy of a repeated exercise ("only the second ride"), or every copy when none is named.
      const only = occurrence == null ? -1 : nthItemIndex(day.items, exId, occurrence);
      if (occurrence != null && only < 0) continue;
      for (const [index, item] of day.items.entries()) {
        if (item.exId !== exId || (occurrence != null && index !== only)) continue;
        const before = `${item.sets}×${item.reps}${item.load ? " · " + item.load : ""}${item.rest ? ` · ${item.rest}s rest` : ""}`;
        if (allowed.note) { item.note = [item.note, allowed.note].filter(Boolean).join(" ").slice(0, 200); }
        for (const k of ["sets", "reps", "rest", "load"]) if (k in allowed) item[k] = allowed[k];
        count++;
        if (rows.length < 6) rows.push({label:`${itemName(item, library)} · ${day.name}, week${block.weeks.length > 1 ? "s" : ""} ${block.weeks[0]}${block.weeks.length > 1 ? "–" + block.weeks.at(-1) : ""}`,
          before, after:`${item.sets}×${item.reps}${item.load ? " · " + item.load : ""}${item.rest ? ` · ${item.rest}s rest` : ""}${allowed.note ? " · " + allowed.note : ""}`});
      }
    }
    if (!count) return {invalid:"That exercise isn’t in that part of your plan."};
    return {next:{...clone(program), blocks:finish(blocks)}, rows, count, weeks:[a, b]};
  }

  // -------- individual planned sets --------
  // "Increase all my weights by 5 lb", "add 10 lb to every lift", "lower all my main lifts by 10%": every planned
  // weight at once. kind is "main" or "acc" when said; scope is null when unsaid ("week" or "program" otherwise).
  function parseBulkLoad(text) {
    const t = listWords(text);
    if (!t || String(text).includes("?") || ADVICE.test(t)) return null;
    let body = t, scope = null, nextWeek = false;
    const s = / (from now on|going forward|for good|permanently|every week|each week|for the rest of (?:the |my |this )?(?:program|plan)|this week only|this week|next week only|next week|for next week)$/.exec(body);
    if (s) { body = body.slice(0, s.index); scope = tailScope(s[1]); nextWeek = /next week/.test(s[1]); }
    const n = String.raw`(\d{1,3}(?:\.\d{1,2})?|${Object.keys(NUM).join("|")})`, u = String.raw`(?: ?(lb|lbs|pounds?|kg|kgs|kilos?|%| percent))?`;
    const all = String.raw`(?:all (?:of )?(?:my |the )?|every (?:one of my )?|each (?:of my )?)(?:(main|compound|accessory|accessories|strength) )?(?:weights?|lifts?|loads?|exercises?|working weights?|planned weights?)?(?: weights?| loads?)?`;
    let m, dir, amount, unit, kind;
    if ((m = new RegExp(String.raw`^(increase|raise|bump(?: up)?|up|decrease|lower|reduce|drop|cut) ${all}(?: up| down)? by ${n}${u}$`).exec(body))) [, dir, kind, amount, unit] = m;
    else if ((m = new RegExp(String.raw`^(add|put) ${n}${u} (?:on|onto|to) ${all}$`).exec(body))) [, dir, amount, unit, kind] = m;
    else if ((m = new RegExp(String.raw`^(take|knock|drop) ${n}${u} off(?: of)? ${all}$`).exec(body))) [, dir, amount, unit, kind] = m;
    else if ((m = new RegExp(String.raw`^(bump|move|put|take) ${all} (up|down) (?:by )?${n}${u}$`).exec(body))) { [, , kind, dir, amount, unit] = m; }
    else return null;
    const down = /^(?:decrease|lower|reduce|drop|cut|take|knock|down)$/.test(dir.split(" ")[0]);
    const value = num(amount), percent = /%|percent/.test(unit || "");
    if (!(value > 0) || (percent ? value > 25 : value > 100)) return {invalid:true, percent};
    const out = {delta:down ? -value : value, scope};
    if (percent) out.percent = true;
    else if (unit) out.unit = /^k/.test(unit) ? "kg" : "lb";
    if (kind) out.kind = /^acc/.test(kind) ? "acc" : "main";
    if (nextWeek) out.nextWeek = true;
    return out;
  }
  // Shifts every plain planned weight (and its per-set targets) in the weeks of the scope. A weight said in the other
  // unit is converted; a percentage rounds to 5 lb or 2.5 kg. A weight that would reach zero is left as it is.
  function planBulkLoad(program, {delta, unit = null, percent = false, kind = null, scope = "program", currentWeek, week = currentWeek}, library = []) {
    const [a, b] = weekRange(program, scope, currentWeek, week);
    if (a > b) return {invalid:"There are no weeks left in this program to change. Nothing changed."};
    const blocks = isolateWeeks(program, a, b), rows = [];
    const round = (x, u, step) => Math.round(x / step) * step;
    const shift = (w, u) => {
      if (percent) return round(w * (1 + delta / 100), u, u === "kg" ? 2.5 : 5);
      let d = delta;
      if (unit && unit !== u) d = u === "kg" ? round(delta * 0.45359237, u, 0.5) : round(delta / 0.45359237, u, 1);
      return Math.round((w + d) * 100) / 100;
    };
    let count = 0, skipped = 0;
    for (const block of blocks.filter(x => x._target)) for (const day of block.days) for (const item of day.items) {
      if (item.kind === "warmup" || (kind && item.kind !== kind)) continue;
      const load = plainLoad(item.load);
      if (!load) continue;
      const w = Number(load.w), next = shift(w, load.u);
      if (!(next > 0) || next > 2000) { skipped++; continue; }
      if (next === w) continue;
      const stale = item.setTargets && JSON.stringify(item.setTargets.base) !== JSON.stringify(setBase(item));
      const before = item.load;
      item.load = `${next} ${load.u}`;
      if (item.setTargets && !stale && Array.isArray(item.setTargets.rows)) {
        item.setTargets = {...item.setTargets, base:setBase(item), rows:item.setTargets.rows.map(r => {
          const rw = Number(r.w);
          if (!r.w || r.u !== load.u) return r;
          const nw = shift(rw, r.u);
          return nw > 0 && nw <= 2000 ? {...r, w:String(nw)} : r;
        })};
      }
      count++;
      if (rows.length < 6) rows.push({label:`${itemName(item, library)} · ${day.name}, week${block.weeks.length > 1 ? "s" : ""} ${block.weeks[0]}${block.weeks.length > 1 ? "–" + block.weeks.at(-1) : ""}`, before, after:item.load});
    }
    if (!count) return {invalid:skipped ? "That change would take your planned weights to zero or below. Nothing changed." : "There are no planned weights in that part of your plan to change. Nothing changed.", reason:skipped ? "zero" : "none"};
    return {next:{...clone(program), blocks:finish(blocks)}, rows, count, skipped, weeks:[a, b]};
  }
  // A planned exercise can carry one target per set, so set 2 can differ from set 1:
  // setTargets = {version:1, base:{exId, reps, load}, rows:[{t:"w"|"n"|"d"|"a", r, w, u}]}: warm-up, working, drop set
  // and AMRAP, the same four types Train logs. A drop set follows a heavier set, so it is never first.
  // An empty r or w follows the exercise's own target. "base" records the exercise target the rows were written
  // against: any later change to the exercise, its reps or its load by another editor makes the rows stale, so a
  // uniform change ("bench to 10 reps from now on") is never silently overridden by older per-set rows.
  const MAX_PLANNED_SETS = 10;
  const setBase = item => ({exId:String(item?.exId ?? ""), reps:String(item?.reps ?? ""), load:String(item?.load ?? "")});
  function plainLoad(load) {
    const m = /^\s*(\d{1,4}(?:\.\d{1,2})?)\s*(lb|kg)\s*$/i.exec(String(load ?? ""));
    return m && Number(m[1]) <= 2000 ? {w:String(Number(m[1])), u:m[2].toLowerCase()} : null;
  }
  const isWorkingRow = row => row.t === "n" || row.t === "a";
  function normalizeSetRows(raw, units = "lb") {
    if (!Array.isArray(raw) || !raw.length || raw.length > MAX_PLANNED_SETS) return null;
    const out = [];
    for (const row of raw) {
      if (!row || typeof row !== "object" || Array.isArray(row)) return null;
      const t = row.t == null ? "n" : row.t;
      if (!["w", "n", "d", "a"].includes(t) || (t === "d" && !out.some(isWorkingRow))) return null;
      const r = String(row.r ?? "").trim(), w = String(row.w ?? "").trim();
      if (r && !(/^\d{1,3}$/.test(r) && Number(r) >= 1 && Number(r) <= 100)) return null;
      if (w && !(/^\d{1,4}(?:\.\d{1,2})?$/.test(w) && Number(w) <= 2000)) return null;
      const u = row.u == null || row.u === "" ? units : row.u;
      if (u !== "lb" && u !== "kg") return null;
      out.push({t, r:r ? String(Number(r)) : "", w:w ? String(Number(w)) : "", u});
    }
    return out.some(isWorkingRow) ? out : null;
  }
  // Fewer or more ordinary working sets, leaving warm-ups, drop sets and AMRAP sets as planned.
  function resizeSetRows(rows, keep) {
    const next = rows.map(row => ({...row})), count = () => next.filter(row => row.t === "n").length;
    while (count() > keep) next.splice(next.findLastIndex(row => row.t === "n"), 1);
    while (count() && count() < keep) { const at = next.findLastIndex(row => row.t === "n"); next.splice(at + 1, 0, {...next[at]}); }
    return next;
  }
  // The rows that apply to this planned exercise now, or null. A different set count from another editor keeps
  // the rows it can (trimmed from the end, or extended by repeating the last working set).
  function activeSetTargets(item, units = "lb") {
    const st = item?.setTargets;
    if (!st || st.version !== 1 || !st.base || typeof st.base !== "object" || item.kind === "cardio") return null;
    const base = setBase(item);
    if (st.base.exId !== base.exId || String(st.base.reps ?? "") !== base.reps || String(st.base.load ?? "") !== base.load) return null;
    const rows = normalizeSetRows(st.rows, units);
    if (!rows) return null;
    const n = Number(item.sets);
    if (!Number.isInteger(n) || n < 1 || n > MAX_PLANNED_SETS || n === rows.length) return rows;
    if (n < rows.length) {
      const kept = rows.slice(0, n);
      if (!kept.some(isWorkingRow)) kept[kept.length - 1] = {...rows.filter(isWorkingRow).at(-1)};
      return kept;
    }
    const last = rows.filter(row => row.t === "n").at(-1) || rows.filter(isWorkingRow).at(-1);
    return [...rows, ...Array.from({length:n - rows.length}, () => ({...last}))];
  }
  // Rows for an exercise that has none yet: the uniform target, one row per set.
  function materializeSetTargets(item, units = "lb") {
    const active = activeSetTargets(item, units);
    if (active) return active;
    const n = Number(item?.sets);
    if (!Number.isInteger(n) || n < 1 || n > MAX_PLANNED_SETS) return null;
    const reps = /^\s*(\d{1,3})\s*$/.exec(String(item.reps ?? ""))?.[1];
    const load = plainLoad(item.load);
    return Array.from({length:n}, () => ({t:"n", r:reps && Number(reps) >= 1 && Number(reps) <= 100 ? String(Number(reps)) : "", w:load?.w || "", u:load?.u || units}));
  }
  // The rows a workout starts with: empty weights follow the exercise's planned load, as the editor promises.
  function startingSetRows(item, units = "lb") {
    const rows = activeSetTargets(item, units);
    if (!rows) return null;
    const load = plainLoad(item.load);
    return rows.map(row => row.w || !load ? {...row} : {...row, w:load.w, u:load.u});
  }
  // Write rows onto a planned exercise (or remove them when they add nothing over the uniform target).
  function storeSetTargets(item, rows, units = "lb") {
    const clean = normalizeSetRows(rows, units);
    if (!clean) return false;
    item.sets = clean.length;
    const uniform = materializeSetTargets({...item, setTargets:undefined}, units);
    if (uniform && JSON.stringify(uniform) === JSON.stringify(clean)) delete item.setTargets;
    else item.setTargets = {version:1, base:setBase(item), rows:clean};
    return true;
  }
  function setRowText(row, item) {
    const load = row.w ? `${row.w} ${row.u}` : "";
    const reps = row.r || (item ? String(item.reps ?? "").trim() : "");
    return [load, reps ? `${load ? "× " : ""}${reps}${/^\d+(?:\s*[-–]\s*\d+)?$/.test(reps) ? " reps" : ""}` : ""].filter(Boolean).join(" ") || "as planned";
  }
  function setLabels(rows) {
    let warm = 0, work = 0;
    return rows.map(row => row.t === "w" ? `Warm-up ${++warm}` : `Set ${++work}${row.t === "d" ? " (drop)" : row.t === "a" ? " (AMRAP)" : ""}`);
  }
  function setTargetsSummary(item, units = "lb") {
    const rows = activeSetTargets(item, units);
    if (!rows) return "";
    const labels = setLabels(rows);
    return rows.map((row, i) => `${labels[i]}: ${setRowText(row, item)}`).join(" · ");
  }
  // Change one planned set ("edit"), add one ("add"), or remove one ("remove") within a scope.
  // set is the working-set number (1-based) or -1 for the last working set; warm-ups are counted separately
  // with warmup:true. Completed workouts are never touched: only the saved plan changes.
  function planSetTarget(program, {exId, action = "edit", set = null, warmup = false, changes = {}, scope = "program", currentWeek, week = currentWeek, dow = null, units = "lb"}, library) {
    if (!["edit", "add", "remove"].includes(action)) return {invalid:"I can change, add or remove one set."};
    const ex = library.find(x => x.id === exId);
    if (!ex) return {invalid:"I couldn’t find that exercise in the library."};
    if (ex.p === "cardio") return {invalid:`${ex.n} is cardio. Change its time, distance or rounds instead of single sets.`};
    const want = {};
    if (changes.reps != null) { const r = Number(changes.reps); if (!(Number.isInteger(r) && r >= 1 && r <= 100)) return {invalid:"Reps for one set must be 1–100."}; want.r = String(r); }
    if (changes.weight != null) { const w = Number(changes.weight); if (!(Number.isFinite(w) && w >= 0 && w <= 2000)) return {invalid:"That weight is not realistic."}; want.w = w ? String(Number(w.toFixed(2))) : ""; }
    if (changes.unit != null) { if (changes.unit !== "lb" && changes.unit !== "kg") return {invalid:"Use pounds or kilograms."}; want.u = changes.unit; }
    if (changes.type != null) { if (changes.type !== "w" && changes.type !== "n") return {invalid:"A set is a warm-up or a working set."}; want.t = changes.type; }
    if (action === "edit" && !["r", "w", "t"].some(k => k in want)) return {invalid:"Tell me the reps or weight for that set."};
    const ordinal = Number(set);
    if (action !== "add" && !(Number.isInteger(ordinal) && (ordinal === -1 || ordinal >= 1 && ordinal <= MAX_PLANNED_SETS))) return {invalid:"Which set? For example, the second set."};
    const [a, b] = weekRange(program, scope, currentWeek, week);
    const blocks = isolateWeeks(program, a, b), rows = [];
    let count = 0, seen = 0, short = 0, full = 0, lastWorking = 0;
    for (const block of blocks.filter(x => x._target)) for (const day of block.days) {
      if (dow != null && day.dow !== dow) continue;
      for (const item of day.items) {
        if (item.exId !== exId || item.kind === "cardio" || item.kind === "warmup") continue;
        seen++;
        const current = materializeSetTargets(item, units);
        if (!current) { short++; continue; }
        const next = current.map(row => ({...row}));
        const positions = next.map((row, i) => ({row, i})).filter(({row}) => (row.t === "w") === !!warmup).map(({i}) => i);
        let index = -1;
        if (action !== "add") {
          index = ordinal === -1 ? positions.at(-1) ?? -1 : positions[ordinal - 1] ?? -1;
          if (index < 0) { short++; continue; }
        }
        const labelsBefore = setLabels(current);
        let before, after;
        if (action === "edit") {
          before = `${labelsBefore[index]}: ${setRowText(current[index], item)}`;
          Object.assign(next[index], want);
          if (!normalizeSetRows(next, units)) { lastWorking++; continue; }
          after = `${setLabels(next)[index]}: ${setRowText(next[index], item)}`;
        } else if (action === "remove") {
          if (!normalizeSetRows(next.filter((_, i) => i !== index), units)) { lastWorking++; continue; }
          before = `${labelsBefore[index]}: ${setRowText(current[index], item)}`;
          next.splice(index, 1);
          after = "removed";
        } else {
          if (next.length >= MAX_PLANNED_SETS) { full++; continue; }
          const warm = (want.t ?? (warmup ? "w" : "n")) === "w";
          const template = warm ? {t:"w", r:"", w:"", u:current[0]?.u || units} : {...(current.filter(row => row.t === "n").at(-1) || current.filter(isWorkingRow).at(-1))};
          const added = {...template, ...want, t:warm ? "w" : "n"};
          const at = warm ? next.filter(row => row.t === "w").length : next.length;
          next.splice(at, 0, added);
          before = `${current.length} ${current.length === 1 ? "set" : "sets"}`;
          after = `add ${setLabels(next)[at].toLowerCase()}: ${setRowText(added, item)}`;
        }
        storeSetTargets(item, next, units);
        count++;
        if (rows.length < 6) rows.push({label:`${itemName(item, library)} · ${day.name}, week${block.weeks.length > 1 ? "s" : ""} ${block.weeks[0]}${block.weeks.length > 1 ? "–" + block.weeks.at(-1) : ""}`, before, after});
      }
    }
    if (!count) {
      if (!seen) return {invalid:`${ex.n} isn’t in that part of your plan.`};
      if (lastWorking) return {invalid:`${ex.n} needs at least one working set. Nothing changed.`};
      if (full) return {invalid:`${ex.n} already has ${MAX_PLANNED_SETS} planned sets. Nothing changed.`};
      return {invalid:`${ex.n} doesn’t have that ${warmup ? "warm-up" : "working"} set in that part of your plan. Nothing changed.`};
    }
    return {next:{...clone(program), blocks:finish(blocks)}, rows, count, weeks:[a, b]};
  }
  // "Make the second set of bench 10 reps tomorrow", "set 3 of squats to 225 for 5", "add a warm-up set to rows",
  // "remove the last set of curls from now on". Returns null for anything else. Scope is null when unsaid.
  function parseSetTargetChange(text) {
    // "Add a set to squats on my leg day": that plan day in every week; the app finds its weekday.
    const named = namedDayTail(text);
    if (named) { const r = setTargetChange(named.rest); if (r && !r.scope) return {...r, scope:"program", dayName:named.dayName}; }
    const request = setTargetChange(text);
    if (!request) return request;
    // "Add a set to bench every Friday", "on Fridays", "on Friday every week": that weekday in every week of the program.
    // Past words ("I did", "was") keep a logged workout.
    const t = normalize(text);
    const m = /\b(?:(?:every|each) (sun|mon|tues|wednes|thurs|fri|satur)day|on (sun|mon|tues|wednes|thurs|fri|satur)days|on (sun|mon|tues|wednes|thurs|fri|satur)day (?:every|each) week)\b/.exec(t);
    // "Add a set to curls in my Monday workout": the next Monday's planned workout, as "on Monday" is.
    if (!m && !request.scope && / (?:to|in|for|on|during) (?:my |the )?(?:next )?(?:sun|mon|tues|wednes|thurs|fri|satur)day(?:'s)? (?:workout|session)$/.test(t)) return {...request, scope:"date"};
    if (m && (request.scope !== "history" || !/\b(?:yesterday|ago|i did|i logged|i recorded|was|were|had|did)\b/.test(t))) return {...request, scope:"program", dow:["sun","mon","tues","wednes","thurs","fri","satur"].indexOf(m[1] || m[2] || m[3])};
    return request;
  }
  function setTargetChange(text) {
    if (typeof text !== "string" || text.length > 240 || /[\r\n]/.test(text)) return null;
    const t = normalize(text).replace(/^(?:(?:hey |ok |okay )?coach[:, ]+)?(?:please )?(?:(?:can|could|would) you )?(?:please )?/, "");
    if (ADVICE.test(t) || /\b(?:and then|also| or )\b/.test(t)) return null;
    // "Every week" or "each week" with no day is every workout, as "from now on" is.
    const scope = scopeOf(t) || (/ (?:every|each) week$/.test(t) ? "program" : null);
    const tail = String.raw`(?: (?:for |in |on |to |during )?(?:today(?:'s workout)?|(?:my |the )?(?:next )?(?:sun|mon|tues|wednes|thurs|fri|satur)day(?:'s)? (?:workout|session)|tomorrow(?:'s workout)?|this week|next week|(?:next |on )?(?:sun|mon|tues|wednes|thurs|fri|satur)day|(?:every |each )(?:sun|mon|tues|wednes|thurs|fri|satur)day|on (?:sun|mon|tues|wednes|thurs|fri|satur)days|from now on|going forward|permanently|for good|(?:every|each) (?:time|week|workout)|(?:in|for) (?:my|the) (?:program|plan)|(?:in|for) all (?:my |future )?workouts|only))*$`;
    const ord = String.raw`(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|1st|2nd|3rd|4th|5th|6th|7th|8th|9th|10th|last|final)`;
    const ordNum = w => ORD[w] ?? ({seventh:7, eighth:8, ninth:9, tenth:10, "7th":7, "8th":8, "9th":9, "10th":10})[w];
    const words = Object.keys(NUM).join("|");
    const value = String.raw`(?:(?:to|at|up to|down to) )?(\d{1,4}(?:\.\d{1,2})?|${words})(?: ?(lb|kg|reps?))?(?: (?:for|x) (\d{1,3}|${words})(?: reps?)?)?`;
    const kind = String.raw`(?:(warm[- ]?up|working|work) )?`;
    const name = String.raw`(?:my |the )?([a-z][a-z0-9 '()-]{1,60}?)`;
    let m, exercise, n, warm = false, rawValue;
    if ((m = new RegExp(String.raw`^(?:change|make|set|put|raise|lower|bump|drop|increase|decrease) (?:only )?(?:my |the )?${ord} ${kind}set (?:of|on|for) ${name} ${value}${tail}`).exec(t))) {
      n = ordNum(m[1]); warm = /warm/.test(m[2] || ""); exercise = m[3]; rawValue = m.slice(4, 7);
    } else if ((m = new RegExp(String.raw`^(?:change|make|set|put|raise|lower|bump|drop|increase|decrease) (?:only )?(?:my |the )?${name}(?:'s)? ${ord} ${kind}set ${value}${tail}`).exec(t))) {
      exercise = m[1]; n = ordNum(m[2]); warm = /warm/.test(m[3] || ""); rawValue = m.slice(4, 7);
    } else if ((m = new RegExp(String.raw`^(?:change|make|put|raise|lower|bump|drop|increase|decrease) (?:only )?(?:my |the )?${kind}set (\d{1,2}|[a-z]+) (?:of|on|for) ${name} ${value}${tail}`).exec(t))) {
      warm = /warm/.test(m[1] || ""); n = num(m[2]); exercise = m[3]; rawValue = m.slice(4, 7);
    } else if ((m = new RegExp(String.raw`^(?:add|include) (?:a|an|one|another|1|one more|an extra|a new) ${kind}set (?:to|for|on) ${name}${tail}`).exec(t))) {
      const words = t.slice(m[0].length);
      if (words) return null;
      return {action:"add", warmup:/warm/.test(m[1] || ""), exercise:m[2].trim(), changes:{}, scope};
    } else if ((m = new RegExp(String.raw`^(?:remove|drop|delete|cut|take off|take out) (?:the |my |one )?${ord} ${kind}set (?:of|from|on|for) ${name}${tail}`).exec(t))) {
      return {action:"remove", set:ordNum(m[1]), warmup:/warm/.test(m[2] || ""), exercise:m[3].trim(), scope};
    } else if ((m = new RegExp(String.raw`^(?:(?:remove|drop|delete|cut|take off|take out|lose) (?:a|one|1) ${kind}set (?:of|from|on|for|off(?: of)?) ${name}|take (?:a|one|1) ${kind}set (?:off|away from|out of)(?: of)? ${name})${tail}`).exec(t))) {
      // "Drop a set from bench" takes the last one, as "drop the last set of bench" does.
      const warmup = /warm/.test(m[1] || m[3] || "");
      return {action:"remove", set:-1, warmup, exercise:(m[2] || m[4]).trim(), scope};
    } else return null;
    if (!Number.isInteger(n) || (n !== -1 && (n < 1 || n > MAX_PLANNED_SETS))) return null;
    const [amount, unit, reps] = rawValue;
    const quantity = num(amount);
    if (!Number.isFinite(quantity)) return null;
    const changes = {};
    if (/^reps?$/.test(unit || "")) changes.reps = quantity;
    else if (unit === "lb" || unit === "kg") { changes.weight = quantity; changes.unit = unit; }
    else if (reps != null) changes.weight = quantity;
    else return {action:"edit", set:n, warmup:warm, exercise:exercise.trim(), ambiguous:quantity, scope};
    if (reps != null) { const r = num(reps); if (!Number.isInteger(r)) return null; changes.reps = r; }
    return {action:"edit", set:n, warmup:warm, exercise:exercise.trim(), changes, scope};
  }

  // "Add face pulls to Thursday", "add 3 sets of 12 face pulls to tomorrow's workout",
  // "remove lunges from my plan", "take curls out of today's workout". Returns null for
  // anything else. scope is null when unsaid; dow is the named weekday, if any.
  const LIST_NOT_NAME = /(?:^|\s)(?:\d|it|that|this|one|another|more|some more|something|anything|everything|exercises?|movements?|sets?|reps?|weight|load|lb|kg|rest|volume|time|minutes?|seconds?|day|days|week|weeks|warm-?ups? sets?|workouts?|sessions?|plan|program|today|tomorrow|tonight|weekend|first|last|before|after|start|end|beginning|top|bottom|(?:sun|mon|tues|wednes|thurs|fri|satur)days?)(?:\s|$)/;
  function listDayRef(raw) {
    let d = String(raw || "").trim(), scope = null;
    const tail = /\s(only|from now on|going forward|permanently|for good|every week|each week)$/;
    for (let m; (m = tail.exec(d)); d = d.slice(0, m.index)) scope = scope || (m[1] === "only" ? "only" : "program");
    // "Out of every workout", "from each session", "from all of my training days": the whole plan.
    if (/^(?:every|each|all(?: of)?(?: my| the| our)?) (?:single )?(?:workouts?|sessions?|training days?|days?)$/.test(d)) return {dow:null, scope:scope === "only" ? null : "program", plan:true, everyDay:true};
    const plural = /\s(?:workouts|sessions)$/.test(d) && !/^(?:all )?(?:my |the |our )?(?:future |upcoming )?workouts$/.test(d);
    d = d.replace(/^(?:all of |all )?(?:my |the |our )/, "").replace(/\s(?:workouts?|sessions?|training|lifts?|day)$/, "").trim();
    if (/^(?:workouts?|plan|program|routine|schedule|training|split|(?:future |upcoming )?workouts?)$/.test(d)) return {dow:null, scope:scope === "only" ? null : "program", plan:true};
    if (/^today(?:'s)?$/.test(d)) return {dow:"today", scope:"current"};
    if (/^tomorrow(?:'s)?$/.test(d)) return {dow:"tomorrow", scope:"tomorrow"};
    const m = /^(every |each |next |this |coming |upcoming )?(sun|mon|tues|wednes|thurs|fri|satur)day(s|'s)?$/.exec(d);
    if (!m) return null;
    const dow = ["sun","mon","tues","wednes","thurs","fri","satur"].indexOf(m[2]);
    if (hasEveryEach(m[1] || "") || m[3] === "s" || plural || scope === "program") return {dow, scope:"program"};
    if (m[1] || scope === "only") return /next/.test(m[1] || "") ? {dow, scope:"date", next:true} : {dow, scope:"date"};
    return {dow, scope:null};
  }
  function listName(raw) {
    const n = String(raw || "").replace(/^(?:some |a |an |the |my |in )+/, "").replace(/ (?:exercise|movement)s?$/, "").trim();
    return n.length >= 3 && n.length <= 50 && /^[a-z][a-z '()-]*$/.test(n) && !LIST_NOT_NAME.test(n) ? n : null;
  }
  const listWords = text => typeof text !== "string" || text.length > 200 || /[\r\n]/.test(text) ? null :
    normalize(text).replace(/^(?:(?:hey |ok |okay )?coach[:, ]+)?(?:please )?(?:(?:can|could|would) you )?(?:please )?/, "").replace(/ please$/, "");
  // "Move curls to Friday", "move face pulls from Monday to Thursday every week". dow values are
  // weekday numbers or "today"/"tomorrow"; scope is null when unsaid.
  function parseExerciseMove(text) {
    const t = listWords(text);
    if (!t || ADVICE.test(t) || /\b(?:and then|also|instead of|rather| or | and |if|maybe|swap|replace)\b/.test(t)) return null;
    let tail = null, m;
    const s = / (from now on|going forward|permanently|for good|every week|each week|this week only|this week|next week)$/.exec(t);
    const body = s ? t.slice(0, s.index) : t;
    if (s) tail = s[1];
    if (!(m = /^(?:move|shift) (.+?)(?: from (.+?))? to (.+)$/.exec(body))) return null;
    const exercise = listName(m[1]), from = m[2] ? listDayRef(m[2]) : null, to = listDayRef(m[3]);
    if (!exercise || (m[2] && (!from || from.plan)) || !to || to.plan || to.dow == null) return null;
    const scope = tail ? (tailScope(tail)) :
      [to.scope, from?.scope].includes("program") ? "program" : null;
    return {exercise, from:from ? from.dow : null, to:to.dow, scope, ...(tail === "next week" ? {nextWeek:true} : {})};
  }
  // Moves one exercise, with its sets, reps, weights and notes, from the day that has it to another
  // weekday in every week of the scope. Completed workouts are never touched.
  // When allowFreeDay is true (one-week make-up moves), a free/rest target day receives a new workout day.
  // When copy is true (making up a missed exercise from a past/completed day), the source day stays intact.
  // When sourceWeek differs from week in single-week scope (cross-week move), the source occurrence is taken from sourceWeek
  // and placed onto the destination day in week so original sets/load and source-week integrity are preserved.
  function planExerciseMove(program, {exId, from = null, to, scope = "program", currentWeek, week = currentWeek, sourceWeek = null, allowFreeDay = false, copy = false}, library) {
    const ex = library.find(x => x.id === exId);
    if (!ex) return {invalid:"I couldn’t find that exercise in the library."};
    if (!Number.isInteger(to) || to < 0 || to > 6 || (from === to && (sourceWeek == null || sourceWeek === week))) return {invalid:"Which day should it move to?"};
    const day = d => DAYS[d].replace(/^./, c => c.toUpperCase());
    if (scope === "week" && sourceWeek != null && sourceWeek !== week) {
      const lo = Math.min(sourceWeek, week), hi = Math.max(sourceWeek, week);
      const blocks = isolateWeeks(program, lo, hi);
      const srcBlock = blocks.find(x => x.weeks.includes(sourceWeek));
      const dstBlock = blocks.find(x => x.weeks.includes(week));
      if (!srcBlock || !dstBlock) return {invalid:`${ex.n} isn’t in that part of your plan. Nothing changed.`, reason:"missing"};
      // Isolate sourceWeek and week into separate single-week blocks if they shared a block.
      let workBlocks = blocks;
      if (srcBlock === dstBlock) {
        const splitSrc = isolateWeeks({blocks:finish(blocks)}, sourceWeek, sourceWeek);
        workBlocks = isolateWeeks({blocks:finish(splitSrc)}, week, week);
      }
      const sBlk = workBlocks.find(x => x.weeks.length === 1 && x.weeks[0] === sourceWeek) || workBlocks.find(x => x.weeks.includes(sourceWeek));
      const dBlk = workBlocks.find(x => x.weeks.length === 1 && x.weeks[0] === week) || workBlocks.find(x => x.weeks.includes(week));
      if (!sBlk || !dBlk || sBlk === dBlk) return {invalid:`${ex.n} isn’t in that part of your plan. Nothing changed.`, reason:"missing"};
      let target = dBlk.days.find(d => d.dow === to);
      if (!target && !allowFreeDay) return {invalid:`There’s no ${day(to)} workout in that part of your plan. Nothing changed.`, reason:"noday"};
      if (target && target.items.some(x => x.exId === exId)) return {invalid:`${ex.n} is already on ${day(to)}. Nothing changed.`, reason:"present"};
      const sources = sBlk.days.filter(d => (from == null || d.dow === from) && d.items.some(x => x.exId === exId));
      if (!sources.length) return {invalid:`${ex.n} isn’t ${from != null ? "on " + day(from) : "in that part of your plan"}. Nothing changed.`, reason:"missing"};
      if (sources.length > 1) return {invalid:`${ex.n} is on more than one day. Say which day to move it from, for example “move ${ex.n.toLowerCase()} from ${day(sources[0].dow)} to ${day(to)}.” Nothing changed.`, reason:"ambiguous"};
      const source = sources[0], i = source.items.findIndex(x => x.exId === exId), item = source.items[i];
      if (!copy && (!source.items.some(x => x !== item && !NON_WORK_KINDS.has(x.kind)) || (item.kind === "main" && source.items.filter(x => x.kind === "main").length === 1))) {
        return {invalid:`${ex.n} is the main lift of its day, so I kept it there. You can move the whole workout in Plan instead. Nothing changed.`, reason:"main"};
      }
      if (target && target.items.length >= 14) return {invalid:`${day(to)}’s workout already has 14 exercises. Nothing changed.`, reason:"full"};
      const movedItem = copy ? clone(item) : source.items.splice(i, 1)[0];
      let createdDay = false;
      if (!target) {
        const order = dBlk.days.map(d => d.dow), mondayFirst = order.every((d, idx) => !idx || (order[idx - 1] + 6) % 7 <= (d + 6) % 7);
        const ascending = order.every((d, idx) => !idx || order[idx - 1] <= d);
        target = {dow:to, name:copy ? "Make-up Workout" : `${day(to)} Workout`, items:[]};
        dBlk.days.push(target);
        if (ascending) dBlk.days.sort((x, y) => x.dow - y.dow);
        else if (mondayFirst) dBlk.days.sort((x, y) => (x.dow + 6) % 7 - (y.dow + 6) % 7);
        createdDay = true;
      }
      const cool = target.items.findIndex(x => {
        if (x.kind !== "cardio") return false;
        const nm = String(itemName(x, library) || "").toLowerCase();
        return nm.includes("cool") || nm.includes("finish");
      });
      target.items.splice(cool >= 0 && movedItem.kind !== "cardio" ? cool : target.items.length, 0, movedItem);
      const rows = [{
        label:`${ex.n} · week ${sourceWeek} → week ${week}`,
        before:copy ? `Week ${sourceWeek} ${day(source.dow)} (${source.name}, kept)` : `Week ${sourceWeek} ${day(source.dow)} (${source.name})`,
        after:`Week ${week} ${day(target.dow)} (${target.name})`,
      }];
      return {next:{...clone(program), blocks:finish(workBlocks)}, rows, count:1, weeks:[lo, hi], ...(createdDay ? {createdDay:true} : {}), ...(copy ? {copied:true} : {})};
    }
    const [a, b] = weekRange(program, scope, currentWeek, week);
    const blocks = isolateWeeks(program, a, b), rows = [];
    let count = 0, noTarget = 0, ambiguous = 0, present = 0, mainOnly = 0, full = 0, seen = 0, createdDay = false;
    for (const block of blocks.filter(x => x._target)) {
      let target = block.days.find(d => d.dow === to);
      if (!target && !allowFreeDay) { noTarget++; continue; }
      if (target && target.items.some(x => x.exId === exId)) { present++; continue; }
      const sources = block.days.filter(d => d !== target && (from == null || d.dow === from) && d.items.some(x => x.exId === exId));
      if (!sources.length) continue;
      seen++;
      if (sources.length > 1) { ambiguous++; continue; }
      const source = sources[0], i = source.items.findIndex(x => x.exId === exId), item = source.items[i];
      if (!copy && (!source.items.some(x => x !== item && !NON_WORK_KINDS.has(x.kind)) || (item.kind === "main" && source.items.filter(x => x.kind === "main").length === 1))) { mainOnly++; continue; }
      if (target && target.items.length >= 14) { full++; continue; }
      const movedItem = copy ? clone(item) : source.items.splice(i, 1)[0];
      if (!target) {
        const order = block.days.map(d => d.dow), mondayFirst = order.every((d, idx) => !idx || (order[idx - 1] + 6) % 7 <= (d + 6) % 7);
        const ascending = order.every((d, idx) => !idx || order[idx - 1] <= d);
        target = {dow:to, name:copy ? "Make-up Workout" : `${day(to)} Workout`, items:[]};
        block.days.push(target);
        if (ascending) block.days.sort((x, y) => x.dow - y.dow);
        else if (mondayFirst) block.days.sort((x, y) => (x.dow + 6) % 7 - (y.dow + 6) % 7);
        createdDay = true;
      }
      const cool = target.items.findIndex(x => x.kind === "cardio" && /cool|finish/i.test(itemName(x, library)));
      target.items.splice(cool >= 0 && movedItem.kind !== "cardio" ? cool : target.items.length, 0, movedItem);
      count++;
      if (rows.length < 6) rows.push({label:`${ex.n} · week${block.weeks.length > 1 ? "s" : ""} ${block.weeks[0]}${block.weeks.length > 1 ? "–" + block.weeks.at(-1) : ""}`,
        before:copy ? `${day(source.dow)} (${source.name}, kept)` : `${day(source.dow)} (${source.name})`, after:`${day(target.dow)} (${target.name})`});
    }
    // An exercise on two days in any targeted week needs the source day, even if other weeks are clear.
    if (!count || ambiguous) {
      if (ambiguous) return {invalid:`${ex.n} is on more than one day. Say which day to move it from, for example “move ${ex.n.toLowerCase()} from ${day(blocks.find(x => x._target)?.days.find(d => d.items.some(i => i.exId === exId))?.dow ?? 1)} to ${day(to)}.” Nothing changed.`, reason:"ambiguous"};
      if (present) return {invalid:`${ex.n} is already on ${day(to)}. Nothing changed.`, reason:"present"};
      if (mainOnly) return {invalid:`${ex.n} is the main lift of its day, so I kept it there. You can move the whole workout in Plan instead. Nothing changed.`, reason:"main"};
      if (full) return {invalid:`${day(to)}’s workout already has 14 exercises. Nothing changed.`, reason:"full"};
      if (noTarget && !seen) return {invalid:`There’s no ${day(to)} workout in that part of your plan. Nothing changed.`, reason:"noday"};
      return {invalid:`${ex.n} isn’t ${from != null ? "on " + day(from) : "in that part of your plan"}. Nothing changed.`, reason:"missing"};
    }
    return {next:{...clone(program), blocks:finish(blocks)}, rows, count, weeks:[a, b], ...(createdDay ? {createdDay:true} : {}), ...(copy ? {copied:true} : {})};
  }
  // What a day trains, as people say it, and how to find it among the planned day names.
  const DAY_KIND_WORDS = "legs?|lower body|lower|upper body|upper|push|pull|chest|back|arms?|shoulders?|full body|cardio|conditioning|core";
  const DAY_KIND_NAME = {leg:/\b(?:legs?|lower)\b/i, lower:/\b(?:legs?|lower)\b/i, upper:/\bupper\b/i, push:/\bpush\b/i, pull:/\bpull\b/i,
    chest:/\bchest\b/i, back:/\bback\b/i, arm:/\barms?\b/i, shoulder:/\bshoulders?\b/i, full:/\bfull[- ]?body\b/i,
    cardio:/\b(?:cardio|conditioning)\b/i, conditioning:/\b(?:cardio|conditioning)\b/i, core:/\b(?:core|abs?)\b/i};
  // The weekday of the planned day whose name matches "leg", "upper body" and so on, in the block holding week.
  // {dow, name} for one match, {ambiguous:[{dow, name}]} for several, null for none.
  function namedPlanDay(program, words, week) {
    const key = String(words || "").toLowerCase().split(/\s+/)[0].replace(/s$/, "");
    const re = DAY_KIND_NAME[key];
    if (!re) return null;
    const blocks = program?.blocks || [];
    const block = blocks.find(b => (b.weeks || []).includes(week)) || blocks[0];
    const found = [];
    for (const d of block?.days || []) if (re.test(d.name || "") && !found.some(f => f.dow === d.dow)) found.push({dow:d.dow, name:d.name});
    return !found.length ? null : found.length === 1 ? found[0] : {ambiguous:found};
  }
  // "Move my Tuesday workout to Wednesday", "swap my Monday and Thursday workouts every week".
  // Whole planned days only, by weekday name; scope is null when unsaid.
  function parseDayMove(text) {
    const t = listWords(text);
    if (!t || String(text).includes("?") || (ADVICE.test(t) && !/^(?:move|shift|swap|switch|change|put|do (?:my|the) )\b/.test(t))) return null;
    let tail = null, m;
    const s = / (from now on|going forward|permanently|for good|every week|each week|this week only|this week|next week only|next week)$/.exec(t);
    const body = s ? t.slice(0, s.index) : t;
    if (s) tail = s[1];
    const WD = "(?:every |each |this |next )?(?:sun|mon|tues|wednes|thurs|fri|satur)day(?:s|'s)?";
    const thing = "(?: (?:workouts?|sessions?|training|lifts?|days?))";
    const own = "(?:my |the |our )?";
    // "Change my Monday workout to Friday", "put leg day on Saturday": a weekday as the new place is a move, not a rename.
    const MV = "(?:move|shift|reschedule|push|change|switch|put|do|have)", TO = "(?:to (?:a |on )?|on )";
    let from, to, swap = false;
    if ((m = new RegExp(`^${MV} ${own}(${WD})${thing}? ${TO}(${WD})${thing}?$`).exec(body)) ||
        (m = new RegExp(`^${MV} ${own}(?:workout|session|training)s? (?:on |from )(${WD}) ${TO}(${WD})$`).exec(body))) {
      [from, to] = [m[1], m[2]];
    } else if ((m = new RegExp(`^(?:swap|switch|trade|flip) ${own}(${WD})${thing}? (?:and|with|for) ${own}(${WD})${thing}?$`).exec(body)) ||
               (m = new RegExp(`^(?:swap|switch|trade|flip) ${own}(?:workouts|sessions|training days|days) (?:on |for )?(${WD}) and (${WD})$`).exec(body))) {
      [from, to] = [m[1], m[2]]; swap = true;
    } else {
      // "Move leg day to Thursday", "push my upper body workout to Friday": a planned day named by what it trains.
      const named = new RegExp(`^${MV} ${own}(${DAY_KIND_WORDS})(?: day| workout| session| training)s? ${TO}(${WD})${thing}?$`).exec(body);
      if (!named) return null;
      const b = listDayRef(named[2]);
      if (!b || typeof b.dow !== "number") return null;
      const scope = tail ? (tailScope(tail)) : b.scope === "program" ? "program" : b.scope === "date" ? "week" : null;
      return {fromName:named[1], to:b.dow, swap:false, scope, ...(/^next week/.test(tail || "") ? {nextWeek:true} : {})};
    }
    const a = listDayRef(from), b = listDayRef(to);
    if (!a || !b || typeof a.dow !== "number" || typeof b.dow !== "number" || a.dow === b.dow) return null;
    const every = [a.scope, b.scope].includes("program"), dated = [a.scope, b.scope].includes("date");
    const scope = tail ? (tailScope(tail)) : every ? "program" : dated ? "week" : null;
    return {from:a.dow, to:b.dow, swap, scope, ...(/^next week/.test(tail || "") ? {nextWeek:true} : {}), ...(!tail && dated && !every ? {upcoming:true, ...(a.next ? {nextDay:true} : {})} : {})};
  }
  // "Make next week a deload", "deload week 6", "I need a deload this week". week is "next", "this" or a number;
  // an unnamed week means next week.
  function parseDeload(text) {
    const t = listWords(text);
    if (!t || String(text).includes("?") || !/\bdeload/.test(t)) return null;
    if (ADVICE.test(t) && !/^do (?:a |my )?deload/.test(t)) return null;
    const W = "(next week|this week|week (\\d{1,2}))";
    const D = "(?:a |my )?deload(?: week)?";
    let m;
    if (!((m = new RegExp(`^(?:make|turn|set) ${W} (?:into |as )?${D}$`).exec(t)) ||
          (m = new RegExp(`^(?:deload|lighten up|go lighter) ${W}$`).exec(t)) ||
          (m = new RegExp(`^(?:give me|schedule|plan|add|put in|i need|i want|i'd like|let's do|lets do|do|take|start) ${D}(?: (?:for |in |during )?${W})?$`).exec(t)))) return null;
    const w = m[1] || null;
    if (!w || w === "next week") return {week:"next"};
    if (w === "this week") return {week:"this"};
    const n = Number(m[2]);
    return Number.isInteger(n) && n >= 1 && n <= 52 ? {week:n} : null;
  }
  // "Add a deload every 4th week", "deload every four weeks", "make every fourth week a deload". every is the
  // cadence in weeks (2 to 52); weeks of the program that are a multiple of it become deload weeks.
  function parseDeloadEvery(text) {
    const t = listWords(text);
    if (!t || String(text).includes("?") || !/\bdeload/.test(t) || ADVICE.test(t)) return null;
    const N = "(\\d{1,2}(?:st|nd|rd|th)?|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|other|two|three|four|five|six|seven|eight|nine|ten)";
    const D = "(?:a |my )?deload(?: week)?";
    const EVERY = `every ${N}(?: weeks?)?`;
    const m = new RegExp(`^(?:add|schedule|plan|put in|give me|i want|i'd like|let's do|lets do|do|take|start|program in|build in) ${D} ${EVERY}(?: (?:from now on|going forward|for the rest of (?:the |my )?(?:program|plan)))?$`).exec(t) ||
      new RegExp(`^deload ${EVERY}(?: (?:from now on|going forward|for the rest of (?:the |my )?(?:program|plan)))?$`).exec(t) ||
      new RegExp(`^(?:make|turn|set) every ${N}(?: weeks?)? (?:into |as )?${D}$`).exec(t) ||
      new RegExp(`^every ${N}(?: weeks?)? should be ${D}$`).exec(t);
    if (!m) return null;
    const w = m[1];
    const words = {other:2, two:2, three:3, four:4, five:5, six:6, seven:7, eight:8, nine:9, ten:10,
      second:2, third:3, fourth:4, fifth:5, sixth:6, seventh:7, eighth:8, ninth:9, tenth:10};
    const n = words[w] ?? Number(String(w).replace(/(?:st|nd|rd|th)$/, ""));
    return Number.isInteger(n) && n >= 2 && n <= 52 ? {every:n} : null;
  }
  // A deload in every week of the program that is a multiple of every, from currentWeek on. Weeks that are
  // already deloads, have passed, or have nothing left to lighten are left alone. skip maps a week to the days
  // already done or running in it.
  function planDeloadEvery(program, {every, currentWeek, skip = {}, units = "lb"}, library = []) {
    const nthWord = n => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th","st","nd","rd"][n % 10] || "th"}`;
    const total = program.weeksTotal || Math.max(...program.blocks.flatMap(b => b.weeks));
    if (!Number.isInteger(every) || every < 2) return {invalid:"Name how often to deload, every 2nd week or more. Nothing changed.", reason:"range"};
    if (every > total) return {invalid:`Your program has ${total} weeks, so it has no ${nthWord(every)} week to lighten. Nothing changed.`, reason:"range"};
    let next = program, count = 0, already = 0;
    const rows = [], weeks = [];
    for (let week = every; week <= total; week += every) {
      if (week < currentWeek) continue;
      const one = planDeload(next, {week, currentWeek, skip:skip[week] || [], units}, library);
      if (one.invalid) { if (one.reason === "already") already++; continue; }
      next = one.next; count += one.count; weeks.push(week);
      for (const row of one.rows) if (rows.length < 7) rows.push(row);
    }
    if (!weeks.length) {
      const left = [];
      for (let week = every; week <= total; week += every) if (week >= currentWeek) left.push(week);
      return {invalid:!left.length ? `Every ${nthWord(every)} week of your program has already passed. Nothing changed.`
        : already === left.length ? `Every ${nthWord(every)} week left in your program is already a deload week. Nothing changed.`
        : `There’s no strength work left to lighten in every ${nthWord(every)} week. Nothing changed.`, reason:already === left.length && left.length ? "already" : "nothing"};
    }
    return {next, rows, count, weeks:[weeks[0], weeks[weeks.length - 1]], deloadWeeks:weeks, already};
  }
  // One lighter week: working sets drop by about 40% (main lifts keep at least 2) and planned weights by about
  // 10% (RPE by 2, percentages by 10 points). Warm-ups, cardio and every other week stay as they are. Days the
  // caller lists in skip (already done or running) are left alone.
  function planDeload(program, {week, currentWeek, skip = [], units = "lb"}, library = []) {
    const total = program.weeksTotal || Math.max(...program.blocks.flatMap(b => b.weeks));
    if (!Number.isInteger(week) || week < 1 || week > total) return {invalid:`Your program has ${total} weeks. Name a week from ${Math.min(currentWeek, total)} to ${total}. Nothing changed.`, reason:"range"};
    if (week < currentWeek) return {invalid:`Week ${week} has already passed. Nothing changed.`, reason:"past"};
    const source = program.blocks.find(b => b.weeks.includes(week));
    if (!source) return {invalid:`There’s no week ${week} in your plan. Nothing changed.`, reason:"range"};
    if (/deload/i.test(source.name || "")) return {invalid:`Week ${week} is already a deload week. Nothing changed.`, reason:"already"};
    const blocks = isolateWeeks(program, week, week), rows = [];
    const block = blocks.find(b => b._target);
    const lighter = load => {
      const s = String(load ?? "").trim();
      let m;
      if ((m = /^(\d{1,4}(?:\.\d{1,2})?) ?(lb|kg)$/i.exec(s))) {
        const step = m[2].toLowerCase() === "kg" ? 2.5 : 5, w = Number(m[1]), next = Math.round(w * 0.9 / step) * step;
        return next > 0 && next < w ? `${Number(next.toFixed(2))} ${m[2].toLowerCase()}` : s;
      }
      if ((m = /^rpe ?(10|\d(?:\.5)?)$/i.exec(s))) return `RPE ${Math.max(5, Number(m[1]) - 2)}`;
      if ((m = /^(\d{1,3}) ?%(.*)$/.exec(s))) return `${Math.max(30, Number(m[1]) - 10)}%${m[2]}`;
      return s;
    };
    const fewer = (n, main) => Math.min(n, Math.max(main ? 2 : 1, Math.round(n * 0.6)));
    let count = 0;
    for (const day of block.days) {
      if (skip.includes(day.dow)) continue;
      let before = 0, after = 0, changed = false, lightened = false;
      for (const item of day.items) {
        if (item.kind === "warmup" || item.kind === "cardio" || library.find(x => x.id === item.exId)?.p === "cardio") continue;
        const rowsNow = activeSetTargets(item, units);
        const n = rowsNow ? rowsNow.filter(r => r.t === "n").length : Number(item.sets);
        if (!Number.isInteger(n) || n < 1) continue;
        const keep = fewer(n, item.kind === "main"), load = lighter(item.load);
        before += n; after += keep;
        if (load !== String(item.load ?? "").trim() || rowsNow?.some(r => r.w && r.t === "n")) lightened = true;
        if (keep === n && load === String(item.load ?? "").trim() && !rowsNow?.some(r => r.w && r.t === "n")) continue;
        if (rowsNow) {
          const next = resizeSetRows(rowsNow, keep).map(r => r.w && r.t === "n" ? {...r, w:lighter(`${r.w} ${r.u}`).split(" ")[0]} : r);
          if (item.load) item.load = load;
          delete item.setTargets;
          storeSetTargets(item, next, units);
        } else {
          item.sets = keep;
          if (item.load) item.load = load;
        }
        changed = true;
      }
      if (!changed) continue;
      count++;
      if (rows.length < 7) rows.push({label:`${day.name} · week ${week}`, before:`${before} working sets`, after:`${after} working sets (${Math.round((1 - after / before) * 100)}% fewer)${lightened ? "; planned weights about 10% lighter" : ""}`});
    }
    if (!count) return {invalid:skip.length ? `Every workout left in week ${week} is already done or running. Nothing changed.` : `Week ${week} has no strength work to lighten. Nothing changed.`, reason:"nothing"};
    block.name = "Deload";
    return {next:{...clone(program), blocks:finish(blocks)}, rows, count, weeks:[week, week]};
  }
  // "Make my workouts harder for the rest of the phase", "make the program a bit easier from now on",
  // "make next week harder". direction is "harder" or "easier"; scope is "phase", "program" or "week" (with
  // week "this" or "next"), or null when unsaid.
  function parseIntensity(text) {
    const t = listWords(text);
    if (!t || String(text).includes("?") || ADVICE.test(t)) return null;
    const UP = "harder|tougher|more challenging|more intense", DOWN = "easier|less intense|less demanding";
    const object = "(?:my |the |our )?(?:workouts?|training|program|plan|lifting|sessions?|lifts?)";
    const tail = "(?: (for the rest of (?:the |this |my )?(?:phase|block|program|plan)|from now on|going forward|for the rest of the program|this week|next week))?";
    const m = new RegExp(`^(?:make|turn|set) (${object}|next week|this week)(?: (?:a )?(?:little|bit|touch|tad|little bit))?(?: (?:a )?(?:little|bit))? (${UP}|${DOWN})${tail}$`).exec(t);
    if (!m) return null;
    const direction = new RegExp(`^(?:${UP})$`).test(m[2]) ? "harder" : "easier";
    const when = /week$/.test(m[1]) ? m[1] : m[3] || null;
    if (!when) return {direction, scope:null};
    if (/phase|block/.test(when)) return {direction, scope:"phase"};
    if (when === "this week") return {direction, scope:"week", week:"this"};
    if (when === "next week") return {direction, scope:"week", week:"next"};
    return {direction, scope:"program"};
  }
  // "I want to focus more on my shoulders", "add more arm work without making my workouts longer".
  // group is a muscle group key of EMPHASIS_GROUPS; keepLength takes a set from another accessory for each set added.
  const EMPHASIS_GROUPS = {shoulders:["shoulders","rear delts"], arms:["biceps","triceps","forearms"], biceps:["biceps"], triceps:["triceps"],
    chest:["chest"], back:["back","lats","upper back","traps","rear delts"], legs:["quads","hamstrings","glutes","calves","adductors","abductors"],
    glutes:["glutes"], hamstrings:["hamstrings"], quads:["quads"], calves:["calves"], core:["core","obliques"], abs:["core","obliques"]};
  const EMPHASIS_EXAMPLE = {shoulders:"lateral raises", arms:"curls", biceps:"curls", triceps:"triceps pushdowns", chest:"dumbbell flyes", back:"rows",
    legs:"lunges", glutes:"hip thrusts", hamstrings:"leg curls", quads:"leg extensions", calves:"calf raises", core:"planks", abs:"planks"};
  const EMPHASIS_NOUN = {shoulders:"shoulder", arms:"arm", legs:"leg", hamstrings:"hamstring", quads:"quad", calves:"calf", glutes:"glute"};
  function parseEmphasis(text) {
    const t = listWords(text).replace(/[.!]+$/, "");
    if (!t || String(text).includes("?")) return null;
    const G = "(shoulders?|delts|arms?|biceps|triceps|chest|pecs|back|lats|legs?|glutes|butt|hamstrings?|quads|calves|core|abs)";
    const m = new RegExp(`^(?:i (?:want|need|'?d like) to |can (?:we|you) |let'?s |please )?(?:focus (?:more )?on|put more (?:focus|emphasis|work) on|prioritize|emphasi[sz]e|bring up|work on) (?:my )?${G}(?: more)?\\b`).exec(t)
      || new RegExp(`^(?:i (?:want|need|'?d like) |can (?:we|you) |let'?s |please )?(?:add |give me |do |get )?(?:some )?more (?:exercises? |work |sets |volume |training )?(?:for |on )?(?:my )?${G}\\b`).exec(t);
    if (!m) return null;
    const word = m[1].replace(/^delts$/, "shoulders").replace(/^pecs$/, "chest").replace(/^lats$/, "back").replace(/^butt$/, "glutes").replace(/^(?:shoulder|arm|leg|hamstring)$/, "$&s");
    const group = EMPHASIS_GROUPS[word] ? word : null;
    if (!group) return null;
    const keepLength = /\b(?:without (?:making|adding|getting)|not (?:make|making)|same (?:length|time)|no longer|don'?t make)\b|\bkeep(?:ing)? (?:them|it|my workouts?|the workouts?) (?:the same|short)/.test(t);
    if (/\b(?:today|this workout|right now)\b/.test(t)) return null; // today only belongs to the workout's own Adjust
    return {group, noun:EMPHASIS_NOUN[group] || group, keepLength};
  }
  function planEmphasis(program, {group, keepLength = false, currentWeek, units = "lb"}, library = []) {
    const muscles = EMPHASIS_GROUPS[group] || [];
    const [a, b] = weekRange(program, "program", currentWeek, currentWeek);
    if (a > b) return {invalid:"There are no weeks left in this program to change. Nothing changed.", reason:"noweeks"};
    const lib = id => library.find(x => x.id === id);
    const hits = id => muscles.includes(lib(id)?.m);
    const setsOf = item => { const now = activeSetTargets(item, units); return {now, n:now ? now.filter(r => r.t === "n").length : Number(item.sets)}; };
    const change = (item, delta) => {
      const {now, n} = setsOf(item), next = n + delta;
      if (!now) { item.sets = next; return true; }
      const rowsNext = resizeSetRows(now, next);
      const kept = item.setTargets, keptSets = item.sets;
      delete item.setTargets;
      if (!storeSetTargets(item, rowsNext, units)) { item.setTargets = kept; item.sets = keptSets; return false; }
      return true;
    };
    const blocks = isolateWeeks(program, a, b), rows = [], seen = new Set();
    let count = 0, present = 0;
    const label = weeks => weeks.length === 1 ? `week ${weeks[0]}` : `weeks ${weeks[0]}–${weeks.at(-1)}`;
    for (const block of blocks.filter(x => x._target)) {
      if (/deload/i.test(block.name || "")) continue;
      for (const day of block.days) {
        const lifts = day.items.filter(i => i.kind !== "warmup" && i.kind !== "cardio" && lib(i.exId)?.p !== "cardio");
        const targets = lifts.filter(i => hits(i.exId));
        present += targets.length;
        for (const item of targets) {
          const {n} = setsOf(item);
          if (!Number.isInteger(n) || n < 1 || n >= 5) continue;
          let donor = null;
          if (keepLength) {
            donor = lifts.filter(i => i !== item && !hits(i.exId) && i.kind !== "main" && setsOf(i).n > 2).sort((x, y) => setsOf(y).n - setsOf(x).n)[0];
            if (!donor) continue;
            const before = setsOf(donor).n;
            if (!change(donor, -1)) continue;
            const key = `${day.dow}|${donor.exId}|d`;
            if (rows.length < 8 && !seen.has(key)) { seen.add(key); rows.push({label:`${lib(donor.exId)?.n || donor.ex} · ${day.name} · ${label(block.weeks)}`, before:`${before} sets`, after:`${before - 1} sets`}); }
          }
          if (!change(item, 1)) { if (donor) change(donor, 1); continue; }
          count += block.weeks.length;
          const key = `${day.dow}|${item.exId}`;
          if (rows.length < 8 && !seen.has(key)) { seen.add(key); rows.unshift({label:`${lib(item.exId)?.n || item.ex} · ${day.name} · ${label(block.weeks)}`, before:`${n} sets`, after:`${n + 1} sets`}); }
        }
      }
    }
    if (!present) return {invalid:`Your plan has no ${EMPHASIS_NOUN[group] || group} exercises in the weeks left. Ask me to add one, for example “add ${EMPHASIS_EXAMPLE[group] || "an exercise"} to my ${group === "legs" || group === "glutes" || group === "hamstrings" || group === "quads" || group === "calves" ? "lower" : "upper"} day”. Nothing changed.`, reason:"none"};
    if (!count) return {invalid:keepLength ? `There’s no other accessory with sets to spare on those days, so I couldn’t add ${EMPHASIS_NOUN[group] || group} work without making the workouts longer. Nothing changed.` : `Your ${EMPHASIS_NOUN[group] || group} exercises already have 5 sets. Nothing changed.`, reason:"full"};
    return {next:{...clone(program), blocks:finish(blocks)}, rows, count, weeks:[a, b]};
  }
  // "I don't want to do lateral raises anymore", "no more burpees", "stop giving me lunges", "never program
  // box jumps again": a permanent preference about one exercise. name is "that" for "that exercise".
  function parseNeverExercise(text) {
    const t = listWords(text).replace(/[.!]+$/, "");
    if (!t || String(text).includes("?")) return null;
    const NAME = "([a-z][a-z0-9 '\\-]{1,40}?)";
    const pats = [
      new RegExp(`^(?:i )?(?:don'?t|do not|never) want to (?:do|see|have) (?:any )?(?:more )?${NAME} (?:anymore|any more|again|ever again)(?: please)?$`),
      new RegExp(`^(?:i'?m|i am) (?:done|finished) (?:with|doing) ${NAME} (?:for good|forever)$`),
      new RegExp(`^no more ${NAME}(?: please| ever| for me)?$`),
      new RegExp(`^(?:please )?(?:stop|quit) (?:giving me|putting|programming|adding|including) ${NAME}(?: in(?:to)? my (?:workouts?|plans?|program))?(?: please)?$`),
      new RegExp(`^(?:please )?never (?:give me|program|put|add|include) ${NAME}(?: in(?:to)? my (?:workouts?|plans?|program))?(?: again)?(?: please)?$`),
      new RegExp(`^(?:please )?(?:take|get) ${NAME} out of my (?:workouts?|plans?|program) (?:for good|forever|permanently)$`)];
    for (const re of pats) {
      const m = re.exec(t);
      if (!m) continue;
      const name = m[1].replace(/^(?:the|my|any|those|these) /, "").trim();
      if (/^(?:that|this|it)(?: (?:exercise|one|movement|lift))?$/.test(name)) return {name:"that"};
      if (/^(?:workouts?|exercises?|training|cardio|this|that|it|anything|lifting|weights?|sets?|reps?|rounds?|rest|time|talking|music|questions?|coaching|cues?|reminders?|notifications?)$/.test(name)) return null;
      return {name};
    }
    return null;
  }
  // "I only have dumbbells today", "just bands and a pull-up bar today": today's equipment, for one workout only.
  const TODAY_GEAR_WORDS = [[/^(?:dumbbells?|dbs?|db)$/, "db"], [/^(?:(?:resistance )?bands?)$/, "bd"], [/^(?:kettlebells?|kbs?)$/, "kb"], [/^(?:a )?barbells?$/, "bb"],
    [/^(?:(?:a )?pull ?up bar|pull-up bar|chin ?up bar)$/, "pb"], [/^(?:(?:a )?bench|benches)$/, "bn"], [/^(?:(?:a )?(?:squat )?rack)$/, "rk"],
    [/^(?:cables?|(?:a )?cable machine)$/, "cb"], [/^(?:(?:a )?treadmill)$/, "tm"], [/^(?:(?:a )?(?:exercise |spin |stationary )?bike)$/, "bk"],
    [/^(?:(?:a )?trx|suspension trainer)$/, "tr"], [/^(?:my )?(?:bodyweight|body weight|nothing|no equipment)$/, "bw"]];
  function parseGearToday(text) {
    const t = listWords(text).replace(/[.!]+$/, "");
    if (!t || String(text).includes("?")) return null;
    // "I can only use dumbbells now, someone took the bench": the reason after a comma or "because" is dropped.
    const lead = t.replace(/\bcan only use\b/, "can use only").replace(/\bcan only do\b/, "can use only").split(/,|;| (?:because|since|cause|cuz|someone|somebody|some guy|the \w+ (?:is|are) (?:taken|busy|broken)) /)[0].trim();
    const m = /^(?:i |we )?(?:only |just )?(?:have|got|have got|'?ve got|can use|am using|'?m using|have access to)? ?(?:only |just )(?:have |got )?(?:access to )?(?:some |a pair of |a set of |my )?(.+?) (?:today|tonight|right now|now|at the moment|for (?:this|today'?s) (?:workout|session))(?: only)?$/.exec(lead);
    if (!m) return null;
    const words = m[1].split(/,? and |, | & | plus /).map(w => w.replace(/^(?:a |an |some |my |the )/, "").trim()).filter(Boolean);
    const gear = [];
    for (const w of words) { const hit = TODAY_GEAR_WORDS.find(([re]) => re.test(w)); if (!hit) return null; if (!gear.includes(hit[1])) gear.push(hit[1]); }
    return gear.length ? {gear:gear.includes("bw") ? gear : [...gear, "bw"]} : null;
  }
  // "I don't want to work out outside", "no more outdoor runs", "keep me indoors": a permanent preference.
  function parseNoOutdoor(text) {
    const t = listWords(text).replace(/[.!]+$/, "");
    if (!t || String(text).includes("?")) return null;
    if (/\b(?:today|tonight|right now|this (?:morning|evening|afternoon|week))\b/.test(t)) return null;
    return /^(?:i )?(?:don'?t|do not|never|no longer) (?:want to |like to |wanna )?(?:work ?out|train|exercise|run|ride|bike|cycle|do (?:cardio|anything|workouts?)) (?:outside|outdoors)(?: anymore| again)?$/.test(t)
      || /^(?:no more|stop giving me|stop programming|stop scheduling|never program|never schedule|never plan|never put|never give me|don'?t (?:schedule|program|give me|put)|do not (?:schedule|program|give me|put)) (?:any )?outdoor (?:workouts?|cardio|runs?|running|cycling|rides?|exercises?)(?: (?:again|anymore|ever|in my plan|in my program))*$/.test(t)
      || /^(?:keep me|i want to train|i only (?:want to )?(?:train|work ?out)) indoors?(?: only)?$/.test(t) ? {} : null;
  }
  // "Build me a chest workout for today", "make me a 30 minute leg workout", "give me a workout for today":
  // one workout for today through Workout for today. focus is auto, upper, lower, full or conditioning.
  function parseBuildToday(text) {
    const t = (listWords(text) || "").replace(/[.!]+$/, ""); // no words back for a long message
    if (!t || String(text).includes("?")) return null;
    const AREA = "full[- ]body|upper[- ]body|upper|lower[- ]body|lower|legs?|chest|back|shoulders?|arms?|biceps?|triceps?|push|pull|glutes?|cardio|conditioning|core|abs|hamstrings?|quads?|calves";
    const m = new RegExp(`^(?:(?:can you|could you|please|coach|hey coach|i (?:want|need)(?: you)? to|let'?s) )?(?:build|make|give|create|plan|put together|design)(?: me| us)? (?:a |an |my )?(?:quick |short |good |solid |hard |easy )?(?:(\\d{1,3}) ?(?:min(?:ute)?s?|-minute) )?((?:(?:${AREA})(?:,? (?:and|&|plus) |, | ))*?(?:${AREA}) )?(?:workout|session|training session|day)(?: for)?(?: (?:today|right now|now|this morning|this afternoon|this evening|tonight))?(?: please)?$`).exec(t);
    if (!m) return null;
    if (!m[1] && !m[2] && !/\b(?:today|right now|now|tonight|this (?:morning|afternoon|evening))\b/.test(t)) return null;
    const area = (m[2] || "").trim();
    const minutes = m[1] ? Math.max(10, Math.min(60, Number(m[1]))) : null;
    // Muscles named ("biceps and triceps", "chest", "push") become a muscle focus; regions stay a region focus.
    const I = typeof module === "object" && module.exports ? require("./workout-intent.js") : (typeof window !== "undefined" ? window.RWIntent : null);
    const intent = area && I ? I.parse(area) : null;
    if (intent?.focus === "muscles") return {focus:"muscles", groups:intent.groups, minutes, area};
    const focus = intent?.focus || "auto";
    return {focus, groups:[], minutes, area:area || null};
  }
  // "Redesign my entire workout program", "build me a new plan": a new plan through the Builder.
  function parseRebuild(text) {
    const t = listWords(text).replace(/[.!]+$/, "");
    if (!t || String(text).includes("?")) return null;
    if (/^(?:i (?:want|need|'?d like)|give me|let'?s (?:do|start|make)|time for|i'?m ready for) (?:a |an )?(?:new|brand new|different|fresh) (?:workout |training )?(?:program|plan|routine)(?: please)?$/.test(t)) return {};
    return /^(?:(?:i (?:want|need|'?d like) (?:to|you to)|can you|could you|please|let'?s) )?(?:redesign|rebuild|redo|remake|start over (?:with|on)|make me|give me|build me|create|write me|design me|design) (?:my |a |an )?(?:new |brand new |whole new |completely new |different )?(?:entire |whole |full )?(?:new )?(?:workout |training )?(?:program|plan|routine)(?: from scratch| for me)?(?: please)?$/.test(t) ? {} : null;
  }
  // "I'm traveling next week", "I'll be at a hotel for 4 days", "on a work trip this weekend". Returns when:
  // today, tomorrow, this-week, next-week, this-weekend, next-weekend or days (with days), or null when unsaid.
  function parseTravel(text) {
    const t = listWords(text);
    if (!t || String(text).includes("?")) return null;
    if (/\b(?:back from|got back|came back|was traveling|was travelling|were traveling|traveled|travelled|home now|i'?m back)\b/.test(t)) return null;
    if (/\bgym\b/.test(t)) return null; // "I'm at Travel Gym today" is a gym switch, not a trip
    if (!/\b(?:traveling|travelling|on a trip|on a work trip|on the road|on vacation|on holiday|away from home|out of town|at a hotel|in a hotel|staying at a hotel)\b/.test(t)) return null;
    if (!/\b(?:i'?m|i am|i'?ll|i will|we'?re|we are|we'?ll|i'?ve got|going to|gonna|have to|be)\b|^(?:traveling|travelling|on (?:a |my )?(?:work )?trip|on the road|at a hotel|out of town)\b/.test(t)) return null;
    const NUM = {a:1, one:1, two:2, three:3, four:4, five:5, six:6, seven:7, eight:8, nine:9, ten:10, couple:2, few:3};
    const n = /\bfor (?:the next |a )?(\d+|a|one|two|three|four|five|six|seven|eight|nine|ten|couple of|few) (days?|weeks?|nights?)\b/.exec(t);
    if (n) {
      const k = NUM[n[1].replace(/ of$/, "")] || Number(n[1]);
      const days = /^week/.test(n[2]) ? k * 7 : k;
      return days >= 1 && days <= 28 ? {when:"days", days} : null;
    }
    const when = /\bnext weekend\b/.test(t) ? "next-weekend" : /\b(?:this weekend|the weekend)\b/.test(t) ? "this-weekend" :
      /\bnext week\b/.test(t) ? "next-week" : /\b(?:this week|rest of the week)\b/.test(t) ? "this-week" :
      /\btomorrow\b/.test(t) ? "tomorrow" : /\b(?:today|tonight|right now)\b/.test(t) ? "today" : null;
    return {when};
  }
  // The first and last calendar day (inclusive, local midnight) of a travel request, counted from today.
  function travelWindow(request, today) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate()), add = (x, k) => new Date(x.getFullYear(), x.getMonth(), x.getDate() + k);
    const mon = add(d, -((d.getDay() + 6) % 7));
    switch (request?.when) {
      case "today": return [d, d];
      case "tomorrow": return [add(d, 1), add(d, 1)];
      case "this-week": return [d, add(mon, 6)];
      case "next-week": return [add(mon, 7), add(mon, 13)];
      case "this-weekend": return d.getDay() === 0 ? [d, d] : [add(mon, 5), add(mon, 6)];
      case "next-weekend": return [add(mon, 12), add(mon, 13)];
      case "days": return [d, add(d, request.days - 1)];
      default: return null;
    }
  }
  // "Give me something easier because I barely slept", "go easy on me today, I'm wiped": today only, never the
  // program. Returns how the person feels so the workout check-in can start from it, or null. Program-wide wording
  // ("make my workouts easier", "from now on") belongs to parseIntensity.
  function parseEasierToday(text) {
    const t = listWords(text);
    if (!t || String(text).includes("?")) return null;
    if (/\b(?:program|plan|workouts|sessions|from now on|going forward|every|next week|this week|phase|block)\b/.test(t)) return null;
    const easier = /\b(?:easier|lighter|go easy|take it easy|easy one|easy day|less intense|dial (?:it|things) back|tone (?:it|things) down)\b/.test(t);
    if (!easier) return null;
    const ask = /^(?:give me|i (?:need|want)|can (?:i|we|you)|let'?s|lets|make|go|take|i'?d like|please|just|something|today)\b/.test(t) ||
      /\b(?:today|this workout|today'?s workout|right now|because|cause|since|slept|tired|exhausted|wiped|drained|sore|beat|fatigued|rough night)\b/.test(t);
    if (!ask) return null;
    const out = {};
    if (/\b(?:barely slept|didn'?t sleep|did not sleep|couldn'?t sleep|no sleep|slept (?:badly|poorly|bad|terribly|like crap)|bad sleep|poor sleep|rough night)\b/.test(t)) out.sleep = "poor";
    if (/\b(?:tired|exhausted|wiped|drained|beat|fatigued|no energy|low energy)\b/.test(t)) out.energy = "low";
    if (/\bsore\b/.test(t)) out.soreness = "some";
    return out;
  }
  // One working set more (up to 6) or fewer (main lifts keep 2, others 1) on every lift and accessory in the
  // weeks of the scope. Weights, reps, warm-ups and cardio stay as planned. Deload weeks are left alone, and so
  // are days listed in skip, keyed by week (already done or running).
  function planIntensity(program, {direction, scope = "program", currentWeek, week = currentWeek, skip = {}, units = "lb"}, library = []) {
    const harder = direction === "harder";
    const [a, b] = weekRange(program, scope, currentWeek, week);
    if (a > b) return {invalid:"There are no weeks left in this program to change. Nothing changed.", reason:"noweeks"};
    // Give a week with skipped days its own copy so the days it skips still change in later weeks.
    const split = [];
    for (const block of isolateWeeks(program, a, b)) {
      if (!block._target) { split.push(block); continue; }
      const own = block.weeks.filter(w => (skip[w] || []).length);
      const rest = block.weeks.filter(w => !own.includes(w));
      own.forEach(w => split.push({...clone(block), weeks:[w], _target:true}));
      if (rest.length) split.push({...clone(block), weeks:rest, _target:true});
    }
    split.sort((x, y) => Math.min(...x.weeks) - Math.min(...y.weeks));
    const rows = [], seen = new Set();
    let count = 0, deloads = 0;
    const label = weeks => weeks.length === 1 ? `week ${weeks[0]}` : `weeks ${Math.min(...weeks)}–${Math.max(...weeks)}`;
    for (const block of split) {
      if (!block._target) continue;
      if (/deload/i.test(block.name || "")) { deloads += block.weeks.length; continue; }
      const skipped = block.weeks.length === 1 ? skip[block.weeks[0]] || [] : [];
      for (const day of block.days) {
        if (skipped.includes(day.dow)) continue;
        let before = 0, after = 0;
        for (const item of day.items) {
          if (item.kind === "warmup" || item.kind === "cardio" || library.find(x => x.id === item.exId)?.p === "cardio") continue;
          const now = activeSetTargets(item, units);
          const n = now ? now.filter(r => r.t === "n").length : Number(item.sets);
          if (!Number.isInteger(n) || n < 1) continue;
          // A lift already at 6 working sets or more keeps its count, and so does one whose planned sets are full.
          const full = harder && now && now.length >= 10;
          const next = harder ? (n >= 6 || full ? n : n + 1) : Math.min(n, Math.max(item.kind === "main" ? 2 : 1, n - 1));
          before += n; after += next;
          if (next === n) continue;
          if (now) {
            const rowsNext = resizeSetRows(now, next);
            const kept = item.setTargets, keptSets = item.sets;
            delete item.setTargets;
            if (!storeSetTargets(item, rowsNext, units)) { item.setTargets = kept; item.sets = keptSets; after += n - next; continue; }
          } else item.sets = next;
        }
        if (after === before) continue;
        count += block.weeks.length;
        const key = `${day.dow}|${before}|${after}`;
        if (rows.length < 7 && !seen.has(key)) {
          seen.add(key);
          rows.push({label:`${day.name} · ${label(block.weeks)}`, before:`${before} working sets`, after:`${after} working sets`});
        }
      }
    }
    if (!count) {
      const why = harder ? "Every lift already has 6 working sets" : "Every lift is already at its fewest working sets";
      return {invalid:deloads && deloads > b - a ? `Those weeks are deload weeks, so I left them alone. Nothing changed.` : `${why} in ${label(Array.from({length:b - a + 1}, (_, i) => a + i))}. Nothing changed.`, reason:"nothing"};
    }
    return {next:{...clone(program), blocks:finish(split)}, rows, count, weeks:[a, b], deloads};
  }
  // "Make Friday a rest day", "drop my Friday workout from my plan", "take Fridays off from now on", "skip Friday
  // this week". The planned workout on that weekday is removed in the weeks asked for; scope is null when unsaid.
  function parseDayRemove(text) {
    const t = listWords(text);
    if (!t || String(text).includes("?") || ADVICE.test(t)) return null;
    let tail = null, m;
    const s = / (from now on|going forward|permanently|for good|every week|each week|this week only|this week|next week only|next week)$/.exec(t);
    let body = s ? t.slice(0, s.index) : t;
    if (s) tail = s[1];
    const WD = "(?:every |each |this |next )?(?:sun|mon|tues|wednes|thurs|fri|satur)day(?:s|'s)?";
    const thing = "(?: (?:workouts?|sessions?|training|lifts?|day))";
    const own = "(?:my |the |our )?";
    const where = "(?: (?:from|in|out of) (?:my |the |our )?(?:plan|program|schedule|week))?";
    if (!((m = new RegExp(`^(?:remove|drop|delete|cut|cancel|get rid of|clear) ${own}(${WD})${thing}?${where}$`).exec(body)) ||
          (m = new RegExp(`^(?:make|turn) ${own}(${WD})${thing}? (?:into )?(?:(?:an? )?(?:rest|off|recovery) days?|(?:a )?days? off|off)$`).exec(body)) ||
          (m = new RegExp(`^(?:take|have) ${own}(${WD}) off$`).exec(body)) ||
          (m = new RegExp(`^(?:take|have) (?:a )?(?:rest|off) day on ${own}(${WD})$`).exec(body)) ||
          (tail && hasWeekWord(tail) && (m = new RegExp(`^skip ${own}(${WD})${thing}?$`).exec(body))))) {
      // "Skip leg day this week", "drop my upper body workout", "make leg day a rest day": a planned day named by
      // what it trains. The caller finds its weekday in the plan.
      const K = `(${DAY_KIND_WORDS})(?: day| workout| session| training)`;
      const named = (m = new RegExp(`^(?:remove|drop|delete|cut|cancel|get rid of|clear) ${own}${K}${where}$`).exec(body)) ||
        (m = new RegExp(`^(?:make|turn) ${own}${K} (?:into )?(?:(?:an? )?(?:rest|off|recovery) days?|(?:a )?days? off|off)$`).exec(body)) ||
        (m = new RegExp(`^(?:take|have) ${own}${K} off$`).exec(body)) ||
        (tail && hasWeekWord(tail) && (m = new RegExp(`^skip ${own}(?:${K}|(${DAY_KIND_WORDS}))$`).exec(body)));
      if (!named) return null;
      const scope = tail ? (tailScope(tail)) : null;
      return {fromName:m[1] || m[2], remove:true, scope, ...(/^next week/.test(tail || "") ? {nextWeek:true} : {})};
    }
    const d = listDayRef(m[1]);
    if (!d || typeof d.dow !== "number") return null;
    const every = d.scope === "program" || /s$/.test(m[1]) && !/'s$/.test(m[1]), dated = d.scope === "date";
    const scope = tail ? (tailScope(tail)) : every ? "program" : dated ? "week" : null;
    return {dow:d.dow, remove:true, scope, ...(/^next week/.test(tail || "") ? {nextWeek:true} : {}), ...(!tail && dated && !every ? {upcoming:true, ...(d.next ? {nextDay:true} : {})} : {})};
  }
  // "Rename my Monday workout to Push Day", "call my Friday workout Leg Day", "rename Upper A to Push Day in my plan".
  // A planned day's name, every week it appears. "Monday's workout" alone is a logged workout (see scopeOf), so the
  // plan reads only "my Monday workout" or a plan word. fromName is checked against the plan by the caller.
  function parseDayRename(text) {
    const t = listWords(text);
    if (!t || String(text).includes("?") || ADVICE.test(t)) return null;
    const plan = " (?:in|on|for) (?:my |the |our )?(?:plan|program|schedule|routine|split)| every week| each week| from now on| going forward| for good| permanently";
    const s = new RegExp(`(${plan})$`).exec(t), lead = new RegExp(`^(.+?)(${plan}) (to|as) (.+)$`).exec(t);
    let body = s ? t.slice(0, s.index) : t, planWord = !!s;
    if (!s && lead) { body = `${lead[1]} ${lead[3]} ${lead[4]}`; planWord = true; }
    const WD = "(sun|mon|tues|wednes|thurs|fri|satur)day(s|'s)?";
    const thing = "(?: (?:workouts?|sessions?|training day|training|day|lifting day|gym day))";
    let m, dow = null, fromName = null, name;
    if ((m = new RegExp(`^(?:rename|retitle|relabel|change the (?:name|title) of) (?:my |the |our )?(?:every |each )?${WD}${thing} (?:to|as) (.+)$`).exec(body)) ||
        (m = new RegExp(`^(?:call|name) (?:my |the |our )?(?:every |each )?${WD}${thing} (?:as )?(.+)$`).exec(body)) ||
        (m = new RegExp(`^(?:change|set|make) (?:my |the |our )?${WD}${thing}(?:'s)? (?:name|title) (?:to|as) (.+)$`).exec(body))) {
      if (m[2] === "'s" && !planWord) return null;
      dow = ["sun","mon","tues","wednes","thurs","fri","satur"].indexOf(m[1]);
      name = m[3];
    } else if ((m = /^(?:rename|retitle|relabel|change the (?:name|title) of) (?:my |the |our )?(.+?)(?: (?:workouts?|sessions?|day))? (?:to|as) (.+)$/.exec(body))) {
      if (/\b(?:yesterday|today|tomorrow|last|this|next|previous|latest|recent|(?:sun|mon|tues|wednes|thurs|fri|satur)day)\b/.test(m[1])) return null;
      fromName = m[1].replace(/^(?:workout|day|session) /, "").trim();
      name = m[2];
    } else return null;
    name = name.replace(/^(?:the name |the title )?(?:to |as )?/, "").replace(/^["'“”‘’]+|["'“”‘’.!]+$/g, "").trim();
    if (!name || name.length > 40 || /\b(?:workout|session|day) (?:to|as)\b/.test(name) || (fromName && (!fromName || fromName.length > 40))) return null;
    const raw = String(text).trim(), at = raw.toLowerCase().lastIndexOf(name);
    let shown = at >= 0 ? raw.slice(at, at + name.length) : name;
    if (!/[A-Z]/.test(shown)) shown = shown.replace(/\b[a-z]/g, c => c.toUpperCase());
    return {...(dow !== null ? {dow} : {fromName}), name:shown};
  }
  // Renames planned days: every day on that weekday, or every day with that name, across the whole program.
  // Completed workouts keep the name they were logged with.
  function planDayRename(program, {dow = null, fromName = null, name}) {
    const want = String(fromName || "").toLowerCase().replace(/\s+/g, " ").trim();
    const hit = d => dow !== null ? d.dow === dow : String(d.name || "").toLowerCase().replace(/\s+/g, " ").trim() === want;
    const blocks = clone(program?.blocks || []), rows = [];
    let count = 0, same = 0;
    for (const block of blocks) for (const d of block.days || []) {
      if (!hit(d)) continue;
      if (String(d.name || "") === name) { same++; continue; }
      const before = d.name || "Workout";
      d.name = name;
      count++;
      if (rows.length < 6) {
        const weeks = `week${(block.weeks || []).length > 1 ? "s" : ""} ${(block.weeks || [])[0]}${(block.weeks || []).length > 1 ? "–" + block.weeks.at(-1) : ""}`;
        rows.push({label:`${DAYS[d.dow].replace(/^./, c => c.toUpperCase())} · ${weeks}`, before, after:name});
      }
    }
    if (!count) return {invalid:same ? `That workout is already called “${name}”. Nothing changed.` : dow !== null
      ? `${DAYS[dow].replace(/^./, c => c.toUpperCase())} has no workout in your plan to rename. Nothing changed.` : `I couldn't find a workout called “${fromName}” in your plan. Nothing changed.`, reason:same ? "same" : "missing"};
    return {next:{...clone(program), blocks}, rows, count};
  }
  // Removes the planned workout on one weekday in each week of the scope. Completed weeks are never touched; the
  // caller leaves out a week already started. A program keeps at least one workout a week.
  function planDayRemove(program, {dow, scope = "program", currentWeek, week = currentWeek}) {
    if (!Number.isInteger(dow) || dow < 0 || dow > 6) return {invalid:"Which day should be a rest day?"};
    const day = DAYS[dow].replace(/^./, c => c.toUpperCase());
    const [a, b] = weekRange(program, scope, currentWeek, week);
    if (a > b) return {invalid:"There are no weeks left in this program to change. Nothing changed.", reason:"noweeks"};
    const blocks = isolateWeeks(program, a, b), rows = [];
    let count = 0, last = false;
    for (const block of blocks.filter(x => x._target)) {
      const i = block.days.findIndex(d => d.dow === dow);
      if (i < 0) continue;
      if (block.days.length === 1) { last = true; continue; }
      const [gone] = block.days.splice(i, 1);
      count++;
      if (rows.length < 6) {
        const weeks = `week${block.weeks.length > 1 ? "s" : ""} ${block.weeks[0]}${block.weeks.length > 1 ? "–" + block.weeks.at(-1) : ""}`;
        rows.push({label:`${day} · ${weeks}`, before:gone.name, after:"Rest day"});
      }
    }
    if (!count) return last ? {invalid:`${day} is the only workout in those weeks, so I left it in. Nothing changed.`, reason:"last"}
      : {invalid:`${day} is already a rest day in that part of your plan. Nothing changed.`, reason:"missing"};
    return {next:{...clone(program), blocks:finish(blocks)}, rows, count, weeks:[a, b]};
  }
  // "Replace Saturday with Monday's workout", "make Saturday the same as Monday", "do my Monday workout on Saturday
  // instead". The workout on the second day is replaced by a copy of the first; a free day just gets the copy.
  function parseDayReplace(t) {
    let tail = null, m;
    const s = / (from now on|going forward|permanently|for good|every week|each week|this week only|this week|next week only|next week)$/.exec(t);
    let body = s ? t.slice(0, s.index) : t;
    if (s) tail = s[1];
    const WD = "(?:every |each |this |next )?(?:sun|mon|tues|wednes|thurs|fri|satur)day(?:s|'s)?";
    const thing = "(?: (?:workouts?|sessions?|training|lifts?|day))";
    const own = "(?:my |the |our )?";
    let from, to;
    if ((m = new RegExp(`^(?:replace|swap out|switch out) ${own}(${WD})${thing}? (?:with|for) ${own}(${WD})${thing}?$`).exec(body))) { to = m[1]; from = m[2]; }
    else if ((m = new RegExp(`^make ${own}(${WD})${thing}? (?:the same as|match|like|identical to) ${own}(${WD})${thing}?$`).exec(body))) { to = m[1]; from = m[2]; }
    else if ((m = new RegExp(`^do ${own}(${WD})${thing} on (${WD}) instead$`).exec(body))) { from = m[1]; to = m[2]; }
    else return null;
    const a = listDayRef(from), b = listDayRef(to);
    if (!a || !b || typeof a.dow !== "number" || typeof b.dow !== "number" || a.dow === b.dow) return null;
    const every = [a.scope, b.scope].includes("program"), dated = b.scope === "date";
    const scope = tail ? (tailScope(tail)) : every ? "program" : dated ? "week" : null;
    return {from:a.dow, to:b.dow, copy:true, replace:true, scope, ...(/^next week/.test(tail || "") ? {nextWeek:true} : {}), ...(!tail && dated && !every ? {upcoming:true, ...(b.next ? {nextDay:true} : {})} : {})};
  }
  // "Copy my Monday workout to Saturday", "repeat Monday's workout on Saturday every week".
  // The copy goes on a day with no workout; scope is null when unsaid.
  function parseDayCopy(text) {
    const t = listWords(text);
    if (!t || String(text).includes("?") || (ADVICE.test(t) && !/^(?:copy|duplicate|repeat|clone|do (?:my|the|our) )\b/.test(t))) return null;
    const replaced = parseDayReplace(t);
    if (replaced) return replaced;
    let tail = null, m;
    const s = / (from now on|going forward|permanently|for good|every week|each week|this week only|this week|next week only|next week)$/.exec(t);
    let body = s ? t.slice(0, s.index) : t;
    if (s) tail = s[1];
    body = body.replace(/ (?:too|as well|also)$/, "");
    const WD = "(?:every |each |this |next )?(?:sun|mon|tues|wednes|thurs|fri|satur)day(?:s|'s)?";
    const thing = "(?: (?:workouts?|sessions?|training|lifts?|day))";
    const own = "(?:my |the |our )?";
    if (!((m = new RegExp(`^(?:copy|duplicate|repeat|clone) ${own}(${WD})${thing}? (?:to|on|onto|for) (?:a |on )?(${WD})${thing}?$`).exec(body)) ||
          (m = new RegExp(`^(?:copy|duplicate|repeat|clone) ${own}(?:workout|session|training) (?:on |from )(${WD}) (?:to|on|onto) (${WD})$`).exec(body)) ||
          (m = new RegExp(`^do ${own}(${WD})${thing} again on (${WD})$`).exec(body)))) return null;
    const a = listDayRef(m[1]), b = listDayRef(m[2]);
    if (!a || !b || typeof a.dow !== "number" || typeof b.dow !== "number" || a.dow === b.dow) return null;
    const every = [a.scope, b.scope].includes("program"), dated = b.scope === "date";
    const scope = tail ? (tailScope(tail)) : every ? "program" : dated ? "week" : null;
    return {from:a.dow, to:b.dow, copy:true, scope, ...(/^next week/.test(tail || "") ? {nextWeek:true} : {}), ...(!tail && dated && !every ? {upcoming:true, ...(b.next ? {nextDay:true} : {})} : {})};
  }
  // Moves one whole planned day, with every exercise, to another weekday (or swaps two days) in each
  // week of the scope. Completed weeks are never touched; the caller leaves out a week already started.
  // With copy, the day stays and a copy of it goes on the other weekday, which must be free.
  function planDayMove(program, {from, to, swap = false, copy = false, replace = false, scope = "program", currentWeek, week = currentWeek}) {
    if (![from, to].every(d => Number.isInteger(d) && d >= 0 && d <= 6) || from === to) return {invalid:"Which day should that workout move to?"};
    const day = d => DAYS[d].replace(/^./, c => c.toUpperCase());
    const [a, b] = weekRange(program, scope, currentWeek, week);
    if (a > b) return {invalid:"There are no weeks left in this program to change. Nothing changed.", reason:"noweeks"};
    const blocks = isolateWeeks(program, a, b), rows = [];
    let count = 0, missing = 0, occupied = null;
    for (const block of blocks.filter(x => x._target)) {
      const src = block.days.find(d => d.dow === from), dst = block.days.find(d => d.dow === to);
      if (!src) { missing++; continue; }
      if (dst && (!swap || copy) && !(copy && replace)) { occupied = occupied || dst.name; continue; }
      // Replacing: the copy takes the other day's place, so it is shown and then dropped.
      const replaced = copy && replace && dst ? dst.name : null;
      if (replaced) block.days.splice(block.days.indexOf(dst), 1);
      const order = block.days.map(d => d.dow), mondayFirst = order.every((d, i) => !i || (order[i - 1] + 6) % 7 <= (d + 6) % 7);
      const ascending = order.every((d, i) => !i || order[i - 1] <= d);
      if (copy) block.days.push({...clone(src), dow:to});
      else src.dow = to;
      if (dst && !replaced) dst.dow = from;
      if (ascending) block.days.sort((x, y) => x.dow - y.dow);
      else if (mondayFirst) block.days.sort((x, y) => (x.dow + 6) % 7 - (y.dow + 6) % 7);
      count++;
      if (rows.length < 6) {
        const weeks = `week${block.weeks.length > 1 ? "s" : ""} ${block.weeks[0]}${block.weeks.length > 1 ? "–" + block.weeks.at(-1) : ""}`;
        rows.push(copy ? {label:`${day(to)} · ${weeks}`, before:replaced || "Rest day", after:`${src.name} (same as ${day(from)})`}
          : {label:`${src.name} · ${weeks}`, before:day(from), after:day(to)});
        if (dst && !copy) rows.push({label:`${dst.name} · ${weeks}`, before:day(to), after:day(from)});
      }
    }
    if (!count) {
      if (occupied && copy) return {invalid:`${day(to)} already has ${occupied}. Move it to a free day first, or say “swap ${day(from)} and ${day(to)}”. Nothing changed.`, reason:"occupied"};
      if (occupied) return {invalid:`You already have a workout on ${day(to)}. Say “swap ${day(from)} and ${day(to)}” to trade them. Nothing changed.`, reason:"occupied"};
      return {invalid:`There’s no ${day(from)} workout in that part of your plan. Nothing changed.`, reason:"missing"};
    }
    return {next:{...clone(program), blocks:finish(blocks)}, rows, count, weeks:[a, b]};
  }
  // "I want to train Monday, Wednesday and Friday", "change my training days to Tue, Thu and Sat", "my workouts should be on
  // Mondays and Thursdays": every planned workout keeps its order and moves onto the weekdays named, one each.
  function parseTrainingDays(text) {
    const t = normalize(text).replace(/^(?:(?:hey |ok |okay )?coach[:,]? )?(?:(?:can|could|would) you )?(?:please )?/, "").replace(/[.!]+$/, "");
    if (!t || String(text).includes("?") || /\b(?:not|never|except|unless|if|maybe|yesterday|last)\b/.test(t)) return null;
    const WD = "(?:sun|mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?)(?:day)?s?";
    const list = `${WD}(?:(?:,? and |, | )${WD})+`;
    const m = new RegExp(`^(?:i (?:want|would like|'d like|need) to (?:train|work out|workout|lift|go to the gym)|(?:let's |lets )?(?:train|work out|lift)|(?:change|set|switch|move) (?:my |the )?(?:training|workout|gym|lifting) days to|(?:change|set|switch|move) (?:all )?(?:my |the )?(?:workouts|sessions|training) to|my (?:training|workout|gym|lifting) days (?:are|should be|will be)|my (?:workouts|sessions) (?:are|should be|will be)|i (?:can )?(?:only )?train) (?:on )?(${list})(?: (?:every week|each week|from now on|going forward|instead))?$`).exec(t);
    const days = list => list.split(/,? and |, | /).map(w => w.replace(/s$/, "")).map(w => DAYS.findIndex(d => d.startsWith(w.slice(0, 3)))).filter(i => i >= 0);
    // "Make Wednesday and Sunday my rest days", "my rest days are Wed and Sun", "I want Wednesdays and Sundays off": the other
    // weekdays are the training days.
    const rest = !m && (new RegExp(`^(?:make|set) (${list}) (?:my |the )?(?:rest|off|recovery) days(?: (?:every week|from now on|going forward))?$`).exec(t)
      || new RegExp(`^my (?:rest|off|recovery) days (?:are|should be|will be) (${list})(?: (?:every week|from now on|going forward))?$`).exec(t)
      || new RegExp(`^i (?:want|would like|'d like|need) (?:to (?:rest|have) )?(?:on )?(${list}) off(?: (?:every week|from now on|going forward))?$`).exec(t));
    // One rest day: "make Sunday my rest day", "my rest day is Sunday", "I want Sundays off". "Make Sunday a rest day"
    // and "I want Sunday off" can mean this week only, so they're left to the one-day readers.
    const TAIL = "(?: (?:every week|from now on|going forward))?";
    const one = !m && !rest && (new RegExp(`^(?:make|set) (${WD}) (?:my |the )?(?:rest|off|recovery) day${TAIL}$`).exec(t)
      || new RegExp(`^my (?:only )?(?:rest|off|recovery) day (?:is|should be|will be) (${WD})${TAIL}$`).exec(t)
      || new RegExp(`^i (?:want|would like|'d like|need) (?:to (?:rest|have) )?(?:on )?((?:sun|mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?)(?:day)?s) off${TAIL}$`).exec(t)
      || new RegExp(`^i (?:want|would like|'d like|need) (?:to (?:rest|have) )?(?:on )?(${WD}) off (?:every week|from now on|going forward)$`).exec(t));
    if (one) {
      const off = days(one[1]);
      return off.length === 1 ? {dows:[0, 1, 2, 3, 4, 5, 6].filter(d => d !== off[0]), rest:off} : null;
    }
    if (rest) {
      const off = days(rest[1]);
      if (off.length < 2 || new Set(off).size !== off.length) return null;
      return {dows:[0, 1, 2, 3, 4, 5, 6].filter(d => !off.includes(d)), rest:off};
    }
    if (!m) return null;
    const dows = days(m[1]);
    if (dows.length < 2 || new Set(dows).size !== dows.length) return null;
    return {dows};
  }
  // "Move all my workouts one day later", "push everything back a day", "shift my schedule two days earlier": every
  // planned workout moves by that many days, from next week.
  function parseScheduleShift(text) {
    const t = normalize(text).replace(/^(?:(?:hey |ok |okay )?coach[:,]? )?(?:(?:can|could|would) you )?(?:please )?/, "").replace(/[.!]+$/, "");
    if (!t || String(text).includes("?") || /\b(?:yesterday|today|tomorrow|this week|(?:sun|mon|tues|wednes|thurs|fri|satur)day)\b/.test(t)) return null;
    const what = "(?:(?:all|every one) of )?(?:all )?(?:my |the )?(?:workouts|sessions|training days|training|schedule|plan|program|week|everything)";
    const m = new RegExp(`^(?:move|push|shift|slide|bump) ${what} (?:by )?(a|one|two|1|2) days? (later|earlier|back|sooner)(?: (?:every week|from now on|going forward))?$`).exec(t)
      || new RegExp(`^(?:move|push|shift|slide|bump) ${what} (back|up|later|earlier) (?:by )?(a|one|two|1|2) days?(?: (?:every week|from now on|going forward))?$`).exec(t);
    if (!m) return null;
    const [n, dir] = /^(?:a|one|two|1|2)$/.test(m[1]) ? [m[1], m[2]] : [m[2], m[1]];
    const days = /^(?:two|2)$/.test(n) ? 2 : 1;
    return {shift:/^(?:later|back)$/.test(dir) ? days : -days};
  }
  // Workouts keep their order through the week (Monday first) and take the weekdays asked for in the same order.
  function planTrainingDays(program, {dows, shift, currentWeek, week = currentWeek + 1}) {
    const day = d => DAYS[d].replace(/^./, c => c.toUpperCase()), mon = d => (d + 6) % 7;
    // "Move everything a day later": each workout moves by the same number of days, so no two can land together.
    if (shift != null) {
      if (!Number.isInteger(shift) || !shift || Math.abs(shift) > 3) return {invalid:"Say how many days to move your workouts, like “one day later”. Nothing changed."};
      const [a, b] = weekRange(program, "program", week, week);
      if (a > b) return {invalid:"There are no weeks left in this program to change. Nothing changed.", reason:"noweeks"};
      const blocks = isolateWeeks(program, a, b), rows = [];
      let count = 0;
      for (const block of blocks.filter(x => x._target)) {
        if (!block.days.length) continue;
        // A workout that would cross into the next or previous week would change the week's order, so leave that to the person.
        const edge = block.days.find(d => mon(d.dow) + shift < 0 || mon(d.dow) + shift > 6);
        if (edge) return {invalid:`That would move your ${day(edge.dow)} workout (${edge.name}) into ${shift > 0 ? "the next" : "the previous"} week. Move it on its own first, or name the days to train on. Nothing changed.`, reason:"wrap"};
        const weeks = `week${block.weeks.length > 1 ? "s" : ""} ${block.weeks[0]}${block.weeks.length > 1 ? "–" + block.weeks.at(-1) : ""}`;
        for (const d of block.days) {
          const to = (d.dow + shift + 7) % 7;
          if (rows.length < 8) rows.push({label:`${d.name} · ${weeks}`, before:day(d.dow), after:day(to)});
          d.dow = to;
        }
        block.days.sort((x, y) => mon(x.dow) - mon(y.dow));
        count++;
      }
      if (!count) return {invalid:"Your plan has no workouts from next week to move. Nothing changed.", reason:"empty"};
      return {next:{...clone(program), blocks:finish(blocks)}, rows, count, weeks:[a, b]};
    }
    if (!Array.isArray(dows) || dows.length < 2 || new Set(dows).size !== dows.length || !dows.every(d => Number.isInteger(d) && d >= 0 && d <= 6))
      return {invalid:"Name the weekdays to train on, like “Monday, Wednesday and Friday”. Nothing changed."};
    const [a, b] = weekRange(program, "program", week, week);
    if (a > b) return {invalid:"There are no weeks left in this program to change. Nothing changed.", reason:"noweeks"};
    const target = [...dows].sort((x, y) => mon(x) - mon(y)), blocks = isolateWeeks(program, a, b), rows = [];
    let count = 0, mismatch = null;
    for (const block of blocks.filter(x => x._target)) {
      const days = [...block.days].sort((x, y) => mon(x.dow) - mon(y.dow));
      if (days.length !== target.length) { mismatch = mismatch ?? days.length; break; }
      const moved = days.filter((d, i) => d.dow !== target[i]);
      if (!moved.length) continue;
      const weeks = `week${block.weeks.length > 1 ? "s" : ""} ${block.weeks[0]}${block.weeks.length > 1 ? "–" + block.weeks.at(-1) : ""}`;
      days.forEach((d, i) => { if (d.dow !== target[i] && rows.length < 8) rows.push({label:`${d.name} · ${weeks}`, before:day(d.dow), after:day(target[i])}); d.dow = target[i]; });
      block.days = days;
      count++;
    }
    // Every future phase has to fit: changing only some of them would leave the rest on the old days.
    if (mismatch != null) return {invalid:`Your plan has ${mismatch} training ${mismatch === 1 ? "day" : "days"} a week${count ? " in a later phase" : ""}, so name ${mismatch} weekdays, or say “make my plan ${target.length} days a week” first. Nothing changed.`, reason:"count", planDays:mismatch};
    if (!count) {
      if (mismatch != null) return {invalid:`Your plan has ${mismatch} training ${mismatch === 1 ? "day" : "days"} a week, so name ${mismatch} weekdays, or say “make my plan ${target.length} days a week” first. Nothing changed.`, reason:"count"};
      return {invalid:`Your plan already trains on ${target.map(day).join(", ")}. Nothing changed.`, reason:"same"};
    }
    return {next:{...clone(program), blocks:finish(blocks)}, rows, count, weeks:[a, b]};
  }
  // "Do face pulls first on Thursday", "put curls after rows", "move planks to the end".
  // where is "first", "last", "before" or "after"; other names the anchor exercise for before/after.
  function parseExerciseOrder(text) {
    const t = listWords(text);
    // "Do face pulls first" is a request; "do I need face pulls" is a question.
    const asks = ADVICE.test(t) && !/^do (?!i |you |we |they |it |this |that |these |those )/.test(t);
    // "Swap the order of squats and lunges", "flip squats and lunges", "switch bench and rows around": the two trade places.
    const swap = !!t && !asks && !String(text).includes("?") && /^(?:(?:swap|switch|reverse|change) the order of |flip |(?:swap|switch) (?=.+ around\b))/.test(t);
    if (!t || asks || (!swap && /\b(?:and then|also|instead|rather| or | and |if|maybe|swap|replace)\b/.test(t)) || (swap && /\b(?:and then|also|instead|rather| or |if|maybe|replace|for|with)\b/.test(t)) || String(text).includes("?")) return null;
    let tail = null, day = null, body = t, m;
    const s = / (from now on|going forward|permanently|for good|every week|each week|this week only|this week|next week)$/.exec(body);
    if (s) { tail = s[1]; body = body.slice(0, s.index); }
    // "Move curls to the end of Friday's workout": the day said inside the position is the same day said after it.
    if ((m = /^(.+?) (?:to |at )?(?:the )?(start|beginning|end|top|bottom) of (?:my |the )?((?:today|tomorrow|(?:sun|mon|tues|wednes|thurs|fri|satur)day)(?:'s)?) (?:workouts?|sessions?)$/.exec(body)))
      body = `${m[1]} to the ${m[2]} on ${m[3].replace(/'s$/, "")}`;
    // "Move squats to the end of the workout", "put curls at the end of my workouts": the end of each one;
    // "…of the workout on Monday" keeps the day said after it.
    body = body.replace(/ (to|at) (?:the )?(start|beginning|end|top|bottom) of (?:the |my |each |every |all (?:of )?my )?(?:workouts?|sessions?|day|routine)(?=$| (?:on|for|in) )/, " $1 the $2");
    const d = / (?:on|for|in) ((?:my |the |every |each |next |this )?(?:today|tomorrow|(?:sun|mon|tues|wednes|thurs|fri|satur)day)(?:s|'s)?(?: workouts?| sessions?)?)$/.exec(body);
    if (d) { day = listDayRef(d[1]); if (!day) return null; body = body.slice(0, d.index); }
    // "Put squats first on my leg day", "do bench first on Upper A": a plan day named by its name or what it trains.
    let dayName = null;
    const named = !d && /^(.*) (?:on|for|in) ((?:my |the |every |each )?[a-z][a-z0-9 '-]{0,30}?(?: day| workout| session)?)$/.exec(body);
    if (named && planDayWords(named[2])) { dayName = planDayWords(named[2]); body = named[1]; }
    // "Make bench the first exercise", "make deadlifts my last lift": the same as "do bench first".
    if ((m = /^make (.+?) (?:the|my) (first|last|final) (?:exercise|lift|movement|thing)(?: (?:of|in) the (?:day|workout|session))?$/.exec(body)))
      body = `do ${m[1]} ${m[2] === "first" ? "first" : "last"}`;
    let exercise, where, other = null;
    if (swap) {
      if (!(m = /^(?:(?:swap|switch|reverse|change) the order of |flip |swap |switch )(.+?) and (.+?)(?: around)?$/.exec(body))) return null;
      exercise = listName(m[1]); other = listName(m[2]); where = "swap";
      if (!other) return null;
    } else if ((m = /^(?:move|put|do|have|place) (.+?) (before|after|ahead of|right before|right after) (.+)$/.exec(body))) {
      exercise = listName(m[1]); other = listName(m[3]); where = /after/.test(m[2]) ? "after" : "before";
      if (!other) return null;
    } else if ((m = /^(?:move|put|do|have|place|start with|finish with|end with) (.+?)(?: (first|last|at the (?:start|beginning|end)|to the (?:start|beginning|end|top|bottom)))?$/.exec(body))) {
      const lead = /^(start with)/.test(body) ? "first" : /^(?:finish|end) with/.test(body) ? "last" : null;
      const pos = m[2] ? (/first|start|beginning|top/.test(m[2]) ? "first" : "last") : lead;
      if (!pos || (lead && m[2])) return null;
      exercise = listName(m[1]); where = pos;
    } else return null;
    if (!exercise || exercise === other) return null;
    const scope = tail ? (tailScope(tail)) : day?.scope || null;
    return {exercise, where, ...(other ? {other} : {}), dow:day ? day.dow : null, scope, ...(dayName ? {dayName} : {}), ...(day?.next ? {next:true} : {}), ...(tail === "next week" ? {nextWeek:true} : {})};
  }
  // Moves one exercise within each planned day that has it (and the anchor exercise, for before/after).
  // Sets, reps and weights stay; completed workouts are never touched.
  // The review card shows the whole order, so the person sees what comes before and after.
  const orderText = names => { const t = names.map((n, k) => `${k + 1}. ${n}`).join(", "); return t.length > 120 ? t.slice(0, 119) + "…" : t; };
  function planExerciseOrder(program, {exId, where, otherId = null, dow = null, scope = "program", currentWeek, week = currentWeek}, library) {
    const ex = library.find(x => x.id === exId), other = otherId ? library.find(x => x.id === otherId) : null;
    if (!ex || (otherId && !other)) return {invalid:"I couldn’t find that exercise in the library."};
    if (!["first", "last", "before", "after", "swap"].includes(where) || (["before", "after", "swap"].includes(where) && !other)) return {invalid:"Where should it go?"};
    const [a, b] = weekRange(program, scope, currentWeek, week);
    const blocks = isolateWeeks(program, a, b), rows = [];
    let count = 0, seen = 0, already = 0;
    for (const block of blocks.filter(x => x._target)) for (const day of block.days) {
      if (dow != null && day.dow !== dow) continue;
      const i = day.items.findIndex(x => x.exId === exId);
      if (i < 0 || (other && !day.items.some(x => x.exId === otherId))) continue;
      seen++;
      const names = day.items.map(x => itemName(x, library));
      const items = day.items.slice(), [item] = items.splice(i, 1);
      if (where === "swap") { items.splice(i, 0, item); const j = items.findIndex(x => x.exId === otherId); [items[i], items[j]] = [items[j], items[i]]; }
      else if (where === "first") items.unshift(item);
      else if (where === "last") items.push(item);
      else { const j = items.findIndex(x => x.exId === otherId); items.splice(where === "before" ? j : j + 1, 0, item); }
      if (items.every((x, k) => x === day.items[k])) { already++; continue; }
      day.items = items;
      count++;
      if (rows.length < 6) rows.push({label:`${day.name} · week${block.weeks.length > 1 ? "s" : ""} ${block.weeks[0]}${block.weeks.length > 1 ? "–" + block.weeks.at(-1) : ""}`,
        before:orderText(names), after:orderText(items.map(x => itemName(x, library)))});
    }
    if (!count) {
      if (already) return {invalid:`${ex.n} is already ${where === "first" ? "first" : where === "last" ? "last" : where + " " + other.n} there. Nothing changed.`, reason:"already"};
      if (where === "swap" && seen) return {invalid:`${ex.n} and ${other.n} couldn’t trade places there. Nothing changed.`, reason:"already"};
      return {invalid:other ? `${ex.n} and ${other.n} aren’t in the same workout in that part of your plan. Nothing changed.` : `${ex.n} isn’t in that part of your plan. Nothing changed.`, reason:"missing"};
    }
    return {next:{...clone(program), blocks:finish(blocks)}, rows, count, weeks:[a, b]};
  }
  // "Superset curls with pushdowns", "pair curls and pushdowns as a superset every week", "make curls and pushdowns a
  // superset on Friday", and back: "stop supersetting curls and pushdowns", "unpair curls and pushdowns".
  // scope and dow are read as the order reader reads them; null scope is asked.
  function parseSuperset(text) {
    const t = listWords(text);
    if (!t || String(text).includes("?") || (ADVICE.test(t) && !/^(?:superset|pair)\b/.test(t))) return null;
    let body = t, tail = null, day = null, m, action;
    const s = / (from now on|going forward|permanently|for good|every week|each week|this week only|this week|next week)$/.exec(body);
    if (s) { tail = s[1]; body = body.slice(0, s.index); }
    const d = / (?:on|for|in) ((?:my |the |every |each |next |this )?(?:today|tomorrow|(?:sun|mon|tues|wednes|thurs|fri|satur)day)(?:s|'s)?(?: workouts?| sessions?)?)$/.exec(body);
    if (d) { day = listDayRef(d[1]); if (!day) return null; body = body.slice(0, d.index); }
    if ((m = /^(?:superset|pair(?: up)?) (.+?) (?:with|and) (.+?)(?: (?:as a |in a |into a )?superset| together)?$/.exec(body))
      || (m = /^(?:make|put|turn) (.+?) and (.+?) (?:a |into a |in a )superset$/.exec(body))
      || (m = /^do (.+?) and (.+?) (?:as a |in a )superset$/.exec(body))) action = "pair";
    else if ((m = /^(?:stop supersetting|unpair|split up|separate|unsuperset|un-superset|break up) (.+?) (?:and|from) (.+?)(?: superset)?$/.exec(body))
      || (m = /^(?:take|remove) (.+?) and (.+?) out of (?:the |their |a )?superset$/.exec(body))) action = "unpair";
    else return null;
    const exercise = listName(m[1]), other = listName(m[2]);
    if (!exercise || !other || exercise === other) return null;
    const scope = tail ? (tailScope(tail)) : day?.scope || null;
    return {action, exercise, other, dow:day ? day.dow : null, scope, ...(day?.next ? {next:true} : {}), ...(tail === "next week" ? {nextWeek:true} : {})};
  }
  // Pairs two exercises as a superset (the second moves right after the first, the first rests 0 seconds into it and the
  // pair rests the longer of their two rests), or takes them back apart. Only days with exactly one of each change, and a
  // lift already in another superset is left alone.
  function planSuperset(program, {action, exId, otherId, dow = null, scope = "program", currentWeek, week = currentWeek}, library) {
    const ex = library.find(x => x.id === exId), other = library.find(x => x.id === otherId);
    if (!ex || !other || exId === otherId) return {invalid:"I couldn’t find those exercises in the library."};
    const [a, b] = weekRange(program, scope, currentWeek, week);
    const blocks = isolateWeeks(program, a, b), rows = [];
    let count = 0, seen = 0, already = 0, busy = 0;
    for (const block of blocks.filter(x => x._target)) for (const day of block.days) {
      if (dow != null && day.dow !== dow) continue;
      if (day.items.filter(x => x.exId === exId).length !== 1 || day.items.filter(x => x.exId === otherId).length !== 1) continue;
      seen++;
      const first = day.items.find(x => x.exId === exId), second = day.items.find(x => x.exId === otherId);
      const label = `${day.name} · week${block.weeks.length > 1 ? "s" : ""} ${block.weeks[0]}${block.weeks.length > 1 ? "–" + block.weeks.at(-1) : ""}`;
      if (action === "pair") {
        const together = first.group && first.group === second.group;
        if (together && day.items.indexOf(second) === day.items.indexOf(first) + 1) { already++; continue; }
        if ((first.group || second.group) && !together) { busy++; continue; }
        const letter = together ? first.group : ["A", "B", "C"].find(g => !day.items.some(x => x.group === g));
        if (!letter) { busy++; continue; }
        const items = day.items.filter(x => x !== second);
        items.splice(items.indexOf(first) + 1, 0, second);
        const pairRest = Math.max(Number(first.rest) || 0, Number(second.rest) || 0) || 90;
        first.group = second.group = letter; first.rest = 0; second.rest = pairRest;
        day.items = items;
        count++;
        if (rows.length < 6) rows.push({label, before:`${itemName(first, library)}, ${itemName(second, library)}`, after:`Superset ${letter}: ${itemName(first, library)} + ${itemName(second, library)}, ${pairRest} s rest after`});
      } else {
        if (!first.group || first.group !== second.group) { already++; continue; }
        // The pair's rest is whichever of the two has one, in whatever order the lifts were named.
        const letter = first.group, restAfter = Math.max(Number(first.rest) || 0, Number(second.rest) || 0) || 90;
        delete first.group; delete second.group;
        for (const item of [first, second]) if (!(Number(item.rest) > 0)) item.rest = restAfter;
        const left = day.items.filter(x => x.group === letter);
        if (left.length === 1) delete left[0].group;
        count++;
        if (rows.length < 6) rows.push({label, before:`Superset ${letter}: ${itemName(first, library)} + ${itemName(second, library)}`, after:`${itemName(first, library)} and ${itemName(second, library)} on their own, ${restAfter} s rest each`});
      }
    }
    if (!count) {
      if (!seen) return {invalid:`${ex.n} and ${other.n} aren’t in the same workout in that part of your plan. Nothing changed.`, reason:"missing"};
      if (busy && action === "pair") return {invalid:`${ex.n} or ${other.n} is already in another superset there. Take that one apart first. Nothing changed.`, reason:"busy"};
      return {invalid:action === "pair" ? `${ex.n} and ${other.n} are already a superset there. Nothing changed.` : `${ex.n} and ${other.n} aren’t a superset there. Nothing changed.`, reason:"already"};
    }
    return {next:{...clone(program), blocks:finish(blocks)}, rows, count, skipped:busy, weeks:[a, b]};
  }
  // "Make rows 3x8 this week", "change curls to 4 sets of 12 on Thursday", "set bench to 185 lb tomorrow",
  // "change the rest on squats to 3 minutes next week". Needs a day or week; "from now on" stays with the
  // future-lift editor. changes holds sets, reps, load and/or rest (seconds).
  // units: the person's weight unit, so "3x5 at 225" with no unit can be read as theirs.
  function parseScopedPrescription(text, {units} = {}) {
    const t = listWords(text);
    if (!t || ADVICE.test(t) || /\b(?:and then|also|instead|rather| or |if|maybe|swap|replace|every (?:set|exercise|lift))\b/.test(t) || String(text).includes("?")) return null;
    let tail = null, day = null, body = t, m;
    const occurrence = / (?:the )?next (?:time|occurrence)(?: only)?$/.exec(body);
    if (occurrence) body = body.slice(0,occurrence.index);
    const basis = occurrence && / (per hand|per dumbbell|each|total)$/.exec(body);
    if(basis)body=body.slice(0,basis.index);
    const s = / (this week only|this week|next week)$/.exec(body);
    if (s) { tail = s[1]; body = body.slice(0, s.index); }
    // "Make Friday's curls 4 sets of 12", "set tomorrow's squat rest to 2 minutes": a day said before the lift is the same day said after it.
    const owned = /^((?:change|make|set|put|adjust|update|bump|drop|lower|raise) )(?:my |the )?(today|tomorrow|(?:sun|mon|tues|wednes|thurs|fri|satur)day)'s (?!(?:workout|session|plan|program)s?\b)(.+)$/.exec(body);
    if (owned) {
      if (/ (?:on|for|in) (?:my |the |every |each |next |this )?(?:today|tomorrow|(?:sun|mon|tues|wednes|thurs|fri|satur)days?)\b/.test(owned[3])) return null;
      body = `${owned[1]}${owned[3]} on ${owned[2]}`;
    }
    const d = / (?:on|for|in) ((?:my |the |every |each |next |this )?(?:today|tomorrow|(?:sun|mon|tues|wednes|thurs|fri|satur)day)(?:s|'s)?(?: workouts?| sessions?)?)$/.exec(body)
      || / ((?:today|tomorrow))$/.exec(body);
    if (d) { day = listDayRef(d[1]); if (!day || day.plan) return null; body = body.slice(0, d.index); }
    // "Make lunges 3x8 on my leg day": that plan day in every week unless "this week" is said; the app finds its weekday.
    let dayName = null;
    const named = !d && /^(.*) (?:on|for|in) ((?:my |the )?[a-z][a-z0-9 '-]{0,30}? (?:day|workout|session))$/.exec(body);
    if (named && planDayWords(named[2])) { dayName = planDayWords(named[2]); body = named[1]; }
    if (occurrence && (tail || day || dayName) || !occurrence && !tail && !day && !dayName) return null;
    const words = Object.keys(NUM).join("|"), n = String.raw`(\d{1,3}|${words})`;
    const range = String.raw`(\d{1,3}(?: ?[-–] ?\d{1,3})?|${words})`;
    const load = String.raw`(\d{1,4}(?:\.\d{1,2})? ?(?:lb|kg)|rpe ?\d(?:\.5)?|\d{1,3} ?%)`;
    const restUnit = String.raw`(\d{1,3}|${words}) ?(sec|secs|seconds?|s|min|mins|minutes?)`;
    const lead = String.raw`^(?:change|make|set|put|adjust|update|bump|drop|lower|raise) `;
    const changes = {};
    let name;
    const restSecs = (v, u) => { const x = num(v); return /^m/.test(u) ? x * 60 : x; };
    if ((m = new RegExp(lead + String.raw`(?:the )?rest (?:on|for|between sets of) (.+?) (?:to )?${restUnit}$`).exec(body))
      || (m = new RegExp(lead + String.raw`(.+?)(?:'s)? rest (?:to )?${restUnit}$`).exec(body))) {
      name = m[1]; changes.rest = restSecs(m[2], m[3]);
    } else if ((m = new RegExp(lead + String.raw`(.+?) (?:to |at )?${n} ?(?:x|by|sets? of) ?${range}(?: reps?)?(?: (?:at|with|using) ${load}| at (\d{1,4}(?:\.\d{1,2})?))?$`).exec(body))) {
      name = m[1]; changes.sets = num(m[2]); changes.reps = /^\d/.test(m[3]) ? m[3].replace(/ ?[-–] ?/, "-") : String(num(m[3])); if (m[4]) changes.load = m[4];
      if (m[5]) { if (units !== "lb" && units !== "kg") return null; changes.load = `${m[5]} ${units}`; }
    } else if ((m = new RegExp(lead + String.raw`(.+?) (?:to |at )?${n} sets?$`).exec(body))) {
      name = m[1]; changes.sets = num(m[2]);
    } else if ((m = new RegExp(lead + String.raw`(.+?) (?:to |at )?${range} reps?$`).exec(body))) {
      name = m[1]; changes.reps = /^\d/.test(m[2]) ? m[2].replace(/ ?[-–] ?/, "-") : String(num(m[2]));
    } else if ((m = new RegExp(lead + String.raw`(.+?) (?:to |at )?${load}$`).exec(body))) {
      name = m[1]; changes.load = m[2];
    } else return null;
    // "Lower squats by 10 lb next week" is a change by an amount, which the relative reader takes.
    if (/ by$/.test(name)) return null;
    const exercise = listName(String(name).replace(/ (?:working )?(?:weight|load)$/, ""));
    if (!exercise) return null;
    if (changes.load) changes.load = changes.load.replace(/^rpe ?/, "RPE ").replace(/ ?%$/, "%").replace(/(\d) ?(lb|kg)$/, "$1 $2");
    const numericLoad=/^\d+(?:\.\d+)? (?:lb|kg)$/.test(changes.load);
    const invalidWeight=!!(basis&&!numericLoad||occurrence&&numericLoad&&!(parseFloat(changes.load)>0&&parseFloat(changes.load)<=2000));
    const invalid = invalidWeight || (changes.sets != null && !(Number.isInteger(changes.sets) && changes.sets >= 1 && changes.sets <= 10))
      || (changes.rest != null && !(Number.isFinite(changes.rest) && changes.rest >= 0 && changes.rest <= 600))
      || (changes.reps != null && !(/^\d{1,3}(?:-\d{1,3})?$/.test(changes.reps)
        && changes.reps.split("-").every(r => Number(r) >= 1 && Number(r) <= 100)
        && Number(changes.reps.split("-")[0]) <= Number(changes.reps.split("-").at(-1))));
    const scope = occurrence ? "occurrence" : tail ? "week" : day ? day.scope : "program";
    return {exercise, changes, dow:day ? day.dow : null, scope, ...(dayName ? {dayName} : {}), ...(basis?{loadBasis:basis[1]==="total"?"total":"each"}:{}), ...(day?.next ? {next:true} : {}), ...(tail === "next week" ? {nextWeek:true} : {}), ...(invalid ? {invalid:true} : {})};
  }
  function parseExerciseListChange(text) {
    if (typeof text !== "string" || text.length > 200 || /[\r\n]/.test(text)) return null;
    const t = normalize(text).replace(/^(?:(?:hey |ok |okay )?coach[:, ]+)?(?:please )?(?:(?:can|could|would) you )?(?:please )?/, "").replace(/ please$/, "");
    if (ADVICE.test(t) || /\b(?:and then|also|instead|rather|replace|swap| or | and )\b/.test(t) || /\bif\b|\bmaybe\b/.test(t)) return null;
    const cleanName = listName;
    let m;
    if ((m = /^(?:add|include|throw in|put in|put) (.+?) (?:to|into|in|on|for) (.+)$/.exec(t))) {
      let body = m[1], where = m[2], sets = null, reps = null, x, place = null;
      // "Add face pulls after bench on Monday", "add curls to my pull day before rows": where in that day it goes.
      if ((x = /^(.+?) (?:right |just )?(after|before) (?:the |my )?(.+)$/.exec(body))) { body = x[1]; place = {[x[2]]:x[3]}; }
      else if ((x = /^(.+?) (?:right |just )?(after|before) (?:the |my )?(.+)$/.exec(where)) && (listDayRef(x[1]) || listPlanDayName(x[1]))) { where = x[1]; place = {[x[2]]:x[3]}; }
      // "Put curls after rows" more often moves a planned exercise, so it's left to the order reader.
      if (place && (!listName(Object.values(place)[0]) || /^put /.test(t))) return null;
      const words = Object.keys(NUM).join("|"), n = String.raw`(\d{1,3}|${words})`;
      if ((x = new RegExp(String.raw`^${n} sets? of (?:${n} (?:reps? )?(?:of )?)?(.+)$`).exec(body))) { sets = num(x[1]); reps = x[2] != null ? num(x[2]) : null; body = x[3]; }
      else if ((x = new RegExp(String.raw`^(.+?) (?:for )?${n} ?(?:x|by|sets? of) ?${n}(?: reps?)?$`).exec(body))) { body = x[1]; sets = num(x[2]); reps = num(x[3]); }
      else if ((x = new RegExp(String.raw`^(.+?) (?:for )?${n} sets?$`).exec(body))) { body = x[1]; sets = num(x[2]); }
      // "A 20 minute run", "20 minutes of rowing", "an easy 30-minute bike ride": one timed cardio set.
      else if ((x = new RegExp(String.raw`^(?:an? )?(?:easy |short |quick |steady |light )?${n}[ -]?(?:minutes?|mins?)(?: long)? (?:of )?(?:easy |steady |light )?(.+)$`).exec(body))) {
        const mins = num(x[1]);
        if (!(Number.isInteger(mins) && mins >= 1 && mins <= 180)) return null;
        sets = 1; reps = `${mins} min`; body = x[2].replace(/ (?:session|workout)$/, "");
      }
      const exercise = cleanName(body), dayName = !listDayRef(where) && listPlanDayName(where);
      const day = listDayRef(where) || (dayName ? {dow:null, scope:null, dayName} : null);
      if (!exercise || !day) return null;
      if (place) place = {[Object.keys(place)[0]]:listName(Object.values(place)[0])};
      if (sets != null && !(Number.isInteger(sets) && sets >= 1 && sets <= 10)) return {action:"add", exercise, invalidSets:true, ...day};
      if (reps != null && !/ min$/.test(String(reps)) && !(Number.isInteger(reps) && reps >= 1 && reps <= 100)) return {action:"add", exercise, invalidSets:true, ...day};
      return {action:"add", exercise, sets, reps, ...day, ...(place || {})};
    }
    if ((m = /^(?:take|get) (.+?) (?:out|off)(?: of)?(?: (.+))?$/.exec(t))
      || (m = /^(?:remove|delete|drop|cut|take out|get rid of|leave out|leave off) (.+?)(?: (?:from|out of|off of|off) (.+))?$/.exec(t))) {
      let body = m[1], tail = m[2];
      if (!tail) {
        const s = / (from now on|going forward|permanently|for good|today|tomorrow|this week|next week)$/.exec(body);
        if (s) { body = body.slice(0, s.index); tail = s[1] === "this week" || s[1] === "next week" ? null : s[1]; }
      }
      const exercise = cleanName(body);
      if (!exercise) return null;
      if (!tail) return {action:"remove", exercise, dow:null, scope:scopeOf(t)};
      if (/^(?:from now on|going forward|permanently|for good)$/.test(tail)) return {action:"remove", exercise, dow:null, scope:"program", plan:true};
      const day = listDayRef(tail);
      if (day) return {action:"remove", exercise, ...day};
      const dayName = listPlanDayName(tail);
      return dayName ? {action:"remove", exercise, dow:null, scope:null, dayName} : null;
    }
    // "Skip lunges today", "I don't want to do lunges": one exercise left out. Sets, whole workouts and days are other requests.
    if ((m = /^(?:skip|i (?:don't|do not|dont) (?:want to|wanna) do|i'?m not doing) (.+?)(?: (today|tomorrow|this time))?$/.exec(t))) {
      if (parseNeverExercise(t)) return null; // Permanent preferences are not one-workout removals.
      const exercise = cleanName(m[1]);
      if (!exercise || /\b(?:sets?|workouts?|sessions?|days?|rest|today|tomorrow|warm ?ups?|cool ?downs?|cardio|it|this|that)\b/.test(exercise)) return null;
      return {action:"remove", exercise, dow:m[2] === "tomorrow" ? "tomorrow" : m[2] ? "today" : null, scope:m[2] === "tomorrow" ? "tomorrow" : m[2] ? "current" : null, skip:true};
    }
    return null;
  }
  // "Upper A", "my leg day workout": a plan day said by its name rather than a weekday.
  // "…on my leg day", "…in my upper body workout" said last: the words before it and the plan day's name, for a change
  // that isn't about a logged workout.
  function namedDayTail(text) {
    if (typeof text !== "string") return null;
    const m = /^(.*) (?:on|for|in) ((?:my |the )?[a-z][a-z0-9 '-]{0,30}? (?:day|workout|session))$/.exec(normalize(text).replace(/ please$/, ""));
    const dayName = m && planDayWords(m[2]);
    return dayName && !/\b(?:was|were|did|had|yesterday|last(?! (?:sets?|reps?|warm ?ups?|exercises?|lifts?)\b)|ago|logged)\b/.test(m[1]) ? {rest:m[1], dayName} : null;
  }
  // A plan day's name ("Upper A", "leg day", "my push workout") that isn't a weekday, today or a word like "next".
  function planDayWords(raw) {
    const d = listPlanDayName(raw);
    return d && !/^(?:(?:sun|mon|tues|wednes|thurs|fri|satur)day|today|tomorrow|yesterday)(?:'s|s)?$|^(?:next|last|first|rest|other|same|gym|home|morning|evening|line|order|front|middle)$/.test(d) ? d : null;
  }
  function listPlanDayName(raw) {
    const d = String(raw || "").trim().replace(/^(?:all of |all )?(?:my |the |our |every |each )/, "").replace(/\s(?:workouts?|sessions?|days?)$/, "").trim();
    // Explicit diary destinations belong to Nutrition, not named plan days.
    if (/^(?:(?:(?:food|nutrition|meal) )?(?:logs?|diar(?:y|ies)|journals?)|nutrition|food|meals?)$/.test(d)) return null;
    return d.length >= 2 && d.length <= 30 && d.split(" ").length <= 4 && /^[a-z0-9][a-z0-9 '-]*$/.test(d)
      // "From my food log" names the food diary, never a plan day.
      && !/\b(?:workouts?|plan|program|routine|schedule|training|split|today|tomorrow|week|it|this|that|food|log|diary|journal|nutrition|meals?|breakfast|lunch|dinner|supper|snacks?)\b/.test(d) ? d : null;
  }
  // Adds or removes one exercise in the planned days of the scope. dow limits it to one weekday;
  // adding always needs a weekday. Completed workouts are never touched.
  // Everyday cardio words name a steady session in the library. "Cardio" alone stays a question.
  const CARDIO_WORDS = {run:"treadmill-run", running:"treadmill-run", jog:"treadmill-run", jogging:"treadmill-run", "treadmill run":"treadmill-run",
    "outdoor run":"outdoor-run", "run outside":"outdoor-run", bike:"spin-bike-steady", "bike ride":"spin-bike-steady", biking:"spin-bike-steady",
    cycling:"spin-bike-steady", "spin bike":"spin-bike-steady", spin:"spin-bike-steady", "outdoor ride":"outdoor-cycling", "bike ride outside":"outdoor-cycling",
    row:"rowing-machine-steady", rowing:"rowing-machine-steady", erg:"rowing-machine-steady", walk:"brisk-walk-outdoors", walking:"brisk-walk-outdoors",
    "brisk walk":"brisk-walk-outdoors", "incline walk":"incline-treadmill-walk", "treadmill walk":"incline-treadmill-walk", swim:"swimming",
    swimming:"swimming", elliptical:"elliptical-steady", stairs:"stair-climber", "stair climber":"stair-climber", stairmaster:"stair-climber"};
  function cardioExercise(word, library) {
    const id = CARDIO_WORDS[String(word ?? "").toLowerCase().trim().replace(/^(?:an? |some |my )/, "")];
    return id ? library.find(x => x.id === id) || null : null;
  }

  function planExerciseListChange(program, {action, exId, dow = null, scope = "program", currentWeek, week = currentWeek, sets = 3, reps = "10", rest = 90, load = "", afterId = null, beforeId = null, everyDay = false}, library) {
    if (action !== "add" && action !== "remove") return {invalid:"I can add or remove one exercise."};
    const ex = library.find(x => x.id === exId);
    if (!ex) return {invalid:"I couldn’t find that exercise in the library."};
    if (action === "add" && dow == null && !everyDay) return {invalid:"Which day should I add it to?"};
    const s = Number(sets), r = String(reps ?? "").trim();
    if (action === "add" && (!(Number.isInteger(s) && s >= 1 && s <= 10) || !/^\d{1,3}(?:\s*[-–]\s*\d{1,3})?(?: min)?$/.test(r))) return {invalid:"Sets must be 1–10 with a rep target."};
    const [a, b] = weekRange(program, scope, currentWeek, week);
    const blocks = isolateWeeks(program, a, b), rows = [];
    let count = 0, days = 0, present = 0, mainOnly = 0, full = 0, created = 0, unanchored = 0;
    const emptiedDays = new Set();
    const anchorId = action === "add" ? afterId || beforeId : null;
    // A cardio session added to a weekday with no workout becomes its own short cardio day, unless it was asked to go
    // next to another exercise, which a new day can't have.
    if (action === "add" && dow != null && ex.p === "cardio" && !anchorId) {
      for (const block of blocks.filter(x => x._target)) {
        if (block.days.some(d => d.dow === dow)) continue;
        const order = block.days.map(d => d.dow), mondayFirst = order.every((d, i) => !i || (order[i - 1] + 6) % 7 <= (d + 6) % 7);
        block.days.push({dow, name:"Cardio", items:[{exId, ex:ex.n, kind:"cardio", sets:s, reps:r, rest:0, load:"", note:""}]});
        if (order.every((d, i) => !i || order[i - 1] <= d)) block.days.sort((x, y) => x.dow - y.dow);
        else if (mondayFirst) block.days.sort((x, y) => (x.dow + 6) % 7 - (y.dow + 6) % 7);
        count++; created++;
        const weeks = `week${block.weeks.length > 1 ? "s" : ""} ${block.weeks[0]}${block.weeks.length > 1 ? "–" + block.weeks.at(-1) : ""}`;
        if (rows.length < 6) rows.push({label:`${DAYS[dow].replace(/^./, c => c.toUpperCase())}, ${weeks}`, before:"Rest day", after:`Cardio: ${ex.n} ${s}×${r}`});
      }
    }
    for (const block of blocks.filter(x => x._target)) for (const day of block.days) {
      if (dow != null && day.dow !== dow) continue;
      days++;
      const label = `${day.name}, week${block.weeks.length > 1 ? "s" : ""} ${block.weeks[0]}${block.weeks.length > 1 ? "–" + block.weeks.at(-1) : ""}`;
      const i = day.items.findIndex(x => x.exId === exId);
      if (action === "remove") {
        if (i < 0) continue;
        present++;
        if (day.items[i].kind === "main" && day.items.filter(x => x.kind === "main").length === 1) { mainOnly++; continue; }
        const hadWork = dayHasWork(day);
        const removed = day.items.splice(i, 1)[0];
        count++;
        // The last working exercise takes the workout with it (warm-ups included): the day becomes a rest day.
        const rest = hadWork && !dayHasWork(day);
        if (rest) emptiedDays.add(day);
        if (rows.length < 6) rows.push({label, before:`${ex.n} ${removed.sets}×${removed.reps}`, after:rest ? "removed · rest day" : "removed"});
      } else {
        if (i >= 0) { present++; continue; }
        if (day.items.length >= 14) { full++; continue; }
        const cardio = ex.p === "cardio";
        // "Add face pulls to every workout" leaves a cardio-only day as it is.
        if (everyDay && !cardio && day.items.every(x => x.kind === "cardio" || x.kind === "warmup")) continue;
        const item = {exId, ex:ex.n, kind:cardio ? "cardio" : "acc", sets:s, reps:r, rest:Number(rest) >= 0 && Number(rest) <= 600 ? Number(rest) : 90, load:typeof load === "string" ? load.slice(0, 60) : "", note:""};
        const cool = day.items.findIndex(x => x.kind === "cardio" && /cool|finish/i.test(itemName(x, library)));
        // "After bench" or "before rows" puts it next to that exercise. A day without exactly one of it stays as it is.
        const anchor = anchorId ? day.items.findIndex(x => x.exId === anchorId) : -1;
        if (anchorId && (anchor < 0 || day.items.filter(x => x.exId === anchorId).length !== 1)) { unanchored++; continue; }
        day.items.splice(anchor >= 0 ? anchor + (afterId ? 1 : 0) : cool >= 0 && !cardio ? cool : day.items.length, 0, item);
        count++;
        const near = anchor >= 0 ? ` ${afterId ? "after" : "before"} ${itemName(day.items[afterId ? anchor : anchor + 1], library)}` : "";
        if (rows.length < 6) rows.push({label, before:"", after:`add ${ex.n} ${s}×${r}${near}`});
      }
    }
    if (!count) {
      if (!days) return {invalid:dow != null ? `There’s no ${DAYS[dow].replace(/^./, c => c.toUpperCase())} workout in that part of your plan.` : "There are no planned workouts in that part of your plan.", reason:"noday"};
      if (action === "add" && present) return {invalid:`${ex.n} is already in that workout. Nothing changed.`, reason:"present"};
      if (action === "add" && full) return {invalid:"That workout already has 14 exercises. Remove one first. Nothing changed.", reason:"full"};
      if (action === "add" && unanchored) {
        const anchorEx = library.find(x => x.id === anchorId);
        return {invalid:`${dow != null ? `Your ${DAYS[dow].replace(/^./, c => c.toUpperCase())} workout` : "That workout"} doesn’t have exactly one ${anchorEx?.n || "of that exercise"} to put ${ex.n} next to. Nothing changed.`, reason:"anchor"};
      }
      if (action === "remove" && mainOnly) return {invalid:`${ex.n} is the main lift of that workout, so I kept it. Replace it with another lift instead. Nothing changed.`, reason:"main"};
      return {invalid:`${ex.n} isn’t in that part of your plan. Nothing changed.`, reason:"missing"};
    }
    if (emptiedDays.size) for (const block of blocks) block.days = block.days.filter(d => !emptiedDays.has(d));
    return {next:{...clone(program), blocks:finish(blocks)}, rows, count, created, weeks:[a, b], ...(unanchored ? {unanchored} : {}), ...(emptiedDays.size ? {restDays:emptiedDays.size} : {})};
  }

  // Feedback can recommend one comparable, untouched planned workout, never a
  // program-wide prescription. "No target" is not evidence of a planned load.
  const repRange = value => /^\s*(\d+)(?:\s*[-–]\s*(\d+))?\s*$/.exec(String(value ?? ""));
  const PROGRAM_DAYS = [1,2,3,4,5,6,0];
  function feedbackStep(weight, unit) {
    return unit === "kg" ? (weight >= 90 ? 5 : 2.5) : (weight >= 200 ? 10 : 5);
  }
  function planComparableFeedbackIncrease(program, {exId,anchor,increase,firstWeek,firstDow = 1,exclude = []} = {}, library = []) {
    const {weight,unit,basis,repFloor,repCeiling,requiredSets} = anchor || {};
    const total = program?.weeksTotal;
    const invalid = {invalid:"I couldn’t find an upcoming planned load that matches those sets and reps. Nothing changed."};
    if (typeof exId !== "string" || !exId || !Number.isFinite(weight) || weight <= 0 ||
        !["lb","kg"].includes(unit) || !["","each","total"].includes(basis) ||
        !Number.isInteger(repFloor) || !Number.isInteger(repCeiling) || repFloor < 1 || repCeiling < repFloor || repCeiling > 30 ||
        !Number.isInteger(requiredSets) || requiredSets < 2 || requiredSets > 10 ||
        !Number.isFinite(increase) || increase <= 0 || increase > feedbackStep(weight,unit) ||
        !Number.isInteger(total) || total > 520 || !Number.isInteger(firstWeek) || firstWeek < 1 || firstWeek > total ||
        !PROGRAM_DAYS.includes(firstDow) || !Array.isArray(program?.blocks) || !Array.isArray(exclude) ||
        program.blocks.some(b => !Array.isArray(b?.weeks) || !Array.isArray(b.days))) return invalid;
    const nextWeight = Number((weight + increase).toFixed(2));
    if (nextWeight <= weight || nextWeight > 2000) return invalid;
    const excluded = new Set(exclude.filter(x => x && Number.isInteger(x.week) && PROGRAM_DAYS.includes(x.dow)).map(x => `${x.week}:${x.dow}`));
    for (let week = firstWeek; week <= total; week++) {
      const blocks = program.blocks.filter(b => b.weeks.includes(week));
      if (blocks.length !== 1) continue;
      for (const dow of PROGRAM_DAYS.slice(week === firstWeek ? PROGRAM_DAYS.indexOf(firstDow) : 0)) {
        if (excluded.has(`${week}:${dow}`)) continue;
        const days = blocks[0].days.filter(d => d?.dow === dow);
        if (days.length !== 1 || !Array.isArray(days[0].items)) continue;
        const matched = days[0].items.filter(i => i?.exId === exId);
        if (matched.length !== 1) continue;
        const item = matched[0];
        if (item.kind !== "main" || item.assisted || item.timed || item.sides ||
            !(typeof item.sets === "number" || /^\d+$/.test(item.sets ?? "")) || Number(item.sets) !== requiredSets) continue;
        const reps = repRange(item.reps);
        if (!reps || Number(reps[1]) !== repFloor || Number(reps[2] || reps[1]) !== repCeiling) continue;
        const load = /^(\d{1,4}(?:\.\d{1,2})?)\s*(lb|kg)(?:\s+(each|per hand|per dumbbell|total|for both|combined))?$/i.exec(String(item.load ?? "").trim());
        if (!load || Number(load[1]) !== weight || load[2].toLowerCase() !== unit) continue;
        const suffix = load[3]?.toLowerCase();
        const writtenBasis = !suffix ? "" : ["each","per hand","per dumbbell"].includes(suffix) ? "each" : "total";
        const fieldBasis = item.loadBasis ?? "";
        if (!["","each","total"].includes(fieldBasis) || (writtenBasis && fieldBasis && writtenBasis !== fieldBasis) ||
            (writtenBasis || fieldBasis) !== basis) continue;
        const proposed = `${nextWeight} ${unit}${suffix ? " " + suffix : basis ? " " + basis : ""}`;
        const nextBlocks = isolateWeeks(program,week,week);
        const targetDay = nextBlocks.find(b => b._target).days.find(d => d.dow === dow);
        targetDay.items.find(i => i?.exId === exId).load = proposed;
        return {next:{...clone(program),blocks:finish(nextBlocks)},count:1,weeks:[week,week],
          rows:[{label:`${itemName(item, library)} · ${days[0].name || "Workout"}, week ${week}`,before:item.load,after:proposed}],
          target:{week,dow,exId,weight:nextWeight,unit,basis}};
      }
    }
    return invalid;
  }

  // A cloud Coach proposal: a short list of allowed operations, each validated against the saved plan and library.
  // The model never writes anything; unknown, unsafe or unmatched operations are rejected and listed.
  const OPS = new Set(["replace", "prescribe", "remove", "add", "days", "minutes", "set", "reorder", "superset", "bulk_load", "intensity", "move_to_day", "emphasis", "bulk_replace", "bulk_remove", "bulk_prescribe", "bulk_rest", "bulk_volume", "bulk_add_cardio", "bulk_trim"]);
  const SCOPES = new Set(["program", "phase", "week", "tomorrow"]);
  const OUTDOOR_RE = /\b(?:outdoor|outside|hill|trail|park|track|sled)\b/i;
  const HIGH_IMPACT_RE = /\b(?:jump|box jump|burpee|plyo|sprint|run|treadmill run|outdoor run|skipping)\b/i;
  const JOINT_MATCH_RE = {
    shoulder: /\b(?:overhead|press|fly|dip|upright row|lateral raise|pull-up)\b/i,
    knee: /\b(?:squat|lunge|leg extension|leg press|jump|box jump|sprint|run)\b/i,
    back: /\b(?:deadlift|good morning|bent-over row|back extension)\b/i,
  };
  function itemMatchesBulkFilter(item, libEx, filter = {}) {
    if (!item || item.kind === "warmup") return false;
    const name = String(item.ex || libEx?.n || "");
    const m = String(filter.match || "all").toLowerCase();
    if (m === "outdoor" && !OUTDOOR_RE.test(name)) return false;
    if (m === "high_impact" && !HIGH_IMPACT_RE.test(name)) return false;
    if (m === "plank" && !/\bplank\b/i.test(name)) return false;
    if (m === "cardio" && item.kind !== "cardio" && libEx?.p !== "cardio") return false;
    if (m === "main" && item.kind !== "main") return false;
    if (JOINT_MATCH_RE[m] && !JOINT_MATCH_RE[m].test(name)) return false;
    if (filter.fromEquip) {
      const codes = libEx ? gearCodes(libEx) : [];
      if (!codes.includes(filter.fromEquip)) return false;
    }
    return true;
  }
  function applyBulkOp(next, op, { currentWeek, week, dow, validateMovement }, library) {
    const [a, b] = weekRange(next, op.scope || "program", currentWeek, week);
    const blocks = isolateWeeks(next, a, b);
    const byId = new Map(library.map(x => [x.id, x]));
    const rows = [];
    let count = 0;

    for (const block of blocks.filter(x => x._target)) {
      const targetDays = block.days.filter(d => dow == null || d.dow === dow);
      if (op.op === "bulk_add_cardio") {
        const freq = op.frequency === "all" ? targetDays.length : Math.min(targetDays.length, Math.max(1, Number(op.frequency) || 2));
        const mins = Math.max(5, Math.min(90, Math.round(Number(op.minutes) || 20)));
        const cardioEx = cardioExercise(op.exercise || "treadmill", library) || library.find(x => x.p === "cardio" && !x.reference);
        if (!cardioEx) return { invalid: "No cardio exercise available in library." };
        let addedDays = 0;
        for (const day of targetDays) {
          if (addedDays >= freq) break;
          if (day.items.some(x => x.exId === cardioEx.id || (x.kind === "cardio" && Number.parseInt(x.reps, 10) >= mins))) continue;
          const concern = validateMovement?.({ exercise: cardioEx, day, operation: "add", from: null });
          if (concern) continue;
          day.items.push({ exId: cardioEx.id, ex: cardioEx.n, kind: "cardio", sets: 1, reps: `${mins} min`, rest: 0, load: "" });
          addedDays++; count++;
          if (rows.length < 8) rows.push({ label: `${day.name} · weeks ${block.weeks[0]}–${block.weeks.at(-1)}`, before: "No cardio", after: `${cardioEx.n} ${mins} min` });
        }
        continue;
      }

      for (const day of targetDays) {
        if (Array.isArray(op.excludeDays) && op.excludeDays.some(ed => normalize(day.name).includes(ed) || DAYS[day.dow].startsWith(ed.slice(0, 3)))) continue;
        if (op.op === "bulk_trim") {
          const cap = Math.max(2, Math.min(12, Math.round(Number(op.maxExercises) || 4)));
          while (day.items.filter(x => x.kind !== "warmup").length > cap) {
            const idx = [...day.items].reverse().findIndex(x => x.kind !== "warmup" && x.kind !== "main");
            const rmIdx = idx >= 0 ? day.items.length - 1 - idx : day.items.length - 1;
            if (rmIdx < 0 || day.items[rmIdx]?.kind === "warmup") break;
            const [rm] = day.items.splice(rmIdx, 1);
            count++;
            if (rows.length < 8) rows.push({ label: `${day.name} · weeks ${block.weeks[0]}–${block.weeks.at(-1)}`, before: rm.ex || "Exercise", after: `trimmed (max ${cap})` });
          }
          continue;
        }

        for (let i = day.items.length - 1; i >= 0; i--) {
          const item = day.items[i];
          const libEx = byId.get(item.exId) || (item.ex ? matchExercise(item.ex, library) : null);
          if (Array.isArray(op.excludeNames) && op.excludeNames.some(exN => normalize(item.ex || libEx?.n || "").includes(exN))) continue;
          if (!itemMatchesBulkFilter(item, libEx, op)) continue;

          if (op.op === "bulk_remove") {
            const mainLeft = day.items.filter(x => x.kind === "main").length;
            if (item.kind === "main" && mainLeft <= 1 && !op.allowEmpty) {
              const fallback = library.find(x => !x.reference && x.id !== item.exId && !itemMatchesBulkFilter({ exId: x.id, ex: x.n, kind: "main" }, x, op) && (!libEx || x.m === libEx.m) && !validateMovement?.({ exercise: x, day, operation: "replace", from: libEx }));
              if (fallback) {
                const before = itemName(item, library);
                item.exId = fallback.id; item.ex = fallback.n; count++;
                if (rows.length < 8) rows.push({ label: `${day.name} · weeks ${block.weeks[0]}–${block.weeks.at(-1)}`, before, after: fallback.n });
              }
              continue;
            }
            // A day keeps at least one exercise: a cardio-only day stays when cardio comes out of the lifting days.
            if (!day.items.some(x => x !== item && x.kind !== "warmup")) continue;
            const before = itemName(item, library);
            day.items.splice(i, 1); count++;
            if (rows.length < 8) rows.push({ label: `${day.name} · weeks ${block.weeks[0]}–${block.weeks.at(-1)}`, before, after: "removed" });
          } else if (op.op === "bulk_replace") {
            const toEquip = op.toEquip || "db";
            const equipPool = toEquip === "mc" ? ["mc", "lp", "sm"] : [toEquip];
            const candidate = equipPool.map(eq => libEx && equipmentVariant(libEx, eq, library)).find(Boolean)
              || library.find(x => !x.reference && x.id !== item.exId && equipPool.some(eq => gearCodes(x).includes(eq)) && (!libEx || x.p === libEx.p || x.m === libEx.m) && !validateMovement?.({ exercise: x, day, operation: "replace", from: libEx }));
            if (!candidate || day.items.some(x => x.exId === candidate.id)) continue;
            const before = itemName(item, library);
            item.exId = candidate.id; item.ex = candidate.n;
            if (item.load && /\b(?:bar|plates)\b/i.test(item.load)) item.load = "";
            count++;
            if (rows.length < 8) rows.push({ label: `${day.name} · weeks ${block.weeks[0]}–${block.weeks.at(-1)}`, before, after: candidate.n });
          } else if (op.op === "bulk_prescribe") {
            const nextSets = op.sets != null ? Math.max(1, Math.min(10, Math.round(Number(op.sets)))) : item.sets;
            const nextReps = op.reps != null ? String(op.reps) : item.reps;
            const nextRest = op.rest != null ? Math.max(0, Math.min(600, Math.round(Number(op.rest)))) : item.rest;
            const nextLoad = op.load != null ? String(op.load) : item.load;
            if (nextSets === item.sets && nextReps === item.reps && nextRest === item.rest && nextLoad === item.load) continue;
            const before = `${itemName(item, library)} ${item.sets}×${item.reps}`;
            item.sets = nextSets; item.reps = nextReps; item.rest = nextRest; item.load = nextLoad;
            count++;
            if (rows.length < 8) rows.push({ label: `${day.name} · weeks ${block.weeks[0]}–${block.weeks.at(-1)}`, before, after: `${itemName(item, library)} ${item.sets}×${item.reps}` });
          } else if (op.op === "bulk_rest") {
            if (op.kind && item.kind !== op.kind) continue;
            // Cardio keeps its own recovery, and a superset's zero rest into its partner stays zero.
            if (item.kind === "cardio" || libEx?.p === "cardio" || (item.group && !(Number(item.rest) > 0))) continue;
            const saved = item.rest != null && item.rest !== "" && Number.isFinite(Number(item.rest)) ? Number(item.rest) : null;
            const cur = saved || 90;
            const delta = Math.round(Number(op.deltaSeconds) || 30);
            // An exact rest and a shift share the 10-minute ceiling, and a shift never moves the other way.
            const nxt = op.rest != null ? Math.max(0, Math.min(600, Math.round(Number(op.rest)))) : Math.max(15, Math.min(600, cur + delta));
            if (op.rest != null ? saved === nxt : Math.sign(nxt - cur) !== Math.sign(delta)) continue;
            item.rest = nxt; count++;
            if (rows.length < 8) rows.push({ label: `${itemName(item, library)} · weeks ${block.weeks[0]}–${block.weeks.at(-1)}`, before: op.rest != null && saved == null ? "default rest" : `${cur} s rest`, after: `${nxt} s rest` });
          } else if (op.op === "bulk_volume") {
            if (item.kind === "cardio") continue;
            const pct = Number(op.percent) || -20;
            const cur = Math.max(1, Number(item.sets) || 3);
            const nxt = Math.max(1, Math.min(10, Math.round(cur * (1 + pct / 100))));
            if (nxt === cur) continue;
            item.sets = nxt; count++;
            if (rows.length < 8) rows.push({ label: `${itemName(item, library)} · weeks ${block.weeks[0]}–${block.weeks.at(-1)}`, before: `${cur} sets`, after: `${nxt} sets` });
          }
        }
      }
    }
    return count > 0 ? { next: { ...clone(next), blocks: finish(blocks) }, rows, affectedCount: count } : { invalid: `No matching exercises found for ${op.op}` };
  }
  function extractProposal(text) {
    const m = /```beyondrep-change\s*([\s\S]*?)```/.exec(String(text || ""));
    if (!m) return {text:String(text || ""), proposal:null};
    const clean = String(text).replace(m[0], "").replace(/\n{3,}/g, "\n\n").trim();
    try {
      const raw = JSON.parse(m[1]);
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {text:clean, proposal:null, error:"unreadable"};
      return {text:clean, proposal:raw};
    } catch { return {text:clean, proposal:null, error:"unreadable"}; }
  }
  // ---- one authoritative rule for whether a planned day is a workout ----
  // Warm-ups, cool-downs and rest rows support a workout; on their own they are not one. Every engine that removes
  // exercises and every screen that shows the schedule (through the app's scheduled-day resolver) uses this, so Coach,
  // Today, Train, the calendar and the Watch agree on whether a day is a rest day.
  const NON_WORK_KINDS = new Set(["warmup", "cooldown", "rest"]);
  function dayHasWork(day) {
    if (!day || typeof day !== "object") return false;
    const items = Array.isArray(day.items) ? day.items : [];
    return items.some(item => item && !NON_WORK_KINDS.has(item.kind)) || !!(day.phaseTargets || day.phases);
  }
  // ---- shared helpers for structured (AI tool) plan operations ----
  // occurrence: which copy of a repeated exercise on a day (1 = first, -1 = last), for "remove the third ride".
  function occurrenceOf(op) {
    const n = Number(op?.occurrence ?? op?.index);
    return Number.isInteger(n) && (n === -1 || (n >= 1 && n <= 20)) ? n : null;
  }
  function occurrenceWord(n) { return n === -1 ? "the last one" : `number ${n}`; }
  function nthItemIndex(items, exId, occurrence) {
    const at = items.map((x, i) => x.exId === exId ? i : -1).filter(i => i >= 0);
    if (!at.length) return -1;
    if (occurrence == null) return at[0];
    return occurrence === -1 ? at.at(-1) : at[occurrence - 1] ?? -1;
  }
  function dayMatches(day, dow, wantDay) {
    if (dow != null && day.dow !== dow) return false;
    if (wantDay && normalize(day.name) !== wantDay && !DAYS[day.dow].startsWith(wantDay.slice(0, 3))) return false;
    return true;
  }
  function dayPhrase(op, dow) {
    if (typeof op?.day === "string" && op.day.trim()) return op.day.trim().slice(0, 40);
    return dow != null ? `${DAYS[dow].replace(/^./, c => c.toUpperCase())}’s workout` : "that part of your plan";
  }
  // Minutes for a cardio block, from "minutes":10 or reps like "10 min", "10 minutes", "10min".
  function cardioMinutesOf(op) {
    const m = Number(op?.minutes);
    if (Number.isFinite(m) && m > 0) return Math.round(m) >= 1 && Math.round(m) <= 180 ? Math.round(m) : null;
    const r = /^(\d{1,3})\s*(?:min|mins|minutes?)$/i.exec(String(op?.reps ?? "").trim());
    return r && Number(r[1]) >= 1 && Number(r[1]) <= 180 ? Number(r[1]) : null;
  }
  function normalizeMinuteReps(reps) {
    if (reps == null) return reps;
    const r = /^(\d{1,3})\s*(?:min|mins|minutes?)$/i.exec(String(reps).trim());
    return r ? `${Number(r[1])} min` : plainReps(String(reps).trim());
  }
  // The same prescription written the way a coach writes it ("8 each leg", "10 to 12 reps", "45 seconds per side") in the
  // form the app stores, so a good plan is never turned away over its spelling. Anything else is returned as it was.
  const REP_UNITS = {s:" s", sec:" s", secs:" s", second:" s", seconds:" s", rep:"", reps:""}, REP_SIDE = {each:1, per:1, a:1, side:1, leg:1, arm:1};
  function plainReps(written) {
    if ([...written].every(c => c >= "0" && c <= "9" || " -–".includes(c))) return written;
    const words = written.toLowerCase().replaceAll("—", "–").replaceAll("-", "–").replaceAll("/", " ").replaceAll(" to ", "–").split(" ").filter(Boolean);
    let count = "", unit = "", side = false;
    for (let word of words) {
      let cut = 0; while (cut < word.length && (word[cut] >= "0" && word[cut] <= "9" || word[cut] === "–")) cut++;
      if (cut) { if (unit || side) return written; count += word.slice(0, cut); word = word.slice(cut); if (!word) continue; }
      if (Object.hasOwn(REP_UNITS, word) && count && !side) unit = REP_UNITS[word];
      else if (Object.hasOwn(REP_SIDE, word) && count) side = true;
      else return written;
    }
    const ends = count.split("–");
    if (ends.length > 2 || ends.some(x => !(Number(x) > 0))) return written;
    return `${count}${unit}${side ? " each side" : ""}`;
  }
  const isIntervalExercise = ex => /\binterval/i.test(ex?.n || "");
  // A timed block of interval work keeps the athlete's own work/rest pattern from the plan when there is one,
  // otherwise nothing, so Coach asks.
  function intervalPattern(program, exId) {
    for (const b of program.blocks || []) for (const d of b.days || []) for (const i of d.items || []) {
      if (i.exId !== exId) continue;
      const work = cardioSeconds(i.reps), rest = Number(i.rest);
      if (work && work < 600 && Number.isInteger(rest) && rest > 0 && !/min/.test(String(i.reps))) return {work, rest, reps:String(i.reps), load:i.load || "", note:i.note || ""};
    }
    // No pattern of their own: Coach asks for the times instead of picking 30 s hard, 60 s easy (owner, 2026-12-24).
    return null;
  }
  // The planned items one "add" makes. Cardio comes in timed blocks: "three 10-minute rides" are three blocks of
  // 10 min each (never one block of 3 sets), and a block of intervals becomes rounds of the athlete's pattern.
  // Interval cardio exactly as the person said it: rounds, hard seconds and easy seconds ("six rounds of 45 seconds
  // hard, a minute easy"). The total time is worked out here; nobody is asked to add it up (owner, 2026-12-24).
  // Returns null when no interval timing was given, or {invalid} naming what to ask for.
  function intervalPrescription(op, ex) {
    // Only the named fields: sets/reps/rest intervals keep their own checks below.
    const work = op.workSeconds != null ? Number(op.workSeconds) : null;
    if (work == null && op.recoverySeconds == null && op.rounds == null) return null;
    if (work == null) return {invalid:`ask how long each hard interval of ${ex.n} should be`};
    if (!(Number.isInteger(work) && work >= 5 && work <= 600)) return {invalid:"each hard interval must be 5 seconds to 10 minutes"};
    const recovery = op.recoverySeconds != null ? Number(op.recoverySeconds) : op.rest != null ? Number(op.rest) : null;
    if (recovery == null) return {invalid:`ask how long the easy recovery between ${ex.n} intervals should be`};
    if (!(Number.isInteger(recovery) && recovery >= 0 && recovery <= 600)) return {invalid:"the easy recovery must be 1 second to 10 minutes"};
    const minutes = cardioMinutesOf(op);
    const rounds = op.rounds != null ? Number(op.rounds) : op.sets != null && op.minutes == null ? Number(op.sets)
      : minutes ? Math.floor(minutes * 60 / (work + recovery)) : null;
    if (rounds == null) return {invalid:`ask how many rounds of ${ex.n} intervals (or how long the block should last)`};
    if (op.exactCardio && op.rounds != null && minutes && rounds * (work + recovery) !== minutes * 60)
      return {invalid:`${ex.n} needs exact rounds, work and recovery, without conflicting duration`};
    if (!(Number.isInteger(rounds) && rounds >= 1 && rounds <= 60)) return {invalid:"interval rounds must be 1 to 60"};
    // The interval timer runs hard → easy → next round; with no easy part it can't time separate rounds.
    if (rounds > 1 && recovery < 1) return {invalid:`intervals need some easy recovery between rounds; ask how long, or make it one steady ${ex.n} block of ${Math.round(rounds * work / 60) || 1} min`};
    const time = sec => sec % 60 === 0 && sec >= 60 ? `${sec / 60} min` : `${sec} s`;
    const total = rounds * work + Math.max(0, rounds - 1) * recovery;
    return {exId:ex.id, ex:ex.n, kind:"cardio", sets:rounds, reps:`${work} s hard`, rest:recovery,
      load:typeof op.load === "string" && op.load.trim() ? op.load.slice(0, 60) : "Hard (8/10)",
      note:(typeof op.note === "string" && op.note.trim() ? op.note : `${rounds} rounds: ${time(work)} hard, ${recovery ? `${time(recovery)} easy` : "no rest"} (about ${Math.max(1, Math.round(total / 60))} min).`).slice(0, 200)};
  }
  function addPrescription(op, ex, program) {
    const cardio = op.kind === "cardio" || ex.p === "cardio";
    let count = Number(op.count ?? op.blocks ?? 1);
    if (!(Number.isInteger(count) && count >= 1 && count <= 6)) return {invalid:`I can add 1 to 6 blocks of ${ex.n} at a time`};
    const rest = Number(op.rest);
    if (cardio) {
      const intervals = intervalPrescription(op, ex);
      if (intervals?.invalid) return intervals;
      if (intervals) return {items:Array.from({length:count}, () => ({...intervals})),
        label:`${ex.n} ${intervals.sets} × ${intervals.reps}, ${intervals.rest} s easy`};
      const minutes = cardioMinutesOf(op);
      if (op.exactCardio && op.minutes != null && (!Number.isInteger(Number(op.minutes)) || !minutes || (/min/i.test(String(op.reps||""))&&cardioSeconds(op.reps)!==minutes*60))) return {invalid:`${ex.n} needs a valid whole-minute duration`};
      if (op.exactCardio && isIntervalExercise(ex) && op.sets != null && op.reps != null && !/min/i.test(String(op.reps))) {
        const rounds=Number(op.sets), work=cardioSeconds(op.reps);
        if (!Number.isInteger(rounds)||rounds<1||rounds>30||!work||work>3600||!Number.isInteger(rest)||rest<1||rest>600||
            (minutes && rounds*(work+rest)!==minutes*60)) return {invalid:`${ex.n} needs exact rounds, work and recovery, without conflicting duration`};
        const item={exId:ex.id,ex:ex.n,kind:"cardio",sets:rounds,reps:String(op.reps),rest,load:typeof op.load==="string"?op.load.slice(0,60):""};
        return {items:Array.from({length:count},()=>({...item})),label:`${ex.n} ${rounds} rounds of ${item.reps}, ${rest} s easy`};
      }
      if (minutes && isIntervalExercise(ex)) {
        const pat = intervalPattern(program, ex.id);
        if (!pat) return {invalid:`ask how long each hard interval and each easy recovery of ${ex.n} should be, and give rounds, workSeconds and recoverySeconds`};
        const rounds = op.exactCardio ? minutes * 60 / (pat.work + pat.rest) : Math.max(1, Math.min(60, Math.floor(minutes * 60 / (pat.work + pat.rest))));
        if (op.exactCardio && (!Number.isSafeInteger(rounds)||rounds<1||rounds>30||
            (op.sets!=null&&Number(op.sets)!==1&&Number(op.sets)!==rounds)||
            (op.rest!=null&&Number(op.rest)!==pat.rest))) return {invalid:`${ex.n} duration does not match exact rounds of work and recovery; specify those instead`};
        const item = {exId:ex.id, ex:ex.n, kind:"cardio", sets:rounds, reps:pat.reps, rest:pat.rest, load:pat.load,
          note:`${minutes} min of intervals: ${pat.note || `${pat.work} s hard, ${pat.rest} s easy.`}`.slice(0, 200)};
        return {items:Array.from({length:count}, () => ({...item})), label:`${ex.n} ${minutes} min (${rounds} × ${pat.reps}, ${pat.rest} s easy)`};
      }
      if (op.exactCardio && isIntervalExercise(ex)) return {invalid:`${ex.n} needs a duration or exact rounds, work and recovery`};
      if (minutes) {
        if(op.exactCardio&&((op.rest!=null&&Number(op.rest)!==0)||(op.sets!=null&&(!Number.isInteger(Number(op.sets))||Number(op.sets)<1||Number(op.sets)>6))||
            ((op.count!=null||op.blocks!=null)&&Number(op.sets)>1&&Number(op.sets)!==count)))return {invalid:`${ex.n} steady block has conflicting count or recovery`};
        // Steady cardio is one timed block; "sets":3 with "10 min" from the AI means three separate 10-minute blocks.
        const sets = Number(op.sets);
        if (op.count == null && op.blocks == null && Number.isInteger(sets) && sets > 1 && sets <= 6) count = sets;
        const item = {exId:ex.id, ex:ex.n, kind:"cardio", sets:1, reps:`${minutes} min`, rest:0, load:typeof op.load === "string" ? op.load.slice(0, 60) : ""};
        return {items:Array.from({length:count}, () => ({...item})), label:`${ex.n} ${minutes} min`};
      }
    }
    const sets = Number(op.sets), reps = normalizeMinuteReps(String(op.reps ?? "").trim());
    if (!(Number.isInteger(sets) && sets >= 1 && sets <= (cardio ? 60 : 10)) || !/^\d{1,4}(?:\s*[-–]\s*\d{1,4})?(?: min| s(?: hard)?| sec| m| yd| ft| km| mi| steps| each side| per side)?$/.test(reps.replace(" s each side", " s")))
      return {invalid:cardio ? `${ex.n} needs a time, like 10 minutes` : op.sets == null || op.reps == null ? `${ex.n} needs sets and reps, like 3 × 10`
        : `${ex.n}: write sets as 1 to 10 and reps as a number, range or time (10, 8–12, 8 each side, 30 s); for as many as possible use setTargets with type amrap`};
    const item = {exId:ex.id, ex:ex.n, kind:cardio ? "cardio" : op.kind === "warmup" ? "warmup" : "acc", sets, reps,
      rest:rest >= 0 && rest <= 600 ? rest : cardio ? 0 : 90, load:""};
    return {items:Array.from({length:count}, () => ({...item})), label:`${ex.n} ${sets}×${reps}`};
  }
  function planAddOperation(program, op, {scope, currentWeek, week, dow, validateMovement, requested, context}, library) {
    const ex = matchReplacement(op.exercise, library, context);
    if (!ex) return {invalid:`couldn’t match ${String(op.exercise).slice(0, 40)}`};
    const wantDay = typeof op.day === "string" && op.day.trim() ? normalize(op.day) : null;
    // The scope already names the day for tomorrow or today; otherwise the AI has to say which day.
    if (!wantDay && dow == null) return {invalid:`which day should get ${ex.n}? Name the day`};
    const made = addPrescription(op, ex, program);
    if (made.invalid) return made;
    // Repeating an exercise on purpose is normal for cardio, warm-ups and anything asked for more than once
    // ("three rides", or the same lift added twice in one change). A single add of a lift that's already
    // there is more likely a request for more sets, so it is explained instead of silently duplicated.
    const sameInRequest = requested.filter(o => o?.op === "add" && String(o.exercise || "").trim().toLowerCase() === String(op.exercise || "").trim().toLowerCase()).length;
    const repeatOk = made.items[0].kind === "cardio" || made.items[0].kind === "warmup" || made.items.length > 1 || sameInRequest > 1 || op.repeat === true;
    const [a, b] = weekRange(program, scope, currentWeek, week), blocks = isolateWeeks(program, a, b), rows = [];
    let count = 0, present = null, full = null, matchedDay = false;
    for (const block of blocks.filter(x => x._target)) for (const day of block.days) {
      if (!dayMatches(day, dow, wantDay)) continue;
      matchedDay = true;
      if (!repeatOk && day.items.some(x => x.exId === ex.id)) { present = present || day.name; continue; }
      if (day.items.length + made.items.length > 16) { full = full || day.name; continue; }
      const concern = validateMovement?.({exercise:ex, day, operation:"add", from:null});
      if (concern) return {invalid:String(concern), concern:true};
      // A position, when given: before or after a named exercise (which copy of it, when it repeats).
      let at = day.items.length;
      const anchorName = typeof op.after === "string" ? op.after : typeof op.before === "string" ? op.before : null;
      if (anchorName) {
        const anchor = matchExercise(anchorName, library, context);
        const i = anchor ? nthItemIndex(day.items, anchor.id, occurrenceOf({occurrence:op.anchorOccurrence}) ?? (typeof op.after === "string" ? -1 : 1)) : -1;
        if (i < 0) return {invalid:`${anchorName.slice(0, 40)} isn’t in ${day.name}, so I don’t know where to put ${ex.n}`};
        at = typeof op.after === "string" ? i + 1 : i;
      }
      day.items.splice(at, 0, ...made.items.map(x => ({...x})));
      count += made.items.length;
      if (rows.length < 12) for (let k = 0; k < made.items.length && rows.length < 12; k++)
        rows.push({label:`${day.name} · weeks ${block.weeks[0]}–${block.weeks.at(-1)}`, before:"", after:`add ${made.label}${made.items.length > 1 ? ` (block ${k + 1} of ${made.items.length})` : ""}`});
    }
    if (count) return {next:{...clone(program), blocks:finish(blocks)}, rows};
    if (present) return {invalid:`${ex.n} is already in ${present}. To do more of it, change its sets instead`};
    if (full) return {invalid:`${full} has too many exercises to add ${made.items.length > 1 ? "those" : "that"}`};
    return {invalid:matchedDay ? `couldn’t add ${ex.n} to ${dayPhrase(op, dow)}` : `there’s no ${dayPhrase(op, dow)} in that part of your plan`};
  }
  // ---- the general plan editor (AI tool beyondrep_plan_edit) ----
  // Any change to what is on planned days, described as data rather than as one of a fixed list of operations: for each
  // day named, its complete new contents ("replace"), extra items ("append") or a rest day. Days that aren't named are
  // never touched, past weeks are never rewritten, and the whole edit is accepted or rejected as one (no partial plans).
  // Exercise identity is resolved against the athlete's library; the app reviews the result, saves it through its one
  // verified, undoable program write and refreshes every screen.
  // An exercise the library doesn't have, created on Coach's say-so ({type:"strength"|"cardio"|"mobility", muscle,
  // equipment}). The id is stable for the name, so the same request makes the same exercise; the caller saves it to the
  // athlete's custom exercises when the change is applied. Free-text equipment is kept as a note, never as an equipment
  // code, so the athlete's equipment rules still judge the exercise. The library entry is shared by later edits in the same turn.
  // fallbackType: used when the AI named an exercise in no library without describing it (owner, 2026-12-22: Coach
  // can put in any exercise). Without it the old rule holds: no description, no new exercise.
  function customExercise(name, spec, library, fallbackType = null) {
    if ((!spec || typeof spec !== "object" || !["strength", "cardio", "mobility"].includes(spec.type)) && fallbackType)
      spec = {...(spec && typeof spec === "object" ? spec : {}), type:fallbackType};
    if (!spec || typeof spec !== "object" || !["strength", "cardio", "mobility"].includes(spec.type)) return null;
    const n = String(name).replace(/[\p{Cc}<>]/gu, "").trim().slice(0, 60);
    const id = "c-" + normalize(n).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48);
    if (!n || id === "c-") return null;
    const known = library.find(x => x.id === id);
    if (known) return known;
    const ex = {id, n, m:String(spec.muscle || "custom").toLowerCase().slice(0, 30), s:"", e:"", note:spec.equipment ? `Equipment: ${String(spec.equipment).slice(0, 40)}` : "",
      p:spec.type === "cardio" ? "cardio" : spec.type === "mobility" ? "mobility" : "", r:null, f:"", custom:true, _new:true};
    library.push(ex);
    return ex;
  }
  const createdIn = library => library.filter(x => x._new).map(({_new, ...x}) => x);
  // A brand-new plan exactly as dictated: name, weeks, optional phases (each may have its own days), every day's items.
  // Everything is validated before anything is built; lifts need sets and reps (there is no earlier version to keep).
  function planCreate(spec, library, {id, units = "lb"} = {}) {
    const name = String(spec?.name || "").replace(/[\p{Cc}<>]/gu, "").trim().slice(0, 60);
    const weeks = Math.round(Number(spec?.weeks));
    if (!name) return {invalid:"the plan needs a name"};
    if (!(weeks >= 1 && weeks <= 52)) return {invalid:"a plan is 1–52 weeks"};
    const phases = Array.isArray(spec.phases) && spec.phases.length ? spec.phases : [{name:"Plan", weeks, days:null}];
    if (phases.reduce((n, p) => n + Math.round(Number(p.weeks) || 0), 0) !== weeks) return {invalid:"phase weeks must add up to the plan's weeks"};
    const lib = [...library], rejected = [], blocks = [], rows = [];
    let first = 1;
    const buildDays = (list, where) => {
      const days = [];
      for (const d of Array.isArray(list) ? list : []) {
        const dow = DAYS.findIndex(x => x.startsWith(normalize(String(d?.day || "")).replace(/[^a-z]/g, "").slice(0, 3)) && normalize(String(d?.day || "")).length >= 3);
        if (dow < 0) { rejected.push(`${where}: “${String(d?.day || "").slice(0, 20)}” isn’t a weekday`); continue; }
        if (days.some(x => x.dow === dow)) { rejected.push(`${where}: ${DAYS[dow]} is listed twice`); continue; }
        const items = [];
        for (const it of Array.isArray(d.items) ? d.items : []) {
          const made = editItemSpec(it, {blocks:[]}, lib, []);
          if (made.invalid) { rejected.push(`${where} ${DAYS[dow]}: ${made.invalid}`); continue; }
          for (const x of made.items) {
            if (x.sets == null && !(x.kind === "cardio" && x.group) || x.reps == null) rejected.push(`${where} ${DAYS[dow]}: ${x.ex} needs sets and reps, like 3 × 10`);
            items.push(x);
          }
        }
        const settled = settleItems(items, units);
        if (settled.invalid) { rejected.push(`${where} ${DAYS[dow]}: ${settled.invalid}`); continue; }
        items.splice(0, items.length, ...settled.items);
        if (!items.some(x => !NON_WORK_KINDS.has(x.kind))) { rejected.push(`${where} ${DAYS[dow]}: needs at least one exercise besides warm-ups`); continue; }
        if (items.length > 16) rejected.push(`${where} ${DAYS[dow]}: more than 16 items`);
        const dayName = typeof d.name === "string" && d.name.trim() ? d.name.replace(/[\p{Cc}<>]/gu, "").trim().slice(0, 40)
          : items.every(x => x.kind === "cardio" || x.kind === "warmup") ? "Cardio" : DAYS[dow].replace(/^./, c => c.toUpperCase());
        days.push({dow, name:dayName, items});
      }
      return days.sort((x, y) => (x.dow + 6) % 7 - (y.dow + 6) % 7);
    };
    const shared = buildDays(spec.days, "Plan");
    for (const ph of phases) {
      const n = Math.round(Number(ph.weeks)), pname = String(ph.name || "Phase").replace(/[\p{Cc}<>]/gu, "").trim().slice(0, 40) || "Phase";
      const days = Array.isArray(ph.days) && ph.days.length ? buildDays(ph.days, pname) : clone(shared);
      if (!days.length) rejected.push(`${pname}: no training days`);
      const wk = Array.from({length:n}, (_, i) => first + i);
      blocks.push({name:pname, weeks:wk, days});
      for (const d of days) if (rows.length < 14) rows.push({label:`${DAYS[d.dow].replace(/^./, c => c.toUpperCase())} · ${phases.length > 1 ? `${pname}, ` : ""}weeks ${wk[0]}–${wk.at(-1)}`, before:"", after:`${d.name}: ${itemSummary(d.items)}`});
      first += n;
    }
    if (rejected.length) return {invalid:rejected.slice(0, 4).join("; "), rejected};
    const program = {id:id || "coach-" + normalize(name).replace(/[^a-z0-9]+/g, "-").slice(0, 40), name, weeksTotal:weeks, source:"coach", blocks};
    rows.unshift({label:"New plan", before:"", after:`${name} · ${weeks} week${weeks === 1 ? "" : "s"} · ${blocks[0].days.length} days a week`});
    return {program, rows, newExercises:createdIn(lib)};
  }
  // Any correction to one completed workout, as data. Every operation is checked against the logged workout before
  // anything changes; the result is the whole corrected workout plus the exercises whose records must be recalculated.
  function historyEdit(session, ops, library, {units = "lb", uid = () => Math.random().toString(36).slice(2, 10), at = null} = {}) {
    if (!session || !Array.isArray(session.exercises)) return {invalid:"that workout can't be found"};
    const next = clone(session), lib = [...library], rows = [], rebuild = new Map(), rejected = [];
    const label = e => e.name || e.exId;
    const working = e => e.sets.map((z, i) => ({z, i})).filter(({z}) => z.t !== "w");
    const find = name => {
      const want = matchReplacement(String(name || ""), lib, []);
      const key = normalize(String(name || "")).trim();
      const hits = next.exercises.filter(e => !e.skipped && ((want && e.exId === want.id) || normalize(e.name || "").trim() === key));
      if (!key) return {invalid:"name the exercise"};
      if (!hits.length) return {invalid:`“${String(name).slice(0, 40)}” isn’t in that workout (it has ${next.exercises.filter(e => !e.skipped).map(label).join(", ") || "no exercises"})`};
      if (hits.length > 1) return {invalid:`that workout has ${hits.length} entries for ${label(hits[0])}; say which by set number`};
      return {e:hits[0]};
    };
    const unitOf = op => op.unit === "kg" || op.unit === "lb" ? op.unit : units;
    const num = (v, lo, hi) => v == null ? undefined : Number.isFinite(+v) && +v >= lo && +v <= hi ? +v : NaN;
    const showSet = (e, z) => e.kind === "cardio" ? [z.min !== "" && z.min != null ? `${z.min} min` : "", z.dist || ""].filter(Boolean).join(" ") || "—"
      : `${z.w !== "" && z.w != null ? `${z.w} ${z.u || units}` : "bodyweight"} × ${z.r || "—"}${Number.isInteger(z.rir) ? ` @ RIR ${z.rir}` : ""}${z.done === false ? " (not done)" : ""}`;
    const makeSet = (e, op, base) => {
      if (e.kind === "cardio") return {id:uid(), t:"n", w:"", u:"", r:"", min:op.minutes != null ? +op.minutes : base?.min ?? "", dist:op.distance != null ? `${+op.distance} ${op.distanceUnit || e.distanceUnit || "mi"}` : base?.dist ?? "", hr:"", done:true, ...(at ? {at} : {})};
      return {id:uid(), t:"n", w:op.weight != null ? String(+op.weight) : base?.w ?? "", u:op.weight != null ? unitOf(op) : base?.u || units, r:op.reps != null ? String(Math.round(+op.reps)) : base?.r ?? "",
        ...(op.rir != null ? {rir:Math.round(+op.rir)} : {}), done:true, ...(at ? {at} : {})};
    };
    for (const op of ops) {
      const bad = ["weight", "reps", "rir", "minutes", "distance", "sets", "set", "durationMinutes"].find(k => op[k] != null && Number.isNaN(num(op[k], 0, k === "weight" ? 2500 : k === "minutes" || k === "durationMinutes" ? 1440 : k === "distance" ? 500 : 1000)));
      if (bad) { rejected.push(`${op.op}: ${bad} is out of range`); continue; }
      if (op.op === "rename") { const n = String(op.name || "").replace(/[\p{Cc}<>]/gu, "").trim().slice(0, 120); if (!n) { rejected.push("rename needs a name"); continue; } rows.push({label:"Workout name", before:next.name || "", after:n}); next.name = n; continue; }
      if (op.op === "note") { const n = String(op.note || "").slice(0, 4000); rows.push({label:"Note", before:next.workoutNote || "", after:n || "(none)"}); next.workoutNote = n; continue; }
      if (op.op === "time") { rejected.push("time is resolved by the app"); continue; }
      if (op.op === "add_exercise") {
        const ex = matchReplacement(String(op.exercise || ""), lib, []) || customExercise(String(op.exercise || ""), op.newExercise, lib, op.minutes != null ? "cardio" : "strength");
        if (!ex) { rejected.push(`“${String(op.exercise || "").slice(0, 40)}” isn’t in the exercise library`); continue; }
        const cardio = ex.p === "cardio", e = {uid:uid(), exId:ex.id, name:ex.n, kind:cardio ? "cardio" : "strength", sets:[]};
        const n = cardio ? 1 : Math.round(op.sets ?? 1);
        if (!cardio && (op.reps == null)) { rejected.push(`${ex.n}: give reps (and weight) for the sets you did`); continue; }
        for (let i = 0; i < Math.max(1, Math.min(20, n)); i++) e.sets.push(makeSet(e, op));
        next.exercises.push(e); rebuild.set(e.exId, [e.exId, ""]);
        rows.push({label:"Add exercise", before:"", after:`${ex.n}: ${e.sets.length > 1 ? `${e.sets.length} × ` : ""}${showSet(e, e.sets[0])}`});
        continue;
      }
      const hit = find(op.exercise);
      if (hit.invalid) { rejected.push(hit.invalid); continue; }
      const e = hit.e, list = working(e);
      if (op.op === "remove_exercise") {
        e.skipped = undefined; next.exercises = next.exercises.filter(x => x !== e); rebuild.set(e.exId, [e.exId, e.loadBasis || ""]);
        rows.push({label:"Remove exercise", before:`${label(e)} (${list.length} set${list.length === 1 ? "" : "s"})`, after:"removed"}); continue;
      }
      if (op.op === "replace_exercise") {
        const ex = matchReplacement(String(op.to || ""), lib, []) || customExercise(String(op.to || ""), op.newExercise, lib, e.kind === "cardio" ? "cardio" : "strength");
        if (!ex) { rejected.push(`“${String(op.to || "").slice(0, 40)}” isn’t in the exercise library`); continue; }
        rebuild.set(e.exId, [e.exId, e.loadBasis || ""]); rows.push({label:"Exercise", before:label(e), after:ex.n});
        e.exId = ex.id; e.name = ex.n; rebuild.set(ex.id, [ex.id, ""]); continue;
      }
      if (op.op === "add_set") {
        const base = list.at(-1)?.z, n = Math.max(1, Math.min(20, Math.round(op.sets ?? 1)));
        if (!base && e.kind !== "cardio" && op.reps == null) { rejected.push(`${label(e)}: give reps for the new set`); continue; }
        for (let i = 0; i < n; i++) e.sets.push(makeSet(e, op, base));
        rebuild.set(e.exId, [e.exId, e.loadBasis || ""]);
        rows.push({label:`${label(e)} · add set${n > 1 ? "s" : ""}`, before:`${list.length} set${list.length === 1 ? "" : "s"}`, after:`${list.length + n} sets (new: ${showSet(e, e.sets.at(-1))})`}); continue;
      }
      const k = op.set == null ? (op.op === "remove_set" ? list.length : 0) : Math.round(op.set);
      const row = list[k - 1];
      if (!row) { rejected.push(`${label(e)} has ${list.length} set${list.length === 1 ? "" : "s"}${op.set == null ? "; say which set" : `, not a set ${k}`}`); continue; }
      if (op.op === "remove_set") {
        if (list.length === 1) { rejected.push(`${label(e)} has only one set; remove the exercise instead`); continue; }
        e.sets.splice(row.i, 1); rebuild.set(e.exId, [e.exId, e.loadBasis || ""]);
        rows.push({label:`${label(e)} · set ${k}`, before:showSet(e, row.z), after:"removed"}); continue;
      }
      if (op.op === "set_set") {
        const before = showSet(e, row.z), z = row.z;
        if (e.kind === "cardio") {
          if (op.minutes != null) z.min = +op.minutes;
          if (op.distance != null) z.dist = `${+op.distance} ${op.distanceUnit || e.distanceUnit || "mi"}`;
        } else {
          if (op.weight != null) { z.w = String(+op.weight); z.u = unitOf(op); }
          if (op.reps != null) z.r = String(Math.round(+op.reps));
          if (op.rir != null) z.rir = Math.round(+op.rir);
        }
        if (typeof op.done === "boolean") z.done = op.done;
        const after = showSet(e, z);
        if (after === before) { rejected.push(`${label(e)} set ${k} is already ${before}`); continue; }
        rebuild.set(e.exId, [e.exId, e.loadBasis || ""]);
        rows.push({label:`${label(e)} · set ${k}`, before, after}); continue;
      }
      rejected.push(`${op.op} isn't supported here`);
    }
    if (rejected.length) return {invalid:rejected.slice(0, 4).join("; "), rejected};
    if (!next.exercises.length) return {invalid:"that would leave the workout empty; delete the workout instead"};
    if (JSON.stringify(next) === JSON.stringify(session)) return {invalid:"the workout already looks like that"};
    return {next, rows, rebuild:[...rebuild.values()], newExercises:createdIn(lib)};
  }
  // ---- workout structures: supersets and circuits, individual sets, tempo ----
  const SET_TYPES = {warmup:"w", working:"n", drop:"d", amrap:"a"};
  // "3-1-1-0": seconds down, pause, up, pause, X for as fast as possible; the same rule the day editor uses.
  function tempoOf(raw) {
    const text = String(raw ?? "").trim().toUpperCase();
    if (!text) return "";
    const split = text.split(/[-–—/ ]+/).filter(Boolean), parts = split.length === 1 ? [...text] : split;
    const second = p => p === "X" || p.length <= 2 && [...p].every(ch => ch >= "0" && ch <= "9");
    return text.length > 24 || parts.length < 3 || parts.length > 4 || !parts.every(second) ? null : parts.join("-");
  }
  // The structure fields of one item, checked before anything is built. Nothing asked for is silently dropped.
  function itemStructure(spec, name, plain) {
    const out = {};
    if (spec.tempo != null) {
      const tempo = tempoOf(spec.tempo);
      if (tempo == null) return {invalid:`${name}: tempo is three or four numbers or X, like 3-1-1-0`};
      out.tempo = tempo;
    }
    if (spec.group != null) {
      const group = String(spec.group).trim().toUpperCase();
      if (group && !(group.length === 1 && group >= "A" && group <= "Z")) return {invalid:`${name}: group is one letter, like A`};
      out.group = group;
    }
    if (spec.setList != null) {
      if (!plain) return {invalid:`${name}: individual sets are for strength lifts; cardio uses sets as rounds, reps as work time and rest as recovery`};
      if (!Array.isArray(spec.setList) || !spec.setList.length || spec.setList.length > MAX_PLANNED_SETS) return {invalid:`${name}: setList needs 1 to ${MAX_PLANNED_SETS} sets`};
      const rows = spec.setList.map(x => ({t:SET_TYPES[String(x?.type || "working").toLowerCase()], r:x?.type === "amrap" && Number(x?.reps) === 1 ? "" : x?.reps ?? "", w:Number(x?.weight) > 0 ? x.weight : "", u:x?.unit ?? spec.unit ?? ""}));
      if (rows.some(row => !row.t)) return {invalid:`${name}: set types are ${Object.keys(SET_TYPES).join(", ")}`};
      if (!normalizeSetRows(rows)) return {invalid:`${name}: each set needs whole reps 1–100 and a weight up to 2000, with at least one working or AMRAP set and any drop set after a working set`};
      if (spec.sets != null && Number(spec.sets) !== rows.length) return {invalid:`${name}: sets says ${spec.sets} but setList has ${rows.length}`};
      out.rows = rows;
    }
    return {out};
  }
  // Applies structure once a day's items are final: per-set rows are stored against the finished target, and each
  // superset or circuit ends up together, with equal rounds and one rest after its last exercise. Labels the edit
  // didn't name are only cleaned up when their partner is gone.
  function settleItems(items, units = "lb") {
    let list = items.map(x => ({...x}));
    for (const item of list) {
      if (!item._rows) continue;
      delete item.setTargets;
      if (!storeSetTargets(item, item._rows, units)) return {invalid:`${item.ex}: those individual sets can't be saved`};
    }
    for (const item of list) if (item._given?.group && !item.group && !(Number(item.rest) > 0)) item.rest = 90;
    for (const letter of [...new Set(list.map(x => x.group).filter(Boolean))]) {
      const members = list.filter(x => x.group === letter), named = members.some(x => x._given?.group);
      if (members.length < 2) {
        if (named) return {invalid:`superset ${letter} has only ${members[0].ex}; give at least two exercises the same group letter`};
        delete members[0].group;
        if (!(Number(members[0].rest) > 0)) members[0].rest = 90;
        continue;
      }
      if (!named) continue;
      const rounds = members.find(x => x.sets != null)?.sets;
      for (const x of members) if (x.kind === "cardio" && x.sets == null) x.sets = rounds;
      if (members.every(x => x.kind === "cardio")) return {invalid:`circuit ${letter} is all cardio; plan it as intervals, or add a strength or bodyweight exercise`};
      if (members.length > 6) return {invalid:`circuit ${letter} has ${members.length} exercises; six is the most`};
      if (new Set(members.map(x => Number(x.sets))).size > 1) return {invalid:`every exercise in superset or circuit ${letter} needs the same number of sets (one per round): ${members.map(x => `${x.ex} ${x.sets}`).join(", ")}`};
      const asked = members.filter(x => x._given?.rest).map(x => Number(x.rest) || 0);
      const rest = (asked.length ? Math.max(...asked) : Math.max(...members.map(x => Number(x.rest) || 0))) || (asked.length ? 0 : 90);
      members.forEach((x, i) => { x.rest = i === members.length - 1 ? rest : 0; });
      const at = list.indexOf(members[0]);
      list = [...list.slice(0, at).filter(x => !members.includes(x)), ...members, ...list.slice(at).filter(x => !members.includes(x))];
    }
    return {items:list.map(({_given, _rows, ...x}) => { if (!x.group) delete x.group; if (!x.tempo) delete x.tempo; return x; })};
  }
  // Which part of the workout an item is in. Warm-ups and cool-downs share a kind; a cool-down comes after the work.
  const SECTIONS = ["warmup", "main", "accessory", "cardio", "cooldown"];
  const sectionOf = (item, i, items) => item.kind === "warmup" ? items.slice(0, i).some(x => !NON_WORK_KINDS.has(x.kind)) ? "cooldown" : "warmup"
    : item.kind === "cardio" ? "cardio" : item.kind === "main" ? "main" : "accessory";
  function placeSection(current, section, fresh) {
    const tags = current.map(sectionOf), first = tags.indexOf(section);
    const kept = current.filter((_, i) => tags[i] !== section), keptTags = tags.filter(t => t !== section);
    const at = first >= 0 ? tags.slice(0, first).filter(t => t !== section).length
      : keptTags.filter(t => SECTIONS.indexOf(t) < SECTIONS.indexOf(section)).length;
    return [...kept.slice(0, at), ...fresh, ...kept.slice(at)];
  }
  // A model may send every field of the form, blank where it has nothing to say. A blank is "not given", never an
  // instruction: a filled-in form with rest 0 and group "" must not clear the rest or take a superset apart. A lone
  // rest:0, group:"" or tempo:"" still means that; "none" always does.
  function givenFields(spec) {
    const blank = v => v == null || v === "" || v === 0 || Array.isArray(v) && !v.length;
    const FORM = ["sets", "reps", "minutes", "count", "load", "weight", "note", "setList", "tempo", "group"];
    const filled = FORM.filter(k => k in spec && blank(spec[k])).length >= 3;
    const out = {};
    for (const [k, v] of Object.entries(spec)) {
      // Rest 0 beside a group letter is the superset's own "no rest between them".
      const meant = v != null && ["rest", "group", "tempo"].includes(k) && (!filled || k === "rest" && !blank(spec.group));
      if (blank(v) && !meant) continue;
      out[k] = (k === "group" || k === "tempo") && String(v).trim().toLowerCase() === "none" ? "" : v;
    }
    if (Array.isArray(out.setList)) out.setList = out.setList.map(x => x && typeof x === "object" ? Object.fromEntries(Object.entries(x).filter(([, v]) => !blank(v))) : x);
    return out;
  }
  function editItemSpec(spec, program, library, context, validateMovement) {
    if (!spec || typeof spec !== "object") return {invalid:"each item needs an exercise"};
    spec = givenFields(spec);
    const name = String(spec.exercise ?? spec.name ?? "").trim().slice(0, 80);
    const kindAsked = String(spec.kind || "").toLowerCase();
    const note = typeof spec.note === "string" && spec.note.trim() ? {note:spec.note.trim().slice(0, 200)} : {};
    if (kindAsked === "warmup" || kindAsked === "cooldown") {
      const extra = itemStructure(spec, name || "That phase", false);
      if (extra.invalid) return extra;
      const resolved = name && matchReplacement(name, library, context);
      if (validateMovement && name && !resolved) return {invalid:"choose a library movement for that phase"};
      const issue = resolved && validateMovement?.(resolved);
      if (issue) return {invalid:issue};
      const minutes = cardioMinutesOf(spec) || 5;
      const label = name || (kindAsked === "warmup" ? "Warm-up" : "Cool-down");
      return {items:[{ex:label, kind:"warmup", sets:1, reps:`${minutes} min`, load:typeof spec.load === "string" ? spec.load.slice(0, 60) : "Easy", rest:0, ...note}], label:`${label} ${minutes} min`};
    }
    if (!name) return {invalid:"an item has no exercise name"};
    // {exercise, to}: the planned exercise is swapped for another and keeps its sets, reps, rest and place.
    let to = null;
    if (spec.to) {
      to = matchReplacement(String(spec.to), library, context) || customExercise(String(spec.to), spec.newExercise, library, "strength");
      if (!to) return {invalid:`“${spec.to}” isn’t in the exercise library`};
      const held = validateMovement?.(to);
      if (held) return {invalid:held};
    }
    const ex = matchReplacement(name, library, context) || customExercise(name, spec.newExercise, library, cardioMinutesOf(spec) || spec.kind === "cardio" ? "cardio" : "strength");
    if (!ex) return {invalid:`“${name}” isn’t in the exercise library; use a library exercise, or give newExercise {type} to create it`};
    const issue = to ? null : validateMovement?.(ex);
    if (issue) return {invalid:issue};
    if (to && (to.p === "cardio") !== (ex.p === "cardio")) return {invalid:`${ex.n} and ${to.n} are planned differently; remove one and append the other`};
    const cardio = kindAsked === "cardio" || ex.p === "cardio";
    // A lift listed without sets and reps keeps them from the same exercise already on that day (checked when applied).
    const structure = itemStructure(spec, ex.n, !cardio);
    if (structure.invalid) return structure;
    const {rows, tempo, group} = structure.out;
    if (rows) {
      // Rows without reps keep the planned reps, so "last set AMRAP" never turns 3 × 8 into the AMRAP's minimum.
      const lead = rows.find(row => (row.t === "n" || row.t === "d") && row.r !== "") || (rows.some(row => row.t === "n") ? null : rows.find(row => row.t === "a" && row.r !== ""));
      const top = rows.find(row => row.t !== "w" && row.w !== "");
      spec = {...spec, sets:rows.length, reps:spec.reps ?? (lead ? String(lead.r) : undefined), ...(spec.load == null && spec.weight == null && top ? {weight:top.w, unit:top.u || spec.unit} : {})};
    }
    // Cardio inside a circuit (owner, 2026-12-28: "a minute of jump rope, then push-ups"): one timed or measured station
    // per round, so sets is the number of rounds like every other exercise in the group.
    if (cardio && group && !to) {
      let named = String(spec.reps ?? "").trim();
      // "200 m" is a distance here; only a number that could be minutes reads as time.
      if (cardioSeconds(named) > 3600 && named.toLowerCase().endsWith("m")) named = `${Number.parseFloat(named)} meters`;
      const typed = cardioSeconds(named), rounds = spec.sets ?? spec.rounds ?? spec.count;
      const secs = spec.workSeconds != null ? Number(spec.workSeconds) : spec.minutes != null ? Math.round(Number(spec.minutes) * 60) : typed;
      const given = {sets:rounds != null, reps:spec.workSeconds != null || spec.minutes != null || !!named, load:spec.load != null, rest:spec.rest != null, note:!!note.note, group:true};
      if (given.reps && !(secs >= 5 && secs <= 3600) && !(named && !typed && spec.minutes == null && spec.workSeconds == null && named.length <= 20 && Number.parseFloat(named) > 0)) return {invalid:`${ex.n}: give each round of the station a time (5 seconds to 60 minutes), a distance like 200 m, or a count`};
      if (rounds != null && !(Number.isInteger(Number(rounds)) && Number(rounds) >= 1 && Number(rounds) <= 20)) return {invalid:`${ex.n}: a circuit has 1 to 20 rounds`};
      const rest = spec.rest == null ? 0 : Number(spec.rest);
      if (!(rest >= 0 && rest <= 600)) return {invalid:`${ex.n}: rest is 0 to 600 seconds`};
      const reps = !given.reps ? null : secs ? secs % 60 ? `${secs} s` : `${secs / 60} min` : named;
      return {items:[{exId:ex.id, ex:ex.n, kind:"cardio", sets:rounds == null ? null : Number(rounds), reps, rest, load:typeof spec.load === "string" ? spec.load.slice(0, 60) : "", group, ...note, _given:given}], label:`${ex.n} ${reps || ""}`.trim()};
    }
    const unprescribed = !cardio && spec.sets == null && spec.reps == null && spec.count == null;
    // Only the reps or only the sets: the other one stays as planned (or is asked for when the exercise is new there).
    const half = !cardio && spec.count == null && (spec.sets == null) !== (spec.reps == null);
    const restAsked = spec.rest == null ? null : Number(spec.rest);
    if (restAsked != null && !(restAsked >= 0 && restAsked <= 600)) return {invalid:`${ex.n}: rest is 0 to 600 seconds`};
    const made = unprescribed ? {items:[{exId:ex.id, ex:ex.n, kind:"acc", sets:null, reps:null, rest:restAsked ?? 90, load:""}], label:ex.n}
      : addPrescription({...spec, ...(half ? {sets:spec.sets ?? 3, reps:spec.reps ?? "10"} : {}), kind:cardio ? "cardio" : "acc"}, ex, program);
    if (made.invalid) return made;
    if (half) for (const it of made.items) it[spec.sets == null ? "sets" : "reps"] = null;
    const weight = Number(spec.weight);
    const load = typeof spec.load === "string" && spec.load.trim() ? spec.load.trim().slice(0, 60)
      : Number.isFinite(weight) && weight > 0 ? `${Math.round(weight * 10) / 10} ${spec.unit === "kg" ? "kg" : "lb"}` : null;
    // Which fields the edit actually set: anything else is kept from the same exercise already on that day.
    const given = {sets:spec.sets != null || spec.count != null || spec.rounds != null, reps:spec.reps != null || spec.minutes != null || spec.workSeconds != null, load:!!load, rest:spec.rest != null || spec.recoverySeconds != null, note:!!note.note, kind:!!kindAsked,
      tempo:tempo !== undefined, group:group !== undefined, rows:!!rows};
    const items = made.items.map(it => ({...it, ...(kindAsked === "main" && !cardio ? {kind:"main"} : {}), ...(load ? {load} : {}), ...note,
      ...(tempo !== undefined ? {tempo} : {}), ...(group !== undefined ? {group} : {}), ...(rows ? {_rows:rows} : {}), ...(to ? {_to:{id:to.id, n:to.n}} : {}), _given:given}));
    return {items, label:made.label + (load ? ` @ ${load}` : "")};
  }
  const itemSummary = items => !items?.length ? "Rest day" : items.map(i => i.kind === "cardio" || i.kind === "warmup" ? `${i.group ? `[${i.group}] ` : ""}${i.ex} ${i.sets > 1 ? `${i.sets}×` : ""}${i.reps}` : `${i.group ? `[${i.group}] ` : ""}${i.ex} ${i.sets}×${i.reps}${i.load ? ` @ ${i.load}` : ""}${i.tempo ? ` tempo ${i.tempo}` : ""}${activeSetTargets(i) ? ` (${setTargetsSummary(i)})` : ""}`).join(", ");
  // Used when an edit changes only what the short summary leaves out.
  const itemDetail = items => (items || []).map(i => `${itemSummary([i])}${Number(i.rest) > 0 ? `, rest ${i.rest} s` : ""}${i.note ? `, “${i.note}”` : ""}`).join("; ");
  // The original day remains the historical prescription. Only the destination week changes.
  function planMakeup(program, source, target, items, single) {
    const origin = {date:source.date, exerciseId:single ? items[0].exId : null};
    const duplicate = program.blocks.some(b => b.days.some(d => d.makeupOf?.date === origin.date &&
      (!origin.exerciseId || !d.makeupOf.exerciseId || d.makeupOf.exerciseId === origin.exerciseId)));
    if (duplicate) return {invalid:"That work already has a makeup on the calendar"};
    const blocks = isolateWeeks(program, target.week, target.week);
    const block = blocks.find(b => b._target);
    if (!block || block.days.some(d => d.dow === target.dow && (dayHasWork(d) || d.items?.length))) return {invalid:"That day is unavailable"};
    block.days = block.days.filter(d => d.dow !== target.dow);
    const day = single ? {name:items[0].ex, items:clone(items)} : clone(source.day);
    block.days.push({...day, dow:target.dow, makeupOf:origin});
    block.days.sort((a,b) => (a.dow+6)%7 - (b.dow+6)%7);
    const label = DAYS[target.dow].replace(/^./,c=>c.toUpperCase()) + " " + target.date;
    return {next:{...program,blocks:finish(blocks)}, rows:[{label,before:"Rest day",after:itemSummary(items)}],
      days:[target.dow], scope:"week", weeks:[target.week,target.week], newExercises:[]};
  }
  function planEdit(program, edit, {currentWeek, week = currentWeek, todayDow = new Date().getDay(), todayPlanDow = todayDow, context = [], validateMovement, units = "lb"} = {}, library) {
    if (!program?.blocks?.length) return {invalid:"there's no saved plan to edit"};
    const scope = ["week", "phase", "program"].includes(edit?.scope) ? edit.scope : null;
    if (!scope) return {invalid:"say whether this is for this week only (week), this phase (phase) or every week from now on (program)"};
    const specs = Array.isArray(edit.days) ? edit.days : [];
    const rename = typeof edit.programName === "string" && edit.programName.trim() ? edit.programName.trim().replace(/[\p{Cc}<>]/gu, "").slice(0, 80) : null;
    if (!specs.length && !rename) return {invalid:"the edit names no days to change"};
    if (new Set(specs.map(d => normalize(String(d?.day ?? "")).trim())).size > 7) return {invalid:"a week has only seven days"};
    const rejected = [], plans = [], lib = [...library];
    for (const spec of specs) {
      const where = resolvePlanDay(program, spec?.day, {todayDow, todayPlanDow, currentWeek});
      if (where.invalid || where.ambiguous) { rejected.push(where.invalid || `“${String(spec?.day).slice(0, 30)}” matches more than one day: ${where.ambiguous.map(d => d.name).join(", ")}`); continue; }
      if (spec.section && !SECTIONS.includes(String(spec.section))) { rejected.push(`section is ${SECTIONS.join(", ")}`); continue; }
      const mode = spec.rest === true ? "rest" : spec.mode === "append" ? "append" : spec.mode === "update" ? "update" : "replace";
      // The section replaced. With append it is only where the new items go; with update the exercises say where they are.
      const section = mode === "replace" && spec.section ? String(spec.section) : null;
      const phases = (Array.isArray(spec.items) ? spec.items : []).map(x => String(x?.kind || "").toLowerCase());
      const place = mode !== "append" ? null : spec.section ? String(spec.section) : phases.length && phases.every(k => k === "warmup") ? "warmup" : null;
      // A day may be updated and added to in one edit, in order. Two replacements of the same thing, or anything beside a
      // whole new day or a rest day, contradict each other.
      const whole = x => x.mode === "rest" || x.mode === "replace" && !x.section;
      if (plans.some(p => p.dow === where.dow && (whole(p) || whole({mode, section}) || p.section && p.section === section))) { rejected.push(`${DAYS[where.dow]} is listed twice`); continue; }
      const built = [];
      if (mode !== "rest") {
        const list = Array.isArray(spec.items) ? spec.items : [];
        if (!list.length && !section) { rejected.push(`${DAYS[where.dow]}: no exercises given (set rest to make it a rest day)`); continue; }
        for (const item of list) {
          const made = editItemSpec((section || place) && !item?.kind ? {...item, kind:(section || place) === "accessory" ? "acc" : section || place} : item, program, lib, context, validateMovement);
          if (!made.invalid && section && made.items.some(x => !(x.kind === "warmup" ? ["warmup", "cooldown"] : [x.kind === "cardio" ? "cardio" : x.kind === "main" ? "main" : "accessory"]).includes(section)))
            rejected.push(`${DAYS[where.dow]}: ${made.items[0].ex} doesn't belong in the ${section} section`);
          else if (made.invalid) rejected.push(`${DAYS[where.dow]}: ${made.invalid}`); else built.push(...made.items);
        }
        if (built.length > 16) rejected.push(`${DAYS[where.dow]}: more than 16 items`);
        if (mode === "replace" && !section && built.length && !built.some(i => !NON_WORK_KINDS.has(i.kind))) rejected.push(`${DAYS[where.dow]}: a workout needs at least one exercise besides warm-ups (set rest to make it a rest day)`);
      }
      const name = typeof spec.name === "string" && spec.name.trim() ? spec.name.trim().replace(/[\p{Cc}<>]/gu, "").slice(0, 40) : null;
      const fits = place && built.every(x => x.kind === "warmup" ? place === "warmup" || place === "cooldown" : place === (x.kind === "cardio" ? "cardio" : x.kind === "main" ? "main" : "accessory"));
      plans.push({dow:where.dow, mode, items:built, name, section, place:fits ? place : null});
    }
    if (rejected.length) return {invalid:rejected.slice(0, 4).join("; "), rejected};
    const [a, b] = weekRange(program, scope, currentWeek, week), blocks = isolateWeeks(program, a, b), rows = [], seen = new Map(), missing = new Set();
    let targets = 0;
    for (const block of blocks.filter(x => x._target)) {
      targets++;
      const start = new Map(plans.map(p => [p.dow, clone(block.days.find(d => d.dow === p.dow) || null)]));
      const label = `weeks ${block.weeks[0]}–${block.weeks.at(-1)}`;
      for (const p of plans) {
        const i = block.days.findIndex(d => d.dow === p.dow), current = i >= 0 ? block.days[i] : null;
        let before = current && dayHasWork(current) ? itemSummary(current.items) : "Rest day", after;
        if (p.mode === "rest") { if (i >= 0) block.days.splice(i, 1); after = "Rest day"; }
        else {
          // Replacing a day keeps everything the edit didn't change on exercises that stay (loads, rest, notes, per-set
          // targets, progression), matched one-to-one by exercise.
          const pool = !current || p.mode === "append" ? [] : p.section ? current.items.filter((x, i, all) => sectionOf(x, i, all) === p.section) : [...current.items];
          const regrouped = p.items.some(x => x._given?.group), touched = new Map();
          const fresh = p.items.map(x => {
            const {_given, _rows, _to, ...item} = x;
            const k = item.exId ? pool.findIndex(y => y.exId === item.exId) : -1;
            if (k < 0) {
              // Name what IS there (and where this exercise is, if anywhere), so the AI corrects itself from the plan
              // instead of guessing another name (owner report: Coach swapped exercises that weren't in the plan).
              if (p.mode === "update") {
                const has = (current?.items || []).filter(y => y.exId).map(y => y.ex);
                const elsewhere = block.days.filter(d => d.dow !== p.dow && (d.items || []).some(y => y.exId === item.exId)).map(d => DAYS[d.dow]);
                missing.add(`${DAYS[p.dow]}: ${item.ex} isn't in that workout${has.length ? ` (it has ${has.join(", ")})` : ""}${elsewhere.length ? `; ${item.ex} is on ${elsewhere.join(", ")}` : ""}. Use one of those names, or append to add it`);
              }
              // A change to an exercise that isn't there isn't an addition, so it isn't asked for sets and reps too.
              else if (item.sets == null && !(item.kind === "cardio" && item.group) || item.reps == null) missing.add(`${DAYS[p.dow]}: ${item.ex} needs sets and reps, like 3 × 10`);
              return {...item, ...(_to ? {exId:_to.id, ex:_to.n} : {}), ...(_rows ? {_rows} : {}), _given};
            }
            const base = pool.splice(k, 1)[0], merged = {...base, exId:item.exId, ex:item.ex, ...(_rows ? {_rows} : {}), _given};
            touched.set(base, merged);
            // An edit that names supersets is the day's whole grouping, so an old letter never joins a new one.
            if (regrouped && p.mode === "replace" && !_given?.group) delete merged.group;
            for (const f of ["sets", "reps", "load", "rest", "note", "kind", "tempo", "group"]) if (f === "kind" && p.mode === "update") continue; else if (_given?.[f] || base[f] == null) { if (item[f] !== undefined) merged[f] = item[f]; }
            if (_to) {
              // A weight belongs to the lift it was set for.
              Object.assign(merged, {exId:_to.id, ex:_to.n}); delete merged.setTargets;
              if (!_given?.load) merged.load = "";
              if ((current?.items || []).some(y => y !== base && y.exId === _to.id)) missing.add(`${DAYS[p.dow]}: ${_to.n} is already in that workout`);
            }
            return merged;
          });
          // Added supersets get letters the day isn't using yet.
          const used = new Set((p.mode === "append" || p.mode === "update" ? current?.items || [] : p.section ? (current?.items || []).filter(x => !touched.has(x)) : []).map(x => x.group).filter(Boolean)), renamed = new Map();
          for (const x of fresh) {
            if (!x._given?.group || !x.group || !used.has(x.group) && !renamed.has(x.group)) continue;
            if (!renamed.has(x.group)) renamed.set(x.group, [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].find(l => !used.has(l) && !fresh.some(y => y.group === l) && ![...renamed.values()].includes(l)) || x.group);
          }
          for (const x of fresh) if (x._given?.group && renamed.has(x.group)) x.group = renamed.get(x.group);
          const joined = p.mode === "update" ? (current?.items || []).map(x => touched.get(x) || x)
            : p.mode === "append" && current ? p.place ? placeSection(current.items, p.place, [...current.items.filter((x, i, all) => sectionOf(x, i, all) === p.place), ...fresh]) : [...current.items, ...fresh] : p.section ? placeSection(current?.items || [], p.section, fresh) : fresh;
          const settled = settleItems(joined, units);
          if (settled.invalid) { missing.add(`${DAYS[p.dow]}: ${settled.invalid}`); continue; }
          const items = settled.items;
          if (!items.some(x => !NON_WORK_KINDS.has(x.kind))) missing.add(`${DAYS[p.dow]}: a workout needs at least one exercise besides warm-ups (set rest to make it a rest day)`);
          if (items.length > 16) missing.add(`${DAYS[p.dow]}: that would be ${items.length} items; 16 is the most`);
          const name = p.name || (current && (p.mode !== "replace" || p.section) ? current.name : null) || (items.every(x => x.kind === "cardio" || x.kind === "warmup") ? "Cardio" : current?.name || "Workout");
          // The day keeps its own settings (phases, notes); only its name and exercises change.
          const day = {...(current || {}), dow:p.dow, name, items};
          if (i >= 0) block.days[i] = day; else block.days.push(day);
          block.days.sort((x, y) => (x.dow + 6) % 7 - (y.dow + 6) % 7);
          after = (p.name && p.name !== current?.name ? `${name}: ` : "") + itemSummary(items);
          if (after === before && JSON.stringify(items) !== JSON.stringify(current?.items)) { before = itemDetail(current?.items); after = itemDetail(items); }
        }
        // A day changed in two steps is one row, from how it was to how it ends up.
        if (plans.findLastIndex(x => x.dow === p.dow) !== plans.indexOf(p)) continue;
        if (plans.findIndex(x => x.dow === p.dow) !== plans.indexOf(p)) before = start.get(p.dow) && dayHasWork(start.get(p.dow)) ? itemSummary(start.get(p.dow).items) : "Rest day";
        // The same change across several phases is one row covering all of their weeks.
        const key = `${p.dow}|${before}|${after}`, dayName = DAYS[p.dow].replace(/^./, c => c.toUpperCase());
        if (before === after) continue;
        if (seen.has(key)) { const row = seen.get(key); row.from = Math.min(row.from, block.weeks[0]); row.to = Math.max(row.to, block.weeks.at(-1)); row.label = `${dayName} · weeks ${row.from}–${row.to}`; }
        else if (rows.length < 14) { const row = {label:`${dayName} · ${label}`, before, after, from:block.weeks[0], to:block.weeks.at(-1)}; seen.set(key, row); rows.push(row); }
      }
    }
    if (!targets) return {invalid:"that part of the plan has no weeks left to change"};
    if (missing.size) return {invalid:[...missing].slice(0, 4).join("; "), rejected:[...missing]};
    for (const row of rows) { delete row.from; delete row.to; }
    const next = {...clone(program), blocks:finish(blocks)};
    if (rename && rename !== program.name) { next.name = rename; rows.unshift({label:"Plan name", before:program.name || "", after:rename}); }
    if (JSON.stringify(next) === JSON.stringify(program)) return {invalid:"the plan already looks like that"};
    return {next, rows, scope, weeks:[a, b], days:[...new Set(plans.map(p => p.dow))], newExercises:createdIn(lib)};
  }
  // A whole-day schedule change asked of the AI as a tool call: {"op":"move_day","from":"friday"|"today"|"tomorrow"|
  // a plan day's name,"to":...,"mode":"move|swap|copy|replace","scope":"week|program|phase"}. Resolved here to the
  // weekday request the app's scheduling handler (dates, done and running days, review, undo) already validates.
  const SCHEDULE_OPS = new Set(["move_day", "swap_days", "copy_day", "remove_day"]);
  function scheduleOperations(proposal) {
    const ops = Array.isArray(proposal?.operations) ? proposal.operations : [];
    return ops.filter(op => op && SCHEDULE_OPS.has(op.op));
  }
  // todayPlanDow: the plan weekday today's workout comes from when it was moved here (Saturday's workout done on a
  // Wednesday), so "today" edits that plan day; "tomorrow" stays the calendar's next day.
  function resolvePlanDay(program, words, {todayDow, todayPlanDow = todayDow, currentWeek}) {
    const t = normalize(String(words ?? "")).trim();
    if (!t || t.length > 40) return {invalid:"Which day?"};
    // Date extraction: one weekday or relative day anywhere in the value ("Friday's cardio", "fri", "today").
    const tokens = t.replace(/['’]s\b/g, "").split(/[^a-z]+/).filter(Boolean);
    const rel = tokens.filter(w => /^(?:today|tonight|now|tomorrow)$/.test(w));
    const wds = [...new Set(tokens.map(w => w.replace(/s$/, "")).filter(w => w.length >= 3).map(w => DAYS.findIndex(d => d.startsWith(w))).filter(i => i >= 0))];
    if (rel.length + wds.length > 1) return {invalid:`“${String(words).slice(0, 40)}” names more than one day`};
    if (rel.length) return {dow:rel[0] === "tomorrow" ? (todayDow + 1) % 7 : todayPlanDow};
    if (wds.length) return {dow:wds[0]};
    // A plan day by its own name ("Conditioning", "Lower A"), then by kind ("leg day", "cardio").
    const block = (program?.blocks || []).find(b => (b.weeks || []).includes(currentWeek)) || program?.blocks?.[0];
    // Identity resolution against the athlete's own plan: the value is, or contains, a planned day's name.
    const exact = (block?.days || []).filter(d => { const n = normalize(d.name || "").trim(); return n && (n === t || ` ${t} `.includes(` ${n} `)); });
    if (exact.length === 1) return {dow:exact[0].dow, name:exact[0].name};
    const kind = exact.length > 1 ? {ambiguous:exact.map(d => ({dow:d.dow, name:d.name}))} : namedPlanDay(program, t, currentWeek);
    if (kind?.ambiguous) return {ambiguous:kind.ambiguous};
    if (kind) return {dow:kind.dow, name:kind.name};
    return {invalid:`I couldn’t find “${String(words).slice(0, 40)}” in your plan`};
  }
  function resolveScheduleOp(program, op, {todayDow, currentWeek}) {
    if (op.op === "remove_day") {
      const day = resolvePlanDay(program, op.day ?? op.from, {todayDow, currentWeek});
      if (day.invalid) return {invalid:day.invalid};
      if (day.ambiguous) return {ambiguous:day.ambiguous};
      const scope = ["week", "phase", "program"].includes(op.scope) ? op.scope : op.scope === "today" || op.scope === "tomorrow" ? "week" : null;
      // A one-time removal means the coming occurrence of that day; "every week" starts there too.
      return {remove:true, request:{dow:day.dow, scope, upcoming:true}};
    }
    const mode = op.op === "swap_days" ? "swap" : op.op === "copy_day" ? "copy" : ["move", "swap", "copy", "replace"].includes(op.mode) ? op.mode : "move";
    const from = resolvePlanDay(program, op.from, {todayDow, currentWeek}), to = resolvePlanDay(program, op.to, {todayDow, currentWeek});
    for (const side of [from, to]) {
      if (side.invalid) return {invalid:side.invalid};
      if (side.ambiguous) return {ambiguous:side.ambiguous};
    }
    if (from.dow === to.dow) return {invalid:`That workout is already on ${DAYS[to.dow].replace(/^./, c => c.toUpperCase())}`};
    const scope = ["week", "phase", "program"].includes(op.scope) ? op.scope : op.scope === "today" || op.scope === "tomorrow" ? "week" : null;
    return {request:{from:from.dow, to:to.dow, swap:mode === "swap", copy:mode === "copy" || mode === "replace", replace:mode === "replace",
      scope, ...(op.nextWeek === true ? {nextWeek:true} : {})}};
  }
  // The AI rebuilding a whole planned workout one exercise at a time on another day is a schedule change asked the
  // wrong way: it would leave the original in place and duplicate it. Caught here so the AI is told to move it instead.
  function rebuildsAnotherDay(program, ops, {week, dow}, library, context) {
    const adds = ops.filter(op => op?.op === "add");
    if (adds.length < 2 || adds.length !== ops.length) return null;
    const ids = adds.map(op => matchReplacement(op.exercise, library, context)?.id).filter(Boolean);
    // Repeated blocks ("three rides") are an addition, never a copy of another day.
    if (ids.length !== adds.length || new Set(ids).size !== ids.length || adds.some(op => Number(op.count ?? op.blocks ?? 1) > 1)) return null;
    const block = (program.blocks || []).find(b => (b.weeks || []).includes(week)) || program.blocks?.[0];
    for (const day of block?.days || []) {
      if (dow != null && day.dow === dow) continue;
      const theirs = day.items.filter(i => i.kind !== "warmup").map(i => i.exId);
      if (theirs.length >= 2 && theirs.length === ids.length && theirs.every(id => ids.includes(id)) && new Set(ids).size === new Set(theirs).size) return day;
    }
    return null;
  }
  // Everyday names for the same operation: {op:"sets", exercise, sets:4} is a prescription, "append" is an add. Mapped
  // before anything looks at the operation, so a synonym gets the same checks as the plain name.
  const SAME_OP = {sets:"prescribe", reps:"prescribe", load:"prescribe", weight:"prescribe", rest:"prescribe", update:"prescribe", modify:"prescribe", change:"prescribe", adjust:"prescribe", edit:"prescribe",
    swap:"replace", substitute:"replace", replace_exercise:"replace", swap_exercise:"replace", delete:"remove", drop:"remove", remove_exercise:"remove", insert:"add", append:"add", add_exercise:"add", pair:"superset", unpair:"superset"};
  function canonicalOperation(op) {
    if (!op || typeof op !== "object") return op;
    // A change that names another exercise to use is a swap, whatever verb came with it.
    if (op.op === "replace" && !op.from && (op.exercise || op.target)) return {...op, from:op.exercise || op.target, to:op.to || op.replacement || op.with};
    const swap = typeof op.to === "string" && op.to.trim() && op.exercise && ["prescribe", "update", "modify", "change", "edit"].includes(op.op);
    if (!swap && (OPS.has(op.op) || !Object.hasOwn(SAME_OP, op.op))) return op;
    const as = swap ? "replace" : SAME_OP[op.op], out = {...op, op:as};
    if (as === "superset") Object.assign(out, {action:op.op, other:op.other || op.to || op.with});
    if (as === "replace") Object.assign(out, {from:op.from || op.exercise || op.target, to:op.to || op.replacement});
    if (op.load == null && op.weight != null) out.load = `${op.weight}${op.unit ? ` ${op.unit}` : ""}`;
    return out;
  }
  function applyOperations(program, proposal, {currentWeek, week = currentWeek, dow = null, units = "lb", validateMovement, allowLargeScale = false}, library) {
    const requested = Array.isArray(proposal?.operations) ? proposal.operations : [];
    const maxOps = allowLargeScale ? 200 : 24;
    const ops = requested.slice(0, maxOps).map(canonicalOperation);
    const scope = SCOPES.has(proposal?.scope) ? proposal.scope : "program";
    // A resolved calendar day comes from the app. Model metadata cannot
    // redirect "tomorrow" to an identically named workout in another week.
    const exactCalendarDay = scope === "tomorrow" && Number.isInteger(dow) && dow >= 0 && dow <= 6;
    const targetWeek = !exactCalendarDay && Number.isInteger(proposal?.week) && proposal.week >= 1 && proposal.week <= (program.weeksTotal || 52) ? proposal.week : week;
    const context = program.blocks.flatMap(b => b.days.flatMap(d => d.items.map(i => i.exId)));
    let next = clone(program), rows = [], rejected = [], atomicAbort = false, affectedCount = 0;
    if (requested.length > maxOps) return {next:null,rows:[],rejected:[`A single review can contain up to ${maxOps} operations.`],scope,week:targetWeek,
      title:String(proposal?.title || "Coach’s plan change").replace(/[\p{Cc}<>]/gu, "").slice(0, 90),
      reason:String(proposal?.reason || "").replace(/[\p{Cc}<>]/gu, "").slice(0, 300)};
    const find = name => typeof name === "string" && name.length <= 80 ? matchExercise(name, library, context) : null;
    const copied = rebuildsAnotherDay(program, ops, {week:targetWeek, dow}, library, context);
    if (copied) return {next:null, rows:[], rejected:[`those additions rebuild your ${copied.name} workout (${DAYS[copied.dow]}) one exercise at a time, which would duplicate it; a whole workout moves or copies with move_day`],
      scope, week:targetWeek, rebuiltDay:{dow:copied.dow, name:copied.name}, title:String(proposal?.title || "Coach’s plan change").replace(/[\p{Cc}<>]/gu, "").slice(0, 90), reason:""};
    // The day an operation names, for the planners that take a weekday. An exact calendar day from the app wins.
    const dayOf = op => {
      if (exactCalendarDay || typeof op.day !== "string" || !op.day.trim()) return {dow};
      const found = resolvePlanDay(next, op.day, {todayDow:dow ?? new Date().getDay(), currentWeek:targetWeek});
      return found.ambiguous ? {invalid:`“${op.day}” is on ${found.ambiguous.map(d => DAYS[d.dow]).join(" and ")}; name the weekday`} : found;
    };
    for (const op of ops) {
      if (op && SCHEDULE_OPS.has(op.op)) { rejected.push("a whole-workout move goes through the schedule, not in the same change as exercise edits"); continue; }
      if (!op || !OPS.has(op.op)) { rejected.push(`unknown change “${String(op?.op || "?").slice(0, 20)}”`); continue; }
      let r;
      if (op.op === "replace") {
        const from = find(op.from), to = matchReplacement(op.to, library, context);
        const conversion = {minutes:Number(op.minutes), sets:Number(op.sets), reps:op.reps, rest:Number(op.rest)};
        const on = dayOf(op);
        r = on.invalid ? on : from && to ? planReplace(next, {fromId:from.id, toId:to.id, scope, currentWeek, week:targetWeek, dow:on.dow, validateMovement, conversion}, library) : {invalid:`couldn’t match ${!from ? op.from : op.to}`};
      } else if (op.op === "prescribe") {
        const ex = find(op.exercise);
        const minutes = cardioMinutesOf(op);
        // An interval block's rounds, hard and easy times, as said ("make it 6 rounds of 45 seconds, a minute easy").
        const iv = op.rounds != null || op.workSeconds != null || op.recoverySeconds != null;
        const ivBad = iv && [[op.rounds, 1, 60, "interval rounds must be 1 to 60"], [op.workSeconds, 5, 600, "each hard interval must be 5 seconds to 10 minutes"],
          [op.recoverySeconds, 1, 600, "the easy recovery must be 1 second to 10 minutes"]].find(([v, lo, hi]) => v != null && !(Number.isInteger(Number(v)) && Number(v) >= lo && Number(v) <= hi));
        const reps = iv && op.workSeconds != null ? `${Number(op.workSeconds)} s hard` : minutes ? `${minutes} min` : normalizeMinuteReps(op.reps);
        r = ivBad ? {invalid:ivBad[3]} : ex ? planPrescription(next, {exId:ex.id, changes:{sets:iv && op.rounds != null ? Number(op.rounds) : op.sets, reps, load:op.load,
          rest:iv && op.recoverySeconds != null ? Number(op.recoverySeconds) : op.rest, note:op.note, ...(iv ? {intervalRounds:true} : {})}, scope, currentWeek, week:targetWeek, dow,
          occurrence:occurrenceOf(op), day:typeof op.day === "string" ? normalize(op.day) : null}, library) : {invalid:`couldn’t match ${op.exercise}`};
      } else if (op.op === "set") {
        const ex = find(op.exercise);
        const changes = {};
        for (const [from, to] of [["reps", "reps"], ["weight", "weight"], ["unit", "unit"], ["type", "type"]]) if (op[from] != null) changes[to] = op[from];
        const on = dayOf(op);
        r = on.invalid ? on : ex ? planSetTarget(next, {exId:ex.id, action:op.action || "edit", set:op.set, warmup:op.warmup === true, changes, scope, currentWeek, week:targetWeek, dow:on.dow, units}, library) : {invalid:`couldn’t match ${op.exercise}`};
      } else if (op.op === "remove") {
        const ex = find(op.exercise);
        if (!ex) { rejected.push(`couldn’t match ${String(op.exercise).slice(0, 40)}`); atomicAbort = true; continue; }
        const [a, b] = weekRange(next, scope, currentWeek, targetWeek), blocks = isolateWeeks(next, a, b);
        const wantDay = typeof op.day === "string" ? normalize(op.day) : null;
        const occurrence = occurrenceOf(op);
        let count = 0, onlyMain = false;
        for (const block of blocks.filter(x => x._target)) {
          const emptied = new Set();
          for (const day of block.days) {
            if (!dayMatches(day, dow, wantDay)) continue;
            const i = nthItemIndex(day.items, ex.id, occurrence);
            if (i < 0) continue;
            if (day.items[i].kind === "main" && day.items.filter(x => x.kind === "main").length === 1 && !op.allowMain) { onlyMain = true; continue; }
            const hadWork = dayHasWork(day);
            const removed = day.items.splice(i, 1)[0]; count++;
            // Removing the last working exercise removes the workout, warm-ups included: a day left with only a
            // warm-up was still shown as a workout while Coach called it a rest day. Untouched days stay as they are.
            if (hadWork && !dayHasWork(day)) emptied.add(day);
            if (rows.length < 8) rows.push({label:`${day.name} · weeks ${block.weeks[0]}–${block.weeks.at(-1)}`, before:`${ex.n} ${removed.sets}×${removed.reps}`, after:emptied.has(day) ? "removed · rest day" : "removed"});
          }
          if (emptied.size) block.days = block.days.filter(day => !emptied.has(day));
        }
        r = count > 0 ? {next:{...clone(next), blocks:finish(blocks)}, rows:[]}
          : {invalid:onlyMain ? `${ex.n} is the only main lift there, so I kept it` : `${ex.n}${occurrence ? ` (${occurrenceWord(occurrence)})` : ""} isn’t in ${dayPhrase(op, dow)}`};
      } else if (op.op === "add") {
        r = planAddOperation(next, op, {scope, currentWeek, week:targetWeek, dow, validateMovement, requested:ops, context}, library);
        if (r.concern) atomicAbort = true;
      } else if (op.op === "reorder" || op.op === "superset") {
        // Exercise order and supersets reuse the reviewed planners: {op:"reorder", exercise, where:first|last|before|after|swap,
        // other} and {op:"superset", exercise, other, action:pair|unpair}. A weekday in "day" narrows it to that day.
        // An exact calendar day resolved by the app wins: a weekday in the operation can't redirect a one-off change.
        const named = typeof op.day === "string" ? DAYS.indexOf(normalize(op.day).replace(/s$/, "")) : -1;
        const on = named < 0 ? dayOf(op) : {};
        const opDow = exactCalendarDay ? dow : named >= 0 ? named : op.day && Number.isInteger(on.dow) ? on.dow : scope === "today" || scope === "tomorrow" ? dow : null;
        const ex = find(op.exercise), otherName = op.other || op.with || op.anchor, other = otherName ? find(otherName) : null;
        if (exactCalendarDay && named >= 0 && named !== dow) r = {invalid:`that change names ${DAYS[named]}, but this review is for ${DAYS[dow]}`};
        else if (on.invalid) r = on;
        else if (!ex || (otherName && !other)) r = {invalid:`couldn’t match ${String(!ex ? op.exercise : otherName).slice(0, 40)}`};
        else if (op.op === "reorder") r = planExerciseOrder(next, {exId:ex.id, where:String(op.where || "").toLowerCase(), otherId:other?.id || null, dow:opDow, scope, currentWeek, week:targetWeek}, library);
        else r = other ? planSuperset(next, {action:op.action === "unpair" ? "unpair" : "pair", exId:ex.id, otherId:other.id, dow:opDow, scope, currentWeek, week:targetWeek}, library)
          : {invalid:"a superset needs two exercises"};
      } else if (op.op === "move_to_day") {
        // {op:"move_to_day", exercise, to, from}: a planned lift moves to another weekday with its sets, reps and weights,
        // through the same planner as "move curls to Friday". "from" picks the source day when the lift is on several.
        const dayIndex = v => typeof v === "string" ? DAYS.indexOf(normalize(v).replace(/s$/, "")) : -1;
        const ex = find(op.exercise), to = dayIndex(op.to), from = op.from == null ? null : dayIndex(op.from);
        r = scope === "today" || scope === "tomorrow" ? {invalid:"moving a lift to another weekday covers a week or more, not one workout"}
          : !ex ? {invalid:`couldn’t match ${String(op.exercise).slice(0, 40)}`}
          : to < 0 ? {invalid:"name the weekday it should move to"}
          : from === -1 ? {invalid:"name the weekday it should move from"}
          : planExerciseMove(next, {exId:ex.id, from, to, scope, currentWeek, week:targetWeek}, library);
      } else if (op.op === "emphasis") {
        // {op:"emphasis", group, keep_length}: one more set on each exercise for that muscle group for the rest of the
        // program, as "more shoulder work"; keep_length takes a set from another accessory those days.
        const group = String(op.group || "").toLowerCase();
        r = !EMPHASIS_GROUPS[group] ? {invalid:`name a muscle group: ${Object.keys(EMPHASIS_GROUPS).join(", ")}`}
          : scope !== "program" ? {invalid:"more work for a muscle group covers the rest of the program"}
          : planEmphasis(next, {group, keepLength:op.keep_length === true || op.keepLength === true, currentWeek, units}, library);
      } else if (op.op === "bulk_load") {
        // {op:"bulk_load", delta, unit, percent, kind}: every planned weight in the scope moves by the same amount, through
        // the same planner as "increase all my weights by 5 lb". kind "main" or "acc" narrows it.
        const delta = Number(op.delta), percent = op.percent === true;
        const unit = percent ? null : /^kg$/i.test(String(op.unit || "")) ? "kg" : /^lbs?$/i.test(String(op.unit || "")) ? "lb" : units;
        const kind = op.kind === "main" || op.kind === "acc" ? op.kind : null;
        r = !Number.isFinite(delta) || !delta || Math.abs(delta) > (percent ? 25 : 100) ? {invalid:percent ? "a weight change by percent goes up to 25%" : "a weight change goes up to 100 at once"}
          : scope === "today" || scope === "tomorrow" ? {invalid:"a change to every planned weight covers whole weeks, not one workout"}
          : planBulkLoad(next, {delta, unit, percent, kind, scope, currentWeek, week:targetWeek}, library);
      } else if (op.op === "intensity") {
        // {op:"intensity", direction:"harder"|"easier"}: one working set more or fewer on every lift, as "make my workouts harder".
        r = op.direction !== "harder" && op.direction !== "easier" ? {invalid:"say harder or easier"}
          : scope === "today" || scope === "tomorrow" ? {invalid:"harder or easier training covers whole weeks, not one workout"}
          : planIntensity(next, {direction:op.direction, scope, currentWeek, week:targetWeek, units}, library);
      } else if (op.op.startsWith("bulk_")) {
        r = applyBulkOp(next, { ...op, scope: op.scope || scope }, { currentWeek, week: targetWeek, dow, validateMovement }, library);
        if (r.affectedCount) affectedCount += r.affectedCount;
      } else if (op.op === "days") {
        r = planDays(next, {days:Number(op.days), currentWeek}, library);
      } else {
        r = planShorten(next, {minutes:Number(op.minutes), scope, currentWeek, week:targetWeek, dow}, library);
      }
      if (r.invalid) { rejected.push(r.invalid.replace(/\.$/, "")); if (op.op === "replace" || op.op === "add" || op.op === "remove" || op.op === "set") atomicAbort = true; continue; }
      next = r.next; rows.push(...(r.rows || []));
    }
    // A bundled addition to one exact workout is not reviewable in parts.
    const incomplete = exactCalendarDay && ops.some(op=>op?.op==="add") && rejected.length>0;
    const changed = !incomplete && JSON.stringify(next.blocks) !== JSON.stringify(program.blocks);
    if(incomplete)rows=[];
    // Invalid operations are reported, but valid operations remain reviewable.
    // Confirmation saves only the independently validated next tree.
    return {next:changed ? next : null, rows:rows.slice(0, 12), rejected, scope, week:targetWeek, affectedCount,
      title:String(proposal?.title || "Coach’s plan change").replace(/[\p{Cc}<>]/gu, "").slice(0, 90),
      reason:String(proposal?.reason || "").replace(/[\p{Cc}<>]/gu, "").slice(0, 300)};
  }

  function applyLargeScaleOperations(program, proposal, opts, library) {
    return applyOperations(program, proposal, { ...opts, allowLargeScale: true }, library);
  }

  // A rest for the whole plan: "make all my rest periods 90 seconds", "set the rest on my compound lifts to 3 minutes",
  // "give every accessory 60 seconds of rest", "increase rest by 30 seconds on all my lifts", "take 15 seconds off my rests".
  // A bare "set my rest to 2 minutes" doesn't say the whole plan, so it needs all, every, a kind of lift, plural rests or
  // "from now on". Cardio and the zero rest inside a superset are left as they are.
  function bulkRestRequest(n) {
    const t = String(n || "").replace(/^(?:(?:can|could|would) you |please |i want to |i'd like to |i would like to |let's |lets )+/, "").replace(/ please$/, "");
    if (!/\brests?\b/.test(t) || /\b(?:default|timer|today|tonight|tomorrow|yesterday|this workout|right now|last|warm ?ups?|cardio|intervals? training)\b/.test(t)) return null;
    const each = String.raw`(?:(?:all|every|each)(?: of)? )?(?:my |the |your )?`;
    const kinds = String.raw`(?:sets|exercises?|lifts?|movements?|workouts?|sessions?|everything|(?:compound|main|big|heavy) (?:lifts?|exercises?|movements?)|compounds|accessor(?:y|ies)(?: (?:lifts?|exercises?|movements?|work))?|isolation(?: (?:lifts?|exercises?|movements?|work))?)`;
    const among = String.raw`(?: (?:between|for|on|in|across|of|after) ${each}${kinds})?`;
    const amount = String.raw`(?:\d{1,3}(?:\.5)?|a|an|one|two|three|four|five)(?: |-)?(?:seconds?|secs?|s|minutes?|mins?|m)`;
    const rests = String.raw`(?:my |the |your )?rests?(?: (?:periods?|times?|intervals?|breaks?))?`;
    const wide = String.raw`(?: (?:everywhere|across the board|in (?:my|the) (?:plan|program)|in (?:all|every|each) (?:of )?(?:my )?workouts?|from now on|going forward|every week|in every workout|next week|this week|this phase|this block|for the rest of (?:this|the) (?:phase|block)))?`;
    const shapes = [
      [0, String.raw`^(?:change|make|set|put|switch|keep) ${each}${rests}${among} (?:to |at )?${amount}${among}${wide}$`],
      [0, String.raw`^(?:give|use) ${each}${kinds} (?:a |an )?${amount}(?: of)? rests?(?: (?:period|time|interval|break))?(?: between sets)?${wide}$`],
      [0, String.raw`^rest ${amount} between (?:all )?(?:my |the )?sets (?:on|for|in) ${each}${kinds}${wide}$`],
      [1, String.raw`^(?:increase|raise|lengthen|extend|bump up|bump) ${each}${rests}${among} by ${amount}${among}${wide}$`],
      [-1, String.raw`^(?:decrease|reduce|cut|shorten|lower|drop|trim) ${each}${rests}${among} by ${amount}${among}${wide}$`],
      [1, String.raw`^add ${amount}(?: (?:of|more|extra) rest| (?:of )?extra rest| rest)? (?:to|onto|on) ${each}(?:${rests}${among}|${kinds})${wide}$`],
      [-1, String.raw`^(?:take|knock|shave|cut|remove|subtract)(?: off)? ${amount}(?: (?:of|less) rest| rest)?(?: off)? (?:from|off|of|on) ${each}(?:${rests}${among}|${kinds})${wide}$`],
    ];
    const shape = shapes.find(([, re]) => new RegExp(re).test(t));
    if (!shape) return null;
    const sign = shape[0];
    const kind = /\b(?:(?:compound|main|big|heavy) (?:lifts?|exercises?|movements?)|compounds)\b/.test(t) ? "main" : /\b(?:accessor(?:y|ies)|isolation)\b/.test(t) ? "acc" : null;
    // The whole plan: all, every, each, everything, a kind of lift, plural rests, or a standing word.
    const wideSaid = /\b(?:all|every|each|everything|everywhere|across the board|in (?:my|the) (?:plan|program)|from now on|going forward)\b/.test(t)
      || /\brests\b|\brest (?:periods|times|intervals|breaks)\b/.test(t) || kind || /\b(?:exercises?|lifts?|movements?|workouts?|sessions?)\b/.test(t);
    if (!wideSaid) return null;
    const a = /(\d{1,3}(?:\.5)?|an?|one|two|three|four|five)(?: |-)?(seconds?|secs?|s|minutes?|mins?|m)\b/.exec(t);
    if (!a) return null;
    const value = /^an?$/.test(a[1]) ? 1 : num(a[1]);
    const seconds = Math.round(/^m/.test(a[2]) ? value * 60 : value);
    if (!Number.isFinite(seconds) || (sign ? seconds < 5 || seconds > 300 : seconds < 10 || seconds > 600)) return null;
    const kindLabel = kind === "main" ? "your main lifts" : kind === "acc" ? "your accessories" : "every exercise";
    const amountLabel = seconds % 60 === 0 || (seconds > 60 && seconds % 30 === 0) ? `${seconds / 60} min` : `${seconds} s`;
    const label = sign ? `${amountLabel} ${sign > 0 ? "more" : "less"} rest on ${kindLabel}` : `Rest ${amountLabel} on ${kindLabel}`;
    return sign ? { op: "bulk_rest", kind, deltaSeconds: sign * seconds, label } : { op: "bulk_rest", kind, rest: seconds, label };
  }

  function parseBulkProgramRequest(text, program, opts = {}, library = []) {
    if (!program || typeof text !== "string" || !text.trim()) return null;
    const raw = text.normalize("NFKC").trim();
    const parts = raw.split(/(?:\s*[,;]\s*|\s+\band\b\s+)/i).map(s => s.trim()).filter(Boolean);
    const ops = [], excludeNames = [], excludeDays = [];
    const equipCodeForWord = w => /\bdumbbell/i.test(w) ? "db" : /\bbarbell/i.test(w) ? "bb" : /\bmachine/i.test(w) ? "mc" : /\bcable/i.test(w) ? "cb" : /\bkettlebell/i.test(w) ? "kb" : /\bbodyweight/i.test(w) ? "bw" : null;

    for (const seg of parts) {
      const n = normalize(seg);
      const mKeep = /\b(?:keep|don't change|do not change|leave)\s+(?:my\s+|the\s+|original\s+)?(.+?)(?:\s+as\s+is|\s+alone|\s+unchanged)?$/i.exec(n);
      if (mKeep) {
        const target = mKeep[1].trim();
        if (/\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|upper|lower|chest|leg|push|pull)\b/i.test(target) && /\bworkout|day|saturday|sunday|monday|tuesday|wednesday|thursday|friday\b/i.test(n)) {
          excludeDays.push(target.replace(/\s+workout$|\s+day$/i, ""));
        } else if (target.length >= 3) {
          excludeNames.push(target);
        }
        continue;
      }
      // 1. Replace all <equip> exercises with <equip>
      // "Replace all my barbell lifts with dumbbells", "swap every barbell exercise for dumbbell versions",
      // "switch my machine exercises to cables": a kind of equipment, then the kind to use instead.
      const mRepEq = /\b(?:replace|swap(?: out)?|switch(?: out)?|convert|change|turn)\s+(?:(?:all|every|each)\s+(?:of\s+)?)?(?:my\s+|the\s+)?(barbell|dumbbell|machine|cable|kettlebell)s?\s+(?:exercises?|lifts?|movements?|moves|work|stuff)\s+(?:to|with|for|into)\s+(?:an?\s+)?(barbell|dumbbell|machine|cable|kettlebell|bodyweight)s?(?:\s+(?:alternatives?|versions?|ones|options|variations?|equivalents?|exercises?|lifts?|movements?))?\b/i.exec(n);
      if (mRepEq) {
        const fromEquip = equipCodeForWord(mRepEq[1]), toEquip = equipCodeForWord(mRepEq[2]);
        if (fromEquip && toEquip && fromEquip !== toEquip) { ops.push({ op: "bulk_replace", fromEquip, toEquip, label: `Swap ${mRepEq[1].toLowerCase()} lifts for ${mRepEq[2].toLowerCase()} versions` }); continue; }
      }
      // "Remove all cardio from my plan", "take every plank out of my workouts", "get rid of all the planks".
      const mRmKind = /^(?:please\s+)?(?:remove|delete|drop|cut|take out|get rid of|take)\s+(?:(all|every|each)\s+(?:of\s+)?)?(?:the\s+|my\s+)?(cardio|planks?)(?:\s+(?:work|sessions?|exercises?|blocks?))?(?:\s+out)?(?:\s+(?:from|of|in|out of)\s+((?:my\s+|the\s+|all\s+(?:of\s+)?my\s+|every\s+|each\s+)?(?:plan|program|workouts?|sessions?|training(?:\s+days?)?)))?$/i.exec(n);
      if (mRmKind && (mRmKind[1] || mRmKind[3])) {
        const cardio = /^cardio/i.test(mRmKind[2]);
        ops.push({ op: "bulk_remove", match: cardio ? "cardio" : "plank", label: cardio ? "Remove cardio from your workouts" : "Remove every plank from your workouts" });
        continue;
      }
      // 2. Remove every outdoor / high-impact / joint-aggravating exercise
      if (/\bremove\b.*\b(?:outdoor|outside)\b/i.test(n)) { ops.push({ op: "bulk_remove", match: "outdoor" }); continue; }
      if (/\bremove\b.*\bhigh[- ]impact\b/i.test(n)) { ops.push({ op: "bulk_remove", match: "high_impact" }); continue; }
      const mJoint = /\bremove\b.*\b(?:aggravat|hurt|bother|bad)\w*\s+(?:my\s+)?(shoulder|knee|back)s?\b/i.exec(n);
      if (mJoint) { ops.push({ op: "bulk_remove", match: mJoint[1].toLowerCase() }); continue; }
      // 3. Change every exercise to N sets
      const mSets = /\b(?:change|make|set)\s+(?:every|all)\s+(?:strength\s+)?exercises?\s+(?:to|at)\s+(\d+|one|two|three|four|five|six)\s+sets?\b/i.exec(n);
      if (mSets) {
        const sets = num(mSets[1]);
        if (sets >= 1 && sets <= 10) { ops.push({ op: "bulk_prescribe", match: "all", sets }); continue; }
      }
      // 4. Change every timed plank to N seconds
      const mPlank = /\b(?:change|make|set)\s+(?:every|all)\s+(?:timed\s+)?planks?\s+(?:to|at)\s+(\d+)\s*(?:s|sec|seconds?)\b/i.exec(n);
      if (mPlank) { ops.push({ op: "bulk_prescribe", match: "plank", reps: `${Number(mPlank[1])} s` }); continue; }
      // 5. "Make all my rest periods 90 seconds", "add 30 seconds of rest to every exercise", "set rest on my compound lifts to 3 minutes".
      const restOp = bulkRestRequest(n);
      if (restOp) { ops.push(restOp); continue; }
      // Increase/decrease rest periods for all compound lifts
      if (/\b(?:increase|more|longer)\b.*\brest\b.*\b(?:compound|main)\b/i.test(n)) { ops.push({ op: "bulk_rest", kind: "main", deltaSeconds: 30 }); continue; }
      if (/\b(?:decrease|shorter|less)\b.*\brest\b.*\b(?:compound|main)\b/i.test(n)) { ops.push({ op: "bulk_rest", kind: "main", deltaSeconds: -30 }); continue; }
      // 6. Reduce/increase overall training volume by X%
      const mVol = /\b(reduce|decrease|cut|increase|raise)\b.*\bvolume\b.*\bby\s+(\d+)\s*%/i.exec(n);
      if (mVol) {
        const pct = /increase|raise/i.test(mVol[1]) ? Number(mVol[2]) : -Number(mVol[2]);
        ops.push({ op: "bulk_volume", percent: pct }); continue;
      }
      // 7. Add N minutes of cardio (twice a week / every workout)
      const mCardio = /\badd\s+(\d+)\s+min(?:ute)?s?\s+(?:of\s+)?cardio(?:\s+(?:to\s+)?(every\s+workout|all\s+workouts|once|twice|2\s*x|two\s+times|three\s+times|3\s*x))?/i.exec(n);
      if (mCardio) {
        // "After every workout" and "to the end of each session" mean all of them, as "to every workout" does.
        const freq = /every|all/i.test(mCardio[2] || "") || /\b(?:every|each|all)\s+(?:of\s+)?(?:my\s+|the\s+)?(?:workouts?|sessions?|training days?)\b/i.test(n) ? "all" : /three|3/i.test(mCardio[2] || "") ? 3 : /once/i.test(mCardio[2] || "") ? 1 : 2;
        ops.push({ op: "bulk_add_cardio", minutes: Number(mCardio[1]), frequency: freq, label: `Add ${Number(mCardio[1])} min of cardio to ${freq === "all" ? "every workout" : freq === 1 ? "one workout a week" : `${freq} workouts a week`}` }); continue;
      }
      // 8. Reduce the number of exercises in every workout
      const mTrim = /\b(?:reduce|limit|cap)\b.*\b(?:exercises?|movements?)\b.*?(?:to\s+(\d+)|every workout)/i.exec(n);
      if (mTrim) { ops.push({ op: "bulk_trim", maxExercises: Number(mTrim[1]) || 4 }); continue; }
      // 9. Program days / workout duration inside multi-instruction requests
      const mDays = /\b(?:change|convert|make)\b.*?\b(\d+|two|three|four|five|six)\s+days?(?:\s+(?:a|per)\s+week)?\b/i.exec(n);
      if (mDays && parts.length > 1) { const d = num(mDays[1]); if (d >= 1 && d <= 7) { ops.push({ op: "days", days: d }); continue; } }
      const mMin = /\b(?:under|to|max)\s+(?:an\s+hour|(\d+)\s+min(?:ute)?s?)\b/i.exec(n);
      if (mMin && parts.length > 1) { const mins = /an hour/i.test(mMin[0]) ? 60 : Number(mMin[1]); if (mins >= 15 && mins <= 120) { ops.push({ op: "minutes", minutes: mins }); continue; } }
    }
    if (!ops.length) return null;
    for (const o of ops) {
      if (excludeNames.length) o.excludeNames = excludeNames;
      if (excludeDays.length) o.excludeDays = excludeDays;
    }
    const scope = scopeOf(normalize(raw)) === "week" ? "week" : scopeOf(normalize(raw)) === "phase" ? "phase" : "program";
    const title = ops.length === 1 && ops[0].label ? ops[0].label : "Large-scale program update";
    // "Next week" is the week after this one, never this week again; past the plan's last week nothing changes here.
    let week;
    if (scope === "week" && /\bnext week\b/.test(normalize(raw)) && Number.isInteger(opts.currentWeek)) {
      week = opts.currentWeek + 1;
      if (week > (program.weeksTotal || 52)) return null;
    }
    return applyLargeScaleOperations(program, { scope, title, reason: raw.slice(0, 260), operations: ops, ...(week ? { week } : {}) }, opts, library);
  }

  function parseSkipWorkingSet(words){
    if(typeof words!=="string")return null;
    const source=words.normalize("NFKC").replace(/^\s*(?:(?:hey|ok|okay)\s+)?coach[,:]\s*/i,"");
    const t=normalize(source).replace(/^(?:(?:hey |ok |okay )?coach\s*:? )?(?:please )?/,"");
    if(!/^skip\b/.test(t)||!/\bsets?\b/.test(t))return null;
    // Existing explicit bulk reduction without a named exercise keeps its
    // separate path. This lane never trims a different lift's final row.
    if(/^skip (?:the |my )?(?:last|final|remaining) (?:[2-9]|two|three) sets(?: today)?$/.test(t))return null;
    const unsupported={scope:"unsupported"};
    if(source.length>160||/[?;,\r\n]/.test(source)||/\b(?:yesterday|tomorrow|future|going forward|moving forward|from now on|next (?:workout|session|week)|last (?:workout|session|week)|saved (?:plan|program)|all workouts)\b/.test(t))
      return unsupported;
    const body=t.slice(5).replace(/ (?:(?:for |in )?this workout|today)(?: only)?$/,"");
    if(/^(?:(?:my|the) )?next (?:working )?set(?: only)?$/.test(body))
      return {scope:"current",mode:"next",ordinal:null,exercise:null};
    const m=/^(?:(?:my|the) )?(?:set ([1-9]\d?|one|two|three|four|five|six|seven|eight|nine|ten)|(first|second|third|fourth|fifth|sixth|last|final) (?:working )?set) (?:of|for|on) (?:(?:my|the) )?([\p{L}][\p{L}\p{M}\p{N} '’()&–—-]*?)(?: only)?$/u.exec(body);
    if(!m||m[3].length>90||/\b(?:and then|also|or|at once|rest timer)\b/.test(m[3]))return unsupported;
    const ordinal=m[1]?num(m[1]):ORD[m[2]];
    if(!Number.isInteger(ordinal)||! (ordinal===-1||ordinal>=1&&ordinal<=48))return unsupported;
    return {scope:"current",mode:ordinal===-1?"final":"ordinal",ordinal:ordinal===-1?null:ordinal,exercise:m[3]};
  }

  // Neutralize explicit one-row intent before any all-open-row writer.
  function singleSetTargetEdit(text){
    if(typeof text!=="string"||text.length>240||/[\r\n]/.test(text))return null;
    const t=normalize(text), scope=scopeOf(t);
    const match=/^(?:(?:hey |ok |okay )?coach[:, ]+)?(?:please )?(?:(?:can|could|would) you )?(?:change|make|set|drop|lower|raise|put) (?:only )?(?:my |the )?(?:only )?(next|last|final) (?:[^;]{1,85}? )?set(?: of [^;]{1,85}?)? (?:to|at|down to|up to) +\S/.exec(t)||
      /^(?:(?:hey |ok |okay )?coach[:, ]+)?(?:please )?(?:set|change|lower|raise) (?:the |my )?(?:weight|load|reps) (?:on|for|of) (?:only )?(?:my |the )?(next|last|final) (?:working |open )?set(?: of [^;]{1,85}?)? to +\S/.exec(t);
    return match&&(match[1]==="next"||!scope||scope==="current")?match[1]:null;
  }

  // During a workout: "change my remaining bench sets to 185", "add a set", "drop the last set".
  function parseRemaining(text) {
    if(parseSkipWorkingSet(text)||singleSetTargetEdit(text))return null;
    const t = normalize(text);
    let m = /\b(?:change|make|set|drop|lower|raise|put) (?:my |the )?(?:remaining|rest of (?:my|the)) (?:(.+?) )?sets? (?:to|at|down to|up to) (\d+(?:\.\d+)?) ?(lb|kg)?(?: (?:for|x) (\d+|[a-z]+)(?: reps?)?)?\b/.exec(t);
    if (m) return {exercise:m[1] || null, weight:Number(m[2]), unit:m[3] || null, reps:m[4] ? num(m[4]) : null};
    m = /\b(?:change|make|set) (?:my |the )?(?:remaining|rest of (?:my|the)) (?:(.+?) )?sets? (?:to )?(\d+|[a-z]+) reps?\b/.exec(t);
    if (m) return {exercise:m[1] || null, reps:num(m[2])};
    if (/\b(?:add|one more|another) (?:a |one |an extra |another )?set\b/.test(t)) return {exercise:/\bset (?:of|on|to|for) (?:the |my )?([a-z][a-z -]+)$/.exec(t)?.[1] || null, addSets:1};
    if (/\b(?:drop|remove|skip|cut) (?:the |my )?(?:last|final|remaining) (?:(\d|one|two|three) )?sets?\b|\bone (?:less|fewer) set\b/.test(t)) {
      const k = /\b(?:last|final|remaining) (\d|one|two|three) sets?\b/.exec(t);
      return {exercise:null, removeSets:k ? num(k[1]) : 1};
    }
    return null;
  }

  // -------- what the person said about the work --------
  const EASY = /\b(?:easy|too light|could have done (?:\d+|[a-z]+) more|had more in the tank|felt light)\b/;
  const HARD = /\b(?:too hard|very hard|last (?:two|2|few) reps? (?:were|was) (?:hard|difficult|tough)|grinder|failed|couldn't finish|exhausted|stopped (?:\d+|[a-z]+) minutes? early)\b/;
  const CONCERN = /\b(?:pain(?:ful)?|hurt(?:s|ing)?|sharp (?:pain|twinge)|chest (?:pain|tight(?:ness)?|pressure)|dizz(?:y|iness)|light[- ]?headed|faint(?:ed)?|numb(?:ness)?|tingl\w*|swollen|swelling|popped|injur\w*|tweak(?:ed)?)\b/;
  const REVIEW_DAY = 864e5;
  const workSetForReview = z => z && (z.t === "n" || z.t === "a");
  const concernNote = text => CONCERN.test(text.replace(/\b(?:no|without) (?:pain|dizziness|numbness|swelling|injury)\b/g, ""));
  // Only classify replies inside an automatic post-effort listening window. This is a
  // transcript filter, not speaker recognition. An explicit tap/type may capture free-form notes.
  function automaticCardioEarlyReply(text) {
    if(typeof text!=="string"||!text.length||text.length>80)return false;
    // Unlike the generic normalizer, don't remove punctuation that might
    // hide a clause boundary or make a question look like a report.
    const raw=text.normalize("NFKC").trim().toLowerCase();
    const match=/^i stopped (\d{1,2}|[a-z]+(?:[ -][a-z]+)?) minutes? early[.!]?$/.exec(raw);
    if(!match)return false;
    const [first,second]=match[1].split(/[ -]/);
    const tens=cardioTens[first],ones=NUM[second];
    const minutes=second?(tens&&ones>=1&&ones<=9?tens+ones:NaN):tens??num(first);
    return Number.isInteger(minutes)&&minutes>=1&&minutes<=60;
  }
  function explicitEffortOwner(text) {
    if(typeof text!=="string")return null;
    const anchor=/^(this|that|the|my last) (set|exercise|rep|interval)\b/.exec(normalize(text));
    return anchor?{form:anchor[1],subject:anchor[2]==="rep"?"set":anchor[2]}:null;
  }
  function automaticEffortReply(text,scope) {
    if (typeof text !== "string" || !text.length || text.length > 180) return false;
    const raw = text.normalize("NFKC").trim();
    if (/[.;!?]\s*[^.;!?\s]|["“”]/.test(raw)) return false;
    if(scope==="cardio-exercise"&&automaticCardioEarlyReply(text))return true;
    const t = normalize(raw);
    // An explicit subject is not interchangeable with the other feedback
    // prompt. Unanchored legacy replies retain the same allowlist.
    const owner=explicitEffortOwner(t);
    if(owner&&(scope||owner.form==="this")&&owner.subject!==(scope==="cardio-exercise"?"exercise":scope))return false;
    if (singleAutomaticEffort(t)) return true;
    // Everyday answers ("felt great", "heavy", "two more in the tank") — the same list Guided Coach saves from.
    const guided = typeof module === "object" && module.exports ? (()=>{try{return require("./guided-coach");}catch(_){return null;}})() : root.RWGuided;
    if (!owner && guided?.everydayEffort?.(raw)) return true;
    // Permit exactly one contrast between two known pieces of feedback. The second
    // clause has its own allowlist: no requests, unrelated context, or side intents.
    // Only a completed lifting exercise can carry this extra one-clause
    // quality note. Do not make the automatic mic a free-form notes input.
    if(scope==="exercise"){
      const quality=/^(.+?) (?:but|and) (.+)$/.exec(t);
      if(quality&&(EXACT_EFFORT.test(quality[1])&&!/^(?:no )?pain$/.test(quality[1])||
         FELT_EFFORT.test(quality[1])||REP_EFFORT.test(quality[1]))&&TECHNIQUE_EFFORT.test(quality[2]))return true;
    }
    const contrast = /^(.+?) but (.+)$/.exec(t);
    return Boolean(contrast && singleAutomaticEffort(contrast[1]) &&
      (BODY_EFFORT.test(contrast[2]) || WEIGHT_EFFORT.test(contrast[2]) || COMPLETED_REPS.test(contrast[2])));
  }

  function singleAutomaticEffort(text) {
    return EXACT_EFFORT.test(text) || FELT_EFFORT.test(text) || REP_EFFORT.test(text) ||
      STOPPED_EFFORT.test(text) || BODY_EFFORT.test(text);
  }

  const EXACT_EFFORT = /^(?:too (?:easy|hard|heavy|light)|(?:very |pretty |really )?(?:easy|hard)|just right|about right|right on target|good|fine|okay|ok|pain|no pain)$/;
  const FELT_EFFORT = /^(?:it|this (?:set|exercise)|(?:that|the) exercise|(?:that|the|my last) (?:set|rep|interval)|that) (?:felt|was) (?:too (?:easy|hard|heavy|light)|(?:very |pretty |really )?(?:easy|hard|good|heavy|light)|fine|okay|ok|just right|about right)$/;
  const REP_EFFORT = /^(?:(?:it|that (?:set|rep)|that) (?:felt|was) )?(?:too (?:easy|hard|heavy|light)|(?:very |pretty |really )?hard) (?:after|on|by) (?:the |my )?(?:(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|last|final|\d{1,2}(?:st|nd|rd|th)?) reps?|(?:rep|set|interval) (?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten))$/;
  const STOPPED_EFFORT = /^i stopped(?: (?:that|the|my) (?:set|rep|interval))?(?: early)? because (?:my grip slipped|(?:it|that set) (?:felt|was) too (?:hard|heavy))$/;
  const BODY_EFFORT = /^(?:my (?:left |right )?(?:knees?|shoulders?|wrists?|elbows?|ankles?|hips?|(?:lower |upper )?back|neck|feet|foot|hamstrings?|calves|calf|quads?|chest) (?:really )?(?:hurts?|hurt a little|started hurting|felt (?:sore|painful)|(?:is|are) (?:(?:a little|very) )?sore)(?: (?:on|during|after) (?:that|the last|my last) (?:rep|set|interval))?)$/;

  const TECHNIQUE_EFFORT = /^(?:my|the) (?:form|technique) (?:stayed|felt|was) (?:steady|controlled|sloppy|shaky)$/;
  const WEIGHT_EFFORT = /^(?:the|that) (?:weight|load) (?:was|felt) too (?:heavy|light)$/;
  const COMPLETED_REPS = /^i (?:got|finished|completed) all (?:of )?(?:my|the) reps$/;

  const hasWorkoutFeedbackWarning = feedback => feedback?.effort === "pain" ||
    [feedback?.note,feedback?.text].some(value=>typeof value==="string"&&concernNote(normalize(value.slice(0,400))));
  const positiveNote = text => EASY.test(text) &&
    !/\b(?:not|wasn't|weren't) (?:(?:very|really|that|particularly) )?(?:easy|too light)\b/.test(text);
  const equipmentKey = s => Array.isArray(s.equipmentToday?.available)
    ? [...new Set(s.equipmentToday.available.filter(x => typeof x === "string"))].sort()
    : null;
  function feedbackSignals(sessions, exId, limit = 4, options = {}) {
    const now = Number.isFinite(options.now) ? options.now : Date.now();
    const scoped = options.programId !== undefined;
    const recent = (Array.isArray(sessions) ? sessions : []).filter(s => s && !s.completionOnly && Number.isFinite(s.start) &&
      s.start <= now && s.start >= now - 28 * REVIEW_DAY)
      .sort((a, b) => b.start - a.start || String(a.id || "").localeCompare(String(b.id || "")))
      .map(s => ({s, matches:(Array.isArray(s.exercises) ? s.exercises : []).filter(e => e?.exId === exId)}))
      .filter(x => x.matches.length);
    const out = {sessions:0, easy:0, hard:0, concern:false, comments:[], allRepsHit:true, rpe:[], anchor:null, ready:false, incompatible:false, lowReserve:false};
    const cap = Number.isInteger(limit) ? Math.max(1, Math.min(8, limit)) : 4;
    // A reported symptom in this exercise still blocks a heavier proposal even
    // if it occurred during warm-up or in another program. It isn't work evidence.
    out.concern = recent.some(({matches}) => matches.some(e => {
      const sets = Array.isArray(e.sets) ? e.sets.filter(Boolean) : [];
      return e.skipped === "pain" || [e.feedback, ...sets.map(z => z.feedback)].some(hasWorkoutFeedbackWarning) ||
        sets.some(z => z.done && typeof z.note === "string" && concernNote(normalize(z.note)));
    }));
    const relevant = recent.filter(({s}) => !scoped || (s.programId ?? null) === (options.programId ?? null)).slice(0, cap);
    const rows = [], easyDays = new Set(), hardDays = new Set();
    const idCounts = new Map();
    for (const {s} of recent) idCounts.set(s.id, (idCounts.get(s.id) || 0) + 1);
    const decimal = value => typeof value === "number" ? Number.isFinite(value) : typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value.trim()) && Number.isFinite(Number(value));
    for (const {s, matches} of relevant) {
      const e = matches[0], sets = Array.isArray(e.sets) ? e.sets.filter(Boolean) : [];
      const work = sets.filter(workSetForReview), done = work.filter(z => z.done === true);
      const allRated = [e.feedback, ...done.map(z => z.feedback)].filter(Boolean);
      const notes = values => values.filter(v => typeof v === "string" && v.trim()).map(normalize);
      const exerciseNotes = notes([e.feedback?.note, e.feedback?.text]);
      const setNotes = done.map(z => notes([z.feedback?.note, z.feedback?.text, z.note]));
      const texts = [...exerciseNotes, ...setNotes.flat()];
      out.comments.push(...texts.slice(0, 2));
      const rpes = done.filter(z => decimal(z.rpe)).map(z => Number(z.rpe)).filter(v => v >= 1 && v <= 10);
      out.rpe.push(...rpes);
      const hard = !!done.length && (allRated.some(f => f.stoppedEarly || ["hard","pain"].includes(f.effort)) ||
        texts.some(x => HARD.test(x)) || rpes.some(v => v >= 9));
      const day = localDay(s.start);
      if (hard) hardDays.add(day);
      // One easy set does not speak for an otherwise unrated exercise.
      const easySets = done.filter((z, i) => z.feedback?.effort === "easy" || setNotes[i].some(positiveNote)).length;
      const easy = !!done.length && !hard && (e.feedback?.effort === "easy" || exerciseNotes.some(positiveNote) ||
        easySets >= Math.ceil(done.length / 2));
      const range = repRange(e.target?.reps);
      const floor = Number(range?.[1]), ceiling = Number(range?.[2] || range?.[1]);
      const required = Number(e.target?.sets);
      const repsHit = range && floor > 0 && ceiling >= floor && ceiling <= 30 && !!done.length &&
        done.every(z => decimal(z.r) && Number.isSafeInteger(Number(z.r)) && Number(z.r) >= ceiling);
      if (done.length && !repsHit) out.allRepsHit = false;
      const weight = Number(done[0]?.w), unit = done[0]?.u;
      const basis = e.loadBasis ?? "";
      const complete = typeof s.id === "string" && !!s.id.trim() && idCounts.get(s.id) === 1 && matches.length === 1 && !e.skipped && e.kind === "strength" && !e.assisted && !e.timed &&
        !(s.readiness?.applied && s.readiness.level !== "keep") && (!e.feedback?.stoppedEarly && !done.some(z => z.feedback?.stoppedEarly)) &&
        work.length === done.length && Number.isInteger(required) && required >= 2 && required <= 10 && done.length >= required &&
        !done.some(z => z.side) && ["lb","kg"].includes(unit) && ["","each","total"].includes(basis) &&
        Number.isFinite(weight) && weight > 0 && weight <= 2000 &&
        done.every(z => z.u === unit && decimal(z.w) && Number(z.w) === weight) &&
        done.every(z => z.rpe == null || z.rpe === "" || decimal(z.rpe) && Number(z.rpe) >= 1 && Number(z.rpe) <= 7.5);
      if (done.length) out.sessions++;
      if (easy && complete && repsHit) easyDays.add(day);
      // Named gym selection is persisted in equipmentToday. Also accept the
      // top-level ID on older/imported records; the actual selected gym wins.
      const gymProfileId = [s.equipmentToday?.gym?.id, s.gymProfileId].find(id => typeof id === "string" && id.trim()) ?? null;
      // An exact low reserve on completed working sets contradicts a
      // heavier recommendation, but does not by itself indicate pain or warrant reducing load.
      const lowReserve = done.some(z => decimal(z.rir) && Number.isInteger(Number(z.rir)) &&
        Number(z.rir) >= 0 && Number(z.rir) < 3);
      rows.push({s, easy, lowReserve, eligible:complete && !!repsHit,
        anchor:Object.freeze({weight, unit, basis, gymProfileId, repFloor:floor, repCeiling:ceiling, requiredSets:required}),
        setup:JSON.stringify([s.programId ?? null, gymProfileId, equipmentKey(s), floor, ceiling, e.target?.sets ?? null])});
    }
    out.easy = easyDays.size;
    out.hard = hardDays.size;
    const [a,b] = rows;
    if (a?.eligible) out.anchor = a.anchor;
    out.incompatible = !!b && (!a.eligible || !b.eligible || a.setup !== b.setup ||
      a.anchor.weight !== b.anchor.weight || a.anchor.unit !== b.anchor.unit || a.anchor.basis !== b.anchor.basis ||
      localDay(a.s.start) === localDay(b.s.start));
    out.lowReserve = !!b && !out.incompatible && (a.lowReserve || b.lowReserve);
    out.ready = !!b && !out.incompatible && !out.lowReserve && a.easy && b.easy && now - a.s.start <= 21 * REVIEW_DAY;
    return out;
  }
  // A proposal, never a write: two recent, comparable sessions must agree,
  // with explicit symptom/hard evidence taking priority over load increases.
  function feedbackProposal(signals, {name, load}) {
    if (signals.concern) return {safety:`You mentioned something that sounds like pain or a warning sign with ${name}. I won’t add load. If it’s sharp, worsening, or comes with dizziness, chest pain or numbness, stop and get it checked.`};
    const avgRpe = signals.rpe.length ? signals.rpe.reduce((a, b) => a + b, 0) / signals.rpe.length : null;
    if (signals.hard >= 2 || (avgRpe != null && avgRpe >= 9.5)) return {decrease:true, why:`Your recent work on ${name} had repeated signs of high effort${avgRpe ? ` (average RPE ${avgRpe.toFixed(1)})` : ""}.`};
    if (signals.hard) return {hold:`Your recent feedback for ${name} includes hard work. I won’t suggest adding load while the evidence conflicts.`};
    if (signals.lowReserve) return {hold:`A recent comparable ${name} set had fewer than three reps in reserve. I’ll keep the load unchanged.`};
    if (signals.ready && signals.anchor && Number(load) === signals.anchor.weight && (avgRpe == null || avgRpe <= 7.5)) {
      const weight = signals.anchor.weight;
      const step = feedbackStep(weight,signals.anchor.unit);
      if (weight + step <= 2000)
        return {increase:step, why:`Your two most recent comparable ${name} sessions felt easy and you hit the top of your rep target${avgRpe ? ` (average RPE ${avgRpe.toFixed(1)})` : ""}.`};
    }
    if (signals.easy === 1 && !signals.incompatible) return {wait:`One completed session felt easy. I’ll suggest more weight if the next comparable ${name} session feels the same and you hit the top of your rep target.`};
    return {hold:`Your ${name} feedback and numbers don’t point to a change yet.`};
  }

  // -------- request parsers for program edits --------
  function parseReplace(text) {
    const t = normalize(text);
    if (ADVICE.test(t)) return null;
    const m = /\b(?:replace|swap|switch|sub(?:stitute)?) (?:out )?(?:the |my |all )?(.+?) (?:with|for|to) (?:a |an |the )?(.+?)(?: (?:in|for|on|from) (?:my|the|this|all|every|today|tomorrow|next|rest).*| (?:today|tomorrow|this week|next week|permanently|from now on|for good|going forward).*)?$/.exec(t)
      || /\b(?:use|do) (?:a |an |the )?(.+?) instead of (?:the |my )?(.+?)(?: (?:in|for|on) .*| (?:today|tomorrow|this week|next week|permanently|from now on|going forward|for good|(?:every|each) week).*)?$/.exec(t);
    if (!m) {
      // Explicit alternative preferences are actionable too, but keep advice and conditional clauses out.
      const preference = /^(?:(?:hey |ok |okay )?coach[:,]? )?(?:i\x27d rather|i would rather|i\x27d prefer to|i would prefer to) (?:do|use) (?:the |my |a |an )?(.+?) (?:rather than|instead of|than) (?:the |my )?(.+?)(?: (?:today|tomorrow|this week|next week|permanently|from now on|going forward|in my program|in my plan))?$/.exec(t);
      if (!preference || /\b(?:if|unless|maybe|whether|should|could|not|never|and then)\b/.test(t) || String(text).includes("?")) return null;
      return {from:preference[2].trim(), to:preference[1].trim(), scope:scopeOf(t)};
    }
    const [from, to] = /instead of/.test(m[0]) ? [m[2], m[1]] : [m[1], m[2]];
    // "Swap lunges for goblet squats on my leg day": a plan day named by its name or what it trains, in every week.
    const named = /^.* ((?:on|in|for|from) ((?:my |the )?[a-z][a-z0-9 '-]{0,30}? (?:day|workout|session))( (?:every|each) week)?)$/.exec(t);
    const scope = scopeOf(t);
    if (named && planDayWords(named[2]) && (scope == null || scope === "program")) {
      let newName = to.trim();
      const said = named[1].trim();
      if (newName.endsWith(" " + said)) newName = newName.slice(0, -said.length - 1).trim();
      const plain = said.replace(/^(?:on|in|for|from) /, "");
      if (newName.endsWith(" on " + plain)) newName = newName.slice(0, -plain.length - 4).trim();
      return {from:from.trim(), to:newName, scope:"program", dayName:planDayWords(named[2])};
    }
    // "Use dumbbell bench instead of bench every week": the plan in every week, like "…with dumbbell bench every week".
    if (/instead of/.test(m[0]) && / (?:every|each) week$/.test(t) && !/\b(?:today|tomorrow|this|next)\b/.test(t)) return {from:from.trim(), to:to.trim(), scope:"program"};
    // "…with incline bench every week", "…with leg press on Fridays", "…every Friday": the plan in every week,
    // on that weekday when one is named; the tail isn't part of the exercise name.
    const tail = / (?:(every|each) week|(?:on |every |each )?(sun|mon|tues|wednes|thurs|fri|satur)days|(?:every|each) (sun|mon|tues|wednes|thurs|fri|satur)day)$/.exec(to.trim());
    if (tail && !/\b(?:today|tomorrow|this|next)\b/.test(t)) {
      const dow = tail[2] || tail[3];
      return {from:from.trim(), to:to.trim().slice(0, tail.index).trim(), scope:"program", ...(dow ? {dow:["sun","mon","tues","wednes","thurs","fri","satur"].indexOf(dow)} : {})};
    }
    return {from:from.trim(), to:to.trim(), scope:scopeOf(t)};
  }
  function parseEquipmentCap(text) {
    const t = normalize(text);
    const leadPattern=String.raw`\b(?:my |the |this |our )?([a-z][a-z -]*?) (?:only goes up to|only goes to|maxes out at|max(?:es)? at|tops out at|only holds|only loads|can only (?:hold|take|load|go up to)|only has|is capped at|limit is) `;
    const maxPattern=String.raw`\b(?:the )?max (?:on|for) (?:the |my )?([a-z][a-z -]*?) is `;
    const value=String.raw`(\d+(?:\.\d+)?) ?(lb|kg)?\b`;
    let m=new RegExp(leadPattern+value).exec(t)||new RegExp(maxPattern+value).exec(t);
    const leadMatch=new RegExp(leadPattern).exec(t)||new RegExp(maxPattern).exec(t);
    let spokenAmount=false;
    const invalidAmount={capScope:"invalid",invalidAmount:true};
    if(!m||!m[3]&&leadMatch&&/\b(?:lb|kg)\b/.test(t.slice(leadMatch.index+leadMatch[0].length))){
      // Keep the legacy unqualified numeric path, but never truncate a
      // mixed or malformed explicit measurement to its first numeric token.
      if(!leadMatch)return null;
      const amount=String.raw`([a-z]+(?:[ -][a-z]+){0,4}) (lb|kg)\b`;
      const remainder=t.slice(leadMatch.index+leadMatch[0].length);
      m=new RegExp(leadPattern+amount).exec(t)||new RegExp(maxPattern+amount).exec(t);
      if(!m){
        const first=/^[a-z]+/.exec(remainder)?.[0];
        const resemblesAmount=/^[-+\d]|\b(?:lb|kg)\b/.test(remainder)||
          !!first&&(Object.hasOwn(NUM,first)||Object.hasOwn(cardioTens,first)||first==="hundred"||first==="thousand");
        return resemblesAmount?invalidAmount:null;
      }
      const numericLexeme=new RegExp(String.raw`\b`+m[2].replace(/ /g,String.raw` +`)+String.raw` +(?:lb|lbs|pounds?|kg|kgs|kilos?|kilograms?)\b`,"i");
      const name=m[1].replace(/^(?:(?:hey|ok|okay) )?coach :? */,"").replace(/^(?:my|the|this|our) /,"");
      if(!numericLexeme.test(String(text).normalize("NFKC"))||
         /\b(?:and|or|then|also|my|the|this|our|yes|no)\b/.test(name))return invalidAmount;
      spokenAmount=true;
    }
    if(!m)return null;
    const cap = spokenAmount?exactSetMeasurementNumber(m[2]):Number(m[2]);
    if (!(cap > 0 && cap <= 2000)) return spokenAmount?invalidAmount:{invalid:true};
    const result={exercise:m[1].replace(/^.*\b(?:my|the|this|our) /, "").replace(/^(?:home|gym's?|hotel) /, "").trim(), cap, unit:m[3] || null, home:/\bhome\b/.test(t)};
    const activeScope=String.raw`(?:only for (?:today|(?:today's|this) workout)|(?:for )?(?:today|(?:today's|this) workout) only|just (?:for )?(?:today|(?:today's|this) workout))`;
    const activeImperative=String.raw`(?:adjust (?:this|today's) workout|use it for today)`;
    const cappedReps=String.raw`(?:slower reps|(?:the )?slower[ -]rep option)`;
    const cappedUnilateral=String.raw`(?:(?:the )?(?:single[ -]leg|one[ -]sided|unilateral) option)`;
    const capStrategy=new RegExp(String.raw`^(?:and )?use (?:(${cappedReps})|(${cappedUnilateral})) ${activeScope}(?: please)?$`);
    const scopeSignal=new RegExp(activeScope+String.raw`|\b(?:${activeImperative}|${cappedReps}|${cappedUnilateral})\b|\b(?:remember|going forward|from now on|next time|future|permanent(?:ly)?|always|tomorrow|yesterday|next workout|all workouts|every workout)\b`);
    const tail=t.slice(m.index+m[0].length).trim();
    if(/\b(?:lb|kg)\b/.test(tail))return invalidAmount;
    if(!scopeSignal.test(t))return spokenAmount?invalidAmount:result;
    // Scope must be attached to this exact measurement rather than inferred
    // from multiple settings or a future-looking aside elsewhere in the turn.
    const invalid={...result,capScope:"invalid",...(spokenAmount?{invalidAmount:true}:{})};
    const lead=t.slice(0,m.index);
    const negative=/\b(?:if|unless|maybe|hypothetically|don't|do not|not|never)\b/;
    if(typeof text!=="string"||text.length>240||/[?\u0000-\u001f\u007f-\u009f]/.test(text)||
       ADVICE.test(t)||scopeSignal.test(lead)||negative.test(t.slice(0,m.index+m[0].length)))return invalid;
    const exclusion=/^adjust (?:this|today's) workout only (?:and )?(?:don't|do not) save (?:it|this|the limit) to the gym(?: please)?$/;
    if(exclusion.test(tail))return {...result,capScope:"active"};
    if(negative.test(tail))return invalid;
    const strategy=capStrategy.exec(tail);
    if(strategy)return {...result,capScope:"active",capStrategy:strategy[1]?"reps":"unilateral",
      ...(strategy[2]&&/single[ -]leg/.test(strategy[2])?{capSide:"leg"}:{})};
    const active=new RegExp(String.raw`^(?:(?:and )?(?:adjust|use it for|apply it to) (?:my workout )?)?${activeScope}(?: please)?$`);
    if(active.test(tail)||new RegExp(String.raw`^(?:and )?${activeImperative}(?: please)?$`).test(tail))return {...result,capScope:"active"};
    const gym=/^(?:and )?remember (?:this|that|it|the limit) at ([a-z0-9][a-z0-9' -]{0,59}) for future workouts only(?: please)?$/.exec(tail);
    if(gym&&!/\b(?:and|or|then|also|either|today|tomorrow|here|there|my|this|that|future|only)\b/.test(gym[1]))
      return {...result,capScope:"gym",gymName:gym[1]};
    return invalid;
  }
  // "Increase bench by 5 lb", "add 10 lb to my squat", "go 5 lb lighter on deadlifts": a lift's weight said as a
  // change from what it is now. The lift, the signed change and any unit are read here; the app finds the weight
  // it changes from. A day, a set or a second lift is left to the other readers.
  function parseRelativeLoad(text) {
    if (typeof text !== "string") return null;
    // "Lower squats by 10% next week", "add 2 reps to bench this week": that week only, as "make squats 3x5 next week" is.
    const weekly = / (?:for |in |during )?(next|this) week(?: only)?$/.exec(normalize(text).replace(/ please$/, ""));
    if (weekly) {
      const r = relativeLoad(normalize(text).replace(/ please$/, "").slice(0, weekly.index));
      return r && !r.scope ? {...r, scope:"week", ...(weekly[1] === "next" ? {nextWeek:true} : {})} : null;
    }
    // "Add 2 sets to bench every Friday", "on Fridays", "on Friday every week": that weekday in every week of the program.
    const day = / (?:(?:on )?(?:every|each) (sun|mon|tues|wednes|thurs|fri|satur)day|on (sun|mon|tues|wednes|thurs|fri|satur)days|on (sun|mon|tues|wednes|thurs|fri|satur)day (?:every|each) week)$/.exec(normalize(text).replace(/ please$/, ""));
    // "Add 2 reps to bench on my push day": that plan day in every week; the app finds its weekday.
    const named = !day && namedDayTail(text);
    if (named) { const r = relativeLoad(named.rest); if (r && !r.scope) return {...r, scope:"program", dayName:named.dayName}; }
    if (!day) {
      // "Add a set of curls on Monday", "add 2 reps to bench in my Monday workout": that weekday, asking next one or every one,
      // as "make lunges 3x8 on Friday" does.
      const t = normalize(text).replace(/ please$/, "");
      const one = / (?:on (?:next )?|(?:to|for|in|on|during) (?:my |the )?(?:next )?)(sun|mon|tues|wednes|thurs|fri|satur)day(?:'s)?(?: workout| session| training)?$/.exec(t);
      if (!one) return relativeLoad(text);
      const request = relativeLoad(t.slice(0, one.index));
      if (!request || request.scope) return null;
      return {...request, scope:null, dow:["sun","mon","tues","wednes","thurs","fri","satur"].indexOf(one[1])};
    }
    const request = relativeLoad(normalize(text).replace(/ please$/, "").slice(0, day.index));
    if (!request || request.scope) return null;
    return {...request, scope:"program", dow:["sun","mon","tues","wednes","thurs","fri","satur"].indexOf(day[1] || day[2] || day[3])};
  }
  function relativeLoad(text) {
    const t = normalize(text).replace(/^(?:(?:hey |ok |okay )?coach\s*:? )?(?:(?:can|could|would) you )?(?:please )?/, "").replace(/ please$/, "");
    // "Do 2 more reps on curls" is a change, though questions also start with "do".
    if (!t || t.length > 120 || ADVICE.test(t) && !/^do \S+ (?:more |extra |fewer |less )(?:reps?|sets?) (?:on|for|of) /.test(t)) return null;
    let scope = null, body = t;
    const later = / (?:from now on|going forward|moving forward|for good|permanently|(?:in |for )?every (?:workout|session|time|week)|each week|(?:in |for )?all (?:my )?(?:future )?workouts)$/.exec(body);
    const next = / (?:next time|(?:for |in )?(?:my )?next (?:workout|session)(?: only)?|next time only|just next time|just for next time)$/.exec(body);
    if (later) { scope = "program"; body = body.slice(0, later.index); }
    else if (next) { scope = "occurrence"; body = body.slice(0, next.index); }
    const n = String.raw`(\d{1,3}(?:\.\d{1,2})?|${Object.keys(NUM).join("|")})`, u = String.raw`(?: ?(lb|kg|%| percent))?`;
    const lift = String.raw`(?:my |the )?([a-z][a-z' -]{1,40}?)(?: weight| load| working weight)?`;
    const forms = [
      [new RegExp(String.raw`^(increase|raise|bump(?: up)?|up) ${lift}(?: up)? by ${n}${u}$`), 2, 3, 4],
      [new RegExp(String.raw`^(decrease|lower|reduce|drop|cut)(?: down)? ${lift}(?: down)? by ${n}${u}$`), 2, 3, 4],
      [new RegExp(String.raw`^(bump|move|put|take|go) ${lift} (up|down) (?:by )?${n}${u}$`), 2, 4, 5, 3],
      [new RegExp(String.raw`^(add|put) ${n}${u} (?:on|onto|to) ${lift}$`), 4, 2, 3],
      [new RegExp(String.raw`^(take|knock|drop) ${n}${u} off(?: of)? ${lift}$`), 4, 2, 3],
      [new RegExp(String.raw`^go (up|down) ${n}${u} on ${lift}$`), 4, 2, 3, 1],
      [new RegExp(String.raw`^go ${n}${u} (heavier|lighter) on ${lift}$`), 4, 1, 2, 3],
      // "Make squats 10% lighter", "make bench 5 lb heavier".
      [new RegExp(String.raw`^(make|go) ${lift} ${n}${u} (heavier|lighter)$`), 2, 3, 4, 5],
    ];
    // Reps or sets: "add 2 reps to bench", "do two more reps on curls", "take a rep off squats", "increase bench by 2 reps",
    // "add 2 sets to bench", "remove 2 sets from curls".
    const r = String.raw`(\d{1,2}|a|an|${Object.keys(NUM).join("|")})`;
    for (const noun of ["rep", "set"]) {
      const w = String.raw`${noun}s?`;
      const countForms = [
        [new RegExp(String.raw`^(add|do) ${r} (?:more |extra )?${w} (?:to|on|for|onto|of) ${lift}$`), 3, 2],
        [new RegExp(String.raw`^do ${r} (fewer|less) ${w} (?:on|for|of) ${lift}$`), 3, 1, 2],
        [new RegExp(String.raw`^(take|drop|cut|remove|knock) ${r} ${w} (?:off(?: of)?|from) ${lift}$`), 3, 2],
        [new RegExp(String.raw`^(increase|raise|bump(?: up)?|up) ${lift}(?: ${noun}s)? by ${r} ${w}$`), 2, 3],
        [new RegExp(String.raw`^(decrease|lower|reduce|drop|cut) ${lift}(?: ${noun}s)? by ${r} ${w}$`), 2, 3],
      ];
      for (const [re, liftAt, amountAt, dirAt] of countForms) {
        const m = re.exec(body);
        if (!m) continue;
        const exercise = m[liftAt].trim();
        if (/\b(?:sets?|reps?|rest|calories|cals|kcal|protein|carbs?|fats?|fiber|water|steps|body ?weight|bodyweight|weight|goal|target|cardio|run|walk|day|days|week|weeks|workouts?|sessions?|program|plan|today|tomorrow|yesterday|and|or|then|all|every|each)\b/.test(exercise) ||
            new RegExp(String.raw`\b(?:${DAYS.join("|")})(?:'s|s)?\b`).test(exercise)) return null;
        const word = (dirAt ? m[dirAt] : m[1]).split(" ")[0];
        const down = /^(?:decrease|lower|reduce|drop|cut|take|remove|knock|fewer|less)$/.test(word);
        const amount = /^an?$/.test(m[amountAt]) ? 1 : num(m[amountAt]);
        if (!Number.isInteger(amount) || amount <= 0 || amount > (noun === "rep" ? 10 : 5)) return {exercise, scope, [noun === "rep" ? "reps" : "sets"]:true, invalid:true};
        return {exercise, [noun === "rep" ? "repDelta" : "setDelta"]:down ? -amount : amount, scope};
      }
    }
    for (const [re, liftAt, amountAt, unitAt, dirAt] of forms) {
      const m = re.exec(body);
      if (!m) continue;
      const exercise = m[liftAt].trim();
      if (/\b(?:sets?|reps?|rest|calories|cals|kcal|protein|carbs?|fats?|fiber|water|steps|body ?weight|bodyweight|weight|goal|target|cardio|run|walk|day|days|week|weeks|workouts?|sessions?|program|plan|today|tomorrow|yesterday|and|or|then|all|every|each)\b/.test(exercise) ||
          new RegExp(String.raw`\b(?:${DAYS.join("|")})(?:'s|s)?\b`).test(exercise)) return null;
      const word = (dirAt ? m[dirAt] : m[1]).split(" ")[0];
      const down = /^(?:decrease|lower|reduce|drop|cut|take|knock|down|lighter)$/.test(word);
      const amount = num(m[amountAt]);
      const unit = m[unitAt] ? m[unitAt].trim() : null;
      // "Lower squats by 10%": a share of the planned weight, rounded to a loadable step by the app.
      if (unit === "%" || unit === "percent") {
        if (!Number.isFinite(amount) || amount <= 0 || amount > 50) return {exercise, scope, invalid:true, percentLimit:true};
        return {exercise, percent:down ? -amount : amount, scope};
      }
      if (!Number.isFinite(amount) || amount <= 0 || amount > (unit === "kg" ? 45 : 100)) return {exercise, scope, invalid:true};
      return {exercise, delta:down ? -amount : amount, unit, scope};
    }
    return null;
  }
  function parseDays(text) {
    const t = normalize(text);
    if (ADVICE.test(t)) return null;
    const m = /\b(?:(\d|[a-z]+)[ -]day (?:program|plan|split|routine|schedule|workout program) (?:to|into) (?:a )?(\d|[a-z]+)[ -]days?|(?:train|work ?out|lift|go to the gym) (?:only )?(\d|[a-z]+) days? (?:a|per) week|(?:only|just) (?:have time for |can do )?(\d|[a-z]+) days?|(?:program|plan|split|routine|schedule) (?:to|into|down to) (?:only )?(\d|[a-z]+) (?:training )?days?)\b/.exec(t)
      // "Change my training to 3 days a week", "make my plan 4 days a week", "switch to a 3-day split".
      || /^(?:(?:can|could|would) you |please |i want to |i'd like to |let's |lets )*(?:change|make|switch|set|cut|drop|turn|convert|move|bump|go)(?: (?:my|the) (?:training|plan|program|schedule|split|routine|workouts?|week))?(?: (?:to|into|down to|up to))? (?:an? |only )?(?:(\d|one|two|three|four|five|six|seven)[ -]days? (?:a|per) week|(\d|one|two|three|four|five|six|seven)[ -]day (?:split|plan|program|schedule|routine|week))(?: instead| from now on| going forward)?$/.exec(t);
    if (!m) return null;
    const to = num(m[2] || m[3] || m[4] || m[5] || (m.length === 3 ? m[1] : null)), from = m.length > 3 && m[1] ? num(m[1]) : null;
    return Number.isInteger(to) && to >= 1 && to <= 7 ? {days:to, from} : null;
  }
  // "Add another training day on Saturday", "add a workout on Saturdays": a new planned day, filled from an existing one.
  // scope is "program" with "every", a plural or "from now on", "week" with "this week", otherwise null (asked).
  function parseAddTrainingDay(text) {
    if (typeof text !== "string" || text.includes("?")) return null;
    const t = normalize(text).replace(/[.!]+$/, "").replace(/ please$/, "");
    if (ADVICE.test(t)) return null;
    const m = /^(?:please |can you |could you |would you |i want to |i'd like to |id like to |let's |lets )?add (?:another|a|an|one more|1 more|an extra|one extra|a new) (?:extra |new )?(?:training day|training session|workout day|workout|session|lifting day|lifting session|gym day|day of training) (?:on|for) (?:a |every |each )?(sun|mon|tues|wednes|thurs|fri|satur)day(s)?(?: (every week|each week|from now on|going forward|this week|this week only|next week))?(?: (?:to|in) my (?:plan|program|schedule|week))?$/.exec(t);
    if (!m) return null;
    const dow = ["sun","mon","tues","wednes","thurs","fri","satur"].indexOf(m[1]);
    const every = m[2] || /^add [a-z0-9 ]+ (?:on|for) (?:every|each) /.test(t) || /^(?:every week|each week|from now on|going forward)$/.test(m[3] || "");
    return {dow, scope:every ? "program" : /^this week/.test(m[3] || "") ? "week" : m[3] === "next week" ? "week" : null, ...(m[3] === "next week" ? {nextWeek:true} : {})};
  }
  const CARDIO_MACHINE = [
    [/\b(?:treadmill)\b/, "treadmill"], [/\b(?:bike|cycling|bicycle)\b/, "bike"],
    [/\b(?:elliptical)\b/, "elliptical"], [/\b(?:rower|rowing|row machine)\b/, "rowing"],
    [/\b(?:stairs?|stairmaster|stair climber|stepmill)\b/, "stairs"],
  ];
  function cardioMachine(text) {
    const t = normalize(text);
    const hits = CARDIO_MACHINE.filter(([re]) => re.test(t));
    return hits.length === 1 ? hits[0][1] : null;
  }
  const cardioTens={twenty:20,thirty:30,forty:40,fifty:50,sixty:60,seventy:70,eighty:80,ninety:90};
  const cardioDuration=String.raw`(\d+(?:\.\d+)?|(?:${Object.keys(cardioTens).join("|")})[ -](?:one|two|three|four|five|six|seven|eight|nine)|${[...new Set([...Object.keys(NUM),...Object.keys(cardioTens)])].join("|")})\s*(min(?:ute)?s?|sec(?:ond)?s?)\b`;
  function cardioSecondsFrom(amount,unit){
    const parts=amount.split(/[ -]/), n=parts.length===2 ? (cardioTens[parts[0]]??NaN)+num(parts[1]) : cardioTens[amount]??num(amount);
    return n*(unit.startsWith("min")?60:1);
  }
  function foldCardioCompound(text) {
    // The "and" in a single steady duration is not a divider between
    // exercises or between work and recovery intervals.
    const pair=new RegExp(String.raw`\b`+cardioDuration+String.raw`\s+(?:and\s+)?`+cardioDuration+
      String.raw`(?!\s+(?:hard|work|fast|on|easy|rest|recovery|off)\b)`,"gi");
    return text.replace(pair,(phrase,first,firstUnit,second,secondUnit)=>{
      if(!/^min/i.test(firstUnit)||!/^sec/i.test(secondUnit))return phrase;
      const minutes=cardioSecondsFrom(first.toLowerCase(),"min")/60;
      const seconds=cardioSecondsFrom(second.toLowerCase(),"sec");
      return Number.isInteger(minutes)&&Number.isInteger(seconds)&&seconds>=0&&seconds<60
        ? `${minutes*60+seconds} seconds` : phrase;
    });
  }
  function cardioSectionTiming(text) {
    const t=foldCardioCompound(normalize(text));
    if(/\b\d+(?:\.\d+)?\s*(?:-|–|to)\s*\d+(?:\.\d+)?\s*(?:min|sec)|\b\d+(?:\.\d+)?\s*(?:mi|miles?|km|kilomet(?:er|re)s?|watts?|rpm|rounds?)\b|\b(?:hundred|thousand|longer by|shorter by)\b/.test(t))return null;
    const values=[...t.matchAll(new RegExp(String.raw`\b`+cardioDuration,"g"))].map(m=>cardioSecondsFrom(m[1],m[2]));
    if(values.length===2){
      const phases=[...t.matchAll(new RegExp(String.raw`\b`+cardioDuration+String.raw`\s+(hard|work|fast|on|easy|rest|recovery|off)\b`,"g"))];
      const recovery=phase=>/^(?:easy|rest|recovery|off)$/.test(phase?.[3]);
      if(phases.length!==2||recovery(phases[0])===recovery(phases[1]))return null;
      const [work,rest]=recovery(phases[0])?[values[1],values[0]]:values;
      return [work,rest].every(n=>Number.isInteger(n)&&n>=5&&n<=600)?{work,rest}:{invalid:true};
    }
    if(values.length===1 && !/\b(?:intervals?|rest|recovery|rounds?)\b/.test(t))
      return Number.isInteger(values[0])&&values[0]>=60&&values[0]<=10800 ? {work:values[0],rest:0} : {invalid:true};
    return null;
  }
  const cardioWeekday=String.raw`(?:${DAYS.join("|")})`;
  const namedCardioDay=new RegExp(String.raw`\b${cardioWeekday}(?:'s|s)?\b`);
  const recurringCardioCue=/\b(?:going forward|moving forward|from now on|future\b|every (?:week|time|workout)|permanent(?:ly)?|for good)\b/;
  const recurringCardioDay=new RegExp(String.raw`\b(?:every ${cardioWeekday}|${cardioWeekday}s)\b`);
  const futureCardioSuffix=new RegExp(String.raw` (?:going forward|moving forward|from now on|permanently|for good|(?:for )?(?:all |every )?future (?:${cardioWeekday}s? )?workouts?(?: only)?|every (?:week|${cardioWeekday}))$`);
  const futureCardioTarget=new RegExp(String.raw`^(?:(?:${Object.keys(ORD).join("|")}) )?(?:(?:(?:spin |stationary |exercise )?(?:bike|bicycle)|cycling|elliptical|treadmill(?: walk| run)?|rower|rowing(?: machine)?|row machine|stairs?|stairmaster|stair climber|stepmill)(?: (?:steady|intervals?))?(?: (?:block|section))?|(?:cardio|interval)(?: (?:block|section))?(?: (?:[1-9]\d?|first|second|third|fourth|fifth|sixth|last|final))?)$`);
  function parseRecurringCardioSection(raw,t,base){
    const unanswered={...base,scope:"program",workoutWeekday:null,timing:null};
    const fail={...unanswered,invalidScope:true};
    if(typeof raw!=="string"||raw.length>240||/[;\r\n]/.test(raw)||
       /\b(?:today(?:'s)?|tomorrow(?:'s)?|this workout|this session|current workout|right now|next week|last week|this week|next|except|not)\b/.test(t))return fail;
    const weekdays=DAYS.filter(day=>new RegExp(String.raw`\b${day}(?:'s|s)?\b`).test(t));
    if(weekdays.length>1)return fail;
    const suffix=futureCardioSuffix.exec(t);
    if(!suffix)return fail;
    const content=t.slice(0,suffix.index).replace(/^(?:(?:hey |ok |okay )?coach\s*:? )?(?:(?:can|could|would) you )?(?:please )?/,"");
    const m=/^(?:change|edit|adjust|make|set|shorten|lengthen|tweak|update|cut|increase|reduce) (.+?) to (.+)$/.exec(content);
    if(!m)return fail;
    const possessive=new RegExp(String.raw`^(?:(?:my|the) )?(${cardioWeekday})'s (.+)$`).exec(m[1]);
    const onDay=new RegExp(String.raw`^(.+) on (${cardioWeekday}s?)$`).exec(m[1]);
    const suffixDay=new RegExp(String.raw` (?:every|future) (${cardioWeekday})s?(?: workouts?)?(?: only)?$`).exec(suffix[0])?.[1];
    const day=possessive?.[1]??onDay?.[2]?.replace(/s$/,"")??suffixDay;
    if(weekdays.length&&!day)return fail;
    const target=(possessive?.[2]??onDay?.[1]??m[1]).replace(/^(?:my|the) /,"");
    const generic=/^(?:cardio(?: block| section)?|intervals?(?: block| section)?)$/.test(target);
    const validIndex=base.index==null||Number.isInteger(base.index)&&(base.index===-1||base.index>=1&&base.index<=48);
    if(!futureCardioTarget.test(target)||!validIndex||!base.machine&&base.index==null&&!generic)return fail;
    const duration=String.raw`(?:${cardioDuration})`;
    const phase=String.raw`(?:hard|work|fast|on|easy|rest|recovery|off)`;
    const exactTime=new RegExp(String.raw`^(?:${duration}(?: (?:and )?${duration})?|${duration} ${phase} (?:and )?${duration} ${phase})$`);
    return {...unanswered,workoutWeekday:day?DAYS.indexOf(day):null,timing:exactTime.test(m[2])?cardioSectionTiming(m[2]):null};
  }
  function parseCardioSection(text) {
    const t=normalize(text),machine=cardioMachine(t);
    if (ADVICE.test(t) || !/\b(?:change|edit|adjust|make|set|shorten|lengthen|tweak|update|cut|increase|reduce|only (?:have|got))\b/.test(t)) return null;
    const scope=scopeOf(t), recurring=scope==="program"||recurringCardioCue.test(t)||recurringCardioDay.test(t);
    if(!machine&&!/\b(?:cardio|intervals?)\b/.test(t)&&!(recurring&&CARDIO_MACHINE.some(([machinePattern])=>machinePattern.test(t))))return null;
    if (/\b(?:entire|whole) (?:workout|session|day)\b|\b(?:workout|day) (?:to|into) (?:all )?cardio\b/.test(t)) return null;
    const ordinal=/\b(first|second|third|fourth|fifth|sixth|1st|2nd|3rd|4th|5th|6th|last|final) (?:cardio|interval|treadmill|bike|elliptical|rowing|rower|stair)/.exec(t)
      || /\b(?:cardio|interval)(?: block| section)? (first|second|third|fourth|fifth|sixth|1st|2nd|3rd|4th|5th|6th|last|final)\b/.exec(t);
    const indexed=/\bcardio (?:block|section) (\d+)(?!\d|[.,]|\s*(?:min|sec))/.exec(t);
    const timingText=t.replace(/\b(?:on|for)?\s*(?:today|tomorrow|this workout|this session)\b/g,"");
    const index=ordinal?ORD[ordinal[1]]:indexed?Number(indexed[1]):null;
    if(recurring)return parseRecurringCardioSection(text,t,{machine,index});
    if(scope==="history")return null;
    if(/\b(?:next (?:workout|session|time)|upcoming (?:workouts?|sessions?)|following (?:workouts?|sessions?))\b/.test(t))
      return {scope:"date",machine,index,timing:null};
    // A named weekday without a recurring instruction must not fall through
    // to the active workout; it denotes a scheduled day or needs clarification.
    if(namedCardioDay.test(t)&&(!scope||scope==="current"||scope==="tomorrow"))
      return {scope:"date",machine,index,timing:null};
    const timing=cardioSectionTiming(timingText.replace(/^.*?\b(?:to|for|at)\s+(?=(?:\d|one\b|two\b|three\b|four\b|five\b|six\b|seven\b|eight\b|nine\b|ten\b|fifteen\b|twenty\b|thirty\b|forty\b|fifty\b|sixty\b))/,""));
    return {scope:scope||"current",machine,index,timing};
  }

  const CARDIO_SPLIT_NAMES = [
    [/^(?:the )?(?:elliptical)(?: steady)?$/, "elliptical-steady"],
    [/^(?:the )?(?:(?:spin|stationary|exercise) )?(?:bike|cycling)(?: steady)?$/, "spin-bike-steady"],
    [/^(?:the )?(?:row|rower|row machine|rowing|rowing machine)(?: steady)?$/, "rowing-machine-steady"],
    [/^(?:the )?(?:stair climber|stairmaster|stairs)$/, "stair-climber"],
    [/^(?:the )?(?:incline treadmill walk|treadmill walk)$/, "incline-treadmill-walk"],
    [/^(?:the )?treadmill run$/, "treadmill-run"],
  ];
  const phaseMachine=text=>CARDIO_SPLIT_NAMES.slice(0,3).find(([p])=>p.test(text))?.[1]||null;
  function parseFuturePhaseActivity(words) {
    const t=normalize(words).replace(/^(?:(?:hey |ok |okay )?coach[:,]? )?(?:(?:can|could|would) you )?(?:please )?/,"");
    const day="("+DAYS.join("|")+")";
    const m=new RegExp("^(?:set|change) "+day+"'s (warm[ -]?up|cool[ -]?down) (?:first |opening )?activity (?:to |as )?(?:an? |the )?(?:easy )?(.+?) (?:going forward|moving forward|from now on)$").exec(t);
    if(!m)return null;
    const activity=phaseMachine(m[3]);
    return {weekday:DAYS.indexOf(m[1]),phase:m[2].startsWith("warm")?"warmup":"cooldown",activity,invalid:!activity};
  }
  function parseActivePhaseRoutine(words){
    const text=normalize(words).replace(/^(?:(?:hey |ok |okay )?coach[:,]? )?(?:(?:can|could|would) you )?(?:please )?/,"");
    const m=/^(?:set|change|make) (?:my |the )?(today's )?(warm[ -]?up|cool[ -]?down) (?:activity )?sequence (?:to |as )?(.+?)(?: (?:for )?(this workout only|today only))?$/.exec(text);
    if(!m||!m[1]&&!m[4]||/\b(?:going forward|moving forward|from now on|every week)\b/.test(m[3]))return null;
    return {phase:m[2].startsWith("warm")?"warmup":"cooldown",routine:phaseRoutineRows(m[3])};
  }
  function phaseRoutineBundleClauses(words,scope){
    const raw=String(words||"").normalize("NFKC").trim();
    if(raw.length>1000)return null;
    // Retain list/command separators that generic normalize intentionally drops.
    const text=raw.split(/([,;])/).map((part,index)=>index%2?part:normalize(part)).join("")
      .replace(/^(?:(?:hey |ok |okay )?coach[:,]?\s*)?(?:(?:can|could|would) you )?(?:please )?/,"");
    const headline=String.raw`(?:set|change|make) (?:my |the )?(`+scope+String.raw`)?(warm[ -]?up|cool[ -]?down) (?:activity )?sequence\b`;
    const first=new RegExp("^"+headline).exec(text);
    if(!first)return null;
    const subsequent=new RegExp(String.raw`(?:\s*[,;]+\s*(?:and\s+)?|\s+and\s+)(?:please )?`+headline,"g");
    const rest=text.slice(first[0].length), clauses=[...rest.matchAll(subsequent)];
    if(!clauses.some(clause=>clause[2].startsWith("warm")!==first[2].startsWith("warm")))return null;
    return {text,first,rest,clauses};
  }
  function phaseRoutineBundleRows(first,rest,clauses,tail){
    if(clauses.length!==1)return null;
    const [second]=clauses;
    const content=[rest.slice(0,second.index),rest.slice(second.index+second[0].length,tail?.index)];
    const routines={};
    for(const [i,phase] of [first[2],second[2]].entries()){
      const body=/^\s+(?:to|as)\s+(.+)$/.exec(content[i]);
      if(!body)return null;
      const rows=phaseRoutineRows(body[1]);
      if(rows.some(row=>!row))return null;
      routines[phase.startsWith("warm")?"warmup":"cooldown"]=rows;
    }
    return routines;
  }
  function parseActivePhaseRoutineBundle(words){
    const parsed=phaseRoutineBundleClauses(words,"today's ");
    if(!parsed)return null;
    const {text,first,rest,clauses}=parsed;
    if(new RegExp(String.raw`\b(?:tomorrow|yesterday|last|next|future|past|permanent(?:ly)?|every|all workouts|all sessions|rest of|going forward|moving forward|from now on|\d{4}-\d{2}-\d{2}|`+DAYS.join("|")+String.raw`)\b`).test(text))return null;
    const current=/(?:\s|[,;])+(?:for )?(?:this workout only|today only)$/.exec(rest);
    if(!first[1]&&!current&&!clauses.some(clause=>clause[1]))return null;
    const routines=phaseRoutineBundleRows(first,rest,clauses,current);
    return routines?{routines}:{routines:null,invalid:true};
  }
  function parseFuturePhaseRoutineBundle(words){
    const day=DAYS.join("|");
    const parsed=phaseRoutineBundleClauses(words,"(?:"+day+")'s ");
    if(!parsed)return null;
    const {text,first,rest,clauses}=parsed;
    const tail=/(?:\s|[,;])+(?:going forward|moving forward|from now on)$/.exec(rest);
    if(!tail||/\b(?:today|this workout|this session|tomorrow|yesterday|last|next|past|only|one time|this time|just once|going forward|moving forward|from now on|\d{4}-\d{2}-\d{2})\b/.test(text.slice(0,text.length-rest.length+tail.index)))return null;
    const weekdays=[...text.matchAll(new RegExp(String.raw`\b(`+day+String.raw`)\b`,"g"))].map(hit=>hit[1]);
    const scoped=[first,...clauses].flatMap(clause=>clause[1]?[clause[1].slice(0,-3)]:[]);
    if(!scoped.length||scoped.length!==weekdays.length||new Set(weekdays).size!==1)return null;
    const weekday=DAYS.indexOf(scoped[0]),routines=phaseRoutineBundleRows(first,rest,clauses,tail);
    return routines?{weekday,routines}:{weekday,routines:null,invalid:true};
  }
  function parseUnscopedPhaseRoutineBundle(words){
    const parsed=phaseRoutineBundleClauses(words,"");
    if(!parsed)return null;
    const {text,first,rest,clauses}=parsed;
    // This lane only asks where to apply an edit. Never reinterpret an
    // explicit but unsupported calendar scope, caveat or negative command.
    const scope=String.raw`today|tonight|tomorrow|yesterday|now|next|last|previous|upcoming|past|future|current|active|every|each|always|never|only|once|permanen\w*|this (?:workout|session|training|week|month|year|time)|saved (?:plan|schedule)|(?:for|in|throughout) (?:my |the |this )?(?:program|plan|schedule|workout|session)|(?:whole|entire|all) (?:program|plan|workouts?|sessions?|weeks?)|recur\w*|weeks?|months?|years?|days?|weekday|weekend|daily|weekly|monthly|tues?|weds?|thurs?|fri|sat|sun|mon|january|february|march|april|may|june|july|august|september|october|november|december`;
    const caveat=/\b(?:if|unless|provided|assuming|suppose|hypothetically|not|no|don't|doesn't|didn't|can't|couldn't|won't|wouldn't|shouldn't|should|whether|instead of|what about|rather than)\b/;
    if(new RegExp(String.raw`\b(?:`+scope+"|"+DAYS.join("|")+String.raw`)\b`).test(text)||caveat.test(text)||
       /\b(?:moving|going) forward\b|\b\d{1,4}[-/]\d{1,2}(?:[-/]\d{1,4})?\b|\b\d{1,4}\.\d{1,2}\.\d{1,4}\b|\bon (?:the )?\d{1,2}\b|\b\d{1,2}(?:st|nd|rd|th)\b|\b(?:jan|feb|mar|apr|jul|aug|sep|sept|oct|nov|dec)\.?\s+\d{1,2}\b/.test(text))return null;
    const routines=phaseRoutineBundleRows(first,rest,clauses);
    return routines?{routines}:{routines:null,invalid:true};
  }
  function parseFuturePhaseRoutine(words){
    const text=normalize(words).replace(/^(?:(?:hey |ok |okay )?coach[:,]? )?(?:(?:can|could|would) you )?(?:please )?/,"");
    const day="("+DAYS.join("|")+")";
    const m=new RegExp("^(?:set|change|make) "+day+"'s (warm[ -]?up|cool[ -]?down) (?:activity )?sequence (?:to |as )?(.+?) (?:going forward|moving forward|from now on)$").exec(text);
    return m?{weekday:DAYS.indexOf(m[1]),phase:m[2].startsWith("warm")?"warmup":"cooldown",routine:phaseRoutineRows(m[3])}:null;
  }
  function phaseRoutineRows(value){
    return value.split(/\s*[,;]+\s*(?:(?:and\s+)?then\s+|and\s+)?|\s+(?:and\s+then|then|and)\s+/).map(raw=>{
      const piece=raw.trim(), front=new RegExp("^"+cardioDuration+"\\s+(?:on |of )?(.+)$").exec(piece);
      const back=front?null:new RegExp("^(.+?) (?:for )?"+cardioDuration+"$").exec(piece);
      if(!front&&!back)return null;
      const id=phaseMachine(front?front[3]:back[1]),unit=front?front[2]:back[3];
      const minutes=cardioSecondsFrom(front?front[1]:back[2],unit)/60;
      return id&&unit.startsWith("min")&&Number.isInteger(minutes)&&minutes>0?{id,minutes}:null;
    });
  }
  function parseActivePhaseActivity(words) {
    const text=normalize(words);
    const m=/^(?:please )?(?:change|set|use) (?:my |the )?(today's )?(warm[ -]?up|cool[ -]?down) (?:first |opening )?activity (?:to |to be |as )?(?:an? |the )?(?:easy )?(.+?)(?: (?:for )?(this workout only|today only))?$/.exec(text);
    if(!m||!m[1]&&!m[4])return null;
    const name=m[3];
    const id=phaseMachine(name);
    return {phase:m[2].startsWith("warm")?"warmup":"cooldown", activity:id};
  }
  function parseCardioSplit(text) {
    const raw=String(text||"").normalize("NFKC"), t=normalize(raw);
    if(ADVICE.test(t))return null;
    const split=/\b(?:split|break(?:\s+up)?)\s+(.+?)\s+(?:up\s+)?into\s+(.+)$/i.exec(raw);
    const m=split||/\b(?:replace|swap)\s+(?:out\s+)?(.+?)\s+(?:with|for)\s+(.+)$/i.exec(raw);
    if(!m)return null;
    const sourceText=normalize(m[1]);
    const sourceDay=new RegExp(String.raw`^(?:(?:my|the) )?(${cardioWeekday})'s (.+)$`).exec(sourceText);
    const destination=m[2].trim().replace(/[?!.]+$/,"");
    const anchoredFuture=new RegExp(String.raw`\s+(?:(?:on (${cardioWeekday})s? )?(?:going forward|moving forward|from now on)|(?:for )?(?:all |every )?future(?: (${cardioWeekday})s?)? workouts?(?: only)?|every (${cardioWeekday}))$`,"i").exec(destination);
    const suffixDay=normalize(anchoredFuture?.[1]??anchoredFuture?.[2]??anchoredFuture?.[3]??"");
    const weekdayTokens=DAYS.filter(day=>new RegExp(String.raw`\b${day}(?:'s|s)?\b`).test(t));
    const rawScope=scopeOf(t), hasToday=/\btoday(?:'s)?\b/.test(t);
    const splitScope=/\b(?:going forward|moving forward|from now on|future workouts|every time|permanently)\b/.test(t)||anchoredFuture?"future":
      hasToday||/\b(?:this workout only|just this workout|tomorrow only)\b/.test(t)?"once":null;
    const explicitFuture=/\b(?:for (?:all |every )?future workouts?|all future workouts?|future workouts? only)\b/.test(t);
    const programSplit=splitScope==="future"&&(weekdayTokens.length>0||explicitFuture);
    const exactDay=sourceDay?.[1]||suffixDay||null;
    const source=sourceDay?.[2]??sourceText;
    // A duration before the source names the existing block, not the
    // replacement recipe. Keep it distinct from all destination durations.
    const sourceLabel=source.replace(/^(?:my |the )?(?:today's )?/,"").replace(/[\u2010-\u2015\u2212]/g,"-");
    // Match only the explicit source qualifier; the shared decoder cannot
    // consume destination durations, ranges, or a noncanonical unit.
    const qualifier=/^(\d{1,3}|[a-z]+(?:[ -][a-z]+){0,4})(?:-| )minutes? +(.+)$/.exec(sourceLabel);
    const explicitSourceDuration=!!qualifier||/(?:\b(?:minutes?|mins?|seconds?|secs?|hours?|hrs?)\b|\b\d+(?:\.\d+)?[ -]?(?:m(?:in(?:ute)?s?)?|s(?:ec(?:ond)?s?)?|h(?:ours?|rs?)?)\b)/.test(sourceLabel);
    const sourceMinutes=qualifier?exactSetMeasurementNumber(qualifier[1]):null;
    const sourceSeconds=qualifier?sourceMinutes*60:null;
    const badSourceDuration=explicitSourceDuration&&(!qualifier||!Number.isInteger(sourceMinutes)||sourceSeconds<60||sourceSeconds>10800||
      /[.?!,;:\r\n]/.test(m[1])||!futureCardioTarget.test(qualifier[2]));
    const machine=cardioMachine(source);
    if(!machine&&!/\b(?:cardio|intervals?|block|it|that)\b/.test(source))return null;
    if(rawScope==="history"&&!programSplit)return null;
    const invalidScope=!!(programSplit&&(!anchoredFuture||weekdayTokens.length>1||!exactDay||
      /\b(?:today(?:'s)?|tomorrow(?:'s)?|this workout|this session|right now|next|last week|this week|except|yesterday)\b/.test(t)||
      (sourceDay&&suffixDay&&sourceDay[1]!==suffixDay)||
      /[\r\n;]/.test(raw)||!futureCardioTarget.test(qualifier?.[2]??sourceLabel)));
    const details=(programSplit&&anchoredFuture?destination.slice(0,anchoredFuture.index):destination)
      .replace(/^(?:(?:a few |some )?different exercises|a mix of)\s*(?:(?:like|such as)\s+)?/i,"")
      .replace(/\s+(?:(?:just |for )?today(?: only)?|tomorrow(?: only)?|(?:for |in )?this workout only|for future workouts|going forward|moving forward|from now on|permanently)$/i,"");
    const pieces=foldCardioCompound(details).split(/\s*[,;]+\s*(?:and\s+)?|\s+(?:and|plus|then)\s+/i).map(x=>x.trim()).filter(Boolean);
    if(!split&&pieces.length<2)return null; // The existing single-movement swap still handles this.
    const machineList=(name)=>{
      const words=name.split(/\s+/);
      if(words.length>12)return null;
      const rows=[];
      for(let start=0;start<words.length;){
        let found;
        for(let end=Math.min(start+4,words.length);end>start;end--){
          const id=CARDIO_SPLIT_NAMES.find(([re])=>re.test(words.slice(start,end).join(" ")))?.[1];
          if(id){found={id,end};break;}
        }
        if(!found)return null;
        rows.push({exId:found.id,seconds:null});start=found.end;
      }
      return rows.length?rows:null;
    };
    const segments=pieces.flatMap(piece=>{
      const clean=normalize(piece.replace(/(\d)[-–](?=(?:min|sec))/gi,"$1 "));
      const timing=cardioSectionTiming(clean);
      const hasTiming=new RegExp(cardioDuration,"i").test(clean);
      if(hasTiming&&(!timing||timing.invalid||timing.rest))return null;
      const name=clean.replace(new RegExp(cardioDuration,"gi")," ").replace(/\b(?:for|of)\b/g," ").trim().replace(/\s+/g," ");
      // A complete spoken duration may be followed by “on/using the bike”.
      // Keep the machine matcher exact and never infer an omitted unit.
      const measuredName=hasTiming?name.replace(/^(?:on|using)\s+/,""):name;
      const exId=CARDIO_SPLIT_NAMES.find(([re])=>re.test(measuredName))?.[1];
      return exId?{exId,seconds:timing?.work??null}:!hasTiming?machineList(name):null;
    });
    const ordinal=/\b(first|second|third|fourth|fifth|sixth|1st|2nd|3rd|4th|5th|6th|last|final) (?:cardio|elliptical|bike|treadmill|rower|rowing|stair)/.exec(source);
    const competingScope=splitScope==="future"&&/\b(?:today(?:'s)?|this workout|this session|right now)\b/.test(t);
    const error=competingScope?"Choose either this workout only or future workouts for each review.":
      badSourceDuration?"Give one exact source block length in whole minutes, from 1 to 180.":
      segments.length<2||segments.length>4||segments.some(x=>!x)?"Name 2 to 4 supported cardio exercises, such as elliptical, spin bike and rowing machine.":
      new Set(segments.map(x=>x.exId)).size!==segments.length?"Give a different cardio exercise for each part.":
      segments.some(x=>x.seconds!=null)&&segments.some(x=>x.seconds==null)?"Give a time for each exercise, or leave all the times out to divide the original time.":"";
    const scope=programSplit?"program":rawScope==="date"||weekdayTokens.length||hasToday&&rawScope==="tomorrow"?"date":
      rawScope==="tomorrow"?"tomorrow":"current";
    return {scope,machine,index:ordinal?ORD[ordinal[1]]:null,
      ...(scope==="current"&&hasToday&&splitScope==="once"?{calendarToday:true}:{}),
      ...(programSplit?{workoutWeekday:invalidScope?null:DAYS.indexOf(exactDay),invalidScope}:{}),
      ...(!badSourceDuration&&sourceSeconds!==null?{sourceSeconds}:{}),
      splitScope,split:{segments,error}};
  }
  function allocateCardioSplit(total, segments) {
    if(!Number.isInteger(total)||total<=0||!Array.isArray(segments)||segments.length<2||segments.length>4)return null;
    if(segments.every(x=>Number.isInteger(x.seconds)&&x.seconds>=60))
      return segments.reduce((sum,x)=>sum+x.seconds,0)<=10800?segments.map(x=>({...x})):null;
    if(segments.some(x=>x.seconds!=null))return null;
    const unit=total%60===0?60:1, ticks=total/unit, base=Math.floor(ticks/segments.length), remainder=ticks%segments.length;
    return base*unit>=60?segments.map((x,i)=>({...x,seconds:(base+Number(i<remainder))*unit})):null;
  }

  function parseTime(text) {
    const t = normalize(text);
    // "Make (all) my workouts 45 minutes" / "keep my workouts under 45 minutes": every workout in the plan.
    // "Cut every workout to 45 minutes", "shorten my workouts to 40 minutes" and "make each session 50 minutes long" too.
    const plural = /^(?:make|keep|set|cap|limit|change|get|cut|shorten|trim|reduce|bring)(?: down)? (?:all (?:of )?)?(?:my |the )?(?:(?:every|each) (?:workout|session|training day|lifting day)|(?:every )?(?:workouts|sessions|training days|lifting days))(?: down)?(?: (?:to|at|under|around|about|below|within))? (\d{2,3}) ?(?:min|mins|minutes)(?: (?:long|each|max|or less|tops))*$/.exec(t);
    if (plural) return {minutes:Number(plural[1]), remaining:false, scope:"program"};
    if (!/\b(?:only (?:have|got)|i(?:'ve| have) (?:only )?got|have (?:only )?got|only)\b.*\b(?:min|minutes?|hour)|\b(?:shorter|too long|take too long|takes too long)\b/.test(t)) return null;
    const m = /\b(\d{2,3}|[a-z]+(?: [a-z]+)?) ?(?:min|minutes?)\b/.exec(t);
    let minutes = m ? (num(m[1]) || num(m[1].split(" ")[0]) + (num(m[1].split(" ")[1]) || 0)) : /\ban hour\b/.test(t) ? 60 : /\bhalf (?:an )?hour\b/.test(t) ? 30 : NaN;
    if (!Number.isFinite(minutes) && /\bshorter|too long\b/.test(t)) minutes = null;
    const remaining = /\b(?:another|left|remaining|more)\b/.test(t) || scopeOf(t) === "current";
    // "I only have 45 minutes per workout", "...for my workouts", "...from now on": every workout in the plan, even mid-workout.
    const perWorkout = !remaining && /\b(?:per|each|every|a) (?:workout|session|training day|lifting day)\b|\b(?:for|in) (?:all )?(?:of )?(?:my )?(?:workouts|sessions|training days)\b|\b(?:from now on|going forward|moving forward)\b/.test(t);
    return {minutes, remaining, scope:scopeOf(t) || (perWorkout ? "program" : null)};
  }

  function exactSetMeasurementNumber(text) {
    if(/^\d+(?:\.\d+)?$/.test(text))return Number(text);
    const parts=text.split(/[ -]/);
    let hundreds=0;
    const hundredsCount=NUM[parts[0]];
    if(Number.isInteger(hundredsCount)&&hundredsCount>=1&&hundredsCount<=9&&parts[1]==="hundred"){
      hundreds=100*hundredsCount;
      parts.splice(0,2);
      if(parts[0]==="and"){
        parts.shift();
        if(!parts.length)return NaN;
      }
    }
    if(!parts.length)return hundreds||NaN;
    if(parts.length===1)return hundreds+(NUM[parts[0]]??cardioTens[parts[0]]??NaN);
    const tail=NUM[parts[1]];
    return parts.length===2&&cardioTens[parts[0]]&&Number.isInteger(tail)&&tail>=1&&tail<=9?
      hundreds+cardioTens[parts[0]]+tail:NaN;
  }
  // A named correction is never a "latest set" change or a program edit.
  // Nonmatching variants that still specify a numbered set fail locally.
  function parseNamedSetCorrection(words) {
    if(typeof words!=="string")return null;
    const raw=words.normalize("NFKC").replace(/^\s*(?:(?:hey|ok|okay)\s+)?coach[,:]\s*/i,"");
    const t=normalize(raw).replace(/^(?:(?:hey |ok |okay )?coach\s*:? )?(?:(?:can|could|would) you )?(?:please )?/,"");
    const ordinal=String.raw`(?:set ([1-9]\d?|one|two|three|four|five|six|seven|eight|nine|ten)|(?:the |my )?(first|second|third|fourth|fifth|sixth) (?:working )?set)`;
    if(!new RegExp(String.raw`^(?:correct|change|fix|update|edit) ${ordinal}\b`).test(t))return null;
    const unsupported={scope:"unsupported"};
    if(raw.length>190||/[,;|\r\n]/.test(raw)||
       /\b(?:yesterday|tomorrow|last workout|previous workout|future|going forward|moving forward|from now on|next (?:week|session|workout)|in my plan)\b/.test(t))return unsupported;
    const clause=t.replace(/ (?:today|(?:in|for) (?:this|my current) workout)(?: only)?$/,"");
    const m=new RegExp(String.raw`^(?:correct|change|fix|update|edit) ${ordinal} (?:of|for|on) (?:(?:the|my) )?(.+?) to (.+)$`).exec(clause);
    if(!m||m[3].length>90||!/^\p{L}[\p{L}\p{M}\p{N} '&()–—-]*$/u.test(m[3])||
       /\b(?:and then|also|or|all my|instead of)\b/.test(m[3]))return unsupported;
    const number=m[1]?num(m[1]):ORD[m[2]];
    const exact=/^(.+?) reps? (?:at|with) (.+?)\s*(lb|kg)(?: (each|per hand|per dumbbell|total|combined))?$/.exec(m[4]);
    if(!exact)return unsupported;
    const reps=exactSetMeasurementNumber(exact[1]),value=exactSetMeasurementNumber(exact[2]);
    if(!Number.isInteger(number)||number<1||number>48||!Number.isInteger(reps)||reps<1||reps>100||
       !Number.isFinite(value)||value<.01||value>2000)return unsupported;
    const basis=exact[4]?/^(?:total|combined)$/.test(exact[4])?"total":"each":null;
    return {scope:"current",ordinal:number,exercise:m[3],reps,value,unit:exact[3],...(basis?{basis}:{})};
  }

  // Read one exact named, numbered set from the active workout. This is a
  // read-only intent, not a shortcut for "save set ..." or a History lookup.
  function parseCurrentNamedSetStatus(words) {
    if(typeof words!=="string"||words.length>150||/[;\r\n]/.test(words))return null;
    const raw=words.normalize("NFKC").replace(/^\s*(?:(?:hey|ok|okay)\s+)?coach[,:]\s*/i,"");
    if(raw.includes(","))return null;
    const t=normalize(raw).replace(/^(?:(?:hey |ok |okay )?coach\s*:? )?(?:please )?/,"");
    const metricLeads=[
      ["rir",/^(?:how many (?:reps in reserve|rir) (?:did i (?:log|record|save)|were (?:logged|recorded|saved))|what (?:was|is) (?:my |the )?(?:logged|recorded|saved) (?:rir|reps in reserve)) (?:for|on) /],
      ["load",/^(?:(?:what|how much) (?:weight|load) did i (?:log|record|save)|what (?:was|is) (?:my |the )?(?:logged|recorded|saved) (?:weight|load)) (?:for|on) /],
      ["reps",/^(?:how many reps (?:did i (?:log|record|save)|were (?:logged|recorded|saved))|what (?:was|is) (?:my |the )?(?:logged|recorded|saved) rep count) (?:for|on) /],
    ];
    const metricMatch=metricLeads.map(([metric,pattern])=>[metric,pattern.exec(t)]).find(([,match])=>match);
    const generic=/^(?:what did i (?:log|record) for|did (?:you|coach) (?:log|save|record)) /.exec(t);
    const lead=metricMatch?.[1]??generic;
    if(!lead)return null;
    const m=/^(?:my |the )?set ([1-9]\d?|one|two|three|four|five|six|seven|eight|nine|ten) (?:of|for) ([\p{L}][\p{L}\p{M}\p{N} '’()&–—-]*?)(?: (?:in|during) (?:this|my current) workout)?$/u.exec(t.slice(lead[0].length));
    if(!m||/\b(?:and then|also|or|last workout|previous workout|yesterday|tomorrow)\b/.test(m[2]))return null;
    if(metricMatch&&(/[.!?]/.test(raw.trim().replace(/[.!?]$/,""))||
       /\b(?:instead|next workout|last week|going forward|later today|(?:and|then) (?:change|show|log|start|stop|skip|set|clear|delete|explain))\b/.test(m[2])))return null;
    const number=num(m[1]);
    return Number.isInteger(number)&&number>=1&&number<=48&&m[2].length<=90
      ?{number,exercise:m[2],...(metricMatch?{metric:metricMatch[0]}:{})}:null;
  }

  // Ask only about an existing prescription, never advice, a logged
  // result, or the remaining time on an already running rest timer.
  function parseNextSetTargets(question){
    if(typeof question!=="string"||question.length>140||/[\u0000-\u001f\u007f-\u009f;]/.test(question))return null;
    const raw=question.normalize("NFKC").trim().toLowerCase().replace(/[‘’]/g,"'")
      .replace(/^(?:(?:hey|okay|ok) )?coach[:,]? +/,"").replace(/^please +/,"").replace(/[?!.]$/,"").replace(/ +/g," ");
    if(/^(?:what(?:'s| is)|which is) (?:my |the )?next (?:lifting )?set(?: in this workout)?$/.test(raw))
      return {metric:"identity"};
    if(/^(?:what plates (?:do i need|should i use)|which plates (?:go on|should i put on) each side) for (?:my|the) next (?:lifting )?set(?: in this workout)?$/.test(raw))
      return {metric:"plates"};
    if(/^(?:what(?:'s| is) (?:the |my )?(?:entered |planned |prescribed )?(?:weight|load)(?: (?:set|saved|entered|planned|prescribed))? for|what (?:weight|load) (?:did i (?:enter|plan)|is (?:set|saved|entered|planned|prescribed)) for) (?:my |the )?next (?:lifting )?set(?: in this workout)?$/.test(raw))
      return {metric:"load"};
    const metrics=String.raw`(reps and rest(?: time)?|rest(?: time)? and reps|reps|rep(?:etition)? target|rest(?: time| duration)?)`;
    const next=String.raw`(?:(?:my|the) )?next (?:working |lifting )?set`;
    const short=new RegExp(String.raw`^what(?:'s| is| are) (?:(?:the|my) )?${metrics} (for|on|after) ${next}(?: in this workout)?$`);
    const shortReps=new RegExp(String.raw`^how many reps (?:for|on) ${next}(?: in this workout)?$`);
    const naturalRest=new RegExp(String.raw`^how long (?:is my rest|do i rest|will i rest) after ${next}(?: in this workout)?$`);
    if(naturalRest.test(raw))return {metric:"rest"};
    if(shortReps.test(raw))return {metric:"reps"};
    const prefix=new RegExp(String.raw`^what(?:'s| is| are) (?:(?:the|my) )?(?:prescribed|planned) ${metrics} (for|on|after) ${next}(?: in this workout)?$`);
    const after=new RegExp(String.raw`^what ${metrics} (?:is|are) (?:prescribed|planned) (for|on|after) ${next}(?: in this workout)?$`);
    const amount=new RegExp(String.raw`^how (?:many (reps)|much (rest(?: time)?)) (?:is|are) (?:prescribed|planned) (for|on|after) ${next}(?: in this workout)?$`);
    const regular=prefix.exec(raw)||after.exec(raw)||short.exec(raw), alternate=!regular&&amount.exec(raw);
    const value=regular?.[1]||(alternate&&(alternate[1]||alternate[2]));
    if(!value)return null;
    const metric=value.includes(" and ")?"both":value.startsWith("rest")?"rest":"reps";
    if((regular?.[2]||alternate?.[3])==="after"&&metric!=="rest")return null;
    return {metric};
  }

  // This intent is a request for a private on-screen note, not shareable
  // feedback, a voice readback, or permission to load any historical record.
  function parseNamedSavedSetNote(question){
    if(typeof question!=="string"||question.length>150||/[\u0000-\u001f\u007f-\u009f;]/.test(question))return null;
    const raw=question.normalize("NFKC").trim().toLowerCase().replace(/[‘’]/g,"'")
      .replace(/^(?:(?:hey|ok|okay) )?coach[:,]? +/,"").replace(/^please +/,"")
      .replace(/[?!.]$/,"").replace(/ +/g," ");
    if(/[.!?,]/.test(raw))return null;
    const lead=/^(?:(?:show|display|open) (?:me )?(?:(?:the|my) )?(?:(?:saved|written|private) )?note (?:i saved )?(?:for|on|about|from)|what note did i (?:save|log|write) (?:for|on|about)|what did i (?:say|write|note) about) /.exec(raw);
    if(!lead)return null;
    const target=/^(?:(?:my|the) )?(?:set (?:number )?([1-9]\d?|one|two|three|four|five|six|seven|eight|nine|ten)|(first|second|third|fourth|fifth|sixth|1st|2nd|3rd|4th|5th|6th) set) (?:of|for|on) ([\p{L}][\p{L}\p{M}\p{N} '’()&–—-]*?)(?: (?:in|during) (?:this|my current) workout)?$/u.exec(raw.slice(lead[0].length));
    if(!target||target[3].length>90||
       /\b(?:last workout|previous workout|yesterday|tomorrow|next workout|in history|from history|going forward|or|also|and then|(?:and|then) (?:show|log|start|stop|skip|change|delete|share|send|tell))\b/.test(target[3]))return null;
    const number=target[1]?num(target[1]):ORD[target[2]];
    return Number.isInteger(number)&&number>=1&&number<=48?{number,exercise:target[3]}:null;
  }

  // A named/numbered note question outside the exact authorized envelope
  // still belongs to the private lane. This predicate can only suppress a
  // generic provider reply; it never identifies or opens the note.
  function isNamedSetNoteReadRequest(question){
    if(typeof question!=="string"||!question.trim())return false;
    const raw=question.slice(0,300).normalize("NFKC").trim().toLowerCase().replace(/[‘’]/g,"'")
      .replace(/^(?:(?:hey|ok|okay) )?coach[:,]? +/,"").replace(/^please +/,"").replace(/\s+/g," ");
    const lead=/^(?:(?:show|display|open|read|say|tell|share|send|copy) (?:me )?(?:(?:out loud|aloud) )?(?:(?:the|my) )?(?:(?:saved|written|private) )?note(?: i saved)?(?: (?:out loud|aloud))? (?:for|on|about|from)|what note did i (?:save|log|write) (?:for|on|about)|what did i (?:say|write|note) about) /.exec(raw);
    if(!lead)return false;
    return /^(?:(?:my|the) )?(?:set (?:number )?(?:[-+]?\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b|(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|\d+(?:st|nd|rd|th)) set\b)/.test(raw.slice(lead[0].length));
  }

  // Explicitly read saved measurements for one named interval round, never
  // reinterpret a running counter or guess which machine/round the user meant.
  function parseCurrentNamedRoundStatus(words) {
    if(typeof words!=="string"||words.length>150||/[;\r\n]/.test(words))return null;
    const raw=words.normalize("NFKC").replace(/^\s*(?:(?:hey|ok|okay)\s+)?coach[,:]\s*/i,"");
    if(raw.includes(","))return null;
    const t=normalize(raw).replace(/^(?:(?:hey |ok |okay )?coach\s*:? )?(?:please )?/,"");
    const m=/^(what did i (?:log|record) for|what distance did i (?:log|record|save) for|what (?:was|is) (?:my |the )?(?:recorded|logged|saved) distance (?:for|in)|what (?:was|is) (?:my |the )?(?:average )?heart rate (?:for|in)|did (?:you|coach) (?:log|save|record) (?:my |the )?(?:distance|(?:average )?heart rate) for) (?:the )?(?:interval round|round|interval) ([1-9]\d?|one|two|three|four|five|six|seven|eight|nine|ten) (?:of|for|on) (?:the )?([\p{L}][\p{L}\p{M}\p{N} '’()&–—-]*?)(?: (?:in|during) (?:this|my current) workout)?$/u.exec(t);
    if(!m||m[3].length>90||/\b(?:and then|also|or|last workout|previous workout|yesterday|tomorrow)\b/.test(m[3]))return null;
    const distanceOnly=m[1].includes("distance");
    if(distanceOnly&&(/[.!?]/.test(raw.trim().replace(/[.!?]$/,""))||
       /\b(?:and|then|compare|should|change|start|stop|pause|next|future|another|this machine|that machine|my machine)\b/.test(m[3])))return null;
    const number=num(m[2]);
    return Number.isInteger(number)&&number>=1&&number<=48?{number,exercise:m[3],heartOnly:m[1].includes("heart rate"),...(distanceOnly?{distanceOnly:true}:{})}:null;
  }

  // First-person reports of already eaten food only. A hit describes an intent,
  // never proves that the named food exists or grants permission to write it.
  function parseSavedPortionIntake(text) {
    if (typeof text !== "string" || !text.trim()) return null;
    const raw = text.normalize("NFKC").trim();
    const t = raw.replace(/\s+/g, " ").replace(/[.!]$/, "");
    // Explicitly referencing this intake lane is enough to answer locally, but
    // questions, future plans, hypotheticals and negations never start a draft.
    const reserved = /\bsaved portions?\b/i.test(t) && /^(?:(?:what if|if|(?:can|could|should|did|would) i|(?:can|could|would) you) |i(?:['’](?:ll|m|d)|\b) )[^.!?]*?\b(?:eat|ate|have|had|drink|drank|consume|consumed|log|record)\b/i.test(t);
    const noWrite = () => reserved ? {unsupported:true} : null;
    if (/\?/.test(raw)) return noWrite();
    const report = /^i (?:just )?(ate|had|drank|consumed) (.+)$/i.exec(t);
    if (!report) return noWrite();
    const [, verb, details] = report;
    if (/^(?:no|nothing|none|not|neither|never)\b/i.test(details)) return noWrite();
    const parsed = /^(\d{1,2}(?:\.\d{1,2})?|one|two|three|four|five|six|seven|eight|nine|ten|half) saved portions? of (.+?) for (?:a )?(breakfast|lunch|dinner|snack) (today|yesterday)$/i.exec(details);
    if (parsed && !/[\r\n]/.test(raw)) {
      const [, amount, foodName, meal, day] = parsed;
      const quantity = /^half$/i.test(amount) ? 0.5 : num(amount);
      // Don't infer a single food from an apparent list, correction, clause,
      // unspecified name, or a name containing a second portion statement.
      if (quantity >= 0.01 && quantity <= 20 && foodName.length <= 100 &&
          /^\p{L}[\p{L}\p{M}\p{N} '’-]*$/u.test(foodName) &&
          !/\b(?:and|or|plus|with|but|except|maybe|probably|not|only|some|something|leftovers|unknown|today|yesterday|tomorrow|portion|portions|serving|servings)\b/i.test(foodName)) {
        return {foodName, quantity, meal:meal.toLowerCase(), day:day.toLowerCase()};
      }
      return {unsupported:true};
    }
    // Keep drills/readiness/workout discussion with the existing handlers.
    if (verb.toLowerCase() !== "had" || /^(?:my |a )?(?:breakfast|lunch|dinner|snack)\b/i.test(details) || /\b(?:saved portions?|for (?:a )?(?:breakfast|lunch|dinner|snack)|for my (?:breakfast|lunch|dinner|snack))\b/i.test(details)) {
      return {unsupported:true};
    }
    return null;
  }

  function coachWorkoutRemainingRequested(words){
    if(typeof words!=="string"||words.length>105)return false;
    const q=normalize(words).replace(/^(?:(?:hey |ok |okay )?coach[:,]? )?(?:please )?/,"").replace(/[?!.]+$/,"");
    return /^(?:what(?:'s| is) (?:still )?(?:left|remaining)|what do i (?:still )?have left|how many (?:exercises|lifts|movements) (?:are |do i have )?left(?: in (?:my |this |the |today's )?(?:workout|session))?|what(?:'s| is) (?:still )?(?:left|remaining) (?:in|for|of) (?:my |this |the |today's )?(?:workout|session)|what do i (?:still )?have left in (?:my |this |the )?workout|how many (?:working )?sets (?:are left|do i have left)(?: in (?:my |this |the )?workout)?|show (?:me )?what(?:'s| is) left in (?:my |this |the )?workout)$/.test(q);
  }

  // Guided's typed check-in permits exactly one diary preview plus a
  // read-only workout snapshot; never treat this as a generic action splitter.
  function parseGuidedPortionSnapshot(text) {
    if (typeof text !== "string") return null;
    const raw = text.normalize("NFKC");
    if (!raw.includes(";") || !/\bsaved portions?\b/i.test(raw)) return null;
    const reject={unsupported:true};
    const parts=raw.split(";").map(part=>part.trim());
    if(raw.length>160||/[\r\n]/.test(raw)||parts.length!==2||!parts.every(Boolean))return reject;
    const index=parts.findIndex(coachWorkoutRemainingRequested);
    if(index<0)return reject;
    const request=parseSavedPortionIntake(parts[1-index]);
    return !request||request.unsupported?reject:{request};
  }

  // A first-person body measurement report. Only a single named measurement with
  // its own unit counts; questions, lists, other days and implied numbers stay out
  // so the caller can ask instead of guessing what to save.
  function parseBodyMeasurementReport(text){
    if(typeof text!=="string"||!text.trim()||text.length>160)return null;
    const raw=text.normalize("NFKC").trim();
    if(/[?]/.test(raw)||/[;\r\n]/.test(raw))return null;
    const t=normalize(raw).replace(/^(?:(?:hey |ok |okay )?coach\s*:? )?(?:please )?/,"")
      .replace(/^(?:today|this morning|tonight|just now)\s+/,"").replace(/[.!]+$/,"").trim();
    if(!t||/\b(?:and|or|but|then|also|except|maybe|probably|not|only|yesterday|tomorrow|last week|next week|should|goal|target)\b/.test(t))return null;
    const weight=/^(?:(?:i |we )?(?:just )?(?:weighed|measured)(?: (?:myself|in))?(?: at)?|(?:my |the )?weight(?: is| was|:)?|i(?:'m| am)|i weigh|today(?:'s)? weight(?: is|:)?) (\d{2,4}(?:\.\d{1,2})?) ?(pounds?|lbs?|kilograms?|kgs?)(?: today| now)?$/.exec(t);
    const fat=/^(?:(?:i |we )?(?:measured|checked)(?: my)?(?: body ?fat)?(?: at|:)?|(?:my |the )?body ?fat(?: is| was|:)?|today(?:'s)? body ?fat(?: is|:)?) (\d{1,2}(?:\.\d{1,2})?) ?(?:percent|%)(?: today| now)?$/.exec(t);
    const hit=weight||fat;
    if(!hit)return null;
    const value=Number(hit[1]), unit=fat?"%":(/^k/.test(hit[2])?"kg":"lb");
    if(!Number.isFinite(value)||value<=0)return null;
    // Same plausible ranges the measurement screen enforces, so an impossible
    // number is never offered as a save.
    const key=weight?"weight":"bodyFatPct";
    const bounds=key==="weight"?(unit==="kg"?[9,680]:[20,1500]):[1,80];
    if(value<bounds[0]||value>bounds[1])return null;
    return {key,value,unit};
  }

  // -------- longitudinal questions --------
  // "How is my bench going?", "am I plateauing on squats?", "how often do I deadlift?", "how consistent have I been?":
  // read-only questions about logged history. Requests to change something never land here.
  // Body measurements, food, cardio, plans and daily steps aren't lifts: a trend question about them goes to the
  // handlers (and the AI Coach) that know that data, instead of matching a lift by a shared word.
  const NOT_A_LIFT = /^(?:(?:my |the )?(?:body ?weight|weight|weight loss|fat loss|body fat|bodyfat|body composition|waist|hips|measurements?|body|physique|diet|nutrition|eating|calories|calorie intake|protein|protein intake|carbs|fats?|macros|food|meals|hydration|water intake|cardio|conditioning|endurance|running|jogging|cycling|biking|swimming|walking|steps|step count|daily steps|5k|10k|half marathon|marathon|mile|mile time|pace|program|plan|routine|split|schedule|goals?|fitness|health|progress|gains))$/;
  function parseProgressQuestion(text) {
    const ask = parseProgressQuestionWords(text);
    return ask && ["trend", "stall", "frequency", "best"].includes(ask.kind) && NOT_A_LIFT.test(ask.exercise) ? null : ask;
  }
  function parseProgressQuestionWords(text) {
    const raw = String(text || "").trim();
    const t = normalize(raw).replace(/[.?!]+$/, "");
    if (!t || /\b(?:change|make|set|add|remove|replace|swap|move|increase|decrease|lower|raise|update|log|delete)\b/.test(t.replace(/^how (?:has|have) my /, ""))) return null;
    const ex = "(?:my |the )?(.+?)";
    let m;
    if ((m = new RegExp(`^(?:am i|have i) (?:plateau(?:ing|ed)|stall(?:ing|ed)|stuck|hit(?:ting)? a (?:plateau|wall)|hit a plateau)(?: (?:on|with|at|in) ${ex})?$`).exec(t)) ||
        (m = new RegExp(`^(?:is|has) ${ex} (?:plateau(?:ing|ed)|stall(?:ing|ed)|stuck|been stuck|stalled out)$`).exec(t)))
      return m[1] ? {kind:"stall", exercise:m[1]} : null;
    // Best lift: "what's my best squat?", "my bench PR", "heaviest deadlift", "personal record on bench".
    if ((m = /^(?:what(?:'?s| is| was) )?my (?:best|heaviest|top|max|biggest) (.{2,60}?)(?: ever| so far| lift| set)?$/.exec(t)) ||
        (m = /^(?:what(?:'?s| is) )?my (.{2,60}?) (?:pr|p r|personal (?:record|best)|max|best)$/.exec(t)) ||
        (m = /^(?:what(?:'?s| is) )?my (?:pr|personal (?:record|best)|max) (?:on|for|in) (?:the )?(.{2,60})$/.exec(t)) ||
        (m = /^(?:what(?:'?s| is) )?the (?:most|heaviest) (?:weight )?i(?:'ve| have)? (?:ever )?(?:lifted|done|used) (?:on|for) (?:the )?(.{2,60})$/.exec(t)))
      return /^(?:workouts?|week|day|session|streak|time)$/.test(m[1]) ? null : {kind:"best", exercise:m[1]};
    // Recovery: "how has my recovery been?", "am I recovering well?", "how have I been sleeping?" read check-ins, not lifts.
    if (/^(?:how (?:is|has|have) my (?:recovery|sleep|soreness|energy)(?: been)?(?: going| doing| lately| recently)*|(?:am i|have i been) (?:recovering|bouncing back)(?: well| ok| okay| enough| properly)?(?: between (?:workouts|sessions))?(?: lately| recently)?|how (?:am i|have i been) (?:recovering|sleeping)(?: between (?:workouts|sessions))?(?: lately| recently)?|(?:am i|have i been) (?:overtraining|over training|training too hard|doing too much)(?: lately| recently)?)$/.test(t))
      return {kind:"recovery"};
    if ((m = new RegExp(`^how (?:is|are|has|have) ${ex} (?:been )?(?:going|progressing|coming along|trending|doing|improving)(?: lately| recently)?$`).exec(t)) ||
        (m = new RegExp(`^how (?:am i|have i been) (?:progressing|doing|improving) (?:on|with|at|in) ${ex}$`).exec(t)) ||
        (m = new RegExp(`^(?:am i|have i been) getting stronger (?:on|at|in|with) ${ex}$`).exec(t)) ||
        (m = new RegExp(`^(?:is|are) ${ex} (?:going up|improving|getting better|getting heavier)$`).exec(t)) ||
        (m = new RegExp(`^(?:what(?:'?s| is) my|show me my|tell me about my) (.+?) (?:progress|trend|progression)$`).exec(t)))
      return /^(?:workouts?|workout today|session|it|that|this|things|everything)$/.test(m[1]) ? null
        : /^(?:training|my training|consistency)$/.test(m[1]) ? {kind:"consistency"} : {kind:"trend", exercise:m[1]};
    if ((m = new RegExp(`^how (?:often|many times|frequently) (?:do|did|have) i (?:do|done|train(?:ed)?|hit|did|perform(?:ed)?|work(?:ed)?) ${ex}(?: (?:a|per|each|every) week| (?:this|last|past) (?:week|month)| lately| recently)?$`).exec(t)))
      return /^(?:out|workouts?|training)$/.test(m[1]) ? {kind:"consistency"} : {kind:"frequency", exercise:m[1]};
    if ((m = /^how (?:often|many times|frequently) (?:do|did|have) i (squat|bench|deadlift|row|curl|lunge|press|run|bike|cycle|swim|walk|hike)(?:ed|ped)?(?: (?:a|per|each|every) week| (?:this|last|past) (?:week|month)| lately| recently)?$/.exec(t)))
      return {kind:"frequency", exercise:{bike:"bike", cycle:"bike"}[m[1]] || m[1]};
    if (/^(?:should i (?:take a |do a |have a )?deload(?: (?:week|now|soon|next week))?|do i need (?:a |to )?deload(?: week)?|(?:is it|is now a good) time (?:for a |to )?deload|am i due (?:for )?a deload|would a deload (?:help|be a good idea))$/.test(t))
      return {kind:"deload"};
    // Weekly volume: "how many sets did I do for chest this week?", "what's my training volume?", "how much volume for legs last week?"
    const when = "(?: (this week|this past week|in the last (?:7|seven) days|last week|the week before|a week|per week|weekly|lately|recently))?";
    if ((m = new RegExp(`^how many (?:working |hard )?sets (?:did i do|have i done|have i been doing|am i doing|do i do)(?: (?:for|on|of|per) ${ex})?${when}$`).exec(t)) && (m[2] || m[1] && /\b(?:week|weekly)\b/.test(m[1])))
      return volumeAsk(m[1], m[2]);
    if ((m = new RegExp(`^how many (?:working |hard )?sets of ${ex} (?:did i do|have i done|have i been doing|am i doing|do i do)${when}$`).exec(t)) && m[2])
      return volumeAsk(m[1], m[2]);
    if ((m = new RegExp(`^(?:what(?:'?s| is| was)|how(?:'?s| is)|show me|tell me) (?:my |the )?(?:weekly |training |workout |total )*volume(?: (?:for|on|of) ${ex})?${when}$`).exec(t)) ||
        (m = new RegExp(`^how much (?:training |total )?volume (?:did i do|have i done|am i doing|do i do)(?: (?:for|on|of) ${ex})?${when}$`).exec(t)))
      return volumeAsk(m[1], m[2]);
    if (/^(?:how consistent (?:have i been|am i)(?: lately| recently| this month)?|am i (?:training|working out|being) consistent(?:ly)?|how many workouts (?:did i do|have i done|have i had)(?: this week| this month| last week| lately| recently)?|how often (?:do|have) i (?:work(?:ed)? out|train(?:ed)?|lift(?:ed)?)(?: lately| recently| a week| per week)?)$/.test(t))
      return {kind:"consistency"};
    return null;
  }
  function volumeAsk(target, when) {
    let t = String(target || "").replace(/ (?:this|last|per|a) week$| weekly$/, "").trim();
    if (/^(?:it|that|this|everything|all|total|workouts?|training|in total|overall)$/.test(t)) t = "";
    return {kind:"volume", target:t || null, week:/^(?:last week|the week before)$/.test(when || "") ? "last" : "this"};
  }
  // Volume is counted in finished working sets by each exercise's main muscle, never by adding pounds, because per-hand
  // dumbbell, combined barbell, machine and bodyweight loads cannot be added into one honest number.
  const VOLUME_GROUPS = {chest:["chest"], pecs:["chest"], back:["back","lats","traps","rear delts"],
    lats:["lats"], traps:["traps"], shoulders:["shoulders","rear delts"], delts:["shoulders","rear delts"], "rear delts":["rear delts"],
    quads:["quads"], quadriceps:["quads"], hamstrings:["hamstrings"], glutes:["glutes"], calves:["calves"], biceps:["biceps"],
    triceps:["triceps"], forearms:["forearms"], core:["core","obliques"], abs:["core","obliques"], obliques:["obliques"],
    adductors:["adductors"], abductors:["abductors"], legs:["quads","hamstrings","glutes","calves","adductors","abductors"],
    "lower body":["quads","hamstrings","glutes","calves","adductors","abductors"], arms:["biceps","triceps","forearms"],
    "upper body":["chest","back","lats","traps","shoulders","rear delts","biceps","triceps","forearms"]};
  const VOLUME_ALIAS = {pec:"pecs", pectorals:"chest", shoulder:"shoulders", delt:"delts", quad:"quads", hamstring:"hamstrings", hammies:"hamstrings",
    glute:"glutes", calf:"calves", bicep:"biceps", tricep:"triceps", forearm:"forearms", ab:"abs", leg:"legs", arm:"arms", lat:"lats", trap:"traps"};
  function volumeGroup(target) {
    let k = normalize(target).replace(/^(?:my|the) /, "").replace(/ (?:muscles?|work|training|day)$/, "");
    k = VOLUME_ALIAS[k] || k;
    return VOLUME_GROUPS[k] ? {label:k, muscles:VOLUME_GROUPS[k]} : null;
  }
  function countWorkingSets(sessions, {from, to, include = () => true}) {
    let sets = 0;
    const days = new Set(), byKey = new Map();
    for (const s of sessions || []) {
      if (!s || s.completionOnly || !Number.isFinite(s.start) || s.start < from || s.start >= to) continue;
      for (const e of s.exercises || []) {
        if (!e || e.skipped || !include(e)) continue;
        // A per-side pair (L and R rows) is one set, as in the app's own set counts.
        const n = (e.sets || []).filter(z => z && z.done === true && z.t !== "w" && z.side !== "R").length;
        if (!n) continue;
        sets += n; days.add(new Date(s.start).toDateString());
        byKey.set(e.exId, (byKey.get(e.exId) || 0) + n);
      }
    }
    return {sets, days:days.size, byKey};
  }
  // "Should I deload?" from every lift with logged work: rows are {name, trend, stall} statuses from RWProgression.
  // Only logged sets are read, so the answer says so; one stalled lift alone is not a case for a whole deload week.
  // Recovery from the person's own pre-workout check-ins and logged feedback over the last 4 weeks, against the 4 before.
  // Each summary: {workouts, checked, poorSleep, lowEnergy, sore, flagged, pain, stoppedEarly, lighter}.
  function describeRecovery(now, before) {
    const n = (k, one, many) => `${k} ${k === 1 ? one : many}`;
    if (!now?.workouts && !before?.workouts) return "I don’t see any saved workouts in the last 8 weeks, so there’s nothing to read recovery from.";
    if (!now?.workouts) return "You haven’t saved a workout in the last 4 weeks, so I can’t say how recovery has been lately.";
    let text;
    if (!now.checked) text = `You didn’t fill in the quick check-in before any of your ${n(now.workouts, "workout", "workouts")} in the last 4 weeks, so I can’t say how sleep, energy or soreness have been.`;
    else {
      text = `In the last 4 weeks you checked in before ${now.checked} of ${n(now.workouts, "workout", "workouts")}.`;
      const signs = [now.poorSleep && `sleep was poor ${n(now.poorSleep, "time", "times")}`, now.lowEnergy && `energy was low ${n(now.lowEnergy, "time", "times")}`,
        now.sore && `you were very sore ${n(now.sore, "time", "times")}`].filter(Boolean);
      text += signs.length ? ` Of those, ${signs.length > 1 ? signs.slice(0, -1).join(", ") + " and " + signs[signs.length - 1] : signs[0]}.`
        : " None of them showed poor sleep, low energy or heavy soreness.";
      if (before?.checked >= 2 && now.checked >= 2) {
        const share = x => x.flagged / x.checked, a = share(now), b = share(before);
        const how = a > b + 0.15 ? "more often than" : a < b - 0.15 ? "less often than" : "about as often as";
        text += ` That’s ${how} the 4 weeks before, when ${before.flagged} of ${before.checked} check-ins showed at least one of those.`;
      }
    }
    if (now.lighter) text += ` Coach lightened ${n(now.lighter, "workout", "workouts")} after a check-in.`;
    const hurt = [now.pain && `reported pain in ${n(now.pain, "workout", "workouts")}`, now.stoppedEarly && `stopped an exercise early in ${n(now.stoppedEarly, "workout", "workouts")}`].filter(Boolean);
    if (hurt.length) text += ` You ${hurt.join(" and ")}.`;
    text += " This reads only your check-ins and logged feedback, not a medical judgment.";
    if (now.pain >= 2) text += " Pain that keeps coming back is worth having checked.";
    return text;
  }
  // "How are my legs going?": a short read of each lift in that muscle group with logged work, never one lift picked by name.
  function describeGroupTrend(group, rows) {
    const label = String(group).replace(/^(legs|arms)$/, m => m.slice(0, -1));
    if (!rows?.length) return `I don’t see any ${label} lifts with finished sets in the last 12 weeks.`;
    const say = r => r.stall === "review" ? "looks stalled" : ({higher:"is going up", lower:"has come down", steady:"has held steady",
      effort_unknown:"has held steady", easier:"has held and felt easier lately", harder:"has held but felt harder lately",
      mixed:"has no clear direction yet", setup:"changed setup recently, so I won’t compare its weights",
      modified:"had a recent session cut short or adjusted, so I won’t read a trend from it"}[r.trend] || "doesn’t have enough comparable sessions yet");
    const cap = x => x.charAt(0).toUpperCase() + x.slice(1);
    const shown = rows.slice(0, 5).map(r => `${cap(r.name)} ${say(r)}.`).join(" ");
    const more = rows.length > 5 ? ` ${rows.length - 5} more ${label} lift${rows.length - 5 === 1 ? "" : "s"} aren’t listed.` : "";
    return `Here’s how each ${label} lift you trained in the last 12 weeks is going. ${shown}${more} Ask about one lift, like “how is my bench going?”, for its numbers.`;
  }
  function describeDeload(rows) {
    const list = names => names.slice(0, 3).join(", ") + (names.length > 3 ? ` and ${names.length - 3} more` : "");
    const readable = ["higher", "lower", "mixed", "steady", "easier", "harder", "effort_unknown"];
    const judged = (rows || []).filter(r => readable.includes(r.trend) || r.stall === "review");
    if (!judged.length) return "I can’t tell yet. None of your lifts has enough comparable sessions to read a trend: I need four sessions over at least three weeks at the same reps and setup. How you’re sleeping and recovering matters more until then.";
    const stalled = judged.filter(r => r.stall === "review").map(r => r.name);
    const down = judged.filter(r => r.trend === "lower" && r.stall !== "review").map(r => r.name);
    const harder = judged.filter(r => r.trend === "harder" && r.stall !== "review").map(r => r.name);
    const signs = stalled.length + down.length + harder.length;
    // A mixed trend has no clear direction: it is neither a reason to deload nor reassurance.
    const mixed = judged.filter(r => r.trend === "mixed" && r.stall !== "review").map(r => r.name), steady = judged.length - signs - mixed.length;
    const cap = x => x.charAt(0).toUpperCase() + x.slice(1);
    const unclear = mixed.length ? ` ${cap(list(mixed))} ${mixed.length === 1 ? "has" : "have"} no clear direction yet.` : "";
    const parts = [stalled.length && `${list(stalled)} ${stalled.length === 1 ? "looks" : "look"} stalled`,
      down.length && `${list(down)} ${down.length === 1 ? "has" : "have"} come down`,
      harder.length && `${list(harder)} ${harder.length === 1 ? "is" : "are"} feeling harder at the same weight`].filter(Boolean).join("; ");
    const note = " This reads only your logged sets, not how you feel.";
    if (signs >= 2) return `A deload week looks reasonable: ${parts}. You can say “make next week a deload”.${unclear}${note}`;
    if (signs === 1) return `Only one lift points that way: ${parts}. That alone isn’t a strong case for a whole deload week, so holding or lightening just that lift may be enough. If you also feel run down, you can say “make next week a deload”.${unclear}${note}`;
    return (steady ? `Nothing in your logs points to a deload right now. ${steady} lift${steady === 1 ? " is" : "s are"} going up or holding steady.`
      : "Nothing in your logs clearly points to a deload, but I can’t call any lift steady either.") + unclear + note;
  }
  // Plain words for a strength trend (RWProgression.strengthTrend) and, for a plateau question, its stall review.
  function describeProgress(name, trend, stall, {fmtDate = d => new Date(d).toDateString(), seen = 0} = {}) {
    const n = name, logs = trend?.logs || [], u = trend?.unit === "kg" ? "kg" : "lb";
    const w = r => `${Math.round(r.weight * 10) / 10} ${u}`;
    const span = logs.length ? ` (${fmtDate(logs[0].date)} to ${fmtDate(logs[logs.length - 1].date)})` : "";
    const why = {
      setup:`Your recent ${n} sessions don’t use the same setup (units, per-side or combined loads, equipment, program or targets), so comparing their weights would be misleading.`,
      modified:`A recent ${n} session was cut short, skipped, flagged for pain or adjusted for readiness, so I won’t read a trend from it.`,
      insufficient:`I don’t have enough comparable ${n} sessions to call a trend yet. I need four sessions over at least three weeks at the same reps and setup, with the latest in the past three weeks.` +
        (seen ? ` I found ${seen} ${n} session${seen === 1 ? "" : "s"} in the last 12 weeks.` : ` I don’t see ${n} in your last 12 weeks.`)
    };
    let text;
    switch (trend?.status) {
      case "higher": text = `Your ${n} is going up. At ${trend.reps} reps you went from ${w(logs[0])} to ${w(logs[3])} across your last four comparable sessions${span}.`; break;
      case "lower": text = `Your ${n} has come down. At ${trend.reps} reps it went from ${w(logs[0])} to ${w(logs[3])}${span}. Sleep, stress or a lighter plan can do that, so it’s worth checking before you change anything.`; break;
      case "mixed": text = `No clear direction yet for ${n}. Your last four comparable sessions at ${trend.reps} reps were ${logs.map(w).join(", ")}${span}.`; break;
      case "easier": text = `Your ${n} has held at ${w(logs[0])} for ${trend.reps} reps across four sessions${span}, and it has felt easier lately. You may be ready to add weight.`; break;
      case "harder": text = `Your ${n} has held at ${w(logs[0])} for ${trend.reps} reps across four sessions${span}, and it has felt harder lately. Recovery may be worth a look before adding weight.`; break;
      case "steady": text = `Your ${n} has held at ${w(logs[0])} for ${trend.reps} reps across four sessions${span}, with no clear change in how hard it felt.`; break;
      case "effort_unknown": text = `Your ${n} has held at ${w(logs[0])} for ${trend.reps} reps across four sessions${span}. Logging how hard sets feel (RPE) would show whether it’s getting easier.`; break;
      default: text = why[trend?.status] || why.insufficient;
    }
    if (!stall) return text;
    if (stall.status === "review") return `It looks like a plateau. Your ${n} has had the same weights, reps and effort for ${stall.sessions.length} sessions over ${stall.weeks} weeks. A small weight jump, a different rep range or a lighter week can help; you can say “make next week a deload”.`;
    if (stall.status === "changed") return `No plateau: your ${n} weights or reps have changed over the last five weeks. ${text}`;
    if (stall.status === "effort_changed") return `Not a clear plateau: your ${n} numbers have held, but how hard the sets felt has changed. ${text}`;
    const stallWhy = {
      insufficient:`I can’t call a plateau yet. That needs at least six ${n} sessions across five weeks.`,
      gaps:`I can’t call a plateau because your ${n} sessions have gaps of more than three weeks or the latest is over three weeks old.`,
      same_day:`I can’t call a plateau because ${n} was logged twice on one day in the comparison window.`,
      incomplete:`I can’t call a plateau because a recent ${n} session wasn’t fully completed.`,
      disrupted:`I can’t call a plateau because a recent ${n} session had pain, stopped early or a readiness change.`,
      setup:`I can’t call a plateau because your ${n} setup changed (units, per-side loads, equipment, program or targets).`,
      effort_unknown:`Your ${n} numbers have held, but without logged effort (RPE) I can’t tell a plateau from steady practice.`
    };
    return `${stallWhy[stall.status] || stallWhy.insufficient} ${trend && ["higher", "lower", "mixed", "steady", "easier", "harder", "effort_unknown"].includes(trend.status) ? text : ""}`.trim();
  }

  // "Delete everything I logged today", "clear my food log", "remove the last two things I logged": a request to remove
  // more than one entry at once. Coach removes one entry at a time, so this only says so and names nothing to remove.
  function parseBulkRemoval(text) {
    const t = normalize(String(text || "")).replace(/[.!]+$/, "");
    if (!t || /\?$/.test(String(text || "").trim())) return null;
    const m = /^(?:please )?(?:(?:can|could|would) you (?:please )?)?(delete|remove|erase|clear|wipe|empty|reset|undo)(?: out)? (.+?)(?: please)?$/.exec(t);
    if (!m) return null;
    const rest = m[2];
    const day = /\byesterday(?:'s)?\b/.test(rest) ? "yesterday" : "today";
    // "Remove all my food from yesterday", "delete all of today's meals": "all" over the whole diary.
    const whole = /^(?:all (?:of )?(?:the )?)?(?:my |the |today's |yesterday's )?(?:whole |entire )?(?:food |nutrition |meal )?(?:log|diary|journal|food|foods|meals|nutrition)(?: (?:i (?:logged|ate|had) )?(?:for |from |on )?(?:today|yesterday))?$/.test(rest) &&
      /\b(?:food|nutrition|meal|meals|diary|journal)\b/.test(rest);
    const head = rest.replace(/^(?:out |off )/, "");
    if (!whole && !MANY_ENTRIES.test(head)) return null;
    // "Undo everything" and "clear everything" with nothing else are about a review, not saved entries.
    if (!whole && /^(?:everything|all|both|all of (?:it|them|that|those)|both of (?:them|those|these))$/.test(head)) return null;
    // "Delete the first two sets of bench yesterday" names one lift; its own reader removes those sets.
    if (!whole && (parseHistoryCorrection(text) || parseFoodLogEdit(text)) || /\bsets? (?:of|on|from) (?!(?:it|them|that|those|these|today|yesterday|my (?:workout|log)|the (?:workout|log))\b)\w/.test(rest)) return null;
    const scope = /\b(?:food|foods|nutrition|meals?|snacks?|diary|journal|ate|eaten|calories)\b/.test(rest) ? "food"
      : /\b(?:sets?|reps?|workouts?|exercises?|lifts?|sessions?|cardio)\b/.test(rest) ? "workout" : "any";
    return {scope, day, ...(whole && scope === "food" ? {whole:true} : {})};
  }
  // "I only ate half of that", "remove the snack I just logged", "move the protein bar to yesterday": edits to a food
  // already in today's or yesterday's diary. Workout words ("set", "exercise") never land here.
  const FOOD_FRACTIONS = [[/^half(?: of)?$|^a half(?: of)?$/, 0.5], [/^(?:a|one) third(?: of)?$/, 1 / 3], [/^two thirds(?: of)?$/, 2 / 3],
    [/^(?:a|one) quarter(?: of)?$|^a fourth(?: of)?$/, 0.25], [/^three quarters(?: of)?$/, 0.75], [/^(?:double|twice|two)(?: of)?$/, 2]];
  function parseFoodLogEdit(text) {
    const t = normalize(String(text || "")).replace(/[.!]+$/, "");
    if (!t || /\?$/.test(String(text || "").trim()) || ADVICE.test(t)) return null;
    if (/\b(?:sets?|reps?|exercises?|workouts?|sessions?|lifts?|cardio|program|plan|weight|pounds|lbs?|kg)\b/.test(t)) return null;
    // A bare "that" or "it" points at food only after "ate" or "had"; "remove it" alone may mean an exercise.
    const LAST = /^(?:(?:that|this) (?:meal|snack|food|entry|item)|the last (?:thing|food|entry|item|one|meal|snack) i (?:just )?(?:logged|ate|had|entered|added)|what i (?:just )?(?:logged|ate|had|entered|added)|the (?:meal|snack|food|thing|entry|item) i (?:just )?(?:logged|ate|had|entered|added)|(?:my|the) (?:last|latest|most recent) (?:entry|meal|snack|food|food entry|diary entry|food log entry|thing i logged))$/;
    const target = (phrase, keepMeal = false) => {
      let p = phrase.trim();
      if (LAST.test(p)) return {last:true};
      // "The eggs at breakfast", "the oatmeal for lunch yesterday": a meal said beside a food only helps find it, since most
      // entries don't record a meal. "Another oatmeal for lunch" logs a new portion, so the repeat reader keeps the meal.
      if (!keepMeal) p = p.replace(/ (?:at|for|from|during|with) (?:my |the )?(?:breakfast|lunch|dinner|supper)(?= (?:today|yesterday)$|$)/, "");
      // "Yesterday's oatmeal" names the day the way "the oatmeal from yesterday" does.
      const own = /^(?:the |my )?(today|yesterday)'s (.+)$/.exec(p);
      if (own) p = `${own[2]} ${own[1]}`;
      // "The oatmeal this morning", "the eggs from earlier today": a time earlier today is today's diary.
      p = p.replace(/ (?:from |at |in |during )?(?:this morning|earlier today|this afternoon|this evening|tonight|earlier)$/, " today");
      const m = /^(?:the |my |that )?(.+?)(?: i (?:just )?(?:logged|ate|had|entered|added))?(?: (?:from |on )?(today|yesterday))?(?: from (?:my |the )?(?:food |nutrition )?(?:log|diary|journal))?$/.exec(p);
      if (!m || !m[1] || /^(?:last|it|that|this)$/.test(m[1]) || m[1].split(" ").length > 6) return null;
      // "Everything", "all of it" and "the last two things" name more than one entry; one entry is what these edits change.
      if (MANY_ENTRIES.test(m[1])) return null;
      // "two saved portions of oatmeal for lunch" logs new portions; it never edits the entry it came from.
      if (/\b(?:saved|portions?|servings?)\b|\bfor (?:breakfast|lunch|dinner|a snack|snack)\b/.test(m[1])) return null;
      return {name:m[1], day:m[2] || "today"};
    };
    let m;
    // "Copy yesterday's food to today", "I ate the same as yesterday": every entry of yesterday's diary, copied into today's.
    // A meal ("yesterday's breakfast") isn't read, since most entries don't record one.
    const DIARY = "(?:food|foods|meals|food diary|diary|food log|food journal|entries|food entries|eating|nutrition)";
    if (new RegExp(`^(?:please )?(?:copy|repeat|duplicate|log|add|re-?log) (?:all (?:of )?)?(?:yesterday'?s|yesterdays) ${DIARY}(?: (?:to|into|for|on) today(?:'?s (?:diary|log))?)?(?: too| again)?$`).test(t)
      || new RegExp(`^(?:please )?(?:copy|repeat|duplicate|log|add) (?:all (?:of )?)?(?:my |the )?${DIARY} (?:from yesterday|i (?:ate|had|logged) yesterday)(?: (?:to|into|for|on) today)?(?: too| again)?$`).test(t)
      || /^(?:i )?(?:ate|had|eating|eat) (?:the )?(?:exact |exactly the )?same(?: (?:food|foods|thing|things|meals|stuff))? (?:today )?(?:as|that i (?:ate|had)) yesterday(?: today)?$/.test(t)
      || /^(?:please )?(?:log|copy|add) (?:the )?same (?:food|foods|meals|stuff|things|entries) as yesterday(?: (?:for )?today)?$/.test(t)
      || /^same (?:food|foods|meals) as yesterday(?: today)?$/.test(t))
      return {action:"copyDay", from:"yesterday", to:"today"};
    // "I ate 2 eggs, not 3", "I only had one slice of pizza instead of two": the logged entry scaled by the count said.
    // "Two thirds of the oatmeal instead of one" is a fraction, so it goes on to the fraction reader below.
    const COUNT = "(\\d{1,2}|a|an|one|two|three|four|five|six|seven|eight|nine|ten)";
    const count = w => /^\d/.test(w) ? Number(w) : /^an?$/.test(w) ? 1 : NUM[w];
    if ((m = new RegExp(`^(?:i )?(?:only |actually |really )?(?:ate|had|eaten) ${COUNT} (.+?),? (?:not|instead of) ${COUNT}(?:,? (yesterday|today))?(?:,? (?:at|for|with) (?:breakfast|lunch|dinner|supper)(?: (yesterday|today))?)?$`).exec(t)) && !/^(?:halfs?|halves|thirds?|quarters?|fourths?)\b/.test(m[2])) {
      const ate = count(m[1]), logged = count(m[3]);
      if (!(Number.isInteger(ate) && Number.isInteger(logged) && ate >= 1 && logged >= 1 && ate !== logged && ate <= 20 && logged <= 20)) return null;
      // "I ate 2 eggs, not 3, yesterday": the day said after the counts is the entry's day.
      const day = m[4] || m[5];
      if (m[4] && m[5]) return null;
      const tgt = target(day ? `${m[2]} ${day}` : m[2]);
      return tgt ? {action:"scale", factor:ate / logged, target:tgt, counts:{ate, logged}} : null;
    }
    // "That was 2 servings, not 1", "the oatmeal was one serving instead of two": servings said against servings logged.
    if ((m = new RegExp(`^(.+?) (?:was|were|is) (?:actually |really |only )?${COUNT} (?:servings?|portions?),? (?:not|instead of) ${COUNT}(?: (?:servings?|portions?))?$`).exec(t))) {
      const ate = count(m[2]), logged = count(m[3]);
      if (!(Number.isInteger(ate) && Number.isInteger(logged) && ate >= 1 && logged >= 1 && ate !== logged && ate <= 20 && logged <= 20)) return null;
      const said = m[1].replace(/^i (?:ate|had) /, "");
      const tgt = /^(?:that|it|this|my last entry)$/.test(said) ? {last:true} : target(said);
      return tgt ? {action:"scale", factor:ate / logged, target:tgt, counts:{ate, logged, unit:"serving"}} : null;
    }
    // "The oatmeal was 2 servings", "make that 1.5 servings": servings with no count logged. What was logged counts as one
    // serving, unless Coach logged it as saved portions; the app works out the factor from the entry it finds.
    if ((m = /^(?:(?:please )?(?:change|make|set|update|fix|correct) (.+?) (?:to |into )?|(.+?) (?:was|were|is) (?:actually |really |only )?)(\d{1,2}(?:\.\d{1,2})?|one|two|three|four|five|six|seven|eight|nine|ten|half a|a half|one and a half|two and a half) (?:servings?|portions?)(?:,? (yesterday|today))?$/.exec(t))) {
      const said = (m[1] || m[2]).replace(/^i (?:ate|had) /, "");
      // A meal or a daily target isn't one entry: "lunch was 2 servings", "make my protein 2 servings".
      if (/^(?:my |the |today's |yesterday's )?(?:breakfast|lunch|dinner|supper|snacks?|meals?|protein|carbs|fat|calories|macros|intake|food|diary)$/.test(said)) return null;
      const n = /^\d/.test(m[3]) ? Number(m[3]) : {"half a":0.5, "a half":0.5, "one and a half":1.5, "two and a half":2.5}[m[3]] ?? NUM[m[3]];
      if (!(Number.isFinite(n) && n > 0 && n <= 20)) return null;
      const tgt = /^(?:that|it|this|my last entry)$/.test(said) ? (m[4] ? null : {last:true}) : target(m[4] ? `${said} ${m[4]}` : said);
      return tgt ? {action:"scale", servings:n, target:tgt} : null;
    }
    if ((m = /^(?:i )?(?:actually |really )?(?:ate|had) (.+?) twice(?:,? not once)?$/.exec(t))) {
      const tgt = /^(?:it|that|this)$/.test(m[1]) ? {last:true} : target(m[1]);
      return tgt ? {action:"scale", factor:2, target:tgt} : null;
    }
    if ((m = /^(?:i )?(?:only |actually |really )?(?:ate|had|finished|eaten) (half|a half|a third|one third|two thirds|a quarter|one quarter|a fourth|three quarters|double|twice|two) (?:of )?(.+?)(?: (?:not|instead of) (?:all of it|the whole thing|the whole portion|one))?$/.exec(t))) {
      const frac = FOOD_FRACTIONS.find(([re]) => re.test(m[1]));
      // "I had half instead of the whole thing" names no food: it's the last entry.
      if (/^(?:not|instead of) /.test(m[2]) && !/^(?:not|instead of) (?:all of it|all of that|the whole thing|the whole portion|the whole serving|the full portion|one)$/.test(m[2])) return null;
      const tgt = /^(?:it|that|this|those|them)$|^(?:not|instead of) /.test(m[2]) ? {last:true} : target(m[2]);
      return frac && tgt ? {action:"scale", factor:frac[1], target:tgt} : null;
    }
    // "Rename the protein bar to quest bar", "change the name of that to Greek yogurt": only the entry's name changes.
    const RENAME = [/^(?:please )?(?:rename|relabel) (.+?) (?:to|as) (.+)$/i, /^(?:please )?(?:change|fix|correct|update|edit) the name of (.+?) to (.+)$/i,
      /^(?:please )?(?:change|fix|correct|update|edit) (.+?)['’]s name to (.+)$/i];
    if (RENAME.some(re => re.test(t))) {
      const raw = String(text || "").trim().replace(/[.!]+$/, "");
      const said = RENAME.map(re => re.exec(t)).find(Boolean), rawName = (RENAME.map(re => re.exec(raw)).find(Boolean) || said)[2];
      const name = rawName.trim().replace(/^["“'‘]|["”'’]$/g, "").replace(/^(?:an?|the) /i, "").trim();
      if (!/\p{L}/u.test(name) || name.length > 60 || /^(?:it|that|this)$/i.test(name)) return null;
      const tgt = /^(?:that|it|this|that entry|this entry|my last entry)$/.test(said[1]) ? {last:true} : target(said[1]);
      if (!tgt || (!tgt.last && tgt.name.toLowerCase() === name.toLowerCase())) return null;
      const loose = !tgt.last && !/\b(?:logged|ate|had|food|meal|snack|breakfast|lunch|dinner|diary|entry)\b/.test(t);
      return {action:"rename", name:name[0].toUpperCase() + name.slice(1), target:tgt, ...(loose ? {loose:true} : {})};
    }
    // "Log the protein bar again", "I had another protein bar", "add one more oatmeal": a copy of that entry in today's diary.
    if ((m = /^(?:please )?(?:log|add|record|enter) (.+?) again(?: (?:for )?today)?$/.exec(t))
      || (m = /^(?:please )?(?:log|add|record) (?:another|one more) (.+?)(?: (?:for )?today)?$/.exec(t))
      || (m = /^i (?:just )?(?:had|ate) (?:another|one more) (.+?)(?: today)?$/.exec(t))
      || (m = /^i (?:just )?(?:had|ate) (.+?) again(?: today)?$/.exec(t))) {
      const said = m[1].trim();
      // "I had the oatmeal yesterday again" doesn't say which day's entry to copy.
      if (/^i /.test(t) && /\b(?:today|yesterday)\b/.test(said)) return null;
      if (/^(?:it|that|this)$/.test(said)) return {action:"repeat", target:{last:true}};
      const tgt = target(said, true);
      if (!tgt || /^(?:one|serving|portion|meal|snack|thing|helping)$/.test(tgt.name)) return null;
      // A food said without a day is looked for today, then yesterday; the copy always goes in today's diary.
      return {action:"repeat", target:tgt, ...(/\b(?:today|yesterday)\b/.test(said) ? {} : {fallbackDay:"yesterday"})};
    }
    // "I didn't eat the oatmeal", "I never had the protein bar yesterday": an entry logged by mistake.
    if ((m = /^i (?:(?:didn't|did not|didnt) (?:actually |really )?(eat|have|drink)|never (?:actually |really )?(?:ate|had|drank)) (.+?)(?: after all)?$/.exec(t))) {
      if (!m[1]) m[1] = /\bhad\b/.test(t) ? "have" : "eat";
      const said = m[2];
      // "I didn't eat the oatmeal, only half" or "… all of the oatmeal" is a portion, not a food never eaten.
      if (/\b(?:only|just|half|some|much|most|whole|entire|all|any|but|except|instead|more|less|than|quarter|third|bite|bites)\b/.test(said)) return null;
      if (/^(?:it|that|this)$/.test(said)) return {action:"remove", target:{last:true}};
      const tgt = target(said);
      if (!tgt) return null;
      // "Have" without a food word may mean something else, so the name must match a diary entry.
      const loose = m[1] === "have" && !/\b(?:logged|food|meal|snack|breakfast|lunch|dinner|diary)\b/.test(t);
      return {action:"remove", target:tgt, ...(loose ? {loose:true} : {})};
    }
    if ((m = /^(?:please )?(?:remove|delete|take off|take out|erase|get rid of) (.+?)(?: (?:from|off) (?:my |the )?(?:food |nutrition )?(?:log|diary|journal))?$/.exec(t))) {
      const said = m[1];
      // A named food needs a food word somewhere so "remove bench" stays a workout edit.
      const tgt = target(said);
      if (!tgt) return null;
      // Without a food word the name must match a diary entry before Coach treats it as food ("remove bench" stays a workout edit).
      const loose = !tgt.last && !/\b(?:logged|ate|had|log|diary|journal|food|meal|snack|breakfast|lunch|dinner)\b/.test(t);
      return {action:"remove", target:tgt, ...(loose ? {loose:true} : {})};
    }
    if ((m = /^(?:please )?(?:move|change|switch|put|log) (.+?) (?:to|for|under|on) (yesterday|today)(?: instead)?$/.exec(t))) {
      const tgt = target(m[1]);
      if (!tgt) return null;
      if (tgt.last) return m[2] === "yesterday" ? {action:"move", toDay:"yesterday", target:tgt} : null;
      if (tgt.day === m[2]) return null;
      const loose = !/\b(?:logged|ate|had|food|meal|snack|breakfast|lunch|dinner)\b/.test(t);
      return {action:"move", toDay:m[2], target:tgt, ...(loose ? {loose:true} : {})};
    }
    // "I had the protein bar yesterday, not today", "the oatmeal was from yesterday, not today": logged on the wrong day.
    if ((m = /^(?:i (?:actually |really )?(?:ate|had) (.+?) |(.+?) (?:was|were) (?:actually |really )?(?:from |on |for )?)(yesterday|today),? (?:not|instead of) (yesterday|today)$/.exec(t)) && m[3] !== m[4]) {
      const said = m[1] || m[2];
      // A bare "it was yesterday" may be a workout; "I ate it yesterday" is food.
      const tgt = /^(?:that|it|this|my last entry)$/.test(said) ? (m[1] ? {last:true} : null) : target(said);
      if (!tgt || (!tgt.last && /\b(?:yesterday|today)\b/.test(said))) return null;
      return tgt.last ? (m[3] === "yesterday" ? {action:"move", toDay:"yesterday", target:{last:true}} : null)
        : {action:"move", toDay:m[3], target:{...tgt, day:m[4]}, ...(/\b(?:ate|had|food|meal|snack|breakfast|lunch|dinner)\b/.test(t) ? {} : {loose:true})};
    }
    // "The protein bar was 250 calories", "the oatmeal had 30 g protein and 5 g fat", "change the calories of my protein bar to 250":
    // the recorded values of one entry, replaced with the numbers said.
    const FIELD = w => /^(?:kcal|calories|cals?)$/.test(w) ? "cal" : /^protein$/.test(w) ? "protein" : /^(?:carbs?|carbohydrates)$/.test(w) ? "carbs" : /^fat$/.test(w) ? "fat" : null;
    const ITEM = String.raw`(\d{1,5}(?:\.\d{1,2})?) ?(?:(kcal|calories|cals?)|(?:g|grams?)? ?(?:of )?(protein|carbs?|carbohydrates|fat))`;
    const readValues = list => {
      const out = {};
      for (const x of list.matchAll(new RegExp(ITEM, "g"))) { const k = FIELD(x[2] || x[3]); if (!k || k in out) return null; out[k] = Number(x[1]); }
      return Object.keys(out).length ? out : null;
    };
    const LIST = String.raw`(${ITEM.replace(/\((?!\?)/g, "(?:")}(?:(?:,? and|,)? ${ITEM.replace(/\((?!\?)/g, "(?:")}){0,3})`;
    const valuesTarget = said => {
      const p = said.trim();
      if (/^(?:i|we|it all|everything|today|yesterday|my day|(?:my |the )?(?:breakfast|lunch|dinner|snacks?|meals?))$/.test(p) || /\b(?:target|goal|daily|intake|macros?|limit|total)\b/.test(p)
        || /^(?:my |the )?(?:protein|calories|carbs|fat|fiber|sugar)(?: (?:today|yesterday))?$/.test(p)) return null;
      return /^(?:that|it|this|that entry|this entry|my last entry)$/.test(p) ? {last:true} : target(p);
    };
    if ((m = new RegExp(String.raw`^(.+?) (?:was|were|is|had|has)(?: actually| really| only)? ${LIST}(?:,? not .+)?$`).exec(t))) {
      const values = readValues(m[2]), tgt = values && valuesTarget(m[1]);
      return tgt ? {action:"values", values, target:tgt} : null;
    }
    // "Log the oatmeal as 350 calories", "change my protein bar to 20 g protein": the entry named, then its new values.
    if ((m = new RegExp(String.raw`^(?:please )?(?:log|record|enter|save|change|update|set|correct|fix|make) ((?:the|my|that|this)(?: .+?)?) (?:as|at|to) ${LIST}$`).exec(t))) {
      const values = readValues(m[2]), tgt = values && valuesTarget(m[1]);
      return tgt ? {action:"values", values, target:tgt} : null;
    }
    if ((m = /^(?:please )?(?:change|set|update|correct|fix|make) (?:the )?(calories|cals|protein|carbs|fat) (?:of|in|for|on) (.+?) to (\d{1,5}(?:\.\d{1,2})?)(?: ?(?:g|grams|kcal|calories))?$/.exec(t))
      || (m = /^(?:please )?(?:change|set|update|correct|fix|make) (.+?)'s (calories|protein|carbs|fat) to (\d{1,5}(?:\.\d{1,2})?)(?: ?(?:g|grams|kcal|calories))?$/.exec(t))) {
      const [field, said] = FIELD(m[1]) ? [m[1], m[2]] : [m[2], m[1]];
      const tgt = valuesTarget(said);
      return tgt ? {action:"values", values:{[FIELD(field)]:Number(m[3])}, target:tgt} : null;
    }
    // "change that serving to eight ounces", "make the chicken 200 grams", "that was actually 6 oz": a new portion size.
    const AMOUNT = "(\\d{1,4}(?:\\.\\d{1,2})?|[a-z]+) (oz|ounces?|g|grams?)";
    const amountOf = (n, u) => { const v = /^\d/.test(n) ? Number(n) : NUM[n]; return Number.isFinite(v) && v > 0 ? {value:v, unit:/^o/.test(u) ? "oz" : "g"} : null; };
    const SERVING = /^(?:that|it|this|that serving|this serving|the serving|my serving|that portion|the portion|that serving size|the serving size|my last entry)$/;
    // "The chicken was 200g", "change it to 6oz": the number and unit written together.
    const tA = t.replace(/\b(\d{1,4}(?:\.\d{1,2})?)(oz|ounces?|g|grams?)\b(?=(?: instead| not .+)?$)/, "$1 $2");
    if ((m = new RegExp(`^(?:please )?(?:change|make|set|update|correct|fix) (.+?) (?:to |be )?${AMOUNT}(?: instead)?$`).exec(tA)) ||
        (m = new RegExp(`^(.+?) (?:was|is|were) (?:actually |really |only )?${AMOUNT}(?: not .+)?$`).exec(tA))) {
      const amount = amountOf(m[2], m[3]);
      const said = m[1].replace(/^(?:the size of |the portion of |the serving of )/, "");
      // Daily targets ("change my protein target to 180 grams") belong to the nutrition targets, not a diary entry.
      if (/\b(?:target|goal|daily|intake|macros?|limit)\b/.test(said) || /^(?:my |the )?(?:protein|calories|carbs|fat|fiber|sugar)$/.test(said)) return null;
      const tgt = SERVING.test(said) ? {last:true} : target(said.replace(/ (?:serving|portion)(?: size)?$/, ""));
      return amount && tgt ? {action:"amount", amount, target:tgt} : null;
    }
    if ((m = /^i (?:actually )?(?:ate|had) (?:that|it|this) yesterday$/.exec(t)))
      return {action:"move", toDay:"yesterday", target:{last:true}};
    // "I had a banana instead of the oatmeal", "swap the oatmeal for a banana", "the oatmeal was actually granola": the entry
    // becomes another food. The app takes that food's values from an earlier diary entry or the common foods list.
    let swap = null;
    if ((m = /^(?:i )?(?:actually |really )?(?:ate|had|drank) (.+?) instead of (.+?)(?:,? (yesterday|today))?$/.exec(t))) swap = {food:m[1], said:m[2], day:m[3], eat:true};
    else if ((m = /^(?:please )?(?:swap|switch|replace) (.+?) (?:for|with) (.+?)(?:,? (yesterday|today))?$/.exec(t))) swap = {food:m[2], said:m[1], day:m[3]};
    // "I had granola, not oatmeal", "it was granola, not the oatmeal": the food eaten said first, then the entry logged.
    else if ((m = /^(?:i )?(?:actually |really )?(?:ate|had|drank) (.+?),? not (?:the |my |an? )?(.+?)(?:,? (yesterday|today))?$/.exec(t))) swap = {food:m[1], said:m[2], day:m[3], eat:true};
    else if ((m = /^(?:(yesterday|today),? )?(?:it|that|this) (?:was|were) (?:actually |really )?(.+?),? not (?:the |my |an? )?(.+?)(?:,? (yesterday|today))?$/.exec(t))) swap = {food:m[2], said:m[3], day:m[1] || m[4]};
    // "Yesterday the oatmeal was actually granola": the day said first.
    else if ((m = /^(?:(yesterday|today),? )?(.+?) (?:was|were) actually (.+?)(?:,? not .+)?$/.exec(t))) swap = {food:m[3], said:m[2], day:m[1]};
    if (swap) {
      const MEAL_SLOT = / for (?:breakfast|lunch|dinner|supper|a snack|my snack|snack)$/;
      const food = swap.food.replace(MEAL_SLOT, "").replace(/^(?:a|an|some|the|my) /, "").trim(), said = swap.said.replace(MEAL_SLOT, "").trim();
      const NOT_FOOD = /\d|\b(?:yesterday|today|tomorrow|servings?|portions?|grams?|oz|ounces?|calories|cals|half|third|quarter|double|twice|once|more|less|only|just)\b|^(?:breakfast|lunch|dinner|supper|snacks?|meals?|protein|carbs|fat|it|that|this|them|those|all|none|nothing|everything|great|good|bad|fine|ok|okay|wrong|right)$/;
      if (!/\p{L}/u.test(food) || food.length > 60 || NOT_FOOD.test(food) || /^(?:it|that|this)$/.test(said) || /\d/.test(said)) return null;
      const tgt = target(swap.day ? `${said} ${swap.day}` : said);
      if (!tgt || tgt.last || tgt.name === food) return null;
      // "Swap bench for incline press" is a lift: without "ate"/"had" or a food word it needs a diary entry by that name.
      const loose = !swap.eat && !/\b(?:food|meal|snack|diary|logged|ate|eaten|had)\b/.test(t);
      return {action:"swap", food:food[0].toUpperCase() + food.slice(1), target:tgt, ...(loose ? {loose:true} : {})};
    }
    return null;
  }
  // Which diary entry the words point to: the last one logged that day, or the one whose name matches.
  function findFoodEntry(entries, target, nameOf = e => e.name, strict = false) {
    const list = (Array.isArray(entries) ? entries : []).filter(e => e && typeof e.id === "string");
    if (!list.length) return {missing:true};
    if (target.last) return {entry:list[list.length - 1]};
    const want = normalize(target.name).replace(/s$/, "");
    const hits = list.filter(e => { const n = normalize(nameOf(e) || ""); return n === normalize(target.name) || n.includes(want) || (!strict && want.includes(n) && n.length > 2); });
    if (!hits.length) return {missing:true};
    if (hits.length > 1) return {ambiguous:hits.length};
    return {entry:hits[0]};
  }
  // The same entry eating a fraction (or a multiple) of what was logged. Unknown values stay unknown.
  function scaleFoodEntry(entry, factor, fields = ["cal", "protein", "carbs", "fat", "fiber", "sugar", "sodium",   // the rest: from estimates and labels
    "potassium", "satFat", "cholesterol", "calcium", "iron", "magnesium", "zinc", "vitaminC", "vitaminD"]) {
    const next = {...entry};
    let scaled = 0;
    const NC = root.RWNutrition || (typeof module === "object" && module.exports ? require("./nutrition-core.js") : null);
    const allFields = [...new Set([...fields, ...Object.keys(entry).filter(k => NC?.customNutrientOf(k))])];
    for (const key of allFields) {
      const v = entry[key];
      if (v == null || (typeof v === "string" && !v.trim())) continue;
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0) return null;
      const amount = Math.round(n * factor * 1000) / 1000;
      if (amount > (NC?.customNutrientOf(key)?.max ?? (key === "cal" ? 20000 : ["sodium", "potassium", "calcium", "cholesterol", "magnesium", "vitaminC"].includes(key) ? 100000 : 2500))) return null;
      next[key] = amount; scaled++;
    }
    if (!scaled) return null;
    if (entry.coachIntake && Number.isFinite(entry.coachIntake.quantity))
      next.coachIntake = {...entry.coachIntake, quantity:Math.round(entry.coachIntake.quantity * factor * 1000) / 1000};
    next.portionFactor = Math.round((Number.isFinite(entry.portionFactor) ? entry.portionFactor : 1) * factor * 1000) / 1000;
    return next;
  }

  // The same entry with the values someone gave. Calories figured from macros are figured again when a macro changes
  // and all three are recorded; otherwise the calories stay as logged and no longer claim to come from the macros.
  function setFoodValues(entry, values) {
    const next = {...entry}, changed = [];
    for (const [k, v] of Object.entries(values || {})) {
      if (!["cal", "protein", "carbs", "fat"].includes(k) || !Number.isFinite(v) || v < 0 || v > (k === "cal" ? 20000 : 2500)) return null;
      const had = entry[k] == null || (typeof entry[k] === "string" && !entry[k].trim()) ? null : Number(entry[k]);
      if (had !== v) changed.push(k);
      next[k] = v;
    }
    if (!changed.length) return {same:true};
    if ("cal" in values) delete next.calFromMacros;
    else if (entry.calFromMacros === true && changed.some(k => k !== "cal")) {
      const [p, c, f] = ["protein", "carbs", "fat"].map(k => next[k] == null || next[k] === "" ? NaN : Number(next[k]));
      if ([p, c, f].every(Number.isFinite)) { next.cal = Math.round(p * 4 + c * 4 + f * 9); if (!changed.includes("cal") && next.cal !== Number(entry.cal)) changed.push("cal"); }
      else delete next.calFromMacros;
    }
    return {next, changed};
  }
  // The amount written in a diary entry's name, as estimates save it: "Chicken breast (6 oz)", "Rice 200 g".
  const OZ_G = 28.3495;
  function foodAmount(name) {
    const all = [...String(name || "").matchAll(/(\d{1,4}(?:\.\d{1,2})?)\s?(oz|ounces?|g|grams?)\b/gi)];
    if (all.length !== 1) return null;
    const [text, n, u] = all[0];
    return {value:Number(n), unit:/^o/i.test(u) ? "oz" : "g", text, index:all[0].index};
  }
  // The same entry at a new portion size: values scale by the ratio of the two amounts and the name shows the new amount.
  function resizeFoodEntry(entry, amount) {
    const had = foodAmount(entry?.name);
    if (!had) return {unknown:true};
    const grams = a => a.unit === "oz" ? a.value * OZ_G : a.value;
    const factor = grams(amount) / grams(had);
    if (!(factor > 0) || factor > 20) return null;
    if (Math.abs(factor - 1) < 0.005) return {same:true, had};
    const next = scaleFoodEntry(entry, factor);
    if (!next) return null;
    const label = `${Math.round(amount.value * 100) / 100} ${amount.unit}`;
    next.name = entry.name.slice(0, had.index) + label + entry.name.slice(had.index + had.text.length);
    return {next, had, factor};
  }

  // Nutrition targets the app supports: daily calories, daily protein, foods to avoid.
  function parseNutrition(text, exclusions = []) {
    const t = normalize(text);
    if (ADVICE.test(t) && !/^(?:can|could|would|will) you\b/.test(t)) return null;
    const out = {};
    const target = (what) => {
      const re = new RegExp(`\\b(?:set|change|make|put|update|raise|increase|bump|lower|decrease|drop|reduce|cut)?\\s*(?:my |the )?(?:daily )?${what}(?: target| goal| intake)?(?: (?:to|at|up to|down to) (\\d{2,5})| (?:up|down) by (\\d{2,4})| by (\\d{2,4}))(?: ?(?:g|grams|kcal|calories|cals))?\\b`);
      const m = re.exec(t);
      if (!m) return null;
      // "Change the protein bar's protein to 20" is about one diary entry, not the daily target.
      if (/\b(?!today's|day's)[a-z]+'s ?$/.test(t.slice(0, m.index))) return null;
      if (m[1]) return {value:Number(m[1])};
      const delta = Number(m[2] || m[3]);
      const down = /\b(?:lower|decrease|drop|reduce|cut|down by)\b/.test(m[0]);
      return {delta:down ? -delta : delta};
    };
    // "Add 200 calories to my daily target", "take 20 grams off my protein goal", "add 15g of protein to my goal".
    const shift = (unit, key) => {
      const m = new RegExp(String.raw`^(?:please )?(add|put|take|knock|cut|shave|remove|subtract) (\d{1,4}) ?${unit}(?: (?:more|extra|less))?(?: of protein)? (?:to|onto|on|from|off|off of) (?:my |the )?(?:daily )?${key}(?: (?:target|goal|intake))?$`).exec(t);
      if (!m) return null;
      return {delta:/^(?:add|put)$/.test(m[1]) ? Number(m[2]) : -Number(m[2])};
    };
    // "My protein should be 180", "I want 180 grams of protein a day", "I want to eat 2200 calories a day": the target said as a wish.
    const wish = (what, unit) => {
      const m = new RegExp(String.raw`^(?:my |the )?(?:daily )?${what}(?: target| goal| intake)? (?:should be|needs to be|has to be) (?:about |around )?(\d{2,5})(?: ?${unit})?(?: (?:a|per|each) day| daily)?$`).exec(t)
        || new RegExp(String.raw`^i (?:want|need|'d like|would like) (?:to (?:eat|get|hit|have) )?(?:about |around )?(\d{2,5}) ?(?:${unit} (?:of )?)?${what}(?: (?:a|per|each) day| daily| every day)$`).exec(t);
      return m ? {value:Number(m[1])} : null;
    };
    const cal = target("(?:calories|calorie|cals|kcal)") || shift("(?:calories|cals|kcal)", "(?:calories?|calorie target|calorie goal|target|goal|intake)") || wish("(?:calories|calorie|cals|kcal)", "(?:kcal)");
    const protein = target("protein") || shift("(?:g|grams?)", "protein") || shift("(?:g|grams?) of protein", "(?:target|goal|intake)") || wish("protein", "(?:g|grams?)");
    if (cal) out.calories = cal;
    if (protein) out.protein = protein;
    const avoid = /\bi (?:don't|do not|can't|cannot|no longer) eat (.+?)(?: anymore| any more)?$/.exec(t) || /\b(?:add|put) (.+?) (?:to|on) my (?:food )?(?:avoid|exclusion)s?(?: list)?\b/.exec(t)
      || /\bno more (.+?) (?:in my (?:meals|diet|meal plan))\b/.exec(t);
    if (avoid) {
      const food = avoid[1].replace(/^(?:any |eating )/, "").trim();
      if (food && food.length <= 40 && !/[<>{}]/.test(food)) {
        const known = exclusions.find(x => normalize(x) === food || normalize(x).replace(/s$/, "") === food.replace(/s$/, ""));
        out.avoid = known ? {exclusion:known} : {text:food};
      }
    }
    return Object.keys(out).length ? out : null;
  }
  function planNutrition(prefs, request) {
    const before = {calories:Number(prefs?.calories) || 0, protein:Number(prefs?.protein) || 0};
    const next = {...(prefs || {})}, rows = [];
    const resolve = (key, r) => r.value != null ? r.value : before[key] ? before[key] + r.delta : null;
    if (request.calories) {
      const v = resolve("calories", request.calories);
      if (v == null) return {invalid:"You don’t have a calorie target yet. Tell me the number, for example “set my calories to 2200”."};
      if (v < 1200) return {invalid:`I won’t set ${v} calories a day. Targets under 1,200 need a doctor or registered dietitian’s guidance.`};
      if (v > 10000) return {invalid:"That calorie target isn’t realistic."};
      next.calories = Math.round(v); rows.push({label:"Daily calories", before:before.calories ? `${before.calories} kcal` : "not set", after:`${Math.round(v)} kcal`});
    }
    if (request.protein) {
      const v = resolve("protein", request.protein);
      if (v == null) return {invalid:"You don’t have a protein target yet. Tell me the number, for example “set my protein to 180 grams”."};
      if (v < 20 || v > 500) return {invalid:"Protein targets must be between 20 and 500 g."};
      next.protein = Math.round(v); rows.push({label:"Daily protein", before:before.protein ? `${before.protein} g` : "not set", after:`${Math.round(v)} g`});
    }
    // Carb and fat targets (grams), shown on the Nutrition screen beside calories and protein.
    for (const [key, label, lo, hi] of [["carbs", "carbs", 20, 1000], ["fat", "fat", 10, 400]]) {
      if (!request[key]) continue;
      const was = Number(prefs?.[key]) || 0;
      const v = request[key].value != null ? request[key].value : was ? was + request[key].delta : null;
      if (v == null) return {invalid:`You don’t have a ${label} target yet. Tell me the number, for example “set my ${label} to ${key === "carbs" ? 250 : 70} grams”.`};
      if (v < lo || v > hi) return {invalid:`${label[0].toUpperCase() + label.slice(1)} targets must be between ${lo} and ${hi} g.`};
      next[key] = Math.round(v); rows.push({label:`Daily ${label}`, before:was ? `${was} g` : "not set", after:`${Math.round(v)} g`});
    }
    if (request.avoid?.exclusion) {
      const list = [...new Set([...(prefs?.exclusions || []), request.avoid.exclusion])];
      if (list.length === (prefs?.exclusions || []).length) return {invalid:`${request.avoid.exclusion} is already excluded.`};
      next.exclusions = list; rows.push({label:"Food exclusions", before:(prefs?.exclusions || []).join(", ") || "none", after:list.join(", ")});
    } else if (request.avoid?.text) {
      const old = String(prefs?.avoid || ""), items = old.split(",").map(x => x.trim()).filter(Boolean);
      if (items.some(x => normalize(x) === request.avoid.text)) return {invalid:`${request.avoid.text} is already on your avoid list.`};
      const value = [...items, request.avoid.text].join(", ");
      if (value.length > 180) return {invalid:"Your avoid list is full. Edit it in your fitness profile."};
      next.avoid = value; rows.push({label:"Foods to avoid", before:old || "none", after:value});
    }
    return rows.length ? {next, rows} : {invalid:"Nothing to change."};
  }

  // Everyday names for the fitness profile's equipment keys (RW.EQUIP).
  const EQUIPMENT_WORDS = [
    [/^(?:olympic )?barbells?$/, "bb"], [/^(?:power |squat )?(?:rack|cage)s?$|^squat stands?$/, "rk"],
    [/^(?:adjustable |weight |workout |flat |incline )?bench(?:es)?$/, "bn"], [/^(?:adjustable )?dumbbells?$|^(?:a )?(?:set of )?dumbbells$/, "db"],
    [/^cables?(?: machine| tower| station)?$|^functional trainer$/, "cb"], [/^leg press(?: machine)?$|^hack squat(?: machine)?$/, "lp"],
    [/^smith machine$/, "sm"], [/^kettlebells?$/, "kb"], [/^(?:resistance |exercise )?bands?$/, "bd"],
    [/^(?:pull[ -]?up|chin[ -]?up|doorway pull[ -]?up) bar$/, "pb"], [/^dip (?:station|bars?|stand)$/, "dp"],
    [/^(?:ez|e z|curl)(?: curl)? bar$/, "ez"], [/^(?:trap|hex) bar$/, "tb"], [/^landmine(?: attachment)?$/, "lm"], [/^(?:push |prowler )?sled$/, "sl"],
    [/^med(?:icine)? ball$/, "mb"], [/^belt squat(?: machine)?$/, "bs"], [/^(?:exercise |spin |stationary |indoor )bike$|^peloton$/, "bk"],
    [/^elliptical(?: machine)?$/, "el"], [/^(?:rower|rowing machine|concept 2|concept2)$/, "rw"], [/^treadmill$/, "tm"],
    [/^(?:road |outdoor |mountain )?(?:bicycle|bike)$/, "cy"], [/^(?:air|assault|echo) bike$/, "ab"], [/^ski ?erg$/, "sk"],
    [/^(?:stair (?:climber|stepper|master)|stairmaster)$/, "st"], [/^(?:trx|suspension trainer|suspension straps)$/, "tr"], [/^battle ropes?$/, "br"]
  ];
  // "I just bought a pull-up bar", "I don't have a barbell anymore", "add kettlebells to my equipment": the saved
  // equipment list changes. Today's gym ("I only have dumbbells today") is a different, one-workout question.
  function parseEquipmentChange(text) {
    // normalize() drops commas, so a list ("a barbell, dumbbells and a bench") keeps its separators as " and ".
    const t = normalize(String(text || "").replace(/\s*,\s*(?:and\s+)?/g, " and "));
    if (ADVICE.test(t) || /\b(?:today|tonight|this (?:workout|session|morning)|right now|here|at the (?:gym|hotel)|instead|what|can i)\b/.test(t)) return null;
    const add = /^(?:i (?:just )?(?:got|bought|purchased|picked up|now have)|i have (?:a |an |some )?new|we (?:just )?(?:got|bought)) (.+?)(?: (?:at|for) (?:home|my (?:home|house|garage|basement|apartment)(?: gym)?))?$/.exec(t)
      || /^(?:please )?(?:add) (.+?) to (?:my |the )?(?:home |saved )?(?:equipment|gear)(?: list)?$/.exec(t);
    const remove = /^i (?:don't|do not|no longer) have (.+?)(?: anymore| any more)?$/.exec(t)
      || /^(?:i (?:sold|got rid of|gave away|returned)|my) (.+?)(?: broke| is broken| are broken)?$/.exec(t)
      || /^(?:please )?(?:remove|take|delete) (.+?) (?:from|off) (?:my |the )?(?:home |saved )?(?:equipment|gear)(?: list)?$/.exec(t);
    const m = add || remove;
    if (!m) return null;
    if (remove === m && /^i (?:don't|do not) have/.test(t) && !/\b(?:anymore|any more)\b/.test(t)) return null;
    if (remove === m && /^my /.test(t) && !/\b(?:broke|is broken|are broken)\b/.test(t)) return null;
    const keys = [];
    for (const raw of m[1].split(/,? and |, /)) {
      const word = raw.replace(/^(?:a|an|some|my|the|any|new|a new|a pair of|a set of)\s+/, "").replace(/^(?:new|pair of|set of)\s+/, "").replace(/\s+(?:too|as well|now)$/, "").trim();
      const hit = EQUIPMENT_WORDS.find(([re]) => re.test(word));
      if (!hit) return null;
      if (!keys.includes(hit[1])) keys.push(hit[1]);
    }
    return keys.length ? {[add === m ? "add" : "remove"]: keys} : null;
  }
  function planEquipmentChange(current, request, labels) {
    const before = (Array.isArray(current) ? current : []).filter(k => typeof k === "string" && labels[k]);
    const name = keys => keys.map(k => labels[k]).join(", ");
    let after = before;
    if (request.add) {
      const fresh = request.add.filter(k => !before.includes(k));
      if (!fresh.length) return {invalid:`Your fitness profile already lists ${name(request.add)}. Nothing changed.`};
      after = [...before.filter(k => k !== "bw"), ...fresh];
    } else {
      const gone = request.remove.filter(k => before.includes(k));
      if (!gone.length) return {invalid:`Your fitness profile doesn’t list ${name(request.remove)}. Nothing changed.`};
      after = before.filter(k => !gone.includes(k));
    }
    return {next:after, rows:[{label:"Equipment", before:name(before) || "none saved", after:name(after) || "none"}],
      changed:request.add ? request.add.filter(k => !before.includes(k)) : request.remove.filter(k => before.includes(k))};
  }

  // "My main goal is fat loss now", "avoid knee stress", "never give me burpees": goals, movement limits and exercises
  // to avoid in the fitness profile. One-workout words ("today", "this workout") stay with the workout.
  const GOAL_WORDS = [
    [/^(?:general (?:health|fitness)|health|overall (?:health|fitness)|general health and fitness|stay(?:ing)? (?:healthy|fit)|be(?:ing)? healthy)$/, "general"],
    [/^(?:fat loss|los(?:e|ing) (?:fat|weight|body fat)|weight loss|cut(?:ting)?|get(?:ting)? lean(?:er)?|lean(?:ing)? out)$/, "fatloss"],
    [/^(?:build(?:ing)? muscle|muscle(?: gain| growth| building)?|gain(?:ing)? muscle|hypertrophy|bulk(?:ing)?|get(?:ting)? bigger|size)$/, "muscle"],
    [/^(?:bodybuilding|body building)$/, "bodybuilding"],
    [/^(?:strength|get(?:ting)? stronger|build(?:ing)? strength|be(?:ing)? stronger)$/, "strength"],
    [/^(?:powerlifting|power lifting)$/, "powerlifting"],
    [/^(?:endurance|conditioning|endurance and conditioning|cardio|stamina|improv(?:e|ing) (?:my )?(?:endurance|conditioning|cardio))$/, "conditioning"],
    [/^(?:consistency|build(?:ing)? a (?:routine|habit)|be(?:ing)? consistent|stay(?:ing)? consistent)$/, "consistency"]
  ];
  const LIMIT_WORDS = [
    [/^(?:(?:lower |my )?back|spine|spinal|back (?:stress|loading)|spine (?:stress|loading)|spinal loading)$/, "spine"],
    [/^(?:knees?|knee (?:stress|pain)|stress on (?:my )?knees?)$/, "knee"],
    [/^(?:shoulders?|shoulder (?:stress|pain)|stress on (?:my )?shoulders?)$/, "shoulder"],
    [/^(?:wrists?|wrist (?:stress|pain)|stress on (?:my )?wrists?)$/, "wrist"],
    [/^(?:(?:high )?impact(?: movements| exercises| work)?|high-impact(?: movements| exercises| work)?|jumping|jumps|plyometrics|plyos)$/, "impact"]
  ];
  const ONE_WORKOUT = /\b(?:today|tonight|this (?:workout|session|morning|evening|set|round)|right now|for now on this|next set)\b/;
  const PERMANENT = /\b(?:anymore|any more|again|ever|from now on|going forward|in my (?:plans?|program|workouts))\b/;
  const listItems = s => s.split(/,? and |, | or /).map(w => w.replace(/^(?:a|an|the|my|any|more)\s+/, "").replace(/\s+(?:too|as well|please)$/, "").trim()).filter(Boolean);
  const mapAll = (s, table) => {
    // A whole name with "and" in it ("general health and fitness") is one item before "and" splits a list.
    const whole = s.replace(/^(?:a|an|the|my)\s+/, "").trim(), one = table.find(([re]) => re.test(whole));
    if (one) return [one[1]];
    const keys = [];
    for (const w of listItems(s)) { const hit = table.find(([re]) => re.test(w)); if (!hit) return null; if (!keys.includes(hit[1])) keys.push(hit[1]); }
    return keys.length ? keys : null;
  };
  function parseProfileChange(text, library = []) {
    const t = normalize(String(text || "").replace(/\s*,\s*(?:and\s+)?/g, " and ")).replace(/[.!]+$/, "");
    if (!t || ADVICE.test(t) || ONE_WORKOUT.test(t) || /\?$/.test(String(text || "").trim())) return null;
    const tail = "(?: (?:for now|from now on|going forward|please|now))?$";
    let m;
    // "I want to lose weight but maintain my muscle": fat loss first, muscle kept as a goal, and a new plan offered.
    if (/^(?:i (?:want|need|'?d like|am trying|'?m trying) to |help me |my goal is to |i wanna )?(?:lose|drop|cut) (?:some )?(?:weight|fat|body fat|pounds)\b.*\b(?:but|and|while|without)\b.*\b(?:keep|keeping|maintain|maintaining|hold(?:ing)? on(?:to)?|preserv\w*|not los\w*|losing|retain\w*|build\w*|gain\w*)\b.*\bmuscles?\b/.test(t))
      return {setGoals:["fatloss", "muscle"], offerRebuild:true};
    // goals
    if ((m = new RegExp(`^(?:please )?(?:change|set|switch|update|make) my (?:main |primary |fitness )?goal (?:to|into) (?:be )?(.+?)${tail}`).exec(t))
      || (m = new RegExp(`^my (?:main |primary |fitness )?goal is (?:now |actually )?(?:to )?(.+?)${tail}`).exec(t))) {
      const keys = mapAll(m[1], GOAL_WORDS);
      return keys && keys.length === 1 ? {goal:keys[0]} : null;
    }
    if ((m = /^(?:please )?add (.+?) (?:to|as) (?:one of )?my (?:fitness )?goals?$/.exec(t))) { const keys = mapAll(m[1], GOAL_WORDS); return keys ? {addGoals:keys} : null; }
    if ((m = /^(?:please )?(?:remove|take|drop|delete) (.+?) (?:from|off|out of) my (?:fitness )?goals$/.exec(t))) { const keys = mapAll(m[1], GOAL_WORDS); return keys ? {removeGoals:keys} : null; }
    // movement limits
    if ((m = /^(?:please )?add (.+?) to my (?:movement )?(?:limitations|limits|restrictions)$/.exec(t))) { const keys = mapAll(m[1], LIMIT_WORDS); return keys ? {addLimits:keys} : null; }
    if ((m = /^(?:please )?(?:remove|take|drop|delete) (.+?) (?:from|off|out of) my (?:movement )?(?:limitations|limits|restrictions)$/.exec(t))) { const keys = mapAll(m[1], LIMIT_WORDS); return keys ? {removeLimits:keys} : null; }
    if ((m = /^my (.+?) (?:is|are) (?:fine|better|healed|okay|ok|good|all good|back to normal)(?: now| again)?$/.exec(t))) { const keys = mapAll(m[1], LIMIT_WORDS); return keys ? {removeLimits:keys} : null; }
    // "Take out everything that bothers my lower back": the limit, and then the current plan is reviewed for it.
    if ((m = new RegExp(`^(?:please )?(?:take out|remove|cut out|get rid of|drop|leave out) (?:everything|anything|all (?:the )?exercises|exercises|stuff|all the stuff) (?:that|which) (?:bothers|hurts|irritates|aggravates|stresses|is bad for|bugs) (?:my )?(.+?)${tail}`).exec(t))
      || (m = new RegExp(`^(?:please )?(?:no|nothing) (?:more )?(?:exercises? )?(?:that|which) (?:bothers|hurts|irritates|aggravates|stresses) (?:my )?(.+?)${tail}`).exec(t))) {
      const keys = mapAll(m[1].replace(/ (?:anymore|any more|again|from my (?:plans?|program|workouts))$/, ""), LIMIT_WORDS);
      if (keys) return {addLimits:keys, reviewPlan:true};
    }
    if ((m = new RegExp(`^(?:please )?(?:avoid|limit|go easy on|protect|take it easy on|be careful with|cut out|no more) (?:my )?(.+?)${tail}`).exec(t))) {
      const bare = m[1].replace(/ (?:anymore|any more|again|ever|from now on|going forward|in my (?:plans?|program|workouts))$/, "");
      const keys = mapAll(bare, LIMIT_WORDS);
      if (keys) return {addLimits:keys};
    }
    // exercises to avoid
    const exercises = s => {
      const out = [];
      for (const w of listItems(s.replace(/ (?:anymore|any more|again|ever|from now on|going forward|in my (?:plans?|program|workouts))$/, ""))) {
        // The profile's avoid list matches by name, so "lunges" is saved as "lunge" and leaves out every lunge.
        const word = normalize(w), term = /(?:ss|ches|shes|xes)es$|(?:sses|ches|shes|xes)$/.test(word) ? word.replace(/es$/, "") : word.replace(/(?<!s)s$/, "");
        let count = library.filter(x => !x.reference && normalize(x.n).includes(term)).length, name = term;
        if (!count) { const x = matchExercise(w, library); if (!x) return null; name = normalize(x.n); count = Math.max(1, library.filter(y => !y.reference && normalize(y.n).includes(name)).length); }
        if (!out.some(e => e.name === name)) out.push({name, count});
      }
      return out.length ? out : null;
    };
    if ((m = /^(?:please )?add (.+?) to (?:my |the )?(?:exercises to avoid|avoid list|list of exercises to avoid)$/.exec(t))
      || (m = /^(?:please )?(?:never (?:give me|program|include|add|put in)|don't (?:give me|program|include) (.+?) (?:anymore|any more|again)|stop (?:giving me|programming|including|adding|putting in)) ?(.*)$/.exec(t))
      || (PERMANENT.test(t) && (m = /^(?:please )?(?:avoid|no more|cut out|leave out|skip) (.+)$/.exec(t)))) {
      const said = (m[2] !== undefined && m[2] !== "" ? m[2] : m[1]) || "";
      const list = said && exercises(said.replace(/ (?:from|in) my (?:plans?|program|workouts)$/, ""));
      return list ? {avoidExercises:list} : null;
    }
    if ((m = /^(?:please )?(?:remove|take|drop|delete) (.+?) (?:from|off) (?:my |the )?(?:exercises to avoid|avoid list|list of exercises to avoid)$/.exec(t))
      || (m = /^(?:i can do (.+?) again|stop avoiding (.+?)|you can (?:give me|program|include) (.+?) again)$/.exec(t))) {
      const list = exercises(m[1] || m[2] || m[3] || "");
      return list ? {allowExercises:list} : null;
    }
    return null;
  }
  // The new goals, limits and avoid list, with rows to show before saving. Nothing that is already so counts as a change.
  function planProfileChange(profile, request, labels) {
    const P = profile || {}, goals = (P.goals || []).filter(g => labels.goals[g]), limits = (P.limits || []).filter(l => labels.limits[l]);
    const avoid = String(P.avoid || "").split(",").map(s => s.trim()).filter(Boolean);
    const names = (keys, table) => keys.map(k => table[k]).join(", ");
    if (request.goal) {
      if (goals[0] === request.goal) return {invalid:`Your main goal is already ${labels.goals[request.goal].toLowerCase()}. Nothing changed.`};
      const next = [request.goal, ...goals.filter(g => g !== request.goal)];
      return {field:"goals", next, rows:[{label:"Main goal", before:labels.goals[goals[0]] || "not set", after:labels.goals[request.goal]}],
        say:`I’ll make ${labels.goals[request.goal].toLowerCase()} your main goal${goals[0] ? ` in place of ${labels.goals[goals[0]].toLowerCase()}` : ""}.`};
    }
    if (request.setGoals) {
      const next = [...request.setGoals, ...goals.filter(g => !request.setGoals.includes(g))];
      if (JSON.stringify(next.slice(0, request.setGoals.length)) === JSON.stringify(goals.slice(0, request.setGoals.length))) return {invalid:`Your goals already start with ${names(request.setGoals, labels.goals).toLowerCase()}. Nothing changed.`, offerRebuild:!!request.offerRebuild};
      return {field:"goals", next, rows:[{label:"Goals", before:names(goals, labels.goals) || "none saved", after:names(next, labels.goals)}],
        say:`I’ll make ${labels.goals[request.setGoals[0]].toLowerCase()} your main goal and keep ${names(request.setGoals.slice(1), labels.goals).toLowerCase()} as a goal.`};
    }
    if (request.addGoals || request.removeGoals) {
      const add = request.addGoals || [], remove = request.removeGoals || [];
      const fresh = add.filter(g => !goals.includes(g)), gone = remove.filter(g => goals.includes(g));
      if (add.length && !fresh.length) return {invalid:`Your goals already include ${names(add, labels.goals).toLowerCase()}. Nothing changed.`};
      if (remove.length && !gone.length) return {invalid:`Your goals don’t include ${names(remove, labels.goals).toLowerCase()}. Nothing changed.`};
      const next = [...goals.filter(g => !gone.includes(g)), ...fresh];
      if (!next.length) return {invalid:"Your profile needs at least one goal. Tell me the new main goal instead."};
      return {field:"goals", next, rows:[{label:"Goals", before:names(goals, labels.goals) || "none saved", after:names(next, labels.goals)}],
        say:fresh.length ? `I’ll add ${names(fresh, labels.goals).toLowerCase()} to your goals.` : `I’ll remove ${names(gone, labels.goals).toLowerCase()} from your goals.`};
    }
    if (request.addLimits || request.removeLimits) {
      const add = request.addLimits || [], remove = request.removeLimits || [];
      const fresh = add.filter(l => !limits.includes(l)), gone = remove.filter(l => limits.includes(l));
      if (add.length && !fresh.length) return {invalid:`Your profile already avoids ${names(add, labels.limits).toLowerCase()}. Nothing changed.`};
      if (remove.length && !gone.length) return {invalid:`Your profile doesn’t list ${names(remove, labels.limits).toLowerCase()}. Nothing changed.`};
      const next = [...limits.filter(l => !gone.includes(l)), ...fresh];
      return {field:"limits", next, rows:[{label:"Movement limits", before:names(limits, labels.limits) || "none", after:names(next, labels.limits) || "none"}],
        say:fresh.length ? `I’ll add ${names(fresh, labels.limits).toLowerCase()} to the movement limits in your profile.` : `I’ll remove ${names(gone, labels.limits).toLowerCase()} from the movement limits in your profile.`};
    }
    // An avoid term leaves out every name that contains it, so "lunge" covers "reverse lunge" but not the other way round.
    const covers = (term, x) => normalize(x.name).includes(normalize(term));
    const coveredBy = (term, x) => normalize(term).includes(normalize(x.name));
    const leaves = list => { const n = list.reduce((sum, x) => sum + (x.count || 1), 0); return n > 1 ? ` That leaves out ${n} exercises from the library.` : ""; };
    if (request.avoidExercises) {
      const fresh = request.avoidExercises.filter(x => !avoid.some(term => covers(term, x)));
      if (!fresh.length) return {invalid:`Your profile already avoids ${request.avoidExercises.map(x => x.name).join(", ")}. Nothing changed.`};
      const next = [...avoid, ...fresh.map(x => x.name)];
      if (next.join(", ").length > 220) return {invalid:"Your list of exercises to avoid is full. Remove one in your fitness profile first."};
      return {field:"avoid", next:next.join(", "), rows:[{label:"Exercises to avoid", before:avoid.join(", ") || "none", after:next.join(", ")}],
        say:`I’ll add ${fresh.map(x => x.name).join(", ")} to the exercises your plans avoid.${leaves(fresh)}`};
    }
    if (request.allowExercises) {
      const gone = avoid.filter(term => request.allowExercises.some(x => coveredBy(term, x)));
      if (!gone.length) {
        const broader = avoid.find(term => request.allowExercises.some(x => covers(term, x)));
        if (broader) return {invalid:`Your profile avoids every exercise with “${broader}” in its name, which includes ${request.allowExercises.map(x => x.name).join(", ")}. To allow them again, take “${broader}” off the list. Nothing changed.`};
        return {invalid:`Your profile doesn’t avoid ${request.allowExercises.map(x => x.name).join(", ")}. Nothing changed.`};
      }
      const next = avoid.filter(term => !gone.includes(term));
      return {field:"avoid", next:next.join(", "), rows:[{label:"Exercises to avoid", before:avoid.join(", "), after:next.join(", ") || "none"}],
        say:`I’ll take ${gone.join(", ")} off the exercises your plans avoid.`};
    }
    return {invalid:"I couldn’t tell what to change in your profile. Nothing changed."};
  }

  // "I'm at Big Gym today", "back at my home gym", "training at the hotel": which saved gym the person means.
  function parseGym(text, gyms) {
    const t = normalize(text);
    const m = /\b(?:i'?m|i am|we'?re|training|working out|lifting|switching|switched|moving|back) (?:at|to|in) (?:the |my )?(.+?)(?: gym)?(?: today| now| tonight| this morning| for this workout)?$/.exec(t)
      || /\b(?:use|using|switch to|change to) (?:the |my )?(.+?)(?: gym)?(?:'s)? (?:equipment|gear|setup)\b/.exec(t);
    if (!m || ADVICE.test(t)) return null;
    const said = m[1].replace(/ gym$/, "").trim();
    const rows = (gyms || []).map(g => ({g, label:normalize(g.label).replace(/ gym$/, "")}));
    const hit = rows.find(r => r.label === said) || rows.find(r => said.includes(r.label) || r.label.includes(said));
    return hit ? {gym:hit.g} : {unknown:said};
  }

  // Questions whose answer decides the scope; one at a time, only when the request needs it.
  function scopeQuestion(kind) {
    if (kind === "replace") return {question:"Do you want that change for today’s workout only, tomorrow, one week, or all future workouts in this program?",
      choices:[["current","Today only"],["tomorrow","Tomorrow"],["week","This week"],["program","All future workouts"]]};
    if (kind === "general") return {question:"Sure, I can change it. Which workout do you mean: one you already did, today’s, an upcoming one, or your whole program?",
      choices:[["history","A past workout"],["current","Today’s workout"],["tomorrow","An upcoming workout"],["program","My whole program"]]};
    return {question:"Should that be for today only or for your program going forward?", choices:[["current","Today only"],["program","Going forward"]]};
  }


  const api = {agreementHolds, planMakeup, planEdit, planCreate, historyEdit, customExercise, matchReplacement, dayHasWork, scheduleOperations, resolveScheduleOp, resolvePlanDay, addPrescription, normalize, scopeOf, intent, parseRelativeLoad, parseStartTodayWorkout, parseResumeActiveWorkout, isUnsupportedWorkoutStart, matchExercise, parseHistoryCorrection, planHistoryCorrection, parseExactSidedHistoryCorrection, isExactSidedHistoryLead, planReplace,parseFuturePhaseTarget,parseFuturePhaseActivity,parseFuturePhaseRoutine,parseFuturePhaseRoutineBundle,planFuturePhaseTarget,planFuturePhaseRoutineBundle,
    planEquipmentCap, planShorten, cardioSeconds, cardioInterval, planDays, parseAddTrainingDay, planPrescription, planSetTarget, parseSetTargetChange, parseExerciseListChange, planExerciseListChange, parseExerciseMove, planExerciseMove, parseExerciseOrder, planExerciseOrder, parseSuperset, planSuperset, parseTrainingDays, planTrainingDays, parseScheduleShift, parseDayMove, parseDayCopy, planDayMove, namedPlanDay, parseDayRemove, planDayRemove, parseDayRename, planDayRename, parseBulkLoad, planBulkLoad, parseDeload, planDeload, parseDeloadEvery, planDeloadEvery, parseBuildToday, parseNoOutdoor, parseGearToday, parseRebuild, parseEmphasis, planEmphasis, parseNeverExercise, parseTravel, travelWindow, parseEasierToday, parseIntensity, planIntensity, parseScopedPrescription, activeSetTargets, materializeSetTargets, storeSetTargets, setTargetsSummary, normalizeSetRows, startingSetRows, planComparableFeedbackIncrease, parseRemaining, singleSetTargetEdit, parseSkipWorkingSet, extractProposal, canonicalOperation, applyOperations, estimateDayMinutes, feedbackSignals, feedbackProposal, hasWorkoutFeedbackWarning, explicitEffortOwner, automaticEffortReply, automaticCardioEarlyReply, parseReplace, matchReplacement,
    parseEquipmentCap, parseDays, parseTime, parseCardioSection, parseCardioSplit, parseActivePhaseActivity, parseActivePhaseRoutine, parseActivePhaseRoutineBundle, parseUnscopedPhaseRoutineBundle, allocateCardioSplit, cardioSectionTiming, cardioMachine, parseGym, parseNamedSetCorrection, parseCurrentNamedSetStatus, parseNextSetTargets, parseNamedSavedSetNote, isNamedSetNoteReadRequest, parseCurrentNamedRoundStatus, parseSavedPortionIntake, parseBodyMeasurementReport, coachWorkoutRemainingRequested, parseGuidedPortionSnapshot, parseNutrition, planNutrition, scopeQuestion, weekRange, isolateWeeks};
  api.cardioExercise = cardioExercise;
  api.shiftSessionTime = shiftSessionTime;
  api.parseFoodLogEdit = parseFoodLogEdit;
  api.parseBulkRemoval = parseBulkRemoval;
  api.findFoodEntry = findFoodEntry;
  api.scaleFoodEntry = scaleFoodEntry;
  api.setFoodValues = setFoodValues;
  api.parseProgressQuestion = parseProgressQuestion;
  api.describeProgress = describeProgress;
  api.volumeGroup = volumeGroup;
  api.describeDeload = describeDeload;
  api.describeRecovery = describeRecovery;
  api.describeGroupTrend = describeGroupTrend;
  api.countWorkingSets = countWorkingSets;
  api.foodAmount = foodAmount;
  api.resizeFoodEntry = resizeFoodEntry;
  api.parseEquipmentChange = parseEquipmentChange;
  api.planEquipmentChange = planEquipmentChange;
  api.parseProfileChange = parseProfileChange;
  api.planProfileChange = planProfileChange;
  api.applyLargeScaleOperations = applyLargeScaleOperations;
  api.parseBulkProgramRequest = parseBulkProgramRequest;
  if (typeof module === "object" && module.exports) module.exports = api; else root.RWCoachActions = api;
})(typeof window === "undefined" ? globalThis : window);
