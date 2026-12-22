// BeyondRep Coach intent layer. Turns everyday workout-floor speech or typing into one of a small set of workout
// intents, with the entities it needs (reps, weight, unit, seconds, exercise), using the live workout state for
// context ("ready" while resting means end the rest; "pause" with a rest running pauses it). It never executes
// anything: it returns a canonical command that the existing, tested Coach handlers already understand, or a
// structured action for the app to run. When it is not confident it returns null and Coach falls back to AI.
(function (root) {
  "use strict";

  const UNITS = {lb:"lb", lbs:"lb", pound:"lb", pounds:"lb", kg:"kg", kgs:"kg", kilo:"kg", kilos:"kg", kilogram:"kg", kilograms:"kg"};
  const SMALL = {zero:0, one:1, two:2, three:3, four:4, five:5, six:6, seven:7, eight:8, nine:9, ten:10, eleven:11, twelve:12,
    thirteen:13, fourteen:14, fifteen:15, sixteen:16, seventeen:17, eighteen:18, nineteen:19};
  const TENS = {twenty:20, thirty:30, forty:40, fifty:50, sixty:60, seventy:70, eighty:80, ninety:90};

  // Spoken numbers to digits: "one hundred thirty five" -> 135, "a hundred and five" -> 105, "forty-five" -> 45.
  function digits(text) {
    const words = text.split(" "), out = [];
    for (let i = 0; i < words.length; i++) {
      let w = words[i], value = null, j = i;
      const take = k => { const x = words[k]; if (x in SMALL) return SMALL[x]; if (x in TENS) return TENS[x]; return null; };
      if ((w === "a" || w === "one") && words[i + 1] === "hundred") { value = 100; j = i + 1; }
      else if (take(i) != null) {
        value = take(i);
        if (TENS[w] != null && SMALL[words[i + 1]] != null && SMALL[words[i + 1]] < 10) { value += SMALL[words[i + 1]]; j = i + 1; }
        if (words[j + 1] === "hundred" && value < 10) { value *= 100; j++; }
      }
      if (value != null && value >= 100 && value % 100 === 0) {
        let k = j + 1;
        if (words[k] === "and") k++;
        const t = take(k);
        if (t != null) {
          let rest = t, m = k;
          if (TENS[words[k]] != null && SMALL[words[k + 1]] != null && SMALL[words[k + 1]] < 10) { rest += SMALL[words[k + 1]]; m = k + 1; }
          value += rest; j = m;
        }
      }
      if (value != null) { out.push(String(value)); i = j; } else out.push(w);
    }
    return out.join(" ");
  }

  function normalize(input) {
    let t = String(input || "").normalize("NFKC").toLowerCase().replace(/[’‘`]/g, "'").replace(/[“”]/g, "\"");
    t = t.replace(/(\d)-(\d)/g, "$1 $2").replace(/([a-z])-([a-z])/g, "$1 $2");
    t = t.replace(/[^a-z0-9.' ]+/g, " ").replace(/\.(?!\d)/g, " ").replace(/\s+/g, " ").trim();
    const contractions = [[/\bi'm\b/g,"i am"],[/\bim\b/g,"i am"],[/\bcan't\b/g,"cannot"],[/\bdon't\b/g,"do not"],[/\bdidn't\b/g,"did not"],
      [/\blet's\b/g,"let us"],[/\blets\b/g,"let us"],[/\bthat's\b/g,"that is"],[/\bit's\b/g,"it is"],[/\bwhat's\b/g,"what is"],
      [/\bwhats\b/g,"what is"],[/\bgimme\b/g,"give me"],[/\bgonna\b/g,"going to"],[/\bwanna\b/g,"want to"],[/\bgotta\b/g,"got to"],
      [/\bi'll\b/g,"i will"],[/\bi've\b/g,"i have"],[/\bi'd\b/g,"i would"],[/\byou're\b/g,"you are"],[/\bhow's\b/g,"how is"],
      [/\bthere's\b/g,"there is"],[/\bsec\b/g,"second"],[/\bsecs\b/g,"seconds"],[/\bmins?\b/g,"minute"],[/\breps\b/g,"reps"]];
    for (const [a, b] of contractions) t = t.replace(a, b);
    t = digits(t).replace(/'/g, "");
    // "at one thirty five" is 135 and "two twenty five" is 225 when it follows a word that introduces a weight.
    t = t.replace(/\b(at|with|to|using|for) ([1-9]) ([2-9][0-9]|[1-9]0)\b/g, (x, w, a, b) => `${w} ${Number(a) * 100 + Number(b)}`)
      .replace(/^([1-9]) ([2-9][0-9]|[1-9]0)(?= for\b| x\b)/, (x, a, b) => String(Number(a) * 100 + Number(b)));
    // Fillers and politeness carry no intent.
    for (let k = 0; k < 4; k++) {
      t = t.replace(/^(?:hey|ok|okay|alright|all right|so|um|uh|yo|well|right|coach|yeah|yes)\b ?/, "")
        .replace(/^(?:please|can you|could you|would you|will you|go ahead and|i want you to|i need you to|i would like you to|can we|could we)\b ?/, "")
        .replace(/ (?:please|thanks|thank you|for me|real quick|coach)$/, "");
    }
    return t.trim();
  }

  const has = (t, re) => re.test(t);
  const WEIGHT_UNIT = "(lb|lbs|pounds?|kg|kgs|kilos?|kilograms?)";

  function seconds(t) {
    if (/\bhalf (?:a|an) minute\b/.test(t)) return 30;
    if (/\b(?:a|an|1|another) minute and a half\b|\bminute and a half\b/.test(t)) return 90;
    if (/\b(?:a|1|another|extra) (?:minute|min)\b/.test(t)) return 60;
    if (/\b(?:a )?couple (?:of )?minutes\b/.test(t)) return 120;
    if (/\b(?:a )?(?:few|couple of|couple) seconds\b/.test(t)) return 30;
    const m = /\b(\d{1,3}(?:\.\d)?) ?(second|seconds|s|minute|minutes|m)\b/.exec(t);
    if (!m) return null;
    const n = Number(m[1]);
    return /^m/.test(m[2]) ? Math.round(n * 60) : Math.round(n);
  }

  function exerciseIn(t, ctx) {
    if (/\b(?:this|it|this one|this exercise|this lift|that one|current)\b/.test(t) && ctx.current) return ctx.current;
    let best = null;
    for (const name of ctx.exercises || []) {
      const n = normalize(name);
      const words = n.split(" ").filter(w => w.length >= 3 && !/^(?:dumbbell|barbell|machine|cable|walking|seated|standing|single|incline|decline)$/.test(w));
      const hit = t.includes(n) ? 3 : words.filter(w => new RegExp(`\\b${w.replace(/s$/, "")}(?:s|es)?\\b`).test(t)).length;
      if (hit && (!best || hit > best.hit)) best = {name, hit, tie:false};
      else if (hit && best && hit === best.hit) best.tie = true;
    }
    return best && !best.tie ? best.name : null;
  }

  // Each intent: a test on normalized words and the workout context, and what to return.
  function classify(input, ctx = {}) {
    const t = normalize(input);
    if (!t || t.length > 140) return null;
    const unit = ctx.units === "kg" ? "kg" : "lb";
    const question = /\?\s*$/.test(String(input || "")) || /^(?:what|how|when|why|where|which|who|is|are|do|does|should|can|could|will|am)\b/.test(t);
    const resting = !!ctx.resting, paused = !!ctx.restPaused, onBreak = !!ctx.onBreak;
    // A real question ("why does a longer warm-up…", "should I take a break this week") is never turned into an
    // action; only the two read intents answer questions.
    const asks = /^(?:what|why|how|when|where|which|who|is|are|does|do i|do you|should|would|am i|will)\b/.test(t) && !/^(?:what is next|what now|what next|how (?:much|long))\b/.test(t);
    const out = (intent, canonical, extra = {}) => asks && !["rest_left","next_info","schedule_read","volume_today","time_left"].includes(intent) ? null : ({intent, canonical, normalized:t, ...extra});

    // Safety words are never reinterpreted here.
    if (/\b(?:hurt|hurts|pain|injur|dizzy|chest (?:pains?|tight|tightness|pressure|hurts?|feels|is)|tight chest|faint|numb|tingl|breath(?:e|ing) (?:hard|problem)|cannot breathe)\b/.test(t) && !/catch my breath/.test(t)) return null;

    // Break / pause the workout: many ways to say "hold on".
    const breakWords = /\b(?:pause(?: (?:my|the|this))? (?:workout|session|training|everything|it)|pause$|^pause\b|hold on|hang on|give me (?:a|1|another) (?:second|sec|minute|moment|min)|^1 (?:second|moment|minute)$|just a (?:second|minute|moment|sec)|wait (?:a|1) (?:second|minute|moment|sec)|^wait$|hold up|water break|bathroom break|restroom break|need a (?:break|breather|second|minute)|take a (?:break|breather|quick break)|catch my breath|breather|time ?out|stop (?:the |my )?(?:timer|clock|workout|everything) for (?:a|1) (?:second|minute|moment|sec)|be right back|brb)\b/;
    if (breakWords.test(t) && !/\b(?:rest|resting)\b/.test(t) && !/\b(?:skip|end|finish|cancel|over)\b/.test(t) && !/^(?:should|why|how|what|when|is it|do i|does)\b|\b(?:this week|next week|from training|from the gym|days? off)\b/.test(t)) {
      if (resting && !paused) return out("break_start", "pause my rest timer", {action:"break", alsoPausesRest:true});
      if (onBreak || paused) return out("break_start", null, {action:"break_already"});
      return out("break_start", null, {action:"break"});
    }
    // Back from a break / ready to go.
    const backWords = /^(?:i am back|back|i am ready|ready|ready to go|let us go|let us do (?:it|this)|let us keep going|keep going|continue|resume|unpause|go|ok go|good to go|i am good|i am good to go|all set|i am all set|lets go|here we go|back to it|let us get back to it|i am back now|ok i am back|all good)(?: now| again)?$/;
    if (backWords.test(t) || /\b(?:resume|unpause|restart) (?:the |my )?(?:workout|session|timer|rest|clock)\b/.test(t)) {
      if (paused) return out("break_end", "resume my rest timer", {action:"break_end"});
      if (onBreak) return out("break_end", null, {action:"break_end"});
      if (resting) return out("rest_skip", "skip rest");
      return out("break_end", null, {action:"ready"});
    }
    // Rest.
    if (/\b(?:skip|end|stop|cut|kill|cancel|done with|over with|no more|forget)\b(?: (?:the|my|this))? ?(?:rest|resting|timer|break)\b|\bdo not need (?:the |any |more )?rest\b|\brest is over\b|\bdone resting\b|\bno rest\b/.test(t) && !/\bthe rest (?:of|after)\b|\brest of (?:it|the|my|this|today)\b/.test(t))
      return resting || paused ? out("rest_skip", "skip rest") : null;
    if (/\b(?:more|another|extra|longer|extend|add)\b/.test(t) && /\b(?:rest|time|seconds?|minute|break)\b/.test(t) && !/\b(?:set|sets|reps?|weight|pounds?|lb|kg|exercise|hard|easy|rounds?|intervals?|sprints?|bike|row|rower|treadmill|elliptical|warm ?up|cool ?down|cardio|cycling)\b/.test(t)) {
      const s = seconds(t) || 30;
      if (s < 5 || s > 300) return null;
      return resting ? out("rest_more", `add ${s} seconds to my rest`, {seconds:s}) : out("rest_start", `start rest for ${s} seconds`, {seconds:s});
    }
    if (/\b(?:how (?:much|long)|time)\b.*\b(?:rest|left|remaining|to go)\b|\bwhen (?:is|does) (?:my |the )?rest (?:end|over|done)\b/.test(t) && !/\b(?:workout|session|sets?|exercises?)\b/.test(t))
      return out("rest_left", "how much rest is left");
    // No "set": "set my default rest to 75 seconds" is a lasting setting, not a timer. "Set a timer for 90 seconds"
    // is still started on the phone by the workout parser; anything else with "set" goes to Coach's AI tools (c020).
    if (/^(?:start|begin|put on|run)\b.*\b(?:rest|timer|clock)\b|^rest(?: for)? \d/.test(t) && !question) {
      const s = seconds(t);
      if (s != null) return s >= 5 && s <= 300 ? out("rest_start", `start rest for ${s} seconds`, {seconds:s}) : null;
      return /\b(?:rest|timer)\b/.test(t) && !/\d/.test(t) ? out("rest_start", "start my rest") : null;
    }

    // "I got 8 at 180, but I could have done 2 more" / "8 at 180, 2 in the tank" / "8 at 180 rpe 8": the set plus
    // how hard it was. Reps in reserve come from the athlete's own words; RPE 10-N is read as N reps in reserve.
    let effortRir = null, setText = t;
    const rirTail = /(?: and| but)?(?: i)?(?: probably| maybe| think i| think| definitely| easily| still)* (?:could(?: have| of)?|had|have|got)(?: done| gotten| got| hit| had| managed)? (\d{1,2}|a couple|another|1 more|one more)(?: more)?(?: reps?)?(?: left)?(?: in the tank| in reserve| more| left)$|(?: with)? (\d{1,2}) (?:more )?(?:reps? )?(?:in the tank|in reserve|left in (?:the )?tank|rir)$|(?: with)? rir (\d{1,2})$|(?: at)? (?:rpe|at an rpe of|at rpe) (\d{1,2}(?:\.5)?)$/.exec(t);
    if (rirTail && /\d/.test(t.slice(0, rirTail.index))) {
      const word = rirTail[1];
      const rir = word === "a couple" ? 2 : word === "another" || word === "1 more" || word === "one more" ? 1
        : word != null ? Number(word) : rirTail[2] != null ? Number(rirTail[2]) : rirTail[3] != null ? Number(rirTail[3]) : Math.round(10 - Number(rirTail[4]));
      if (Number.isInteger(rir) && rir >= 0 && rir <= 10) { effortRir = rir; setText = t.slice(0, rirTail.index).trim(); }
    }
    // Schedule reads (no workout needed): "what does my week look like", "what's my workout tomorrow", "what am I
    // doing on Friday", "what's my next workout".
    if (/^(?:what does|how does) (?:my|this|the) week look(?: like)?$|^what(?: is|'s)? (?:my|the) (?:schedule|plan|training|week)(?: for| this)? ?(?:this week|the week|week)?$|^what(?: is)? on (?:my|the) (?:plan|schedule|calendar)(?: this week)?$|^what am i doing this week$|^(?:show me )?my week$/.test(t))
      return out("schedule_read", null, {action:"schedule_read", span:"week"});
    // (Today has its own, fuller on-device brief; this handles other days.)
    let sm = /^what(?: is)?(?: my)? (?:workout|training|session|plan)(?: for| on)? (tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)$|^what am i (?:doing|training|lifting)(?: on)? (tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)$|^what(?: is)? (?:on )?(?:for )?(tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/.exec(t);
    if (sm) return out("schedule_read", null, {action:"schedule_read", span:"day", day:sm[1] || sm[2] || sm[3]});
    if (/^what(?: is)? (?:my )?next (?:workout|session|training day)$|^when(?: is)? (?:my )?next (?:workout|session)$/.test(t))
      return out("schedule_read", null, {action:"schedule_read", span:"next"});
    // "Skip leg day this week" / "skip my workout on Friday": one week only, reviewed.
    sm = /^(?:skip|cancel|drop|miss) (?:my |the |this week'?s? )?(?:(leg|legs|lower|lower body|upper|upper body|push|pull|chest|back|arm|arms|cardio|shoulder|shoulders) day|(?:workout|session) on (monday|tuesday|wednesday|thursday|friday|saturday|sunday))(?: this week)?$/.exec(t);
    if (sm) return out("skip_day", null, {action:"skip_day", kind:sm[1] || null, day:sm[2] || null});
    // "I missed yesterday's workout, reschedule it" / "make up my missed workout".
    if (/\b(?:missed|skipped)\b.*\b(?:workout|session|training)\b.*\b(?:reschedule|make (?:it )?up|move|do (?:it )?(?:today|tomorrow)|fit (?:it )?in)\b|^(?:reschedule|make up) (?:my |the )?(?:missed|skipped) (?:workout|session)|^i (?:missed|skipped) (?:my |the |yesterday(?:'s| is|s)? )?(?:workout|session|training)(?: yesterday| on (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday))?$/.test(t))
      return out("missed", null, {action:"missed"});
    // "Change my split to push pull legs": a new plan, built in the Builder.
    sm = /^(?:change|switch|move|make) (?:my |the )?(?:split|program|plan|training)(?: split)? (?:to|into) (?:an? )?(push pull legs|ppl|upper lower|upper\/lower|full body|bro split|body part split)(?: split)?$/.exec(t);
    if (sm) return out("new_split", null, {action:"new_split", split:sm[1]});
    // A finished set: reps with or without weight. A short feeling at the end ("did 8 at 180, easy") isn't part of it.
    if (effortRir == null) setText = setText.replace(/,? (?:easy|easily|super easy|pretty easy|hard|tough|smooth|solid|felt (?:easy|good|great|hard|heavy|light|fine))$/, "");
    const repsWeight = new RegExp(`^(?:i |just )?(?:did|got|hit|completed|finished|made|managed|knocked out|banged out|pumped out|squeezed out|ground out|that was|it was|logged|log)?(?: me)? ?(\\d{1,2})(?: reps?| times)?(?: (?:at|with|on|using|of|for)| x)? (\\d{2,4}(?:\\.\\d{1,2})?) ?${WEIGHT_UNIT}?$`).exec(setText)
      || (m => m && [m[0], m[3], m[1], m[2]])(new RegExp(`^(?:i |just )?(?:did|got|hit|lifted|moved|put up|did the|went)? ?(\\d{2,4}(?:\\.\\d{1,2})?) ?${WEIGHT_UNIT}? (?:for|x|times) (\\d{1,2})(?: reps?| times)?$`).exec(setText));
    if (repsWeight) {
      const reps = Number(repsWeight[1]), weight = Number(repsWeight[2]), u = repsWeight[3] ? UNITS[repsWeight[3]] : unit;
      if (reps >= 1 && reps <= 60 && weight > 0 && weight <= 2000) {
        if (effortRir == null) return out("log_set", `log ${reps} reps at ${weight} ${u}`, {reps, weight, unit:u});
        const band = effortRir <= 1 ? "hard" : effortRir <= 3 ? "about right" : "easy";
        return out("log_set", `log ${reps} reps at ${weight} ${u}, it felt ${band}, ${effortRir} ${effortRir === 1 ? "rep" : "reps"} in reserve`, {reps, weight, unit:u, rir:effortRir});
      }
    }
    const repsOnly = /^(?:i |just )?(?:did|got|hit|completed|finished|made|managed|knocked out|banged out|pumped out|only got|only did|that was|it was|i think i (?:did|got))? ?(\d{1,2})(?: reps?| times| that time| on that one)?(?: that time| on that set| this time)?$/.exec(t);
    if (repsOnly && ctx.active && !resting) {
      const reps = Number(repsOnly[1]);
      if (reps >= 1 && reps <= 60 && (/\b(?:did|got|hit|completed|finished|made|managed|out|reps?|times|was)\b/.test(t))) return out("log_set", `I did ${reps}`, {reps});
    }

    // Weight changes for the current lift.
    const delta = new RegExp(`\\b(add|put on|put|throw on|throw|slap on|bump (?:it|that|up)?(?: up)?|go up|increase|raise|take off|take|drop|lower|reduce|strip off|strip|knock off|go down|decrease)\\b(?: (?:it|that|the weight|by|another|an extra|an additional))* (\\d{1,3}(?:\\.\\d{1,2})?)(?: more)? ?${WEIGHT_UNIT}?(?: more)?(?: (?:on|off|to|from) (?:it|that|the bar|there|each side))?(?: more| off| on)?$`).exec(t);
    if (delta && !/\beach side\b/.test(t) && !/\b(?:sets?|reps?|seconds?|minutes?)\b/.test(t)) {
      const down = /^(?:take|drop|lower|reduce|strip|knock|go down|decrease)/.test(delta[1]);
      const n = Number(delta[2]), u = delta[3] ? UNITS[delta[3]] : unit;
      if (n > 0 && n <= 100) return out(down ? "weight_down" : "weight_up", down ? `take ${n} ${u === "kg" ? "kg" : "pounds"} off` : `add ${n} ${u === "kg" ? "kg" : "pounds"}`, {delta:down ? -n : n, unit:u});
    }
    const absolute = new RegExp(`^(?:let us |i will |i am going to |i want to |i will just |just )?(?:change|set|make|put|use|go with|load|do|bump|drop|move|switch)(?: (?:it|that|the weight|the load|the bar|my weight|weight|load))?(?: (?:up|down))? (?:to|at|with)? ?(\\d{2,4}(?:\\.\\d{1,2})?) ?${WEIGHT_UNIT}?(?: (?:instead|now|today|then|please|for the next sets?|on the next sets?|for the rest))*$`).exec(t);
    if (absolute && !question) {
      const w = Number(absolute[1]), u = absolute[2] ? UNITS[absolute[2]] : unit;
      // "Drop it to 85" right after talking about another lift means that lift.
      if (w > 0 && w <= 2000 && ctx.focus && ctx.focus !== ctx.current && /\b(?:it|that|them|those)\b/.test(t))
        return out("weight_named", `change my remaining ${ctx.focus} sets to ${w} ${u}`, {exercise:ctx.focus, weight:w, unit:u});
      if (w > 0 && w <= 2000) return out("weight_set", `change the weight to ${w}${u !== unit ? " " + u : ""}`, {weight:w, unit:u});
    }
    // A feeling about a different lift than the one you're on ("rows feel too light") isn't about the current set.
    // So is a feeling with its own number ("too light, 105") or one that continues talk about another lift ("still too
    // light" right after changing curls): the AI trainer resolves those from the conversation.
    // Any other lift named anywhere in the sentence ("curls and rows both feel too easy") makes it not about this set.
    const namedHere = exerciseIn(t, ctx), otherNamed = t.split(/\band\b|,|\bboth\b/).some(p => { const x = exerciseIn(p.trim(), ctx); return !!x && x !== ctx.current; });
    const elsewhere = otherNamed || !!namedHere && namedHere !== ctx.current
      || /\b\d{2,4}\b/.test(t) || (!namedHere && !!ctx.focus && ctx.focus !== ctx.current && /\b(?:still|again|those|them|these)\b/.test(t));
    // A feeling about another named lift ("these curls are too light"), or "still too light" right after changing one,
    // steps that lift's unfinished sets — unless a number is given (the AI resolves those).
    const heavyWords = /\b(?:too heavy|way too heavy|really heavy|super heavy|crushing me|too hard|too much weight)\b/, lightWords = /\b(?:too easy|way too easy|really easy|super easy|too light|felt light|feel light|feels light|could do more)\b/;
    const stepTarget = /\b\d{2,4}\b/.test(t) || question ? null : namedHere && namedHere !== ctx.current ? namedHere
      : !namedHere && ctx.focus && ctx.focus !== ctx.current && /\b(?:still|again|those|them|these)\b/.test(t) ? ctx.focus : null;
    // Only a short, single statement is handled here; anything longer is a conversation for the AI trainer.
    if (stepTarget && ctx.active && t.split(" ").length <= 7 && !/\b(?:and|but|so|because)\b/.test(t) && (heavyWords.test(t) || lightWords.test(t)))
      return out("weight_step", null, {action:"weight_step", exercise:stepTarget, heavier:!heavyWords.test(t)});
    if (/\b(?:too heavy|way too heavy|really heavy|super heavy|crushing me|too hard|could not finish|struggled|barely got|grind(?:ing)?|that was brutal|too much weight)\b/.test(t) && !question && !elsewhere)
      return out("weight_feel", "that was too heavy", {heavier:false});
    if (/\b(?:too easy|way too easy|really easy|super easy|too light|felt light|easy peasy|could do more|had more in the tank|piece of cake|that was nothing)\b/.test(t) && !question && !elsewhere)
      return out("weight_feel", "that was easy", {heavier:true});
    if (/^(?:make it|go|let us go|i want to go|i need to go|put more|more)? ?(?:heavier|lighter)(?: please| now| next set| on the next set)?$|^(?:go|let us go) (?:up|down) (?:in|on) weight$/.test(t))
      return out("weight_feel", /heavier|up/.test(t) ? "make it heavier" : "make it lighter", {heavier:/heavier|up/.test(t)});

    // Reads of the next set's targets: "how many reps should I do", "what's my target weight", "what am I lifting next".
    if (ctx.active && /^(?:how many reps (?:should|do) i (?:do|go for|aim for)(?: on this(?: set)?| next| now)?|what(?: is)? (?:my |the )?(?:target|goal) reps|how many reps (?:am i|are we) (?:doing|going for))$/.test(t))
      return out("next_info", "how many reps for my next set", {read:"reps"});
    if (ctx.active && /^(?:what(?: is)? (?:my |the )?(?:target|working) (?:weight|load)(?: (?:for )?(?:this|the next|my next) set)?|what (?:weight|load) am i (?:using|lifting|doing)(?: next| now| on this set)?|what am i lifting(?: next| now)?)$/.test(t))
      return out("next_info", "what is the weight for my next set", {read:"load"});
    // Today's total so far: "how much have I lifted today".
    if (ctx.active && /^(?:how much (?:weight )?have i (?:lifted|moved|done)(?: today| so far| in total)*|what(?: is)? my (?:total )?(?:volume|tonnage)(?: today| so far)*|total (?:volume|weight)(?: today| so far)?)$/.test(t))
      return out("volume_today", null, {action:"volume_today"});
    // A logged set said again with different numbers: "that set was 6 reps not 8", "I did 185 for 5 on that last one".
    let cm = /^(?:no |actually |wait |sorry |oops |ok |okay |hey |hmm )*(?:that|the last|my last|the previous|my previous|that last|the one before) set was (?:actually |really |only |just )?(\d{1,2})(?: reps?)?(?: not \d{1,2}(?: reps?)?)?(?: at (\d{2,4}(?:\.\d{1,2})?))?$/.exec(t)
      || /^(?:change|fix|correct|make|update|edit|log) (?:my |the |that )?(?:last|previous) set (?:to|as) (\d{1,2}) reps?(?: at (\d{2,4}(?:\.\d{1,2})?))?$/.exec(t);
    if (cm && ctx.active) return out("correct_last", null, {action:"correct_last", reps:Number(cm[1]), ...(cm[2] ? {weight:Number(cm[2]), unit} : {})});
    cm = /^(?:i |actually i |no i )?(?:did|got|lifted|hit) (\d{2,4}(?:\.\d{1,2})?) (?:for|x) (\d{1,2})(?: reps?)? (?:on|for) (?:that|the|my) (?:last|previous)(?: one| set)?$/.exec(t);
    if (cm && ctx.active) return out("correct_last", null, {action:"correct_last", reps:Number(cm[2]), weight:Number(cm[1]), unit});
    // Weight for a named lift: "bump bench up to 190", "lower the weight on rows to 110", "make curls 30 pounds".
    cm = new RegExp(`^(?:bump|raise|increase|lower|drop|reduce|change|set|make|put|move)(?: up| down)? (?:the (?:weight|load) (?:on|for) )?(?:my |the )?(.+?)(?: weight| load)?(?: up| down)? (?:to |at )?(\\d{1,4}(?:\\.\\d{1,2})?) ?${WEIGHT_UNIT}?$`).exec(t);
    if (cm && ctx.active && !/\b(?:sets?|reps?|minutes?|seconds?|rest)\b/.test(cm[1])) {
      const named = exerciseIn(cm[1], ctx), w = Number(cm[2]), u = cm[3] ? UNITS[cm[3]] : unit;
      if (named && w > 0 && w <= 2000 && !(w <= 20 && !cm[3])) return out("weight_named", `change my remaining ${named.toLowerCase()} sets to ${w} ${u}`, {exercise:named, weight:w, unit:u});
    }
    // Rest between sets (a target, not the running timer): "make the rest 2 minutes", "60 seconds rest on curls",
    // "shorter rest please".
    cm = /^(?:make|set|change|put|keep)(?: (?:the|my))? rests?(?: time)?(?: between sets)? (?:to |at )?(\d{1,3}|a|one|two|three) ?(seconds?|secs?|minutes?|mins?)(?: (?:on|for) (?:the |my )?(.+?))?(?: today| please)?$/.exec(t)
      || /^(?:rest|give me) (\d{1,3}) ?(seconds?|secs?|minutes?|mins?) (?:of rest )?between (?:sets|each set)(?: (?:on|for) (?:the |my )?(.+?))?(?: today)?$/.exec(t);
    if (cm && ctx.active) {
      const n = {a:1, one:1, two:2, three:3}[cm[1]] ?? Number(cm[1]), sec = /^m/.test(cm[2]) ? n * 60 : n;
      const named = cm[3] ? exerciseIn(cm[3], ctx) : null;
      if (sec >= 15 && sec <= 600 && (!cm[3] || named)) return out("rest_target", null, {action:"rest_target", seconds:sec, exercise:named || ctx.current, all:false});
    }
    if (ctx.active && /^(?:(?:can (?:we|i|you) )?(?:do |have |use |make it |give me )?(?:shorter|less|quicker) rests?(?: (?:periods?|times?|between sets))?|cut (?:the |my )?rests? (?:down|shorter)|(?:shorten|reduce) (?:the |my )?rests?(?: (?:periods?|times?))?)(?: today| please| for the rest of the workout)*$/.test(t))
      return out("rest_target", null, {action:"rest_target", delta:-30, all:true});
    if (ctx.active && /^(?:(?:can (?:we|i|you) )?(?:do |have |use |make it |give me )?(?:longer|more) rests? (?:periods?|times?|between sets)|(?:lengthen|increase) (?:the |my )?rests?(?: (?:periods?|times?))?)(?: today| please| for the rest of the workout)*$/.test(t))
      return out("rest_target", null, {action:"rest_target", delta:30, all:true});
    // Adding a lift today: "add lateral raises", "add face pulls at the end" (names checked against the library).
    cm = /^(?:let us |can you |please |also |i want to |could you )?(?:add|throw in|put in|include|tack on)(?: some| a few sets of| a couple sets of| an?)? (.+?)(?: at the end| to the end| after| too| as well| to (?:today|this workout|the workout)| today| please)*$/.exec(t);
    if (cm && ctx.active && !/\b(?:something|anything|stuff|that|this|it|them|one|those)\b/.test(cm[1]) && !/\b(?:\d|minutes?|seconds?|sets?|reps?|rest|pounds?|lb|kg|weight|set|warm ?up|drop set)\b/.test(cm[1]) && !/^(?:more|extra|additional|some more)\b/.test(cm[1]) && !exerciseIn(cm[1], ctx))
      return out("add_exercise", null, {action:"add_exercise", name:cm[1]});
    if (ctx.active && /^(?:remove|drop|skip|cut|delete|take out|lose) (?:the )?(?:last|final) (?:exercise|lift|movement|one)(?: today)?$/.test(t))
      return out("skip_last", null, {action:"skip_last"});
    // "Give me something else instead of lunges" / "something different for curls".
    cm = /^(?:give me|i want|let us do|can i do|i need) (?:something|anything) (?:else|different|other)(?: (?:instead of|than|for|in place of) (?:the |my )?(.+?))?$/.exec(t)
      || /^(?:something|anything) (?:else|different) (?:instead of|for) (?:the |my )?(.+?)$/.exec(t);
    if (cm && ctx.active) { const named = cm[1] ? exerciseIn(cm[1], ctx) : ctx.current; if (named) return out("replace_any", `swap ${named.toLowerCase()} for something else`, {exercise:named}); }
    // Missing equipment today: "I don't have a cable machine today", "no barbell today".
    cm = /^(?:i |we )?(?:do not|dont|don't) have (?:a |an |any |the )?(barbell|barbells|bar|cable machine|cable|cables|cable tower|machine|machines|bench|rack|squat rack|smith machine|kettlebell|kettlebells|dumbbells|leg press)(?: here| today| at this gym| right now)*$/.exec(t)
      || /^(?:no|there is no|there are no) (barbell|barbells|bar|cable machine|cable|cables|cable tower|machines|bench|rack|squat rack|smith machine|kettlebells|dumbbells|leg press)(?: here| today| at this gym| right now| available)*$/.exec(t);
    if (cm && ctx.active) return out("no_gear", `replace all ${cm[1].replace(/s$/, "").replace(/^(?:cable machine|cable tower)$/, "cable")} exercises`, {gear:cm[1]});
    // Ending early: "end the workout early", "I'm stopping here".
    if (/^(?:end|finish|stop|wrap up) (?:the |my |this )?(?:workout|session|training)? ?(?:early|now|here|already)$|^(?:i am|i'm|we are) (?:stopping|ending|finishing) (?:here|now|early|for today)$/.test(t))
      return ctx.active && !question ? out("finish_workout", "finish my workout") : null;
    // "Go back to bench" / "back to rows": that lift now, when it still has unfinished sets.
    cm = /^(?:let us |can we |i want to )?(?:go back|get back|return|head back|switch back) to (?:the |my )?(.+?)(?: now)?$|^(?:back to|restart|resume) (?:the |my )?(.+?)$/.exec(t);
    if (cm && ctx.active && !/\b(?:how|way|what|before|it|that|this|normal|original|previous)\b/.test(cm[1] || cm[2])) { const named = exerciseIn(cm[1] || cm[2], ctx); if (named) return out("switch_to", `switch to ${named} now`, {exercise:named}); }
    // "Tabata on the bike" with no numbers: the standard 20 s on / 10 s off for 8 rounds.
    if (ctx.active && /\btabata\b/.test(t) && !/\d/.test(t) && !asks)
      return out("add_intervals", null, {action:"add_intervals", work:20, recovery:10, rounds:8, machine:(/\b(rower|rowing|row|treadmill|elliptical|air bike|assault bike|bike|cycling|spin)\b/.exec(t) || [, "bike"])[1]});
    // Intervals: "30 seconds hard and 60 seconds easy for 10 rounds on the bike" — one interval block at the end today.
    if (ctx.active && /\b(?:hard|fast|sprint|work|on)\b/.test(t) && /\b(?:easy|slow|recovery|recover|off|rest)\b/.test(t) && /\b(?:rounds?|times|x \d|intervals?|tabata)\b/.test(t)) {
      const work = /(\d{1,3}) ?(seconds?|secs?|s|minutes?|mins?)? (?:of )?(?:hard|fast|sprint|sprinting|work|on|all out)\b/.exec(t);
      const rec = /(\d{1,3}) ?(seconds?|secs?|s|minutes?|mins?)? (?:of )?(?:easy|slow|recovery|recover|off|rest)\b/.exec(t);
      const rounds = /(\d{1,2}) (?:rounds?|times|intervals?)\b|\bx ?(\d{1,2})\b|(?:rounds?|times) of (\d{1,2})/.exec(t);
      const toSec = m => m ? Number(m[1]) * (/^m/.test(m[2] || "") ? 60 : 1) : 0;
      const machine = (/\b(rower|rowing|row|treadmill|elliptical|air bike|assault bike|bike|cycling|spin)\b/.exec(t) || [, "bike"])[1];
      const w = toSec(work), r = toSec(rec), n = rounds ? Number(rounds[1] || rounds[2] || rounds[3]) : 0;
      if (w >= 5 && w <= 600 && r >= 5 && r <= 600 && n >= 1 && n <= 30) return out("add_intervals", null, {action:"add_intervals", work:w, recovery:r, rounds:n, machine});
    }
    // How long is left: "how long is the rest of my workout", "how much longer".
    if (ctx.active && /^(?:how (?:much )?long(?:er)? (?:is|will) (?:the rest of )?(?:my |this |the )?(?:workout|session)(?: take)?(?: left)?|how much longer(?: is (?:my |this |the )?(?:workout|session))?|how much time is left(?: in (?:my |this |the )?(?:workout|session))?|how long do i have left|when will i be done|how long until i am done)$/.test(t))
      return out("time_left", null, {action:"time_left"});
    // Warm-up and cool-down (CO-§17): skip, start a timer, or log the minutes done. Never a set.
    const phaseWord = /\b(warm ?ups?|cool ?downs?)\b/.exec(t);
    if (ctx.active && phaseWord) {
      const phase = /^warm/.test(phaseWord[1]) ? "warmup" : "cooldown";
      const mins = (/(\d{1,2}) ?(?:minutes?|mins?|minute)/.exec(t) || [])[1];
      if (/^(?:skip|no|forget|ditch|pass on|i am skipping|let us skip|i will skip)(?: the| my| a)? (?:warm ?up|cool ?down)(?: today| this time)?$|^(?:i do not|i don't|dont) (?:need|want) (?:a |the |to do (?:a |the )?)?(?:warm ?up|cool ?down)(?: today)?$/.test(t))
        return out("phase", null, {action:"phase", phase, op:"skip"});
      if (/^(?:start|begin|let us (?:start|do)|time|run|give me|add)(?: my| the| a)?(?: \d{1,2} ?(?:minutes?|mins?|minute))?(?: of)? (?:warm ?up|cool ?down)(?: timer)?(?: for \d{1,2} ?(?:minutes?|mins?))?(?: on the \w+)?(?: now| please)?$/.test(t))
        return out("phase", null, {action:"phase", phase, op:"start", minutes:mins ? Number(mins) : null});
      if (/^(?:i |just )?(?:did|finished|completed|done with|have done)(?: my| the| a)?(?: \d{1,2} ?(?:minutes?|mins?|minute))?(?: of)? (?:warm ?up|cool ?down)(?: for \d{1,2} ?(?:minutes?|mins?))?$|^(?:warm ?up|cool ?down) (?:is )?(?:done|finished|complete)(?: \d{1,2} ?(?:minutes?|mins?))?$/.test(t))
        return out("phase", null, {action:"phase", phase, op:"done", minutes:mins ? Number(mins) : null});
    }
    // Redesigning today (CO-§9): the Workout Builder makes the new part; lifts with logged sets always stay.
    if (ctx.active && !asks) {
      const focusWord = w => /^upper/.test(w) ? "upper" : /^lower|^leg/.test(w) ? "lower" : /^full|^total/.test(w) ? "full" : /^(?:cardio|conditioning|hiit)/.test(w) ? "conditioning" : null;
      let rm = /^(?:make|turn|change|switch)(?: today| this(?: workout)?| it| today'?s workout| the workout)(?: into| to)? (?:an? )?(upper|lower|full|total|leg)[ -]?(?:body)?(?: workout| day| session)?(?: instead)?$/.exec(t)
        || /^(?:replace|swap|switch|change) (?:today'?s?|this|the|my) (?:workout|session)(?: today)? (?:with|for|to|into) (?:some |a |an )?(cardio|conditioning|hiit|upper body|lower body|full body|legs|upper|lower)(?: workout| session| instead)?$/.exec(t)
        || /^(?:let us |can we |i want to )?(?:just )?do (?:some )?(cardio|conditioning|upper body|lower body|legs|full body) (?:instead|today instead)$/.exec(t);
      if (rm && focusWord(rm[1])) return out("redesign", null, {action:"redesign", focus:focusWord(rm[1])});
      if (/^(?:make|turn) (?:today|this(?: workout)?|it|the workout) (?:into )?(?:a |an )?(?:recovery|easy|light|deload|active recovery|gentle) (?:workout|day|session)$|^(?:give me|i want|i need|let us do) (?:a |an )?(?:recovery|easy|light|active recovery|gentle) (?:workout|day|session)(?: today| instead)?$/.test(t))
        return out("redesign", null, {action:"redesign", focus:"auto", feeling:"tired", recovery:true});
      if (/^(?:give me|i want|let us do|can we do|i need|let us try) (?:something|a workout|a session) (?:different|else|new)(?: today| instead)?$|^(?:mix it up|switch it up|change it up)(?: today)?$/.test(t))
        return out("redesign", null, {action:"redesign", focus:"auto"});
      rm = /^(?:keep|leave) (?:the )?first (one|two|three|four|\d) (?:exercises?|lifts?|movements?)(?: and| but| then)? (?:change|replace|swap|redo|switch) (?:everything else|the rest|all the rest)$/.exec(t);
      if (rm) return out("redesign", null, {action:"redesign", focus:"auto", keep:{one:1,two:2,three:3,four:4}[rm[1]] ?? Number(rm[1])});
      rm = /^(?:add|give me|i want|throw in|let us do|can we do|i need) (?:some )?(?:more|extra|additional|some extra) (chest|back|shoulders?|delts|biceps|triceps|arms|legs|glutes|core|abs|quads|hamstrings)(?: work| exercises?| stuff| volume| training)?(?: today| at the end| too)?$|^(?:i want to )?(?:focus|hit) (?:more )?(?:on )?(?:my )?(chest|back|shoulders?|biceps|triceps|arms|legs|glutes|core|abs)(?: more)?(?: today)?$/.exec(t);
      if (rm) { const g = (rm[1] || rm[2]).replace(/^shoulder$/, "shoulders").replace(/^delts$/, "shoulders").replace(/^abs$/, "core").replace(/^(?:quads|hamstrings)$/, "legs"); return out("add_focus", null, {action:"add_focus", group:g}); }
      if (/^(?:make )?(?:this|today|it|the workout|this workout)(?: workout)? (?:a bit |a little |way )?(?:more challenging|harder|tougher|more intense)(?: without (?:adding|more|increasing|changing) (?:the )?(?:weight|load))?$|^(?:make it|make this) (?:a bit |a little )?harder without (?:adding|more) weight$/.test(t))
        return out("harder", null, {action:"harder"});
    }
    // Time limits: "get me out of here in 20 minutes", "I've got 30 minutes", "I need to be done in 25".
    const tl = /\b(?:get me out(?: of here)?|i need to (?:be done|leave|go|finish)|i have to (?:leave|go|be done)|i (?:have|have got|got)(?: only)?|only have|done|finish(?: up)?|wrap (?:it |this )?up|out of here) (?:in |within )?(?:about |like |maybe )?(\d{1,3}) ?(?:minutes?|mins?)\b/.exec(t.replace(/\bonly /g, ""));
    if (tl && ctx.active && !asks) { const n = Number(tl[1]); if (n >= 5 && n <= 180) return out("time_limit", `I only have ${n} minutes`, {minutes:n}); }
    const keep = /^(?:keep|make|get) (?:it|this|the workout|today|everything|the whole thing|the session)(?: all)? (?:under|to|within|at|below) (?:about )?(\d{1,3}) ?(?:minutes?|mins?)$|^(?:under|in under|within) (\d{1,3}) ?(?:minutes?|mins?)(?: total| please)?$/.exec(t);
    if (keep && ctx.active && !asks) { const n = Number(keep[1] || keep[2]); if (n >= 5 && n <= 180) return out("time_limit", `I only have ${n} minutes`, {minutes:n}); }
    // Navigation and finishing.
    if (/^(?:what is next|what now|what am i doing next|what is coming up|what is up next|whats next|next|what next|what do i do now|what do i do next|now what)$/.test(t))
      return out("next_info", "what's next");
    if (/^(?:i am |we are )?(?:all )?(?:done|finished|through) for (?:today|the day)$|^(?:i am |we are )all (?:done|finished)$|^(?:that is|that will be) (?:it|all)(?: for (?:today|the day|me))?$|^(?:wrap|let us wrap) (?:it|this|things) up$|^(?:call it|let us call it) (?:a day|quits)$|^(?:end|finish|stop) (?:the |my |this )?(?:workout|session|training)(?: now| for today)?$|^i am out$/.test(t))
      return ctx.active && !/\?\s*$/.test(String(input || "")) ? out("finish_workout", "finish my workout") : null;
    let m = /^(?:i am |we are )?(?:done|finished|through) with (?:the |my |this )?(.+?)(?: for today| now)?$|^(?:move on|let us move on|next exercise|on to the next(?: 1| one| exercise)?|moving on)(?: from (?:the |this )?(.+?))?$/.exec(t);
    if (m && ctx.active) {
      const named = m[1] || m[2] ? exerciseIn(m[1] || m[2], ctx) : ctx.current;
      if (named) return out("finish_exercise", `I'm done with ${named}`, {exercise:named});
    }
    // "Cut whatever's left after rows, I'm cooked" / "skip everything after squats": every lift after the named one.
    const tired = t.replace(/ (?:i am|we are) (?:cooked|done|spent|fried|toast|wiped(?: out)?|beat|exhausted|dead|gassed|tired|out of gas)$/, "");
    m = /^(?:let us |i want to |just |please )?(?:drop|cut|skip|ditch|lose|forget|scrap|nix|kill|remove|take out)(?: out| off)? (?:everything|whatevers?(?: is)?(?: left)?|whatever is left|all(?: of)? the rest|the rest(?: of it)?|anything(?: left)?|all that is left|what is left|all the exercises|the exercises)(?: that is| that are)?(?: left)? after (?:the |my |doing )?(.+?)$/.exec(tired)
      || /^(?:i am |we are )?(?:done|finished|stopping|calling it) after (?:the |my )?(.+?)$/.exec(tired);
    if (m && ctx.active) {
      const named = exerciseIn(m[1], ctx);
      return named ? out("skip_after", null, {action:"skip_after", exercise:named}) : null;
    }
    // "Add 10 minutes on the bike at the end" / "finish with ten minutes of rowing": one steady cardio block, today.
    m = /^(?:let us |i want to |i will |just |can you |please |also )?(?:add|throw in|tack on|finish with|end with|finish up with|end on|do|put in|include|give me)(?: me)?(?: an?)?(?: extra| quick)? (\d{1,2}) ?(?:minutes?|mins?|minute)(?: of| on(?: the| a)?| with(?: the| a)?)? (?:the |some |a )?(bike|spin bike|stationary bike|exercise bike|cycling|biking|spin|treadmill|treadmill walk|incline walk|walking|walk|run|running|jog|jogging|row|rowing|rower|erg|elliptical|stairs|stair climber|stairmaster|cardio|conditioning)(?: at the end| to finish| to close| after| afterwards| at the finish| to the end| too| as well)?(?: of (?:the |my |this |today's )?(?:workout|session))?$/.exec(t);
    if (m && ctx.active) {
      const minutes = Number(m[1]);
      if (minutes >= 1 && minutes <= 60) return out("add_cardio", null, {action:"add_cardio", minutes, machine:m[2]});
    }
    // "Skip ahead to curls" / "jump to curls": go to that lift now, not remove it.
    m = /^(?:let us |can we |just )?(?:skip|jump|go|move|fast forward)(?: ahead| over| straight)? to (?:the |my )?(.+?)(?: now| next)?$/.exec(t);
    if (m && ctx.active) { const named = exerciseIn(m[1], ctx); if (named) return out("switch_to", `switch to ${named} now`, {exercise:named}); }
    // "Switch to curls", "I'm gonna do overhead press now instead", "let me do rows now".
    m = /^(?:ok |okay |actually )?(?:(?:let us |can we |i want to |i will |i am going to |i am gonna |im gonna |gonna |let me )?switch (?:over )?to|(?:i am going to|i am gonna|im gonna|gonna|i will|let me|let us|i want to|can i|can we) do) (?:the |my |some )?(.+?)(?: now)?(?: instead)?(?: now)?$/.exec(t);
    if (m && ctx.active && /\b(?:now|instead)$|switch/.test(t) && !/\b(?:sets?|reps?|minutes?|more|extra|first|last|after|before)\b|\d/.test(m[1])) { const named = exerciseIn(m[1], ctx); if (named && named !== ctx.current) return out("switch_to", `switch to ${named} now`, {exercise:named}); }
    // "Flip the order of rows and curls" / "do curls before rows": today's order only.
    m = /^(?:flip|swap|switch|reverse|trade)(?: around)? (?:the order of |the )?(.+?) and (.+?)(?: around| order)?$/.exec(t) || /^(?:let us |i want to |can we )?do (?:the |my )?(.+?) before (?:the |my )?(.+?)$/.exec(t);
    if (m && ctx.active) {
      const a = exerciseIn(m[1], ctx), bb = exerciseIn(m[2], ctx);
      if (a && bb && a !== bb) return out("reorder", null, {action:"reorder", first:a, second:bb, before:/\bbefore\b/.test(t)});
    }
    m = /^(?:let us |i want to |i am going to |i will |just )?(?:skip|pass on|do not want to do|i do not want to do|i am skipping|drop|ditch|no) (?:the |my |this )?(.+?)(?: today| this time)?$/.exec(t);
    // "no it was 6" / "no, just skip it" are corrections or answers, not "no <exercise>".
    if (m && /^no /.test(t) && /^(?:it|that|this|just|i|we|you|not|actually|wait|thanks|thank)\b/.test(m[1])) m = null;
    if (m && ctx.active && !/\b(?:rest|timer|set|sets|reps?)\b/.test(m[1]) && !/\b(?:after|before|everything|whatever|the rest|anything|all)\b/.test(m[1])) {
      const named = exerciseIn(m[1], ctx);
      if (named) return out("skip_exercise", `skip ${named}`, {exercise:named});
    }
    // Sets or reps for the lift you're on: "change this to 15 reps", "make it 4 sets".
    // "it"/"that" is the lift we were just talking about (a swap or change a moment ago); "this" is the one you're on.
    m = /^(?:change|make|set|switch|do|bump|drop|put) (this|it|that)(?: exercise| lift| one)? (?:to |at )?(\d{1,2}) (reps?|sets?)(?: (?:instead|today|now))?$/.exec(t);
    const referent = m && (m[1] !== "this" && ctx.focus || ctx.current);
    if (m && ctx.active && referent) return out("prescribe", `change ${referent} to ${Number(m[2])} ${/^r/.test(m[3]) ? "reps" : "sets"}`, {exercise:referent});
    // A named lift: "make bench 4 sets", "do curls for 15 reps", "change rows to 12 reps".
    m = /^(?:make|change|set|do|put|switch|give)(?: me)? (?:the |my )?(.+?) (?:to |at |for |with )?(\d{1,2}) (reps?|sets?)(?: (?:instead|today|now|this time))?$/.exec(t);
    if (m && ctx.active && !/^(?:this|it|that)\b/.test(m[1])) { const named = exerciseIn(m[1], ctx); if (named) return out("prescribe", `change ${named} to ${Number(m[2])} ${/^r/.test(m[3]) ? "reps" : "sets"}`, {exercise:named}); }
    // "Make that permanent" / "keep it like that from now on": the change just made, for future workouts too.
    if (/^(?:actually |ok |okay |and |also |yes |yeah )?(?:make|keep|do) (?:that|it|this|those|the change|that change|these changes|those changes)(?: change| changes)? (?:permanent(?:ly)?|for good|from now on|going forward|every (?:week|time)|for (?:all )?future workouts|in (?:my|the) (?:plan|program))(?: (?:for|in) (?:all )?(?:future workouts|my (?:plan|program)|the (?:plan|program)))?(?: too| as well)?$|^(?:keep|leave) it (?:like that|that way) (?:from now on|for good|going forward)$|^(?:do|use) (?:that|this|it) (?:from now on|every time|every week|going forward|in future workouts)$/.test(t))
      return out("make_permanent", null, {action:"make_permanent"});
    if (/^(?:but |and )?(?:keep|leave) (?:today'?s?|the|my) (?:weights?|loads?|workout)(?: today)?(?: (?:the same|as (?:it is|they are)|alone|unchanged))?(?: today)?$/.test(t))
      return out("keep_today", null, {action:"keep_today"});
    // "Remove that exercise" / "get rid of this one": the lift you're on.
    if (/^(?:remove|delete|drop|cut|ditch|get rid of|take out|lose) (?:this|that|the current)(?: exercise| lift| one| movement)?$/.test(t) && ctx.active && ctx.current)
      return out("skip_exercise", `skip ${ctx.current}`, {exercise:ctx.current});
    // Undo and corrections.
    if (/^(?:actually |no |wait |hmm |nah )?(?:undo(?: (?:that|it|the last (?:one|set|change)|the one before(?: that)?|that one too|one more|again))?(?: again| too| as well)?|take (?:that|it) back|scratch that|that is wrong|that was wrong|i did not mean (?:that|to)|wrong one|oops|my bad|reverse that|revert(?: that| it)?|go back|put it back|change it back|switch it back|set it back|back to (?:how|the way) it was|go back to (?:what|how) (?:i|it|we) (?:was|were|had)(?: doing| it)?(?: before)?|go back to (?:the way|how) it was(?: before)?|leave it (?:like|as) it was|i liked it better before)$/.test(t))
      return out("undo", "undo that");
    // "Make it 4" alone could mean sets, reps or pounds; only "make it 4 reps" is a rep correction here.
    m = /^(?:no |actually |wait |sorry )?(?:it was|that was|make (?:it|that)|i meant|i actually did|i did|correction) (\d{1,2})(?: reps?)?(?: not \d{1,2})?$/.exec(t);
    if (m && /^(?:no |actually |wait |sorry )?make (?:it|that) \d{1,2}(?: not \d{1,2})?$/.test(t)) m = null;
    // A correction right after logging a set fixes that set's reps (same path as "that last set was actually 7").
    if (m && /^(?:no|actually|wait|sorry|i meant|correction)/.test(t)) return out("correct_reps", `that was ${Number(m[1])} reps`, {action:"correct_last", reps:Number(m[1])});
    if (m && /^make/.test(t)) return out("correct_reps", `that was ${Number(m[1])} reps`, {reps:Number(m[1])});
    return null;
  }

  const api = Object.freeze({normalize, classify, digits});
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RWCoachIntent = api;
})(typeof window !== "undefined" ? window : globalThis);
