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
  function workoutStartCommandWords(text) {
    if(typeof text!=="string"||text.length>120||/[\u0000-\u001f\u007f-\u009f?]/.test(text))return null;
    const words=text.normalize("NFKC").toLowerCase().replace(/[‘’]/g,"'").trim().replace(/\s+/g," ");
    if(words.includes("?"))return null;
    return words.replace(/[.!]$/,"")
      .replace(/^(?:(?:hey|ok|okay),? )?coach[:,]? /,"")
      .replace(/^please /,"").replace(/^let's /,"")
      .replace(/(?:,? please)$/,"");
  }
  function parseStartTodayWorkout(text) {
    const command=workoutStartCommandWords(text)?.replace(/ now$/,"");
    return /^(?:start|begin) (?:today's (?:(?:scheduled|guided) )?workout|(?:my|the) (?:(?:scheduled|guided) )?workout (?:for )?today|(?:my|the) scheduled workout|(?:my|the) (?:guided )?workout scheduled for today)$/.test(command)
      ? {guided:true} : null;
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
    if (/\b(?:yesterday|last (?:workout|session|time)|earlier today|(?:on|last) (?:sun|mon|tues|wednes|thurs|fri|satur)day(?:'s)?(?! workout)|days? ago|previous workout|past workout|i did|i logged|i recorded|should have been|not \d)/.test(t)
      && !/\bnext\b/.test(t)) return "history";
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
    const t = normalize(text);
    if (!t) return null;
    if (/^(?:can|could|would|will) (?:you|coach)(?: please)? (?:make )?(?:any )?(?:changes?|edits?|adjustments?) (?:to )?(?:my )?/.test(t) ||
        /^(?:can|could|would|will) (?:you|coach)(?: please)? (?:change|edit|modify|adjust|update|fix|redo|rework|tweak) (?:my|the|this|today's|tomorrow's|yesterday's)\b/.test(t))
      return {type:"modify", scope:scopeOf(t), general:true};
    if (/\bi (?:don't|do not|dont) like (?:this|that|the|my)\b.*\b(?:exercise|movement|lift|machine|one)\b|\bi (?:don't|do not|dont) like (?:this|that) (?:exercise|one)\b/.test(t))
      return {type:"modify", scope:scopeOf(t) || "current", dislike:true};
    if (/\b(?:too easy|too hard|too long|too much|not enough|isn't working|is not working|not recovering|recovery isn't|recovery is not)\b/.test(t) && RECORD_NOUN.test(t))
      return {type:"modify", scope:scopeOf(t), assessment:true};
    if (/\breview my (?:notes|feedback)\b.*\b(?:adjust|change)|\b(?:adjust|change)\b.*\bbased on my (?:notes|feedback)\b/.test(t))
      return {type:"modify", scope:scopeOf(t) || "program", feedback:true};
    if (/\b(?:i want to|i'd like to|i would like to|let's|start) (?:start )?(?:train(?:ing)?|focus(?:ing)?) (?:for|on) /.test(t))
      return {type:"modify", scope:"program", goal:true};
    if (/\bi'?m training for\b|\btraining for (?:a|the|my) /.test(t)) return {type:"modify", scope:"program", goal:true};
    if (CHANGE_VERB.test(t) && RECORD_NOUN.test(t) && !ADVICE.test(t))
      return {type:"modify", scope:scopeOf(t)};
    return null;
  }

  // -------- exercise names --------
  const ALIASES = [
    [/^(?:barbell |back )?squats?$/, "back-squat"], [/^barbell back squats?$/, "back-squat"],
    [/^(?:the )?leg press(?:es)?$/, "leg-press-standard-stance"], [/^(?:barbell )?bench(?: press(?:es)?)?$/, "barbell-bench-press"],
    [/^(?:flat )?bench press(?:es)?$/, "barbell-bench-press"], [/^dumbbell bench(?: press)?$/, "dumbbell-bench-press"],
    [/^(?:rdls?|romanian deadlifts?)$/, "romanian-deadlift-barbell"], [/^deadlifts?$/, "conventional-deadlift"],
    [/^(?:ohp|overhead press|military press|shoulder press)$/, "standing-overhead-press-barbell"],
    [/^pull ?ups?$/, "pull-up"], [/^chin ?ups?$/, "chin-up"], [/^(?:lat )?pull ?downs?$/, "lat-pulldown-wide-grip"],
    [/^(?:barbell )?rows?$/, "barbell-bent-over-row"], [/^bulgarian(?: split squats?)?$/, "rear-foot-elevated-split-squat-bulgarian"],
    [/^single[- ]leg leg press$/, "single-leg-leg-press"], [/^hack squats?$/, "hack-squat-machine"],
  ];
  const stem = word => word.replace(/(?:es|s)$/, "");
  const tokens = name => normalize(name).replace(/[^a-z0-9 ]/g, " ").split(" ").filter(w => w && !/^(?:the|my|a|an|of|on|with|machine)$/.test(w)).map(stem);
  // Prefer exercises the person already does (context), then the library.
  function matchExercise(name, library, context = []) {
    const t = normalize(name).replace(/^(?:the|my|your) /, "").replace(/ (?:set|sets|exercise)$/, "").trim();
    if (!t) return null;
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
      const score = hits / want.length + hits / have.length / 2 + (contextIds.has(x.id) ? 1 : 0) + (x.reference ? -0.2 : 0);
      if (hits === want.length && score > bestScore) { best = x; bestScore = score; }
    }
    return best;
  }

  // -------- past workout corrections --------
  // Opt-in typed command; general History language deliberately remains separate.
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
  function parseHistoryCorrection(text) {
    const t = normalize(text);
    if (scopeOf(t) !== "history") return null;
    const out = {};
    if (/\byesterday\b/.test(t)) out.daysAgo = 1;
    else if (/\b(?:earlier today|this morning)\b/.test(t)) out.daysAgo = 0;
    else { const ago = /\b(\d+|[a-z]+) days? ago\b/.exec(t); if (ago && num(ago[1]) >= 0) out.daysAgo = num(ago[1]); }
    const day = /\b(?:on|last) (sun|mon|tues|wednes|thurs|fri|satur)day\b/.exec(t);
    if (day && out.daysAgo == null) out.weekday = DAYS.findIndex(d => d.startsWith(day[1]));
    if (out.daysAgo == null && out.weekday == null) out.last = true;
    const setWord = /\b(first|second|third|fourth|fifth|sixth|1st|2nd|3rd|4th|5th|6th|last|final) (.+?) set\b/.exec(t)
      || /\bset (\d+) (?:of|on) (?:my |the )?(.+?)(?:,| i | was | should|$)/.exec(t);
    if (setWord) { out.set = ORD[setWord[1]] ?? num(setWord[1]); out.exercise = setWord[2].replace(/^(?:my|the) /, ""); }
    else {
      const on = /\b(?:on|for) (?:my |the )?([a-z][a-z' -]+?)(?:,| i | was | should| yesterday| today|$)/.exec(t);
      if (on) out.exercise = on[1];
    }
    const lift = /\b(\d+(?:\.\d+)?) ?(lb|kg)? (?:for|x) (\d+|[a-z]+)(?: reps?)?\b/.exec(t) || /\b(\d+|[a-z]+) reps? (?:at|with) (\d+(?:\.\d+)?) ?(lb|kg)?\b/.exec(t);
    if (lift) {
      if (/reps? (?:at|with)/.test(lift[0])) { out.reps = num(lift[1]); out.weight = Number(lift[2]); out.unit = lift[3] || null; }
      else { out.weight = Number(lift[1]); out.unit = lift[2] || null; out.reps = num(lift[3]); }
    } else {
      const w = /\b(?:did|was|lifted|used) (\d+(?:\.\d+)?) ?(lb|kg)\b/.exec(t); if (w) { out.weight = Number(w[1]); out.unit = w[2]; }
      const r = /\b(?:did|got|was) (\d+|[a-z]+) reps?\b/.exec(t); if (r) out.reps = num(r[1]);
    }
    const was = /\bnot (\d+(?:\.\d+)?)\b/.exec(t); if (was) out.was = Number(was[1]);
    const dist = /\b(\d+(?:\.\d+)?) ?(miles?|mi|km|kilometers?|meters?|m)\b(?! ?(?:in|per))/.exec(t);
    if (dist && !/\breps?\b/.test(t)) { out.distance = Number(dist[1]); out.distanceUnit = /^mi/.test(dist[2]) ? "mi" : /^k/.test(dist[2]) ? "km" : "m"; }
    const hr = /\b(?:heart rate|hr|bpm)\D{0,20}(\d{2,3})\b|\b(\d{2,3}) ?bpm\b/.exec(t);
    if (hr) out.heartRate = Number(hr[1] || hr[2]);
    const feel = /\b(?:add (?:a )?(?:note|feedback)|note|feedback)(?: to| for| on)? (?:yesterday's |my |the )?(?:([a-z][a-z -]+?)(?: set (\d+))?)?(?: :| that | - )(.+)$/.exec(t);
    const measurements=Number.isFinite(out.weight)||Number.isInteger(out.reps)||Number.isFinite(out.distance)||Number.isFinite(out.heartRate);
    if (feel) {
      out.feedback=feel[3].trim();
      // A named note in the request wins over words such as "on the
      // right side" inside that note, never over explicit numbered data.
      if(feel[1]&&(!out.exercise||!measurements&&!setWord))out.exercise=feel[1];
      if(feel[2])out.set=Number(feel[2]);
    }
    const sided=/\b(?:left|right)[ -](?:side|arm|leg)\b|\bon (?:the |my )?(?:left|right)\b|\bset \d+\s*(?:l|r)\b|\bset \d+ (?:left|right)\b|\b(?:left|right) (?:set|side of set) \d+\b/.test(t);
    if(sided&&(measurements||out.set))out.sidedTarget=true;
    return measurements||out.feedback?out:null;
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
  const workingSets = exercise => (exercise.sets || []).map((set, index) => ({set, index})).filter(({set}) => set.done && set.t !== "w");

  const sidedHistoryRefusal=()=>({
    invalid:"Open the workout in History and choose the exact left or right row. No set was changed.",
    historyCorrectionNoWrite:true
  });
  // Find the record and build a correction proposal. Returns {proposal} or {question} (never guesses between matches).
  function planHistoryCorrection(sessions, request, library, now = Date.now(), verifiedSparseLabels) {
    if (!request) return {question:"Which workout, exercise and set should I correct?"};
    if (request.sidedTarget) return sidedHistoryRefusal();
    const candidates = sessionForDay(sessions, request, now);
    if (!candidates.length) return {question: request.last ? "I couldn’t find a completed workout to correct." : "I couldn’t find a completed workout on that day. Which date was it?"};
    const pool = request.last ? candidates.slice(0, 1) : candidates;
    const context = pool.flatMap(s => s.exercises.map(e => e.exId));
    const want = request.exercise ? matchExercise(request.exercise, library, context) : null;
    if(request.exercise&&!want)return {invalid:"I couldn’t match the exercise you named. Open History and choose the exact exercise and set. No set was changed.",historyCorrectionNoWrite:true};
    const matches = [];
    for (const session of pool) for (const [ei, exercise] of session.exercises.entries()) {
      if (exercise.skipped) continue;
      if (want ? exercise.exId === want.id : true) matches.push({session, exercise, ei});
    }
    const cardioAsk = Number.isFinite(request.distance) || Number.isFinite(request.heartRate);
    const relevant = cardioAsk ? matches.filter(m => m.exercise.kind === "cardio") : matches.filter(m => request.feedback && !Number.isFinite(request.weight) && !Number.isInteger(request.reps) ? true : m.exercise.kind === "strength");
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
    if (request.feedback && !Number.isFinite(request.weight) && !Number.isInteger(request.reps) && !cardioAsk) {
      const target = exactSparseTarget || (request.set ? sets[request.set === -1 ? sets.length - 1 : request.set - 1] : null);
      if (request.set && !target) return {question:`${exercise.name} has ${sets.length} logged sets. Which set?`};
      return {proposal:{...base, op:"history_feedback", setIndex:target ? target.index : null, value:request.feedback.slice(0, 300),
        title:`Save feedback on ${when} ${exercise.name}`, rows:[{label:target ? `Set ${exactSparseTarget?.label ?? (request.set === -1 ? sets.length : request.set)} feedback` : "Exercise feedback",
          before:(target ? target.set.feedback?.note : exercise.feedback?.note) || "none", after:request.feedback.slice(0, 300)}],
        reason:"So Coach can use it when planning your next sessions.", major:false}};
    }
    if (!sets.length) return {question:`${exercise.name} has no completed sets to correct.`};
    const index = request.set === -1 ? sets.length - 1 : request.set ? request.set - 1 : sets.length === 1 ? 0 : null;
    if (index == null && !exactSparseTarget) return {question:`${exercise.name} has ${sets.length} logged sets. Which set should I correct?`};
    const target = exactSparseTarget || sets[index];
    if (!target) return {question:`${exercise.name} only has ${sets.length} logged sets. Which set should I correct?`};
    const set = target.set;
    if (cardioAsk) {
      const scopeRow = exactSparseTarget ? `${set.interval ? "Round" : "Set"} ${exactSparseTarget.label}` : null;
      const rows = [], changes = {};
      if (Number.isFinite(request.distance)) {
        if (!(request.distance > 0 && request.distance <= 500)) return {invalid:"That distance isn’t realistic. Check the number."};
        changes.distance = {value:request.distance, unit:request.distanceUnit};
        rows.push({label:"Distance", before:set.dist ? String(set.dist) : "not recorded", after:`${request.distance} ${request.distanceUnit}`});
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
  function weekRange(program, scope, currentWeek, week) {
    const total = program.weeksTotal || Math.max(...program.blocks.flatMap(b => b.weeks));
    if (scope === "week" || scope === "tomorrow" || scope === "date") return [week, week];
    if (scope === "phase") {
      const block = program.blocks.find(b => b.weeks.includes(currentWeek));
      return block ? [currentWeek, Math.max(...block.weeks)] : [currentWeek, currentWeek];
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
  function planReplace(program, {fromId, toId, scope, currentWeek, week = currentWeek, dow = null}, library) {
    const to = library.find(x => x.id === toId), from = library.find(x => x.id === fromId);
    if (!to || !from) return {invalid:"I couldn’t find that exercise in the library."};
    if (fromId === toId) return {invalid:`Your plan already uses ${to.n}.`};
    const [a, b] = weekRange(program, scope, currentWeek, week);
    const blocks = isolateWeeks(program, a, b), rows = [];
    let count = 0;
    for (const block of blocks.filter(x => x._target)) for (const day of block.days) {
      if (dow != null && day.dow !== dow) continue;
      for (const item of [...day.items]) {
        if (item.exId !== fromId) continue;
        count++;
        if (day.items.some(other => other !== item && other.exId === toId)) {
          // The day already has the new exercise: drop the old one instead of doubling the new one.
          day.items.splice(day.items.indexOf(item), 1);
          if (rows.length < 6) rows.push({label:`${day.name} · week${block.weeks.length > 1 ? "s" : ""} ${block.weeks[0]}${block.weeks.length > 1 ? "–" + block.weeks.at(-1) : ""}`,
            before:`${itemName(item, library)} ${item.sets}×${item.reps}`, after:`removed (this day already has ${to.n})`});
          continue;
        }
        if (rows.length < 6) rows.push({label:`${day.name} · week${block.weeks.length > 1 ? "s" : ""} ${block.weeks[0]}${block.weeks.length > 1 ? "–" + block.weeks.at(-1) : ""}`,
          before:`${itemName(item, library)} ${item.sets}×${item.reps}${item.load ? " · " + item.load : ""}`, after:`${to.n} ${item.sets}×${item.reps} · start by feel`});
        item.exId = to.id; item.ex = to.n;
        if (item.load && /\d/.test(item.load)) { item.load = ""; }
        item.note = [item.note, `Replaced ${from.n}: find a starting weight that leaves 2–3 reps in reserve.`].filter(Boolean).join(" ").slice(0, 200);
      }
    }
    if (!count) return {invalid:`${from.n} isn’t in ${scope === "program" ? "the rest of your program" : "that part of your plan"}.`};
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

  // "Make my workouts shorter" / "I only have 45 minutes": trim accessory work, keep the main lifts.
  function estimateDayMinutes(day) {
    let total = 0;
    for (const item of day.items || []) {
      if (item.kind === "warmup") { total += 5; continue; }
      const sets = Number(item.sets) || 1, rest = Number(item.rest) || 90;
      const cardio = /^(\d+)\s*min/i.exec(String(item.reps || ""));
      total += 1.5 + (cardio ? Number(cardio[1]) : sets * 0.75 + (sets - 1) * rest / 60);
    }
    return Math.round(total);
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
      // Accessories lose sets first (never below 2), then the last isolation/accessory items go; main lifts stay.
      const accessories = day.items.map((item, i) => ({item, i})).filter(({item}) => item.kind !== "main" && item.kind !== "warmup").reverse();
      for (const {item} of accessories) {
        while (estimateDayMinutes(day) > minutes && Number(item.sets) > 2) { item.sets = Number(item.sets) - 1; trimmed.push(`${itemName(item, library)} to ${item.sets} sets`); }
      }
      for (const {item} of accessories) {
        if (estimateDayMinutes(day) <= minutes) break;
        if (item.kind === "cardio" && /^(\d+)\s*min/i.test(String(item.reps))) {
          const m = Number(/^(\d+)/.exec(item.reps)[1]), cut = Math.max(10, m - (estimateDayMinutes(day) - minutes));
          if (cut < m) { item.reps = `${cut} min`; trimmed.push(`${itemName(item, library)} to ${cut} min`); continue; }
        }
        day.items.splice(day.items.indexOf(item), 1); trimmed.push(`remove ${itemName(item, library)}`);
      }
      for (const item of day.items) if (item.kind === "main" && estimateDayMinutes(day) > minutes && Number(item.rest) > 150) { item.rest = 150; trimmed.push(`${itemName(item, library)} rest to 2.5 min`); }
      if (trimmed.length && rows.length < 8) rows.push({label:`${day.name} (weeks ${block.weeks[0]}–${block.weeks.at(-1)})`, before:`about ${before} min`,
        after:`about ${estimateDayMinutes(day)} min: ${[...new Set(trimmed)].slice(0, 4).join(", ")}`});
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
  function planPrescription(program, {exId, changes, scope = "program", currentWeek, week = currentWeek, dow = null}, library) {
    const allowed = {};
    if (changes.sets != null) { const n = Number(changes.sets); if (!(Number.isInteger(n) && n >= 1 && n <= 10)) return {invalid:"Sets must be 1–10."}; allowed.sets = n; }
    if (changes.reps != null) { const r = String(changes.reps).trim(); if (!/^\d{1,3}(?:\s*[-–]\s*\d{1,3})?(?: each side| min| sec)?$/.test(r)) return {invalid:"Reps must look like 8, 8-10 or 20 min."}; allowed.reps = r; }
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
      if (dow != null && day.dow !== dow) continue;
      for (const item of day.items) {
        if (item.exId !== exId) continue;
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
  const OPS = new Set(["replace", "prescribe", "remove", "add", "days", "minutes"]);
  const SCOPES = new Set(["program", "phase", "week", "tomorrow"]);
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
  function applyOperations(program, proposal, {currentWeek, week = currentWeek, dow = null}, library) {
    const ops = Array.isArray(proposal?.operations) ? proposal.operations.slice(0, 24) : [];
    const scope = SCOPES.has(proposal?.scope) ? proposal.scope : "program";
    const targetWeek = Number.isInteger(proposal?.week) && proposal.week >= 1 && proposal.week <= (program.weeksTotal || 52) ? proposal.week : week;
    const context = program.blocks.flatMap(b => b.days.flatMap(d => d.items.map(i => i.exId)));
    let next = clone(program), rows = [], rejected = [];
    const find = name => typeof name === "string" && name.length <= 80 ? matchExercise(name, library, context) : null;
    for (const op of ops) {
      if (!op || !OPS.has(op.op)) { rejected.push(`unknown change “${String(op?.op || "?").slice(0, 20)}”`); continue; }
      let r;
      if (op.op === "replace") {
        const from = find(op.from), to = find(op.to);
        r = from && to ? planReplace(next, {fromId:from.id, toId:to.id, scope, currentWeek, week:targetWeek, dow}, library) : {invalid:`couldn’t match ${!from ? op.from : op.to}`};
      } else if (op.op === "prescribe") {
        const ex = find(op.exercise);
        r = ex ? planPrescription(next, {exId:ex.id, changes:{sets:op.sets, reps:op.reps, load:op.load, rest:op.rest, note:op.note}, scope, currentWeek, week:targetWeek, dow}, library) : {invalid:`couldn’t match ${op.exercise}`};
      } else if (op.op === "remove" || op.op === "add") {
        const ex = find(op.exercise);
        if (!ex) { rejected.push(`couldn’t match ${String(op.exercise).slice(0, 40)}`); continue; }
        const [a, b] = weekRange(next, scope, currentWeek, targetWeek), blocks = isolateWeeks(next, a, b);
        const wantDay = typeof op.day === "string" ? normalize(op.day) : null;
        let count = 0;
        for (const block of blocks.filter(x => x._target)) for (const day of block.days) {
          if (dow != null && day.dow !== dow) continue;
          if (wantDay && normalize(day.name) !== wantDay && !DAYS[day.dow].startsWith(wantDay.slice(0, 3))) continue;
          if (op.op === "remove") {
            const i = day.items.findIndex(x => x.exId === ex.id);
            if (i < 0) continue;
            if (day.items[i].kind === "main" && day.items.filter(x => x.kind === "main").length === 1 && !op.allowMain) continue;
            day.items.splice(i, 1); count++;
            if (rows.length < 8) rows.push({label:`${day.name} · weeks ${block.weeks[0]}–${block.weeks.at(-1)}`, before:ex.n, after:"removed"});
          } else {
            if (!wantDay || day.items.some(x => x.exId === ex.id)) continue;
            const sets = Number(op.sets), reps = String(op.reps ?? "").trim();
            if (!(Number.isInteger(sets) && sets >= 1 && sets <= 10) || !/^\d{1,3}(?:\s*[-–]\s*\d{1,3})?(?: min)?$/.test(reps)) { count = -1; break; }
            if (day.items.length >= 14) continue;
            day.items.push({exId:ex.id, ex:ex.n, kind:op.kind === "cardio" || ex.p === "cardio" ? "cardio" : "acc", sets, reps,
              rest:Number(op.rest) >= 0 && Number(op.rest) <= 600 ? Number(op.rest) : 90, load:""});
            count++;
            if (rows.length < 8) rows.push({label:`${day.name} · weeks ${block.weeks[0]}–${block.weeks.at(-1)}`, before:"", after:`add ${ex.n} ${sets}×${reps}`});
          }
        }
        r = count > 0 ? {next:{...clone(next), blocks:finish(blocks)}, rows:[]} : {invalid:count < 0 ? `invalid sets or reps for ${ex.n}` : `nothing to ${op.op} for ${ex.n}${wantDay ? " on " + op.day : ""}`};
      } else if (op.op === "days") {
        r = planDays(next, {days:Number(op.days), currentWeek}, library);
      } else {
        r = planShorten(next, {minutes:Number(op.minutes), scope, currentWeek, week:targetWeek, dow}, library);
      }
      if (r.invalid) { rejected.push(r.invalid.replace(/\.$/, "")); continue; }
      next = r.next; rows.push(...(r.rows || []));
    }
    const changed = JSON.stringify(next.blocks) !== JSON.stringify(program.blocks);
    return {next:changed ? next : null, rows:rows.slice(0, 8), rejected, scope, week:targetWeek,
      title:String(proposal?.title || "Coach’s plan change").replace(/[\p{Cc}<>]/gu, "").slice(0, 90),
      reason:String(proposal?.reason || "").replace(/[\p{Cc}<>]/gu, "").slice(0, 300)};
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

  // During a workout: "change my remaining bench sets to 185", "add a set", "drop the last set".
  function parseRemaining(text) {
    if(parseSkipWorkingSet(text))return null;
    const t = normalize(text);
    let m = /\b(?:change|make|set|drop|lower|raise|put) (?:my |the )?(?:remaining|rest of (?:my|the)|last|next) (?:(.+?) )?sets? (?:to|at|down to|up to) (\d+(?:\.\d+)?) ?(lb|kg)?(?: (?:for|x) (\d+|[a-z]+)(?: reps?)?)?\b/.exec(t);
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
  function automaticEffortReply(text,scope) {
    if (typeof text !== "string" || !text.length || text.length > 180) return false;
    const raw = text.normalize("NFKC").trim();
    if (/[.;!?]\s*[^.;!?\s]|["“”]/.test(raw)) return false;
    if(scope==="cardio-exercise"&&automaticCardioEarlyReply(text))return true;
    const t = normalize(raw);
    // An explicit subject is not interchangeable with the other feedback
    // prompt. Unanchored legacy replies retain the same allowlist.
    const anchor=/^this (set|exercise)\b/.exec(t)?.[1];
    if(anchor&&anchor!==(scope==="cardio-exercise"?"exercise":scope))return false;
    if (singleAutomaticEffort(t)) return true;
    // Permit exactly one contrast between two known pieces of feedback. The second
    // clause has its own allowlist: no requests, unrelated context, or side intents.
    const contrast = /^(.+?) but (.+)$/.exec(t);
    return Boolean(contrast && singleAutomaticEffort(contrast[1]) &&
      (BODY_EFFORT.test(contrast[2]) || WEIGHT_EFFORT.test(contrast[2]) || COMPLETED_REPS.test(contrast[2])));
  }

  function singleAutomaticEffort(text) {
    return EXACT_EFFORT.test(text) || FELT_EFFORT.test(text) || REP_EFFORT.test(text) ||
      STOPPED_EFFORT.test(text) || BODY_EFFORT.test(text);
  }

  const EXACT_EFFORT = /^(?:too (?:easy|hard|heavy|light)|(?:very |pretty |really )?(?:easy|hard)|just right|about right|right on target|good|fine|pain|no pain)$/;
  const FELT_EFFORT = /^(?:it|this (?:set|exercise)|(?:that|the|my last) (?:set|rep|interval)|that) (?:felt|was) (?:too (?:easy|hard|heavy|light)|(?:very |pretty |really )?(?:easy|hard|good|heavy|light)|fine|just right|about right)$/;
  const REP_EFFORT = /^(?:(?:it|that (?:set|rep)|that) (?:felt|was) )?(?:too (?:easy|hard|heavy|light)|(?:very |pretty |really )?hard) (?:after|on|by) (?:the |my )?(?:(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|last|final|\d{1,2}(?:st|nd|rd|th)?) reps?|(?:rep|set|interval) (?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten))$/;
  const STOPPED_EFFORT = /^i stopped(?: (?:that|the|my) (?:set|rep|interval))?(?: early)? because (?:my grip slipped|(?:it|that set) (?:felt|was) too (?:hard|heavy))$/;
  const BODY_EFFORT = /^(?:my (?:left |right )?(?:knees?|shoulders?|wrists?|elbows?|ankles?|hips?|(?:lower |upper )?back|neck|feet|foot|hamstrings?|calves|calf|quads?|chest) (?:really )?(?:hurts?|hurt a little|started hurting|felt (?:sore|painful)|(?:is|are) (?:(?:a little|very) )?sore)(?: (?:on|during|after) (?:that|the last|my last) (?:rep|set|interval))?)$/;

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
    const out = {sessions:0, easy:0, hard:0, concern:false, comments:[], allRepsHit:true, rpe:[], anchor:null, ready:false, incompatible:false};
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
    for (const {s, matches} of relevant) {
      const e = matches[0], sets = Array.isArray(e.sets) ? e.sets.filter(Boolean) : [];
      const work = sets.filter(workSetForReview), done = work.filter(z => z.done === true);
      const allRated = [e.feedback, ...done.map(z => z.feedback)].filter(Boolean);
      const notes = values => values.filter(v => typeof v === "string" && v.trim()).map(normalize);
      const exerciseNotes = notes([e.feedback?.note, e.feedback?.text]);
      const setNotes = done.map(z => notes([z.feedback?.note, z.feedback?.text, z.note]));
      const texts = [...exerciseNotes, ...setNotes.flat()];
      out.comments.push(...texts.slice(0, 2));
      const rpes = done.map(z => Number(z.rpe)).filter(v => Number.isFinite(v) && v >= 1 && v <= 10);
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
        done.every(z => Number.isInteger(Number(z.r)) && Number(z.r) >= ceiling);
      if (done.length && !repsHit) out.allRepsHit = false;
      const weight = Number(done[0]?.w), unit = done[0]?.u;
      const basis = e.loadBasis ?? "";
      const complete = matches.length === 1 && !e.skipped && e.kind === "strength" && !e.assisted && !e.timed &&
        !(s.readiness?.applied && s.readiness.level !== "keep") && (!e.feedback?.stoppedEarly && !done.some(z => z.feedback?.stoppedEarly)) &&
        work.length === done.length && Number.isInteger(required) && required >= 2 && required <= 10 && done.length >= required &&
        !done.some(z => z.side) && ["lb","kg"].includes(unit) && ["","each","total"].includes(basis) &&
        Number.isFinite(weight) && weight > 0 && weight <= 2000 &&
        done.every(z => z.u === unit && Number(z.w) === weight) &&
        done.every(z => z.rpe == null || z.rpe === "" || Number.isFinite(Number(z.rpe)) && Number(z.rpe) >= 1 && Number(z.rpe) <= 7.5);
      if (done.length) out.sessions++;
      if (easy && complete && repsHit) easyDays.add(day);
      // Named gym selection is persisted in equipmentToday. Also accept the
      // top-level ID on older/imported records; the actual selected gym wins.
      const gymProfileId = [s.equipmentToday?.gym?.id, s.gymProfileId].find(id => typeof id === "string" && id.trim()) ?? null;
      rows.push({s, easy, eligible:complete && !!repsHit,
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
    out.ready = !!b && !out.incompatible && a.easy && b.easy && now - a.s.start <= 21 * REVIEW_DAY;
    return out;
  }
  // A proposal, never a write: two recent, comparable sessions must agree,
  // with explicit symptom/hard evidence taking priority over load increases.
  function feedbackProposal(signals, {name, load}) {
    if (signals.concern) return {safety:`You mentioned something that sounds like pain or a warning sign with ${name}. I won’t add load. If it’s sharp, worsening, or comes with dizziness, chest pain or numbness, stop and get it checked.`};
    const avgRpe = signals.rpe.length ? signals.rpe.reduce((a, b) => a + b, 0) / signals.rpe.length : null;
    if (signals.hard >= 2 || (avgRpe != null && avgRpe >= 9.5)) return {decrease:true, why:`Your recent work on ${name} had repeated signs of high effort${avgRpe ? ` (average RPE ${avgRpe.toFixed(1)})` : ""}.`};
    if (signals.hard) return {hold:`Your recent feedback for ${name} includes hard work. I won’t suggest adding load while the evidence conflicts.`};
    if (signals.ready && signals.anchor && Number(load) === signals.anchor.weight && (avgRpe == null || avgRpe <= 7.5)) {
      const weight = signals.anchor.weight;
      const step = feedbackStep(weight,signals.anchor.unit);
      if (weight + step <= 2000)
        return {increase:step, why:`Your two most recent comparable ${name} sessions felt easy and you hit the top of your rep target${avgRpe ? ` (average RPE ${avgRpe.toFixed(1)})` : ""}.`};
    }
    if (signals.easy === 1 && !signals.incompatible) return {wait:`One completed session felt easy. I’ll suggest more weight if the next comparable ${name} session feels the same and you hit the top of your rep target.`};
    return {hold:`Your ${name} feedback and numbers don’t point to a change yet.`};
  }

  // Keep both independently expressed constraints; do not mistake a preference
  // about uninterrupted duration for a request to reduce total training time.
  function parseCombinedCardioPreferences(raw){
    if(typeof raw!=="string"||raw.length>400||/[\r\n?]/.test(raw))return null;
    const t=normalize(raw).replace(/^(?:(?:hey |ok |okay )?coach[:,]? )?/,"");
    const outdoor=/\b(?:i (?:don't|dont|do not) (?:want to do|wanna do|want|like doing|like)|i (?:would rather not|prefer not to) do|(?:no more|avoid|remove)) (?:any |all |the )?(?:outdoor (?:exercises?|workouts?|cardio|walks?|activities)|(?:exercises?|cardio|walks?) outdoors)\b/;
    const duration=/\b(?:i (?:don't|dont|do not) (?:want to do|wanna do|want|like doing|like)|i (?:would rather not|prefer not to) do|no more) (\d{1,3}|[a-z]+(?: [a-z]+)?) (?:minutes?|mins?) (?:straight|continuously|in a row) (?:on (?:a |one |the |any |the same )?machine|on (?:a |one |the )?piece of equipment)\b/;
    const a=outdoor.exec(t),b=duration.exec(t);
    if(!a||!b)return null;
    const minutes=num(b[1]);
    const current=/\b(?:today|this workout|this session)\b/.test(t),future=/\b(?:future workouts?|going forward|from now on|permanently|every workout)\b/.test(t);
    const scope=current&&future?null:current?"current":future?"program":null;
    const first=a.index<b.index?a:b,second=first===a?b:a;
    const lead=t.slice(0,first.index).trim(),middle=t.slice(first.index+first[0].length,second.index).trim(),tail=t.slice(second.index+second[0].length).trim();
    const connector=/^(?:and(?: also)?|also|plus|as well as)$/;
    const ending=/^(?:(?:for |just )?(?:today(?: only)?|this workout(?: only)?|future workouts?|all future workouts?|going forward|from now on|permanently|every workout)(?: too)?|please)?$/;
    if(!Number.isInteger(minutes)||minutes<2||minutes>180||lead||!connector.test(middle)||!ending.test(tail))return {invalid:true};
    return {avoidOutdoor:true,continuousLimitSeconds:minutes*60,scope};
  }
  // Exact duration + category is an explicit selector, not a missing machine.
  function parseBulkCardioSplit(raw){
    if(typeof raw!=="string"||raw.length>400||/[\r\n;?]/.test(raw))return null;
    let t=normalize(raw).replace(/^(?:(?:hey |ok |okay )?coach[:,]? )?(?:please )?/,"").replace(/[-–—](?=minutes?\b|mins?\b)/g," ");
    const current=/\b(?:today|this workout|this session)\b/.test(t);
    const future=/\b(?:future workouts?|going forward|from now on|permanently|every workout|anytime|any time|whenever)\b/.test(t);
    if(current&&future)return null;
    const scope=current?"current":future?"program":null;
    t=t.replace(/ (?:just for today|for today only|today only|today|this workout only|this workout|for (?:all |my )?future workouts|all future workouts|future workouts|going forward|from now on|permanently|in every workout)(?: please)?$/,"");
    const mins="(\\d{1,3}|[a-z]+) (?:minutes?|mins?)";
    const cardio="(?:cardio(?: machine)?(?: blocks?| events?| sessions?| stretches?| exercises?| workouts?| segments?)?|(?:blocks?|stretches?|sessions?) (?:on|of) (?:a |any )?cardio machines?)";
    const end="(?: (?:into|to) shorter (?:segments|blocks|sessions|stretches|intervals|parts))?";
    const a=new RegExp("^(?:(?:i (?:want to|wanna|would like to)|can you|could you) )?(?:split|break up|divide) (?:all|every|any) (?:of (?:my|the) )?"+mins+" "+cardio+end+"$").exec(t);
    const b=new RegExp("^(?:all|every|any) "+cardio+" (?:that (?:are|is) |lasting |of )?"+mins+"(?: long)? (?:i (?:want to|wanna|would like to) )?(?:split|break up|divide)(?: them)?"+end+"$").exec(t);
    const c=new RegExp("^(?:anytime|any time|whenever) i (?:have|do) (?:a |an )?"+mins+" (?:stretch|block|session) on (?:a |any |one )?cardio machine i (?:want to|wanna|would like to) (?:(?:split|break up|divide) (?:it|that)|break (?:it|that) up)"+end+"$").exec(t);
    const d=new RegExp("^i (?:don't|dont|do not) (?:want to do|wanna do|want) "+mins+" (?:straight|continuously|in a row) on (?:any|a|one) (?:cardio )?machine$").exec(t);
    const m=a||b||c||d;if(!m)return null;
    const minutes=num(m[1]);if(!Number.isInteger(minutes)||minutes<2||minutes>180)return {invalid:true};
    return {avoidOutdoor:false,continuousLimitSeconds:minutes*60,exactDuration:true,scope};
  }
  function bulkCardioDay(items,library,ranked,limit,canChange=()=>true){
    if(!Array.isArray(items)||!Array.isArray(ranked)||!Number.isSafeInteger(limit)||limit<120)return {invalid:"I couldn’t read that cardio duration."};
    const get=id=>library.find(x=>x.id===id),candidates=ranked.filter(steadyMachine);
    const output=[],edits=[];
    let previous=null;
    for(let index=0;index<items.length;index++){
      const row=items[index],exercise=get(row.exId),target=row.target||row,family=machineFamily(exercise);
      const match=!row.skipped&&row.kind==="cardio"&&!!family&&combinedDuration(target.reps)===limit&&Number(target.rest||0)===0&&Number(target.sets)===1&&!row.group&&!/interval|sprint/i.test(exercise.n);
      if(!match){output.push({index});previous=family;continue;}
      if(!canChange(row,index))return {invalid:"A matching cardio block has already started or contains logged data. I won’t overwrite it."};
      // Prefer a permitted source machine; then rank alternative combinations.
      const preferred=candidates.find(x=>x.id===exercise.id&&machineFamily(x)!==previous);
      const firsts=[...(preferred?[preferred]:[]),...candidates.filter(x=>x!==preferred&&machineFamily(x)!==previous)];
      const following=items[index+1],followingFamily=following?machineFamily(get(following.exId)):null;
      let first,second;
      for(const candidate of firsts){
        const alternate=candidates.find(x=>machineFamily(x)!==machineFamily(candidate)&&machineFamily(x)!==followingFamily);
        if(alternate){first=candidate;second=alternate;break;}
      }
      if(!first||!second)return {invalid:"Your saved equipment and restrictions do not provide two compatible machine segments without an uninterrupted repeat."};
      const allocation=allocateCardioSplit(limit,[{exId:first.id},{exId:second.id}]);
      if(!allocation)return {invalid:"I couldn’t preserve the original cardio time."};
      const segments=[first,second].map((x,i)=>{
        const seconds=allocation[i].seconds;
        return {exId:x.id,ex:x.n,kind:"cardio",sets:1,reps:seconds%60===0?seconds/60+" min":Math.floor(seconds/60)+":"+String(seconds%60).padStart(2,"0"),rest:0,load:""};
      });
      previous=machineFamily(second);
      edits.push({index,before:exercise.n+" · "+target.reps,after:segments.map(x=>x.ex+" "+x.reps).join(" + "),segments,seconds:limit});
      output.push({index,segments});
    }
    return {edits,output};
  }

  // Whole-command parser: never consume one clause and silently discard another.
  function parseRoutineEditBundle(raw){
    if(typeof raw!=="string"||raw.length>500||/[\r\n?]/.test(raw))return null;
    let t=normalize(raw).replace(/^(?:(?:hey |ok |okay )?coach[:,]? )?(?:please )?/,"");
    const suffix=/ (?:just for today|for today only|today only|today|this workout only|for this workout only|for (?:all |my )?future workouts|all future workouts|going forward|from now on|in my (?:whole |entire )?(?:program|plan|routine))$/.exec(t);
    const scope=suffix?(/future|forward|from now|program|plan|routine/.test(suffix[0])?"program":"current"):null;
    if(suffix)t=t.slice(0,suffix.index);
    const clauses=t.split(/ (?:and(?: then| also)?|also|then) (?=(?:remove|drop|add|replace|swap|set|change|move|make)\b)/);
    if(!/^(?:remove|drop|add|replace|swap|set|change|move|make)\b/.test(t)||clauses.length>12)return null;
    const operations=[],name=s=>s.trim().replace(/^(?:the |my )/,"");
    for(const clause of clauses){
      let m,op;
      if((m=/^(?:replace|swap) (.+?) (?:with|for) (.+)$/.exec(clause)))op={op:"replace",from:name(m[1]),to:name(m[2])};
      else if((m=/^(?:remove|drop) (.+?)(?: from (.+))?$/.exec(clause))&&!/\bsets?\b/.test(m[1]))op={op:"remove",exercise:name(m[1]),...(m[2]?{day:name(m[2])}:{})};
      else if((m=/^add (.+?) (?:for |with )?(\d{1,2}) sets? (?:of |at |x )?(\d{1,3}(?:[-–]\d{1,3})?)(?: reps?)?(?: to (.+))?$/.exec(clause)))op={op:"add",exercise:name(m[1]),sets:Number(m[2]),reps:m[3],...(m[4]?{day:name(m[4])}:{})};
      else if((m=/^(?:set|change|make) (.+?) (?:to |at )?(\d{1,2}) sets? (?:of |at |x )?(\d{1,3}(?:[-–]\d{1,3})?)(?: reps?)?$/.exec(clause)))op={op:"prescribe",exercise:name(m[1]),sets:Number(m[2]),reps:m[3]};
      else if((m=/^(?:set|change|make) (.+?) (?:to |at )?(\d{1,3}) (sets?|reps?)$/.exec(clause)))op={op:"prescribe",exercise:name(m[1]),[/sets?/.test(m[3])?"sets":"reps"]:/sets?/.test(m[3])?Number(m[2]):m[2]};
      else if((m=/^(?:set|change) (?:the )?rest (?:for|on) (.+?) to (\d{1,3}) (seconds?|minutes?)$/.exec(clause)))op={op:"prescribe",exercise:name(m[1]),rest:Number(m[2])*(m[3].startsWith("min")?60:1)};
      else if((m=/^move (.+?) (before|after) (.+)$/.exec(clause)))op={op:"reorder",exercise:name(m[1]),position:m[2],anchor:name(m[3])};
      if(!op||[op.exercise,op.from,op.to,op.anchor,op.day].some(v=>v!==undefined&&(!v||v.length>80||/\b(?:and|or|if|unless|because|today|tomorrow|future|always|never)\b/.test(v))))return clauses.length>1?{invalid:true,scope}:null;
      operations.push(op);
    }
    if(operations.length===1&&operations[0].op==="replace")return null;
    return {scope,operations};
  }
  function routineBundlePlan(program,occurrences,operations,library,compatible=()=>true){
    const fail=invalid=>({invalid});
    if(!program||!Array.isArray(occurrences)||!occurrences.length||!Array.isArray(operations)||!operations.length||operations.length>12)return fail("No exact routine edit to review.");
    const catalog=new Map(library.map(x=>[x.id,x])),context=[...new Set(occurrences.flatMap(o=>o.day.items.map(i=>i.exId)))];
    const resolve=(n,ids)=>resolveAvoidanceExercise(n,library,ids)||null;
    const byOccurrence=new Map(),rows=[],counts=operations.map(()=>0);
    const summary=i=>i.ex+" · "+i.sets+" × "+i.reps+(i.rest?" · "+i.rest+"s rest":"");
    const repOK=r=>/^[1-9]\d?(?:[-–][1-9]\d?)?$/.test(r);
    const mode=x=>["cardio","mobility"].includes(x.p)?x.p:"strength";
    for(const o of occurrences){
      if(!Number.isInteger(o.week)||!Number.isInteger(o.dow)||!o.day||!Array.isArray(o.day.items))return fail("The workout selection changed.");
      const day=clone(o.day),items=day.items;
      for(let j=0;j<operations.length;j++){
        const op=operations[j];if(op.day&&normalize(op.day)!==normalize(day.name)&&normalize(op.day)!==DAYS[day.dow])continue;
        const pool=[...new Set([...context,...items.map(i=>i.exId)])];
        const src=op.op==="add"?null:resolve(op.from||op.exercise,pool);
        const dest=op.op==="replace"||op.op==="add"?resolve(op.to||op.exercise,[...catalog.keys()]):null;
        if((op.op!=="add"&&!src)||(["replace","add"].includes(op.op)&&(!dest||!compatible(dest))))return fail("An exercise could not be resolved or does not fit your saved equipment and restrictions.");
        const index=src?items.findIndex(i=>i.exId===src.id):-1;
        if(src&&index<0)continue;
        if(src&&items.filter(i=>i.exId===src.id).length!==1)return fail("A matching workout contains duplicate exercise names.");
        const item=items[index],before=item?summary(item):"",label=day.name+" · week "+o.week;
        if(item&&(item.kind==="warmup"||item.group))return fail("A grouped or phase movement needs its dedicated review.");
        let after;
        if(op.op==="remove"){items.splice(index,1);after="Removed";}
        else if(op.op==="add"){
          if(!op.day&&occurrences.length!==1)return fail("Tell me which workout day should receive the new exercise.");
          if(items.some(i=>i.exId===dest.id))continue;
          if(mode(dest)!=="strength"||!Number.isInteger(op.sets)||op.sets<1||op.sets>10||!repOK(op.reps)||items.length>=14)return fail("The new lifting exercise needs a valid set and rep target.");
          const added={exId:dest.id,ex:dest.n,kind:"acc",sets:op.sets,reps:op.reps,rest:90,load:""};
          items.push(added);after=summary(added);
        }else if(op.op==="replace"){
          if(mode(src)!==mode(dest)||items.some(i=>i.exId===dest.id))return fail("That substitution changes the exercise mode or duplicates a movement.");
          // Explicitly requested replacements may use different movement patterns,
          // but must satisfy equipment, restriction and set-mode validation.
          if(mode(src)==="strength"&&/\b(?:sec|min|each side)\b/i.test(item.reps))return fail("This set mode needs its dedicated replacement review.");
          items[index]={exId:dest.id,ex:dest.n,kind:item.kind,sets:item.sets,reps:item.reps,rest:item.rest,load:""};
          after=summary(items[index]);
        }else if(op.op==="prescribe"){
          if(!compatible(src)||mode(src)!=="strength"||item.kind==="cardio")return fail("That movement needs its dedicated review or is excluded by your saved restrictions.");
          if(op.sets!==undefined&&(!Number.isInteger(op.sets)||op.sets<1||op.sets>10)||op.reps!==undefined&&!repOK(op.reps)||op.rest!==undefined&&(!Number.isInteger(op.rest)||op.rest<0||op.rest>600))return fail("One set, rep or rest target is outside the supported range.");
          for(const k of ["sets","reps","rest"])if(op[k]!==undefined)item[k]=op[k];
          after=summary(item);if(after===before)continue;
        }else if(op.op==="reorder"){
          const anchor=resolve(op.anchor,items.map(i=>i.exId));
          if(!anchor||anchor.id===src.id||items.filter(i=>i.exId===anchor.id).length!==1||items.some(i=>i.group))return fail("I couldn’t verify the requested exercise order.");
          items.splice(index,1);const at=items.findIndex(i=>i.exId===anchor.id);
          if(items[at].kind==="warmup")return fail("Warm-up order needs its own review.");
          items.splice(at+(op.position==="after"?1:0),0,item);after=item.ex+" "+op.position+" "+anchor.n;
        }else return fail("An unsupported edit was included.");
        rows.push({label,before,after});counts[j]++;
      }
      if(!items.some(i=>i.kind!=="warmup"&&i.kind!=="rest"))return fail("This would leave a workout empty. Confirm a rest-day change separately.");
      if(JSON.stringify(day)!==JSON.stringify(o.day))byOccurrence.set(o.week+":"+o.dow,day);
    }
    if(counts.some(n=>n===0)||!byOccurrence.size)return fail("At least one requested change did not match an uncompleted workout or was already applied. No part of the bundle was saved.");
    const grouped=new Map();
    for(const row of rows){const k=JSON.stringify([row.before,row.after]);if(!grouped.has(k))grouped.set(k,{...row,count:0});grouped.get(k).count++;}
    if(grouped.size>8)return fail("There are too many different changes to review at once. Choose a smaller scope.");
    const blocks=program.blocks.flatMap(b=>b.weeks.some(w=>b.days.some(d=>byOccurrence.has(w+":"+d.dow)))?b.weeks.map(w=>({...clone(b),weeks:[w],days:b.days.map(d=>byOccurrence.get(w+":"+d.dow)||clone(d))})): [clone(b)]);
    return {next:{...clone(program),blocks},rows:[...grouped.values()].map(r=>({label:r.count+" matching workout"+(r.count===1?"":"s"),before:r.before,after:r.after})),count:byOccurrence.size,counts};
  }

  const outdoorMovement=x=>/\b(?:outdoors?|outside)\b/i.test(String(x?.n||x?.name||x?.ex||""))||String(x?.e||"").split(/[+|]/).includes("cy");
  const machineFamily=x=>String(x?.e||"").split(/[+|]/).find(k=>["tm","bk","el","rw","ab","sk","st"].includes(k))||null;
  const steadyMachine=x=>x?.p==="cardio"&&!!machineFamily(x)&&!outdoorMovement(x)&&!/interval|sprint|run/i.test(x.n);
  function combinedDuration(reps){
    const s=String(reps??"").trim(),m=/^(\d+(?:\.\d+)?)\s*(min(?:ute)?s?|sec(?:ond)?s?)$/i.exec(s),c=/^(\d+):([0-5]\d)$/.exec(s);
    const seconds=m?Number(m[1])*(/^m/i.test(m[2])?60:1):c?Number(c[1])*60+Number(c[2]):0;
    return Number.isSafeInteger(seconds)&&seconds>0?seconds:0;
  }
  function combinedCardioDay(items,library,ranked,limit,canChange=()=>true){
    if(!Array.isArray(items)||!Number.isSafeInteger(limit)||limit<120||!Array.isArray(ranked))return {invalid:"Couldn’t read both cardio preferences."};
    const get=id=>library.find(x=>x.id===id);
    const candidates=ranked.filter(steadyMachine),used=new Set(items.map(row=>machineFamily(get(row.exId))).filter(Boolean));
    const output=[],edits=[];
    let previous=null;
    for(let index=0;index<items.length;index++){
      const row=items[index],exercise=get(row.exId),target=row.target||row;
      if(row.skipped){output.push({index});continue;}
      const outside=outdoorMovement(exercise||row),family=machineFamily(exercise),seconds=combinedDuration(target.reps);
      const long=!!family&&seconds>=limit;
      if(!outside&&!long){output.push({index});previous=family;continue;}
      if(!exercise||exercise.p!=="cardio"||row.kind!=="cardio"||row.group||Number(target.sets)!==1||Number(target.rest||0)!==0||!seconds||!canChange(row,index)||/interval|sprint/i.test(exercise.n))
        return {invalid:"A matching exercise is already logged or is not an unstarted timed steady-cardio block. I need to review that block separately."};
      // Prefer balanced segments, each strictly below the requested ceiling;
      // for 20 minutes, two 10-minute machines are the natural default.
      const n=seconds>=limit?Math.max(2,Math.ceil(seconds/Math.floor(limit/2))):1;
      if(n>4||Math.floor(seconds/n)<60)return {invalid:"That duration needs a more specific split. No changes were made."};
      const segments=[],families=new Set();
      for(let i=0;i<n;i++){
        const choice=candidates.find(x=>!families.has(machineFamily(x))&&machineFamily(x)!==previous&&
          (!used.has(machineFamily(x))||machineFamily(x)===family));
        if(!choice)return {invalid:"There aren’t enough different compatible indoor machines in the saved equipment list to satisfy both preferences."};
        const f=machineFamily(choice);families.add(f);previous=f;
        segments.push({exId:choice.id,ex:choice.n,kind:"cardio",sets:1,reps:"",rest:0,load:""});
      }
      const allocation=segments.length===1?[{seconds}]:allocateCardioSplit(seconds,segments.map(x=>({exId:x.exId,seconds:null})));
      if(!allocation||allocation.some(x=>x.seconds>=limit))return {invalid:"I couldn’t divide the cardio time without reaching your limit."};
      segments.forEach((x,i)=>{const sec=allocation[i].seconds;x.reps=sec%60===0?sec/60+" min":Math.floor(sec/60)+":"+String(sec%60).padStart(2,"0");used.add(machineFamily(get(x.exId)));});
      edits.push({index,before:exercise.n+" · "+target.reps,after:segments.map(x=>x.ex+" "+x.reps).join(" + "),segments,seconds});
      output.push({index,segments});
    }
    return {edits,output};
  }

  // Natural-language exercise avoidance opens a scoped review, never a write.
  function parseNamedAvoidance(raw){
    if(typeof raw!=="string"||raw.length>200||/[\r\n;?]/.test(raw))return null;
    let t=normalize(raw).replace(/^(?:(?:hey |ok |okay )?coach[:,]? )?(?:please )?/,"").replace(/ please$/,"");
    let scope=null;
    const suffix=/ (?:just for today|for today only|today only|today|this workout only|for this workout only|just this workout|for (?:all |my )?future workouts|all future workouts|going forward|from now on|permanently)$/.exec(t);
    if(suffix){scope=/future|forward|from now|permanent/.test(suffix[0])?"program":"current";t=t.slice(0,suffix.index);}
    const m=/^(?:i (?:don't|do not|dont|didn't|did not) (?:want to do|wanna do|want to keep doing|like doing|like|want)|i (?:would rather not|prefer not to) do|(?:remove|get rid of|take out|drop)) (?:the |my )?(.+)$/.exec(t);
    if(!m)return null;
    const name=m[1].trim();
    if(!/^[a-z0-9][a-z0-9 '()&/-]{1,79}$/.test(name)||/\b(?:and|or|then|if|unless|because|today|tomorrow|future|never|always|workout|program|plan|warmup|warm up|cooldown|cool down|sets?|reps?|pain|hurt)\b/.test(name))return null;
    return {name,scope};
  }
  function avoidanceKey(name){
    const t=normalize(name).replace(/[^a-z0-9]+/g," ").trim();
    return /^(?:(?:brisk )?(?:outdoor walks?|outdoor walking|walks? outdoors|walking outdoors|walks? outside|walking outside)|brisk walk outdoors)$/.test(t)?"brisk walk outdoors":t;
  }
  function resolveAvoidanceExercise(name,library,ids){
    const key=avoidanceKey(name),eligible=new Set(ids||[]),rows=library.filter(x=>eligible.has(x.id));
    const exact=rows.filter(x=>avoidanceKey(x.n)===key);
    if(exact.length)return exact.length===1?exact[0]:null;
    const words=key.split(" ").map(w=>w.replace(/s$/,""));
    const matches=rows.filter(x=>words.every(w=>avoidanceKey(x.n).split(" ").includes(w)));
    return matches.length===1?matches[0]:null;
  }
  function avoidanceScopeReply(raw){
    const t=normalize(raw).replace(/^(?:yes |yeah |okay |ok )/,"");
    if(/^(?:(?:just |only |for )?today(?: only)?|just (?:this|for this) workout|this workout(?: only)?|for this workout only)$/.test(t))return "current";
    if(/^(?:(?:for )?(?:all |my )?future workouts?(?: too| only)?|future|going forward|from now on|permanently|all of them|every workout)$/.test(t))return "program";
    return null;
  }
  function avoidanceChoice(raw,options){
    const t=normalize(raw).replace(/^(?:i(?:'d| would) (?:like|prefer) |let's (?:do|use) |use |do |the )/,"").replace(/ please$/,"");
    if(/^(?:(?:i don't know|i dont know|not sure) )?(?:whatever you (?:think|recommend|suggest|choose)(?: is best)?|you (?:choose|decide|pick)|your (?:choice|recommendation)|pick (?:one|the best(?: one)?)|what(?:'s| is) (?:best|your recommendation)|recommend one)$/.test(t)||/^(?:i don't know|i dont know|not sure|recommend)$/.test(t))return "recommend";
    const key=avoidanceKey(t),exact=options.filter(x=>x.id===t||avoidanceKey(x.n)===key);
    if(exact.length)return exact.length===1?exact[0].id:null;
    const prefix=options.filter(x=>avoidanceKey(x.n).startsWith(key+" "));
    return prefix.length===1?prefix[0].id:null;
  }
  function avoidanceApproval(raw){
    const t=normalize(raw);
    if(/^(?:yes|yeah|yep|sure|ok|okay|that's fine|sounds good|go ahead|do it|apply it|save it|yes please|that's okay)$/.test(t))return "confirm";
    if(/^(?:no|nope|not that one|try another|next option|something else|no thanks)$/.test(t))return "next";
    if(/^(?:cancel|never mind|nevermind|leave it|stop)$/.test(t))return "cancel";
    return null;
  }
  function planAvoidanceReplace(program,occurrences,from,to){
    if(!program||!Array.isArray(program.blocks)||!Array.isArray(occurrences)||!occurrences.length||!from||!to||from.id===to.id||from.p!==to.p)return {invalid:"No compatible workout change."};
    const keys=new Set(),selected=new Map(),rows=[];
    for(const o of occurrences){
      if(!Number.isInteger(o.week)||o.week<1||o.week>program.weeksTotal||!Number.isInteger(o.dow)||o.dow<0||o.dow>6)return {invalid:"That scheduled workout is ambiguous."};
      const key=o.week+":"+o.dow;if(keys.has(key))continue;keys.add(key);
      const blocks=program.blocks.filter(b=>b.weeks.includes(o.week)),days=blocks.length===1?blocks[0].days.filter(d=>d.dow===o.dow):[];
      if(days.length!==1)return {invalid:"That scheduled workout is ambiguous."};
      const day=days[0],items=day.items.filter(i=>i.exId===from.id);
      if(items.length!==1||day.items.some(i=>i.exId===to.id))return {invalid:"The replacement would duplicate or ambiguously change a workout."};
      if(!selected.has(o.week))selected.set(o.week,new Set());selected.get(o.week).add(o.dow);
      if(rows.length<8)rows.push({label:day.name+" · week "+o.week,before:from.n+" · "+items[0].reps,after:to.n+" · "+items[0].reps});
    }
    const blocks=program.blocks.flatMap(block=>{
      if(!block.weeks.some(w=>selected.has(w)))return [clone(block)];
      const groups=[];
      for(const week of block.weeks){
        const signature=JSON.stringify([...(selected.get(week)||[])].sort()),last=groups[groups.length-1];
        if(last&&last.signature===signature)last.weeks.push(week);else groups.push({signature,weeks:[week]});
      }
      return groups.map(({signature,weeks})=>{
        const next={...clone(block),weeks},days=new Set(JSON.parse(signature));
        for(const day of next.days)if(days.has(day.dow)){
          const item=day.items.find(i=>i.exId===from.id);item.exId=to.id;item.ex=to.n;item.load="";
          delete item.exercisePhaseRoutines;delete item.loadBasis;delete item.note;
        }
        return next;
      });
    });
    return {next:{...clone(program),blocks},rows,count:keys.size};
  }

  // Model text is never a verified write receipt.
  function unverifiedWorkoutChangeClaim(text){
    const t=String(text||"").normalize("NFKC").replace(/[‘’]/g,"'").toLowerCase();
    const object="(?:your|the|today's|tomorrow's|my|this) (?:workout(?: routine| plan)?|routine|training (?:plan|program)|exercise (?:plan|routine)|plan|program|schedule|cardio|warm[ -]?up|cool[ -]?down|exercises?|sets|reps|rest)";
    const action="(?:changed|updated|modified|adjusted|revised|redesigned|saved|edited|replaced|removed|added|swapped)";
    return new RegExp("\\b(?:i(?:'ve| have)?|we(?:'ve| have)?) (?:already |successfully |now )?"+action+" (?:\\w+ ){0,3}"+object+"\\b|\\b"+object+" (?:has been|have been|is now|are now|was|were) (?:successfully )?"+action+"\\b|^(?:done|all set|changes saved)[!.,:—-]*(?:\\s|$)", "i").test(t.trim());
  }

  // -------- request parsers for program edits --------
  function parseReplace(text) {
    const t = normalize(text);
    if (ADVICE.test(t)) return null;
    const m = /\b(?:replace|swap|switch|sub(?:stitute)?) (?:out )?(?:the |my |all )?(.+?) (?:with|for|to) (?:a |an |the )?(.+?)(?: (?:in|for|on|from) (?:my|the|this|all|every|today|tomorrow|next|rest).*| (?:today|tomorrow|this week|next week|permanently|from now on|for good|going forward).*)?$/.exec(t)
      || /\b(?:use|do) (?:a |an |the )?(.+?) instead of (?:the |my )?(.+?)(?: (?:in|for|on) .*| (?:today|tomorrow|this week|next week|permanently|from now on).*)?$/.exec(t);
    if (!m) return null;
    const [from, to] = /instead of/.test(m[0]) ? [m[2], m[1]] : [m[1], m[2]];
    return {from:from.trim(), to:to.trim(), scope:scopeOf(t)};
  }
  function parseEquipmentCap(text) {
    const t = normalize(text);
    const m = /\b(?:my |the |this |our )?([a-z][a-z -]*?) (?:only goes up to|only goes to|maxes out at|max(?:es)? at|tops out at|only holds|only loads|can only (?:hold|take|load|go up to)|only has|is capped at|limit is) (\d+(?:\.\d+)?) ?(lb|kg)?\b/.exec(t)
      || /\b(?:the )?max (?:on|for) (?:the |my )?([a-z][a-z -]*?) is (\d+(?:\.\d+)?) ?(lb|kg)?\b/.exec(t);
    if (!m) return null;
    const cap = Number(m[2]);
    if (!(cap > 0 && cap <= 2000)) return {invalid:true};
    const result={exercise:m[1].replace(/^.*\b(?:my|the|this|our) /, "").replace(/^(?:home|gym's?|hotel) /, "").trim(), cap, unit:m[3] || null, home:/\bhome\b/.test(t)};
    const activeScope=String.raw`(?:only for (?:today|(?:today's|this) workout)|(?:for )?(?:today|(?:today's|this) workout) only|just (?:for )?(?:today|(?:today's|this) workout))`;
    const activeImperative=String.raw`(?:adjust (?:this|today's) workout|use it for today)`;
    const cappedReps=String.raw`(?:slower reps|(?:the )?slower[ -]rep option)`;
    const cappedUnilateral=String.raw`(?:(?:the )?(?:single[ -]leg|one[ -]sided|unilateral) option)`;
    const capStrategy=new RegExp(String.raw`^(?:and )?use (?:(${cappedReps})|(${cappedUnilateral})) ${activeScope}(?: please)?$`);
    const scopeSignal=new RegExp(activeScope+String.raw`|\b(?:${activeImperative}|${cappedReps}|${cappedUnilateral})\b|\b(?:remember|going forward|from now on|next time|future|permanent(?:ly)?|always|tomorrow|yesterday|next workout|all workouts|every workout)\b`);
    if(!scopeSignal.test(t))return result;
    // Scope must be attached to this exact measurement rather than inferred
    // from multiple settings or a future-looking aside elsewhere in the turn.
    const invalid={...result,capScope:"invalid"};
    const lead=t.slice(0,m.index), tail=t.slice(m.index+m[0].length).trim();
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
  function parseDays(text) {
    const t = normalize(text);
    if (ADVICE.test(t)) return null;
    const m = /\b(?:(\d|[a-z]+)[ -]day (?:program|plan|split|routine|schedule|workout program) (?:to|into) (?:a )?(\d|[a-z]+)[ -]days?|(?:train|work ?out|lift|go to the gym) (?:only )?(\d|[a-z]+) days? (?:a|per) week|(?:only|just) (?:have time for |can do )?(\d|[a-z]+) days?|(?:program|plan|split|routine|schedule) (?:to|into|down to) (?:only )?(\d|[a-z]+) (?:training )?days?)\b/.exec(t);
    if (!m) return null;
    const to = num(m[2] || m[3] || m[4] || m[5]), from = m[1] ? num(m[1]) : null;
    return Number.isInteger(to) && to >= 1 && to <= 7 ? {days:to, from} : null;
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
    const qualifier=/^(\d{1,3})(?:-| )minutes? +(.+)$/.exec(sourceLabel);
    const explicitSourceDuration=!!qualifier||/(?:\b(?:minutes?|mins?|seconds?|secs?|hours?|hrs?)\b|\b\d+(?:\.\d+)?[ -]?(?:m(?:in(?:ute)?s?)?|s(?:ec(?:ond)?s?)?|h(?:ours?|rs?)?)\b)/.test(sourceLabel);
    const sourceSeconds=qualifier?Number(qualifier[1])*60:null;
    const badSourceDuration=explicitSourceDuration&&(!qualifier||sourceSeconds<60||sourceSeconds>10800||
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
      const exId=CARDIO_SPLIT_NAMES.find(([re])=>re.test(name))?.[1];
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
    if (!/\b(?:only (?:have|got)|i(?:'ve| have) (?:only )?got|have (?:only )?got|only)\b.*\b(?:min|minutes?|hour)|\b(?:shorter|too long|take too long|takes too long)\b/.test(t)) return null;
    const m = /\b(\d{2,3}|[a-z]+(?: [a-z]+)?) ?(?:min|minutes?)\b/.exec(t);
    let minutes = m ? (num(m[1]) || num(m[1].split(" ")[0]) + (num(m[1].split(" ")[1]) || 0)) : /\ban hour\b/.test(t) ? 60 : /\bhalf (?:an )?hour\b/.test(t) ? 30 : NaN;
    if (!Number.isFinite(minutes) && /\bshorter|too long\b/.test(t)) minutes = null;
    const remaining = /\b(?:another|left|remaining|more)\b/.test(t) || scopeOf(t) === "current";
    return {minutes, remaining, scope:scopeOf(t)};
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
    const metrics=String.raw`(reps and rest(?: time)?|rest(?: time)? and reps|reps|rep(?:etition)? target|rest(?: time| duration)?)`;
    const next=String.raw`(?:(?:my|the) )?next (?:working |lifting )?set`;
    const prefix=new RegExp(String.raw`^what(?:'s| is| are) (?:(?:the|my) )?(?:prescribed|planned) ${metrics} (for|on|after) ${next}(?: in this workout)?$`);
    const after=new RegExp(String.raw`^what ${metrics} (?:is|are) (?:prescribed|planned) (for|on|after) ${next}(?: in this workout)?$`);
    const amount=new RegExp(String.raw`^how (?:many (reps)|much (rest(?: time)?)) (?:is|are) (?:prescribed|planned) (for|on|after) ${next}(?: in this workout)?$`);
    const regular=prefix.exec(raw)||after.exec(raw), alternate=!regular&&amount.exec(raw);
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
    const m=/^(what did i (?:log|record) for|what distance did i (?:log|record|save) for|what (?:was|is) (?:my |the )?(?:recorded|logged|saved) distance (?:for|in)|what (?:was|is) (?:my |the )?(?:average )?heart rate (?:for|in)|did (?:you|coach) (?:log|save|record) (?:my |the )?(?:average )?heart rate for) (?:the )?(?:interval round|round|interval) ([1-9]\d?|one|two|three|four|five|six|seven|eight|nine|ten) (?:of|for|on) (?:the )?([\p{L}][\p{L}\p{M}\p{N} '’()&–—-]*?)(?: (?:in|during) (?:this|my current) workout)?$/u.exec(t);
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
    return /^(?:what(?:'s| is) (?:still )?(?:left|remaining) (?:in|for|of) (?:my |this |the |today's )?(?:workout|session)|what do i (?:still )?have left in (?:my |this |the )?workout|how many (?:working )?sets (?:are left|do i have left)(?: in (?:my |this |the )?workout)?|show (?:me )?what(?:'s| is) left in (?:my |this |the )?workout)$/.test(q);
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

  // Nutrition targets the app supports: daily calories, daily protein, foods to avoid.
  function parseNutrition(text, exclusions = []) {
    const t = normalize(text);
    if (ADVICE.test(t) && !/^(?:can|could|would|will) you\b/.test(t)) return null;
    const out = {};
    const target = (what) => {
      const re = new RegExp(`\\b(?:set|change|make|put|update|raise|increase|bump|lower|decrease|drop|reduce|cut)?\\s*(?:my |the )?(?:daily )?${what}(?: target| goal| intake)?(?: (?:to|at|up to|down to) (\\d{2,5})| (?:up|down) by (\\d{2,4})| by (\\d{2,4}))(?: ?(?:g|grams|kcal|calories|cals))?\\b`);
      const m = re.exec(t);
      if (!m) return null;
      if (m[1]) return {value:Number(m[1])};
      const delta = Number(m[2] || m[3]);
      const down = /\b(?:lower|decrease|drop|reduce|cut|down by)\b/.test(m[0]);
      return {delta:down ? -delta : delta};
    };
    const cal = target("(?:calories|calorie|cals|kcal)"), protein = target("protein");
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

  const api = {normalize, scopeOf, intent, parseRoutineEditBundle, routineBundlePlan, parseBulkCardioSplit, bulkCardioDay, unverifiedWorkoutChangeClaim, parseCombinedCardioPreferences, outdoorMovement, machineFamily, steadyMachine, combinedCardioDay, parseNamedAvoidance, resolveAvoidanceExercise, avoidanceScopeReply, avoidanceChoice, avoidanceApproval, planAvoidanceReplace, parseStartTodayWorkout, parseResumeActiveWorkout, isUnsupportedWorkoutStart, matchExercise, parseHistoryCorrection, planHistoryCorrection, parseExactSidedHistoryCorrection, isExactSidedHistoryLead, planReplace,parseFuturePhaseTarget,parseFuturePhaseActivity,parseFuturePhaseRoutine,parseFuturePhaseRoutineBundle,planFuturePhaseTarget,planFuturePhaseRoutineBundle,
    planEquipmentCap, planShorten, planDays, planPrescription, planComparableFeedbackIncrease, parseRemaining, parseSkipWorkingSet, extractProposal, applyOperations, estimateDayMinutes, feedbackSignals, feedbackProposal, hasWorkoutFeedbackWarning, automaticEffortReply, automaticCardioEarlyReply, parseReplace,
    parseEquipmentCap, parseDays, parseTime, parseCardioSection, parseCardioSplit, parseActivePhaseActivity, parseActivePhaseRoutine, parseActivePhaseRoutineBundle, parseUnscopedPhaseRoutineBundle, allocateCardioSplit, cardioSectionTiming, cardioMachine, parseGym, parseNamedSetCorrection, parseCurrentNamedSetStatus, parseNextSetTargets, parseNamedSavedSetNote, isNamedSetNoteReadRequest, parseCurrentNamedRoundStatus, parseSavedPortionIntake, coachWorkoutRemainingRequested, parseGuidedPortionSnapshot, parseNutrition, planNutrition, scopeQuestion, weekRange, isolateWeeks};
  if (typeof module === "object" && module.exports) module.exports = api; else root.RWCoachActions = api;
})(typeof window === "undefined" ? globalThis : window);
