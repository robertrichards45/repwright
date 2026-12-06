(function(root) {
  const smallNumbers = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(" ");
  const readNumber = value => /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : smallNumbers.indexOf(value);

  function parse(input) {
    const text = input.trim().toLowerCase().replace(/^[\s]*(?:okay|ok|hey) coach[,.:]?\s+/, "").replace(/[.!?]+$/, "").replaceAll("’", "'");
    if (/^(?:confirm|confirm set|confirm weight|confirm change|save that weight|yes save it)$/.test(text)) return {type:"confirm"};
    if (/^(?:cancel|keep the current weight|never mind)$/.test(text)) return {type:"cancel"};
    if (/^(?:what(?:'s| is) my workout|what am i doing|where am i in my workout)$/.test(text)) return {type:"get_current_workout"};
    if (/^(?:what did i (?:lift|do) last time|show (?:my )?exercise history|last time)$/.test(text)) return {type:"get_exercise_history"};
    if (/^(?:skip (?:this|the) exercise|skip this one)$/.test(text)) return {type:"skip_exercise"};
    if (/^(?:undo|undo my last set|undo (?:the )?last set)$/.test(text)) return {type:"undo_last_set"};
    if (/^(?:i'm finished|i am finished|i'm done|finish (?:my|the) workout)$/.test(text)) return {type:"finish_workout"};
    if (/^(?:swap (?:this|the) exercise|switch exercises|find a substitute|let's switch exercises)$/.test(text)) return {type:"suggest_exercise_substitution"};
    if (/^add (?:another|one more|a) set$/.test(text)) return {type:"add_set"};
    if (/^(?:mute (?:my |the )?(?:mic|microphone)|stop listening)$/.test(text)) return {type:"mute_coach_mic"};
    if (/^(?:go quiet|quiet mode|pause coaching)$/.test(text)) return {type:"pause_coach"};
    if (/^(?:resume coaching|coach again)$/.test(text)) return {type:"resume_coach"};
    const rest = /^(give me another|add|extend (?:my )?rest by|start (?:a |my )?rest(?: for)?|rest for) (\d+|[a-z -]+) (seconds?|minutes?)(?: to (?:my )?rest)?$/.exec(text);
    if (rest) {
      const value = readNumber(rest[2]) > 0 ? readNumber(rest[2]) : parseHeartRate(rest[2]);
      const seconds = value * (rest[3].startsWith("minute") ? 60 : 1);
      const type = /^(?:start|rest for)/.test(rest[1]) ? "start_rest_timer" : "extend_rest_timer";
      if (seconds >= 5 && seconds <= 300) return {type,seconds};
      return {type:"invalid_rest"};
    }
    if (/^(?:next|what(?:'s| is) next|next set)$/.test(text)) return {type:"next"};
    if (/^(?:that (?:was|felt) |it (?:was|felt) )?(?:too )?(?:easy|hard)$/.test(text)) return {type:"effort", easy:text.endsWith("easy")};
    if (/^(?:that (?:was|felt) )?(?:about right|just right)$/.test(text)) return {type:"effort", easy:null};
    const bpm = /^(?:record|log) (?:my )?(?:average )?heart rate (?:at |as )?(.+)$/.exec(text);
    if (bpm) return {type:"record_heart_rate", value:String(parseHeartRate(bpm[1]) || "")};
    const length = /^(?:record|log) (total |round )?distance (?:as )?(\d+(?:[.,]\d+)?|[.,]\d+) (miles?|mi|kilomet(?:er|re)s?|km|met(?:er|re)s?|m|yards?|yd)$/.exec(text);
    if (length) {
      const unit = /^(?:mi|mile)/.test(length[3]) ? "mi" : /^k/.test(length[3]) ? "km" : /^y/.test(length[3]) ? "yd" : "m";
      return {type:"record_distance", value:String(Number(length[2].replace(",","."))), unit,
        mode:length[1] === "total " ? "cumulative" : length[1] === "round " ? "round" : ""};
    }
    const timed = /^(?:record|log) (?:cardio )?(?:duration|time) (?:as )?(\d+(?:\.\d+)?|[a-z]+) (minutes?|seconds?)$/.exec(text);
    if (timed) return {type:"record_duration", value:String(readNumber(timed[1]) / (timed[2].startsWith("second") ? 60 : 1))};
    const effort = /^(?:record|log) (?:my )?effort (?:as )?(easy|about right|hard|pain)$/.exec(text);
    if (effort) return {type:"record_effort", value:effort[1] === "about right" ? "right" : effort[1]};
    const correct = /^(?:correct|change) (?:my |the )?last set to (\d+|[a-z]+) reps?$/.exec(text);
    if (correct) return {type:"update_set", value:String(readNumber(correct[1]))};
    const duration = /^(?:i did |log |finished )?(\d+(?:\.\d+)?|[a-z]+) minutes?(?: of cardio)?$/.exec(text);
    if (duration && readNumber(duration[1]) > 0 && readNumber(duration[1]) <= 300) return {type:"cardio", minutes:readNumber(duration[1])};
    const set = /^(?:(?:i finish(?:ed)? (?:my|the) set[,.]?\s*)?(?:i did |i got |log )|set complete[,.]?\s*)(\d+|[a-z]+)(?: reps?)?(?: (?:at |with )?(\d+(?:\.\d+)?|[a-z]+)\s*(pounds?|lbs?|kg|kilograms?)| (body ?weight))?$/.exec(text);
    if (set) {
      const reps = readNumber(set[1]), load = set[2] ? readNumber(set[2]) : null;
      if (Number.isInteger(reps) && reps > 0 && reps <= 100 && (load === null || (load >= 0 && load <= 2000))) {
        return {type:"set", reps, load, unit:set[3] ? (/^k/.test(set[3]) ? "kg" : "lb") : null, bodyweight:!!set[4]};
      }
    }
    return {type:"question", text:input.trim()};
  }

  function parseHeartRate(input) {
    const text = input.trim().toLowerCase().replace(/[.!?]+$/, "").replace(/-/g, " ")
      .replace(/^(?:my )?(?:average )?heart rate(?: is| was| of)?[,:]?\s+/, "")
      .replace(/\s+(?:b\.?p\.?m|beats per minute)\.?$/, "");
    if (/^\d{1,3}$/.test(text)) {
      const bpm = Number(text);
      return bpm > 0 && bpm <= 300 ? bpm : null;
    }
    const tens = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
    const words = text.split(/\s+/);
    let hundreds = 0;
    const first = smallNumbers.indexOf(words[0]);
    if (first >= 1 && first <= 3 && words[1] === "hundred") {
      hundreds = first * 100;
      if (words[2] === "and" && words.length === 3) return null;
      words.splice(0, words[2] === "and" ? 3 : 2);
    } else if (first >= 1 && first <= 2 && tens.indexOf(words[1]) >= 2) {
      hundreds = first * 100;
      words.shift();
    }
    if (words.length === 3 && words.every(word => smallNumbers.indexOf(word) >= 0 && smallNumbers.indexOf(word) < 10)) {
      return parseHeartRate(words.map(word => smallNumbers.indexOf(word)).join(""));
    }
    const tensIndex = tens.indexOf(words[0]);
    const ones = words.length > 1 ? smallNumbers.indexOf(words[1]) : 0;
    let remainder = words.length === 0 ? 0 : words.length === 1 ? smallNumbers.indexOf(words[0]) : -1;
    if (tensIndex >= 2 && words.length <= 2 && ones >= 0 && ones < 10) remainder = tensIndex * 10 + ones;
    const bpm = hundreds + remainder;
    return Number.isInteger(bpm) && remainder >= 0 && bpm > 0 && bpm <= 300 ? bpm : null;
  }

  function parseFeedback(input) {
    const note = String(input || "").trim().slice(0,400);
    const text = note.toLowerCase().replaceAll("’", "'");
    const stopped = /\b(?:stopp?ed|ended|cut it short|could(?:n't| not) finish|had to stop)\b/.test(text);
    const pain = /\b(?:pain(?:ful)?|hurt(?:s|ing)?|sharp|dizz(?:y|iness))\b/.test(text.replace(/\b(?:no|without) pain\b/g, ""));
    let effort = "";
    if (pain) effort = "pain";
    else if (/\b(?:too hard|too long|very hard|struggled|exhausted|tough|hard|gassed)\b/.test(text)) effort = "hard";
    else if (/\b(?:too easy|very easy|easy|lighter)\b/.test(text)) effort = "easy";
    else if (/\b(?:about right|just right|felt good|manageable|comfortable|fine|good)\b/.test(text)) effort = "right";
    const minutesEarly = text.match(/\b(\d+(?:\.\d+)?|[a-z]+)\s+minutes? early\b/);
    const minutesDone = text.match(/\b(?:stopped at|stopped after|did|finished)\s+(\d+(?:\.\d+)?|[a-z]+)\s+minutes?\b(?!\s+early)/);
    return {note, effort, stoppedEarly:stopped || !!minutesEarly,
      earlyMinutes:minutesEarly ? Math.max(0,readNumber(minutesEarly[1])) : 0,
      actualMinutes:minutesDone ? Math.max(0,readNumber(minutesDone[1])) : 0};
  }

  function loadProposal(set, easy, camera) {
    const current = Number(set?.w);
    const reps = Number(set?.r);
    if (!(current > 0) || !(reps > 0) || !["lb","kg"].includes(set.u)) return null;
    const effort = Number(set.rpe);
    if (easy && (effort >= 8 || camera?.slowing === true)) return null;
    const step = set.u === "kg" ? (current >= 100 ? 5 : 2.5) : (current >= 220 ? 10 : 5);
    if (step > current * .1 || current - step <= 0) return null;
    return {weight:Math.round((current + (easy ? step : -step)) * 100) / 100, unit:set.u, step};
  }

  function cameraEvidence(summary) {
    if (!(summary?.trackedPct >= 85)) return null;
    const reps = (summary.reps || []).filter(r => !r.lowConf && Number.isFinite(r.ascent) && r.ascent > 0);
    if (reps.length < 4) return null;
    const first = (reps[0].ascent + reps[1].ascent) / 2;
    const last = (reps.at(-1).ascent + reps.at(-2).ascent) / 2;
    return {slowing:last > first * 1.35 && last - first > .2, reps:reps.length};
  }

  const prompts = {
    calm:["Take a breath and reset.", "Set your position before you move.", "Stay smooth through the whole rep.", "One clean rep at a time.", "Find your rhythm again.", "Keep the pace you can control."],
    motivational:["Good work. Let’s build on it.", "Back in at your pace. Make this one count.", "Bring that same focus to the next set.", "You’re putting the work in. Stay with it.", "Reset and give me a clean first rep.", "Good rhythm. Keep it going."],
    intense:["Lock in! Make that first rep count!", "Let’s go! Own every inch of this set!", "Get tight! Give me a strong first rep!", "Plant your feet and drive!", "Stay on it! One clean rep at a time!", "Bring the heat! Keep those reps clean!"],
    gymBro:["Alright, we’re back. Smooth first rep.", "Let’s go. Set up like you mean it.", "Good work. Bring it back around.", "Keep that rhythm. You’ve got this.", "Dial in the setup. One clean rep.", "You’re doing the work. Stay with me."],
  };
  function encouragement(style, index) {
    const lines = Object.hasOwn(prompts, style) ? prompts[style] : prompts.motivational;
    return lines[index % lines.length];
  }

  function exerciseEncouragement(style, index, exercise) {
    if (!exercise) return encouragement(style,index);
    const name = exercise.name;
    const focus = exercise.kind === "cardio" ? ["keep your effort steady", "find a rhythm you can maintain", "stay with your own pace"]
      : exercise.kind === "strength" ? ["keep each rep controlled", "set up the same way for each rep", "finish each rep with the same form"]
      : ["keep the movement controlled", "take your time with the setup", "find a repeatable rhythm"];
    const cue = focus[index % focus.length];
    if (style === "intense") return `${name}. Lock in and ${cue}!`;
    if (style === "gymBro") return `You’ve got this on ${name}. Just ${cue}.`;
    if (style === "calm") return `Take your time on ${name}, and ${cue}.`;
    return `Good work on ${name}. Keep going and ${cue}.`;
  }

  const voices = ["marin", "cedar", "coral", "verse", "sage", "ash", "alloy", "ballad", "echo", "shimmer"];
  const styleVoices = {calm:"sage", motivational:"marin", intense:"cedar", gymBro:"verse"};
  const styleLabels = {calm:"Calm", motivational:"Motivational", intense:"Intense", gymBro:"Gym Bro"};

  function preferredVoice(settings) {
    if (voices.includes(settings.voiceEngine)) return settings.voiceEngine;
    if (!settings.voiceEngine && voices.includes(settings.liveCoachVoice)) return settings.liveCoachVoice;
    if (settings.voiceEngine === "device") return "marin";
    return styleVoices[settings.voiceStyle] || styleVoices.motivational;
  }

  const api = {parse, parseHeartRate, parseFeedback, loadProposal, cameraEvidence, encouragement, exerciseEncouragement,
    voices, styleVoices, styleLabels, preferredVoice};
  if (typeof module !== "undefined") module.exports = api;
  else root.RWGuided = api;
})(typeof window !== "undefined" ? window : globalThis);
